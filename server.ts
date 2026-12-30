import express, { type Request, type Response } from 'express';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import dotenv from 'dotenv';
import { GoogleGenAI } from '@google/genai';
import { z } from 'zod';
import { createServer as createViteServer } from 'vite';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const isProduction = process.env.NODE_ENV === 'production';

// Shared server-side Gemini client per SDK guidelines
const ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
});

// Cooldown window when Google Search grounding returns 429 quota exceeded on free-tier keys
let searchGroundingCooldownUntil = 0;

// Cooldown window when Google Search grounding returns 429 quota exceeded on free-tier keys
let searchGroundingCooldownUntil = 0;

// Simple sliding-window in-memory rate limiter
const rateMap = new Map<string, number[]>();
const RATE_WINDOW_MS = 60_000;
const RATE_MAX_REQUESTS = 40;

function checkRateLimit(ip: string): boolean {
  const now = Date.now();
  const timestamps = (rateMap.get(ip) || []).filter((t) => now - t < RATE_WINDOW_MS);
  if (timestamps.length >= RATE_MAX_REQUESTS) {
    rateMap.set(ip, timestamps);
    return false;
  }
  timestamps.push(now);
  rateMap.set(ip, timestamps);
  return true;
}

// Lightweight search cache for identical quick stateless queries (5-min TTL)
interface CachedResult {
  text: string;
  sources: Array<{ id: string; title: string; url: string; domain: string }>;
  followUps: string[];
  searchQueries: string[];
  expiresAt: number;
}
const searchCache = new Map<string, CachedResult>();

function getDomain(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return url;
  }
}

function extractSourcesFromSteps(
  steps: unknown
): Array<{ id: string; title: string; url: string; domain: string }> {
  const seen = new Set<string>();
  const sources: Array<{ id: string; title: string; url: string; domain: string }> = [];
  if (!Array.isArray(steps)) return sources;

  for (const step of steps) {
    if (!step || typeof step !== 'object') continue;
    const s = step as Record<string, unknown>;
    if (s.type === 'model_output' && Array.isArray(s.content)) {
      for (const block of s.content) {
        if (!block || typeof block !== 'object') continue;
        const b = block as Record<string, unknown>;
        if (b.type === 'text' && Array.isArray(b.annotations)) {
          for (const ann of b.annotations) {
            if (!ann || typeof ann !== 'object') continue;
            const a = ann as Record<string, unknown>;
            if (a.type === 'url_citation' && typeof a.url === 'string' && a.url.startsWith('http')) {
              const url = a.url;
              if (!seen.has(url)) {
                seen.add(url);
                sources.push({
                  id: `src_${sources.length + 1}`,
                  title: typeof a.title === 'string' && a.title.trim() ? a.title.trim() : getDomain(url),
                  url,
                  domain: getDomain(url),
                });
              }
            }
          }
        }
      }
    }
  }
  return sources.slice(0, 12);
}

function parseFollowUps(rawText: string): { cleanText: string; followUps: string[] } {
  const markerRegex = /<follow_ups>([\s\S]*?)<\/follow_ups>/i;
  const match = rawText.match(markerRegex);
  if (!match) {
    return { cleanText: rawText, followUps: [] };
  }
  const cleanText = rawText.replace(markerRegex, '').trim();
  let followUps: string[] = [];
  try {
    const parsed = JSON.parse(match[1].trim());
    if (Array.isArray(parsed)) {
      followUps = parsed
        .filter((x): x is string => typeof x === 'string' && x.trim().length > 0)
        .map((x) => x.trim().slice(0, 180))
        .slice(0, 4);
    }
  } catch {
    followUps = match[1]
      .split('\n')
      .map((line) => line.replace(/^[-*\d.)\s]+/, '').trim())
      .filter((line) => line.length > 6 && line.length < 180)
      .slice(0, 4);
  }
  return { cleanText, followUps };
}

function buildSystemInstruction(
  mode: string,
  focusCategory: string,
  spaceInstructions: string,
  spaceDocsText: string
): string {
  const baseRules = `You are Openex, an intelligent AI search and answer engine ("Explore Beyond Answers").
Write clear, authoritative, well-structured Markdown answers grounded strictly in retrieved sources and provided context.
When citing web information, integrate concise inline numbered references like [1], [2] that correspond to real sources you reference.
Never invent URLs or fabricate citations. If a detail is uncertain, state it plainly.
Use headings, concise bullet points, and tables where helpful for scannability.
Keep code blocks cleanly fenced with language identifiers.
At the very end of your response, append a single block containing 3 concise, insightful follow-up questions formatted strictly as:
<follow_ups>["Question 1?", "Question 2?", "Question 3?"]</follow_ups>`;

  const modeDirectives: Record<string, string> = {
    quick: 'Mode: Quick Search. Deliver a crisp, direct, scannable answer with immediate clarity and key supporting facts.',
    focus: `Mode: Focus Search (Category: ${focusCategory}). Prioritize authoritative sources and analysis strictly relevant to "${focusCategory}".`,
    research:
      'Mode: Research Report. Provide a thorough, multi-source synthesis covering executive overview, methodology/evidence, key findings, trade-offs or limitations, and practical implications.',
    academic:
      'Mode: Academic Search. Emphasize peer-reviewed research, scholarly publications (e.g., Nature, PubMed/PMC, arXiv, IEEE), study design, sample sizes, and methodological nuance.',
    writing:
      'Mode: Writing. Produce polished, publication-ready prose matching the user intent, with strong structure, active voice, and zero fluff.',
    coding:
      'Mode: Coding & Architecture. Provide accurate, modern, production-ready code examples, explain trade-offs briefly, and reference official documentation where appropriate.',
  };

  let instruction = `${baseRules}\n\n${modeDirectives[mode] || modeDirectives.quick}`;

  if (spaceInstructions.trim()) {
    instruction += `\n\nWorkspace Custom Instructions:\n${spaceInstructions.trim().slice(0, 4000)}`;
  }

  if (spaceDocsText.trim()) {
    instruction += `\n\nWorkspace Reference Documents:\n${spaceDocsText.trim().slice(0, 12000)}`;
  }

  return instruction;
}

function buildSearchQueries(prompt: string, mode: string, focusCategory: string): string[] {
  const clean = prompt.replace(/[?!.]+$/, '').trim();
  const base = clean.length > 90 ? clean.slice(0, 90) : clean;
  if (mode === 'academic') {
    return [base, `${base} peer reviewed study`];
  }
  if (mode === 'research') {
    return [base, `${base} evidence analysis`, `${base} recent data`];
  }
  if (mode === 'focus' && focusCategory && focusCategory !== 'all') {
    return [`${base} ${focusCategory}`, base];
  }
  if (mode === 'coding') {
    return [`${base} official documentation`];
  }
  return [base];
}

function resolveModelConfig(modelId: string, mode: string): {
  model: string;
  thinkingLevel?: 'minimal' | 'low' | 'medium' | 'high';
  providerNote?: string;
} {
  if (modelId === 'openex-fast') {
    return { model: 'gemini-3.5-flash-lite', thinkingLevel: 'minimal' };
  }
  if (modelId === 'openex-deep' || mode === 'research' || mode === 'academic') {
    return { model: 'gemini-3.5-flash-lite', thinkingLevel: 'medium' };
  }
  if (modelId === 'gpt-4o' && !process.env.OPENAI_API_KEY) {
    return {
      model: 'gemini-3.5-flash-lite',
      thinkingLevel: 'minimal',
      providerNote: 'OPENAI_API_KEY is not set; routed via Openex Core (Gemini).',
    };
  }
  if (modelId === 'claude-sonnet' && !process.env.ANTHROPIC_API_KEY) {
    return {
      model: 'gemini-3.5-flash-lite',
      thinkingLevel: 'minimal',
      providerNote: 'ANTHROPIC_API_KEY is not set; routed via Openex Core (Gemini).',
    };
  }
  return { model: 'gemini-3.5-flash-lite', thinkingLevel: 'minimal' };
}

const searchRequestSchema = z.object({
  query: z.string().min(1).max(4000),
  mode: z.enum(['quick', 'focus', 'research', 'academic', 'writing', 'coding']).default('quick'),
  model: z.string().max(64).default('openex-core'),
  focusCategory: z.string().max(40).default('all'),
  ollamaBaseUrl: z.string().max(300).optional(),
  ollamaModel: z.string().max(100).optional(),
  history: z
    .array(
      z.object({
        role: z.enum(['user', 'assistant']),
        content: z.string().max(12000),
      })
    )
    .max(12)
    .optional()
    .default([]),
  spaceInstructions: z.string().max(4000).optional().default(''),
  spaceDocs: z
    .array(
      z.object({
        name: z.string().max(160),
        excerpt: z.string().max(10000),
      })
    )
    .max(5)
    .optional()
    .default([]),
  attachments: z
    .array(
      z.object({
        name: z.string().max(160),
        mimeType: z.string().max(100),
        kind: z.enum(['text', 'image', 'pdf']),
        content: z.string().max(6_000_000),
      })
    )
    .max(4)
    .optional()
    .default([]),
});

const ollamaChatSchema = z.object({
  messages: z
    .array(
      z.object({
        role: z.enum(['system', 'user', 'assistant']),
        content: z.string().max(24000),
      })
    )
    .min(1)
    .max(40),
  model: z.string().max(100).optional(),
  baseUrl: z.string().max(300).optional(),
  stream: z.boolean().optional().default(false),
});

function normalizeOllamaBaseUrl(raw?: string): string | null {
  const candidate = (raw?.trim() || process.env.OLLAMA_BASE_URL || 'http://localhost:11434').replace(/\/+$/, '');
  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return null;
    }
    return parsed.origin + parsed.pathname.replace(/\/+$/, '');
  } catch {
    return null;
  }
}

async function streamOllamaChat(
  baseUrl: string,
  ollamaModel: string,
  messages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }>,
  onChunk: (text: string) => void,
  signal?: AbortSignal
): Promise<string> {
  const ollamaRes = await fetch(`${baseUrl}/api/chat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    signal,
    body: JSON.stringify({
      model: ollamaModel,
      messages,
      stream: true,
    }),
  });

  if (!ollamaRes.ok || !ollamaRes.body) {
    const errText = await ollamaRes.text().catch(() => '');
    throw new Error(errText || `Ollama returned HTTP ${ollamaRes.status}.`);
  }

  const reader = ollamaRes.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let full = '';

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split('\n');
    buffer = lines.pop() || '';

    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      try {
        const json = JSON.parse(trimmed) as { message?: { content?: string } };
        const chunk = json.message?.content;
        if (typeof chunk === 'string' && chunk.length > 0) {
          full += chunk;
          onChunk(chunk);
        }
      } catch {
        // ignore partial NDJSON line
      }
    }
  }

  if (buffer.trim()) {
    try {
      const json = JSON.parse(buffer.trim()) as { message?: { content?: string } };
      const chunk = json.message?.content;
      if (typeof chunk === 'string' && chunk.length > 0) {
        full += chunk;
        onChunk(chunk);
      }
    } catch {
      // ignore trailing fragment
    }
  }

  return full;
}

const reportRequestSchema = z.object({
  question: z.string().min(1).max(2000),
  answerContext: z.string().max(40000).optional().default(''),
  sources: z
    .array(
      z.object({
        title: z.string().max(220),
        url: z.string().max(600),
        domain: z.string().max(120),
      })
    )
    .max(12)
    .optional()
    .default([]),
});

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '10mb' }));

  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({
      ok: true,
      service: 'openex',
      providers: {
        gemini: Boolean(process.env.GEMINI_API_KEY),
        openai: Boolean(process.env.OPENAI_API_KEY),
        anthropic: Boolean(process.env.ANTHROPIC_API_KEY),
        ollama: true,
        tavily: Boolean(process.env.TAVILY_API_KEY),
        brave: Boolean(process.env.BRAVE_SEARCH_API_KEY),
      },
    });
  });

  // Check reachable Ollama models via server-side proxy
  app.post('/api/ollama/tags', async (req: Request, res: Response) => {
    const baseUrl = normalizeOllamaBaseUrl(
      typeof req.body?.baseUrl === 'string' ? req.body.baseUrl : undefined
    );
    if (!baseUrl) {
      res.status(400).json({ ok: false, error: 'Invalid Ollama Base URL. Use http:// or https://.' });
      return;
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    try {
      const upstream = await fetch(`${baseUrl}/api/tags`, { signal: controller.signal });
      clearTimeout(timer);
      if (!upstream.ok) {
        res.status(upstream.status).json({
          ok: false,
          error: `Ollama responded with HTTP ${upstream.status}.`,
        });
        return;
      }
      const data = (await upstream.json()) as { models?: Array<{ name?: string }> };
      const models = Array.isArray(data.models)
        ? data.models.map((m) => m.name).filter((n): n is string => Boolean(n))
        : [];
      res.json({ ok: true, baseUrl, models });
    } catch {
      clearTimeout(timer);
      res.status(502).json({
        ok: false,
        error: `Could not reach Ollama at ${baseUrl}. When running locally, confirm "ollama serve" is active. From the hosted HTTPS preview, use a public HTTPS tunnel URL.`,
      });
    }
  });

  // Dedicated server-side /api/chat proxy matching local Ollama bridge spec (supports JSON & SSE streaming)
  app.post('/api/chat', async (req: Request, res: Response) => {
    const clientIp = req.ip || req.socket.remoteAddress || 'unknown';
    if (!checkRateLimit(clientIp)) {
      res.status(429).json({ error: 'Rate limit exceeded. Please wait a moment.' });
      return;
    }
    const parsed = ollamaChatSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid /api/chat request body.' });
      return;
    }
    const baseUrl = normalizeOllamaBaseUrl(parsed.data.baseUrl);
    if (!baseUrl) {
      res.status(400).json({ error: 'Invalid Ollama Base URL.' });
      return;
    }
    const targetModel = parsed.data.model?.trim() || process.env.OLLAMA_MODEL || 'qwen3.5:4b';

    try {
      if (parsed.data.stream) {
        res.setHeader('Content-Type', 'text/event-stream');
        res.setHeader('Cache-Control', 'no-cache, no-transform');
        res.setHeader('Connection', 'keep-alive');
        res.flushHeaders?.();
        const full = await streamOllamaChat(baseUrl, targetModel, parsed.data.messages, (chunk) => {
          if (!res.writableEnded) {
            res.write(`data: ${JSON.stringify({ type: 'delta', text: chunk })}\n\n`);
          }
        });
        if (!res.writableEnded) {
          res.write(`data: ${JSON.stringify({ type: 'done', reply: full })}\n\n`);
        }
        res.end();
        return;
      }

      const ollamaRes = await fetch(`${baseUrl}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: targetModel,
          messages: parsed.data.messages,
          stream: false,
        }),
      });

      if (!ollamaRes.ok) {
        const errText = await ollamaRes.text().catch(() => '');
        res.status(ollamaRes.status).json({ error: errText || `Ollama HTTP ${ollamaRes.status}` });
        return;
      }
      const data = (await ollamaRes.json()) as { message?: { content?: string } };
      res.json({ reply: data.message?.content ?? '', model: targetModel });
    } catch (err) {
      res.status(502).json({
        error: `Could not connect to Ollama at ${baseUrl}: ${err instanceof Error ? err.message : 'Network error'}`,
      });
    }
  });

  app.post('/api/search', async (req: Request, res: Response) => {
    const clientIp = req.ip || req.socket.remoteAddress || 'unknown';
    if (!checkRateLimit(clientIp)) {
      res.status(429).json({ error: 'Rate limit exceeded. Please wait a moment and try again.' });
      return;
    }

    const parsed = searchRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid search request payload.' });
      return;
    }

    const {
      query,
      mode,
      model,
      focusCategory,
      ollamaBaseUrl,
      ollamaModel,
      history,
      spaceInstructions,
      spaceDocs,
      attachments,
    } = parsed.data;

    // Route directly to local/tunneled Ollama bridge when selected
    if (model === 'ollama-qwen') {
      const baseUrl = normalizeOllamaBaseUrl(ollamaBaseUrl);
      res.setHeader('Content-Type', 'text/event-stream');
      res.setHeader('Cache-Control', 'no-cache, no-transform');
      res.setHeader('Connection', 'keep-alive');
      res.flushHeaders?.();

      const sendEvent = (payload: Record<string, unknown>) => {
        if (!res.writableEnded) {
          res.write(`data: ${JSON.stringify(payload)}\n\n`);
        }
      };

      if (!baseUrl) {
        sendEvent({ type: 'error', error: 'Invalid Ollama Base URL. Update it in Settings.' });
        res.end();
        return;
      }

      const targetModel = ollamaModel?.trim() || process.env.OLLAMA_MODEL || 'qwen3.5:4b';
      sendEvent({
        type: 'meta',
        searchQueries: [],
        backendModel: targetModel,
        providerNote: `Connected via Ollama bridge (${targetModel}).`,
      });

      const spaceDocsText = spaceDocs
        .map((d, i) => `### Document ${i + 1}: ${d.name}\n${d.excerpt}`)
        .join('\n\n');
      const sysPrompt = buildSystemInstruction(mode, focusCategory, spaceInstructions, spaceDocsText);

      const textAtts = attachments
        .filter((a) => a.kind === 'text')
        .map((a) => `Attached file (${a.name}):\n${a.content.slice(0, 16000)}`)
        .join('\n\n');

      const messages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }> = [
        { role: 'system', content: sysPrompt },
        ...history.slice(-8).map((m) => ({ role: m.role, content: m.content })),
        { role: 'user', content: textAtts ? `${textAtts}\n\n${query}` : query },
      ];

      try {
        const accumulated = await streamOllamaChat(baseUrl, targetModel, messages, (chunk) => {
          const markerIdx = chunk.toLowerCase().indexOf('<follow_ups>');
          if (markerIdx === -1) {
            sendEvent({ type: 'delta', text: chunk });
          }
        });
        const { cleanText, followUps } = parseFollowUps(accumulated);
        sendEvent({
          type: 'done',
          cleanText,
          sources: [],
          followUps,
          searchQueries: [],
        });
        res.end();
      } catch (err) {
        sendEvent({
          type: 'error',
          error: `Could not reach Ollama at ${baseUrl}. Make sure Ollama is running locally (npm run dev on your PC) or configure a public HTTPS tunnel URL in Settings → Local Ollama Bridge. (${err instanceof Error ? err.message : 'Connection failed'})`,
        });
        res.end();
      }
      return;
    }

    if (!process.env.GEMINI_API_KEY) {
      res.status(503).json({
        error: 'GEMINI_API_KEY is not configured. Add it in Settings > Secrets to enable live AI search.',
      });
      return;
    }

    // Setup SSE response headers
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();

    const sendEvent = (payload: Record<string, unknown>) => {
      if (!res.writableEnded) {
        res.write(`data: ${JSON.stringify(payload)}\n\n`);
      }
    };

    const searchQueries = buildSearchQueries(query, mode, focusCategory);
    const { model: backendModel, thinkingLevel, providerNote } = resolveModelConfig(model, mode);

    sendEvent({
      type: 'meta',
      searchQueries,
      backendModel,
      providerNote: providerNote || null,
    });

    // Check short-TTL cache only for stateless quick/focus queries without attachments
    const canCache =
      (mode === 'quick' || mode === 'focus') &&
      history.length === 0 &&
      attachments.length === 0 &&
      !spaceInstructions.trim() &&
      spaceDocs.length === 0;
    const cacheKey = `${mode}:${focusCategory}:${backendModel}:${query.trim().toLowerCase()}`;

    if (canCache) {
      const hit = searchCache.get(cacheKey);
      if (hit && hit.expiresAt > Date.now()) {
        sendEvent({ type: 'delta', text: hit.text });
        sendEvent({
          type: 'done',
          sources: hit.sources,
          followUps: hit.followUps,
          cleanText: hit.text,
          searchQueries: hit.searchQueries,
          cached: true,
        });
        res.end();
        return;
      }
    }

    const spaceDocsText = spaceDocs
      .map((d, i) => `### Document ${i + 1}: ${d.name}\n${d.excerpt}`)
      .join('\n\n');

    const systemInstruction = buildSystemInstruction(
      mode,
      focusCategory,
      spaceInstructions,
      spaceDocsText
    );

    // Build conversational input payload (preserve multi-turn context)
    const inputBlocks: Array<Record<string, unknown>> = [];

    if (history.length > 0) {
      const contextTranscript = history
        .slice(-8)
        .map((m) => `${m.role === 'user' ? 'User' : 'Openex'}: ${m.content.slice(0, 3500)}`)
        .join('\n\n');
      inputBlocks.push({
        type: 'text',
        text: `Prior conversation context:\n${contextTranscript}\n\nCurrent user question:`,
      });
    }

    for (const att of attachments) {
      if (att.kind === 'image' && att.mimeType.startsWith('image/')) {
        inputBlocks.push({
          type: 'image',
          mime_type: att.mimeType,
          data: att.content,
        });
      } else if (att.kind === 'pdf' && att.mimeType === 'application/pdf') {
        inputBlocks.push({
          type: 'document',
          mime_type: 'application/pdf',
          data: att.content,
        });
      } else if (att.kind === 'text') {
        inputBlocks.push({
          type: 'text',
          text: `Attached file (${att.name}):\n${att.content.slice(0, 20000)}`,
        });
      }
    }

    inputBlocks.push({ type: 'text', text: query });

    // Enable real-time Google Search grounding across search-oriented modes with graceful 429 fallback
    const useWebSearch = mode !== 'writing';

    try {
      const interactionInput =
        inputBlocks.length === 1 && inputBlocks[0].type === 'text'
          ? String(inputBlocks[0].text)
          : inputBlocks;

      const runGeminiStream = async (withSearchTool: boolean) => {
        return await ai.interactions.create({
          model: backendModel,
          input: interactionInput as never,
          system_instruction: systemInstruction,
          ...(withSearchTool ? { tools: [{ type: 'google_search' as const }] } : {}),
          ...(thinkingLevel ? { generation_config: { thinking_level: thinkingLevel } } : {}),
          stream: true,
          store: false,
        });
      };

      let stream: unknown;
      const shouldTryGrounding = useWebSearch && Date.now() > searchGroundingCooldownUntil;
      if (shouldTryGrounding) {
        try {
          const timeoutPromise = new Promise<never>((_, reject) =>
            setTimeout(() => reject(new Error('GROUNDING_TIMEOUT')), 7000)
          );
          stream = await Promise.race([runGeminiStream(true), timeoutPromise]);
        } catch (toolErr) {
          const msg = toolErr instanceof Error ? toolErr.message : String(toolErr);
          const status = (toolErr as { status?: number })?.status;
          const isQuotaOrTimeout =
            status === 429 ||
            msg.includes('429') ||
            msg.toLowerCase().includes('quota') ||
            msg === 'GROUNDING_TIMEOUT';
          if (isQuotaOrTimeout) {
            searchGroundingCooldownUntil = Date.now() + 5 * 60_000;
            sendEvent({
              type: 'meta',
              searchQueries: [],
              backendModel,
              providerNote:
                'Web search grounding hit rate limit on the current API key; answered directly via live Gemini.',
            });
            stream = await runGeminiStream(false);
          } else {
            throw toolErr;
          }
        }
      } else {
        if (useWebSearch) {
          sendEvent({
            type: 'meta',
            searchQueries: [],
            backendModel,
            providerNote:
              'Web search grounding cooling down after 429 quota limit; answered directly via live Gemini.',
          });
        }
        stream = await runGeminiStream(false);
      }

      let accumulated = '';
      let sources: Array<{ id: string; title: string; url: string; domain: string }> = [];
      let followUpStarted = false;

      for await (const event of stream as AsyncIterable<Record<string, unknown>>) {
        if (event.event_type === 'step.delta') {
          const delta = event.delta as Record<string, unknown> | undefined;
          if (delta?.type === 'text' && typeof delta.text === 'string' && delta.text.length > 0) {
            const prevLen = accumulated.length;
            accumulated += delta.text;
            if (!followUpStarted) {
              const markerIdx = accumulated.toLowerCase().indexOf('<follow_ups>');
              if (markerIdx === -1) {
                sendEvent({ type: 'delta', text: delta.text });
              } else {
                followUpStarted = true;
                const safeEnd = Math.max(prevLen, markerIdx);
                const prefix = accumulated.slice(prevLen, safeEnd);
                if (prefix) sendEvent({ type: 'delta', text: prefix });
              }
            }
          }
        } else if (event.event_type === 'interaction.completed') {
          const interaction = event.interaction as Record<string, unknown> | undefined;
          if (interaction?.steps) {
            sources = extractSourcesFromSteps(interaction.steps);
          }
          if (!accumulated && typeof interaction?.output_text === 'string') {
            accumulated = interaction.output_text;
            const { cleanText } = parseFollowUps(accumulated);
            sendEvent({ type: 'delta', text: cleanText });
          }
        }
      }

      const { cleanText, followUps } = parseFollowUps(accumulated);

      if (canCache && cleanText.length > 0) {
        searchCache.set(cacheKey, {
          text: cleanText,
          sources,
          followUps,
          searchQueries,
          expiresAt: Date.now() + 5 * 60_000,
        });
        if (searchCache.size > 100) {
          const firstKey = searchCache.keys().next().value;
          if (firstKey) searchCache.delete(firstKey);
        }
      }

      sendEvent({
        type: 'done',
        cleanText,
        sources,
        followUps,
        searchQueries,
      });
      res.end();
    } catch (error) {
      console.error('Openex /api/search error:', error);
      const message =
        error instanceof Error ? error.message : 'Unable to complete AI search request.';
      sendEvent({ type: 'error', error: message });
      res.end();
    }
  });

  app.post('/api/report', async (req: Request, res: Response) => {
    const clientIp = req.ip || req.socket.remoteAddress || 'unknown';
    if (!checkRateLimit(clientIp)) {
      res.status(429).json({ error: 'Rate limit exceeded. Please wait a moment.' });
      return;
    }

    const parsed = reportRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid report request payload.' });
      return;
    }

    if (!process.env.GEMINI_API_KEY) {
      res.status(503).json({
        error: 'GEMINI_API_KEY is not configured. Add it in Settings > Secrets.',
      });
      return;
    }

    const { question, answerContext, sources } = parsed.data;
    const sourcesSummary = sources
      .map((s, idx) => `[${idx + 1}] ${s.title} — ${s.url}`)
      .join('\n');

    try {
      const interaction = await ai.interactions.create({
        model: 'gemini-3.5-flash-lite',
        input: `Synthesize a formal, publication-quality structured Research Report in JSON for the following question and context.

Question: ${question}

Answer Context:
${answerContext.slice(0, 20000)}

Retrieved Sources:
${sourcesSummary || 'Use reliable web knowledge via search grounding.'}`,
        system_instruction:
          'You are Openex Research Synthesis. Return clean, accurate JSON strictly matching the schema. Be objective, analytical, and cite concrete findings and limitations.',
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: {
            type: 'object',
            properties: {
              title: { type: 'string' },
              abstract: { type: 'string' },
              sections: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: {
                    id: { type: 'string' },
                    title: { type: 'string' },
                    content: { type: 'string' },
                  },
                  required: ['id', 'title', 'content'],
                },
              },
            },
            required: ['title', 'abstract', 'sections'],
          },
        },
        generation_config: { thinking_level: 'medium' },
        store: false,
      });

      const jsonText = interaction.output_text?.trim() || '{}';
      const data = JSON.parse(jsonText) as {
        title?: string;
        abstract?: string;
        sections?: Array<{ id: string; title: string; content: string }>;
      };

      res.json({
        title: data.title || 'Research Report',
        date: new Date().toLocaleDateString('en-US', {
          month: 'long',
          day: 'numeric',
          year: 'numeric',
        }),
        question,
        abstract: data.abstract || '',
        sections: Array.isArray(data.sections) ? data.sections : [],
        references: sources.map((s, i) => ({
          index: i + 1,
          title: s.title,
          url: s.url,
          domain: s.domain,
        })),
      });
    } catch (error) {
      console.error('Openex /api/report error:', error);
      res.status(500).json({
        error: error instanceof Error ? error.message : 'Failed to generate structured report.',
      });
    }
  });

  // Vite dev middleware or static dist serving
  if (!isProduction) {
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: process.env.DISABLE_HMR !== 'true',
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req: Request, res: Response) => {
      const indexHtml = path.join(distPath, 'index.html');
      if (fs.existsSync(indexHtml)) {
        res.sendFile(indexHtml);
      } else {
        res.status(404).send('Openex build not found.');
      }
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Openex server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start Openex server:', err);
  process.exit(1);
});
