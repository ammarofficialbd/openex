import express, { type Request, type Response } from 'express';
import { createHash } from 'node:crypto';
import { installOwnerRoutes, ownerAuthorized } from './intelligence/owner-admin';
import { corpusStore } from './intelligence/corpus';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import dotenv from 'dotenv';
import { GoogleGenAI } from '@google/genai';
import { z } from 'zod';
import { createServer as createViteServer } from 'vite';
import { isIntelligenceMode, runIntelligence } from './intelligence/core';
import { initializeDatabase, installDatabaseRoutes, getDatabaseSession, prepareBrainRun, finishBrainRun, saveBrainPass, getBangladeshContext, loadCheckpoint, saveCheckpoint, findArchivedEvidence, isPrivateCase } from './intelligence/database';
import { BD_JURISDICTION_POLICY, banglaNumberNotes } from './intelligence/bangladesh';
import { extractEvidenceFile } from './intelligence/evidence-files';
import { acquireInference, createTrace, evidenceExcerpt, fitPrompt, selectModel, type PassMetrics } from './intelligence/ox-core';
import { isTimeSensitiveQuery, newsToEvidenceDocuments, searchLiveNews } from './intelligence/news-engine';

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
Teach at the student's level. For simple questions, give the direct answer first, explain the idea in everyday language, and show one small worked example. Avoid unnecessary technical terms, headings, and advanced exceptions. Match the user's language. For mathematics, use $...$ for inline formulas and put display equations between $$ delimiters on separate lines. Explain unfamiliar symbols and verify calculations and claims before answering. Only include citations when real sources are available.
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
  caseId: z.string().regex(/^[a-zA-Z0-9_-]{1,120}$/).optional(),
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
        kind: z.enum(['text', 'image', 'pdf', 'binary']),
        content: z.string().max(8_000_000),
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

const OLLAMA_SYSTEM_PROMPT = `You are a patient technical tutor specializing in cybersecurity research, authorized ethical hacking, defensive analysis, and mathematics. Prioritize defensive engineering, detection, remediation, and authorized lab/CTF methodology. Refuse malware deployment, unauthorized access, and destructive payloads, and offer safe alternatives. Separate verified facts, assumptions, and open questions. Cite only provided sources or actual tool results; never invent numbered citations. Match the user's language and level. For simple student questions, give the answer first, explain it in everyday words, then show one small worked example. Avoid unnecessary headings, advanced exceptions, and jargon. Use $...$ for inline math and put display equations between $$ delimiters on separate lines. Explain unfamiliar symbols. Verify arithmetic and factual claims before answering. Keep responses concise unless more detail is requested.`;

async function streamOllamaChat(
  baseUrl: string,
  ollamaModel: string,
  messages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }>,
  onChunk: (text: string) => void,
  signal?: AbortSignal,
  defaultSystemPrompt = OLLAMA_SYSTEM_PROMPT,
  fallbackModel?: string,
  inference?: { onMetrics: (metrics: Partial<PassMetrics>) => void; context: number; output: number; keepAlive: string }
): Promise<{ reply: string; model: string }> {
  const started = Date.now();
  const timeout = AbortSignal.timeout(inference ? 180_000 : 600_000);
  const requestSignal = signal ? AbortSignal.any([signal, timeout]) : timeout;
  const request = (model: string, repeatPenalty = 1.15, temperature = 0.25) => fetch(`${baseUrl}/api/chat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    signal: requestSignal,
    body: JSON.stringify({
      model,
      messages: [
        { role: 'system', content: [defaultSystemPrompt, ...messages.filter(m => m.role === 'system').map(m => m.content)].filter(Boolean).join('\n\n') },
        ...messages.filter(m => m.role !== 'system'),
      ],
      stream: true,
      think: false,
      options: {
        temperature,
        repeat_penalty: repeatPenalty,
        repeat_last_n: 128,
        num_ctx: inference?.context ?? 4096,
        ...(inference ? { num_predict: inference.output } : {}),
      },
      ...(inference ? {keep_alive: inference.keepAlive} : {}),
    }),
  });
  let ollamaRes: Awaited<ReturnType<typeof request>>;
  try { ollamaRes=await request(ollamaModel); } catch(error) {
    if(!inference || requestSignal.aborted) throw error;
    inference.onMetrics({retrying:true});
    await new Promise(resolve=>setTimeout(resolve,350));
    requestSignal.throwIfAborted();
    ollamaRes=await request(ollamaModel);
  }
  if(inference && [502,503].includes(ollamaRes.status) && !requestSignal.aborted){
    await ollamaRes.body?.cancel();
    inference.onMetrics({retrying:true});
    await new Promise(resolve=>setTimeout(resolve,350));
    requestSignal.throwIfAborted();
    ollamaRes=await request(ollamaModel);
  }
  if (!inference && ollamaRes.status === 404 && (fallbackModel || ['sec-math-llm', 'sec-math-llm:latest'].includes(ollamaModel))) {
    await ollamaRes.body?.cancel();
    ollamaModel = fallbackModel || 'qwen3.5:4b';
    ollamaRes = await request(ollamaModel);
  }

  if (!ollamaRes.ok || !ollamaRes.body) {
    const errText = await ollamaRes.text().catch(() => '');
    throw new Error(errText || `Ollama returned HTTP ${ollamaRes.status}.`);
  }

  const reader = ollamaRes.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let full = '';
  let finished = false;
  let actualModel = ollamaModel;

  const consume = (line: string) => {
    if (!line.trim()) return;
    const json = JSON.parse(line) as { error?: string; message?: { content?: string }; done?: boolean; done_reason?: string; model?: string; load_duration?: number; prompt_eval_count?: number; eval_count?: number; eval_duration?: number };
    if (json.error) throw new Error(json.error);
    const chunk = json.message?.content;
    if(json.model) actualModel=json.model;
    if(json.done) finished=true;
    if (json.done) inference?.onMetrics({durationMs: Date.now()-started, truncated: json.done_reason==='length', loadMs: json.load_duration===undefined?undefined:json.load_duration/1e6, promptTokens: json.prompt_eval_count, outputTokens: json.eval_count, tokensPerSecond: json.eval_duration && json.eval_count ? json.eval_count/(json.eval_duration/1e9) : undefined});
    if (chunk) {
      if (!full) inference?.onMetrics({firstTokenMs: Date.now()-started});
      full += chunk;
      onChunk(chunk);
    }
  };
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop() || '';
      for (const line of lines) consume(line);
    }
    consume(buffer + decoder.decode());
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }

  if (!finished) throw new Error('Ollama stream ended before completion.');
  if (!full.trim()) throw new Error('Ollama returned an empty response.');
  return { reply: full, model: actualModel };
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
  await initializeDatabase();
  const app = express();
  app.use(express.json({ limit: '32mb' }));
  app.use('/api/auth', (req, res, next) => {
    if (!checkRateLimit(req.ip || req.socket.remoteAddress || 'unknown')) { res.status(429).json({ error: 'Too many requests. Try again shortly.' }); return; }
    next();
  });
  installDatabaseRoutes(app);
  installOwnerRoutes(app);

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
    const targetModel = parsed.data.model?.trim() || process.env.OLLAMA_MODEL || 'sec-math-llm';
    const controller = new AbortController();
    res.on('close', () => controller.abort());

    let release: (()=>void)|undefined;
    try {
      if (parsed.data.stream) {
        res.setHeader('Content-Type', 'text/event-stream');
        res.setHeader('Cache-Control', 'no-cache, no-transform');
        res.setHeader('Connection', 'keep-alive');
        res.flushHeaders?.();
        if(['localhost','127.0.0.1','[::1]'].includes(new URL(baseUrl).hostname)) release=await acquireInference(AbortSignal.any([controller.signal,AbortSignal.timeout(480000)]),position=>res.write('data: '+JSON.stringify({type:'meta',stage:'Queued for local CPU',queuePosition:position})+'\n\n'));
        const full = await streamOllamaChat(baseUrl, targetModel, parsed.data.messages, (chunk) => {
          if (!res.writableEnded) {
            res.write(`data: ${JSON.stringify({ type: 'delta', text: chunk })}\n\n`);
          }
        }, controller.signal);
        if (!res.writableEnded) {
          res.write(`data: ${JSON.stringify({ type: 'done', ...full })}\n\n`);
        }
        res.end();
        return;
      }

      if(['localhost','127.0.0.1','[::1]'].includes(new URL(baseUrl).hostname)) release=await acquireInference(AbortSignal.any([controller.signal,AbortSignal.timeout(480000)]),()=>{});
      const result = await streamOllamaChat(baseUrl, targetModel, parsed.data.messages, () => {}, controller.signal);
      res.json(result);
    } catch (err) {
      if (res.destroyed) return;
      const error = err instanceof Error ? err.message : 'Ollama connection failed';
      if (res.headersSent) {
        res.write(`data: ${JSON.stringify({ type: 'error', error })}\n\n`);
        res.end();
      } else {
        res.status(err instanceof Error && err.name === 'TimeoutError' ? 504 : 502).json({ error });
      }
    } finally { release?.(); }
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

    if (parsed.data.caseId?.startsWith('bd-') && !isIntelligenceMode(model)) {
      res.status(400).json({error:'Bangladesh case and study data require a local intelligence agent.'});
      return;
    }
    if(parsed.data.caseId&&!isIntelligenceMode(model)){
      try{const session=await getDatabaseSession(req,res);if(await isPrivateCase(session.owner,parsed.data.caseId)){res.status(400).json({error:'Private case evidence requires a local intelligence agent.'});return;}}
      catch{res.status(503).json({error:'Unable to verify case privacy.'});return;}
    }
    if (isIntelligenceMode(model)) {
      if (!['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress || '')) {
        res.status(403).json({ error: 'Intelligence agents are available from the local computer only.' });
        return;
      }
      const baseUrl = normalizeOllamaBaseUrl(process.env.OLLAMA_BASE_URL || 'http://localhost:11434');
      if (!baseUrl) {
        res.status(503).json({ error: 'Invalid local intelligence model URL.' });
        return;
      }
      if (!['localhost','127.0.0.1','[::1]'].includes(new URL(baseUrl).hostname)) {
        res.status(400).json({error:'Intelligence inference requires a local Ollama endpoint.'}); return;
      }
      const caseId = parsed.data.caseId || crypto.randomUUID();
      const controller = new AbortController();
      res.on('close', () => controller.abort());
      const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(8*60_000)]);
      let session: Awaited<ReturnType<typeof getDatabaseSession>>;
      try { session = await getDatabaseSession(req,res); }
      catch { res.status(503).json({error:'Local database unavailable.'}); return; }
      if(signal.aborted||res.destroyed)return;
      res.setHeader('Content-Type', 'text/event-stream');
      res.setHeader('Cache-Control', 'no-cache, no-transform');
      res.setHeader('X-Accel-Buffering', 'no');
      res.flushHeaders();
      const send = (event: object) => {
        if (!res.destroyed && !res.writableEnded) res.write('data: '+JSON.stringify(event)+'\n\n');
      };
      const trace = createTrace(progress=>send({type:'meta',stage:progress.stage,progress}));
      trace.update();
      const heartbeat = setInterval(()=>trace.update(),1500);
      let residencyCheck=false;
      const sampleResidency=async()=>{
        if(residencyCheck||signal.aborted)return;
        residencyCheck=true;
        try {const response=await fetch(baseUrl+'/api/ps',{signal:AbortSignal.any([signal,AbortSignal.timeout(1500)])});
          if(response.ok){const data=await response.json() as {models:{size_vram?:number}[]};trace.state.modelVramBytes=data.models.reduce((sum,m)=>sum+(m.size_vram??0),0);}
        }catch{/* Telemetry is optional. */}finally{residencyCheck=false;}
      };
      const residencyTimer=setInterval(()=>void sampleResidency(),5000);
      let release: (()=>void)|undefined;
      let brainRun: Awaited<ReturnType<typeof prepareBrainRun>>|undefined;
      try {
        release=await acquireInference(signal,queuePosition=>trace.update({stage:'Queued for local CPU',queuePosition}));
        signal.throwIfAborted();
        trace.update({stage:'Checking installed models',queuePosition:0});
        const tagsResponse=await fetch(baseUrl+'/api/tags',{signal:AbortSignal.any([signal,AbortSignal.timeout(5000)])});
        if(!tagsResponse.ok) throw new Error('Ollama model health check failed.');
        const tags=await tagsResponse.json() as {models:{name:string}[]};
        const required=model==='dual'?['argus','spectra'] as const:[model];
        for(const agent of required) {
          const selected=selectModel(agent);
          if(!tags.models.some(item=>item.name===selected||item.name===selected+':latest')) throw new Error('Required local model is missing: '+selected);
        }
        trace.update({health:'Required models installed',stage:'Extracting and retrieving evidence'});
        void sampleResidency();
        const documentStart=Date.now();
        const bdContext=await getBangladeshContext(session.owner,caseId);
        if(bdContext?.kind==='study'&&spaceDocs.length) throw new Error('Use de-identified study attachments.');
        const evidenceDocuments: Awaited<ReturnType<typeof extractEvidenceFile>>[] = spaceDocs.map(d=>({name:d.name,text:d.excerpt}));
        for(const attachment of attachments){
          trace.update({stage:'Extracting '+attachment.name});
          const archived=await findArchivedEvidence(session.owner,caseId,attachment);
          if(archived){trace.state.cacheRequests++;trace.state.cacheHits++;evidenceDocuments.push(archived);}
          else evidenceDocuments.push(await extractEvidenceFile(attachment,session.owner,signal,hit=>{trace.state.cacheRequests++;if(hit)trace.state.cacheHits++;}));
        }
        if(bdContext?.kind==='study'&&bdContext.evidence.trim()) evidenceDocuments.unshift({name:('BD study '+bdContext.objective).slice(0,160),text:'Source: '+bdContext.sourceUrl+'\nDocument date: '+bdContext.sourceDate+'\n'+bdContext.evidence});
        let liveNewsSources: { title: string; url: string; domain: string }[] = [];
        let liveNewsQueries: string[] = [];
        if (isTimeSensitiveQuery(query)) {
          trace.update({ stage: 'Retrieving live free news (RAG)' });
          const newsQuery = bdContext?.objective ? `${bdContext.objective} ${query}`.slice(0, 180) : query;
          const newsResult = await searchLiveNews({ query: newsQuery, country: bdContext ? 'BD' : undefined, timeRange: '30d', maxResults: 5, signal }).catch(() => null);
          if (newsResult && newsResult.items.length > 0) {
            evidenceDocuments.push(...newsToEvidenceDocuments(newsResult));
            liveNewsQueries = [newsQuery];
            liveNewsSources = newsResult.items.map(item => {
              let domain = item.publisher;
              try { domain = new URL(item.url).hostname.replace(/^www\./, ''); } catch { /* keep publisher */ }
              return { title: `${item.publisher}: ${item.headline}`, url: item.url, domain };
            });
          }
        }
        signal.throwIfAborted();
        brainRun=await prepareBrainRun(session.owner,caseId,model,query,evidenceDocuments,signal,trace.state.requestId,mode!=='quick',{source:bdContext?.sourceUrl,date:bdContext?.sourceDate,jurisdiction:bdContext?'Bangladesh':undefined});
        trace.update({documentMs:Date.now()-documentStart,rag:brainRun.rag,stage:'Evidence ready'});
        const documents=brainRun.documents;
        const catalog=ownerAuthorized(req)?await corpusStore().search(query,{jurisdiction:bdContext?'Bangladesh':undefined,semantic:mode!=='quick'},signal):null;
        const catalogHits=catalog?.hits.slice(0,4)||[];
        if(catalog)trace.update({corpus:{latencyMs:catalog.latencyMs,hits:catalogHits.length,semantic:catalog.semantic,cacheHit:catalog.cacheHit}});
        const catalogText=catalogHits.map((hit,i)=>'K'+(i+1)+' - '+hit.title+' (case '+hit.case_id.slice(0,8)+', '+(hit.page?'page '+hit.page:'offset '+hit.offset)+', '+hit.verification+', source review '+hit.source_status+'): '+hit.body.slice(0,250)).join('\n');
        const perDocument=Math.floor(6000/Math.max(1,documents.length));
        const evidence=documents.map((d,i)=>'E'+(i+1)+' ? '+d.name+'\n'+evidenceExcerpt(d.text,query,perDocument)).join('\n\n');
        const context=[
          ...(bdContext?.kind==='study'?[]:history.slice(-2).map(m=>({role:m.role,content:m.content.slice(0,400)}))),
          ...(bdContext?[{role:'system' as const,content:BD_JURISDICTION_POLICY}]:[]),
          {role:'user' as const,content:'Objective: '+query+'\nCase instructions: '+spaceInstructions.slice(0,500)+'\n'+(bdContext?'Category: '+bdContext.category+'\nScope: '+bdContext.scope.slice(0,500)+'\nAppeal status: '+bdContext.appealStatus+'\nReviewed related methods: '+bdContext.lessons.join('\n').slice(0,800):'')+(catalogText?'\nOwner corpus references (cross-case context, not facts of this case; cite K identifiers):\n'+catalogText:'')+'\nAuthorized evidence excerpts:\n'+(evidence||'No documents supplied.')+(bdContext?banglaNumberNotes(evidence):'')+'\nReviewed lessons: '+brainRun.lessons.join('\n').slice(0,800)}
        ];
        const runId=brainRun.id;
        const result=await runIntelligence(model,context,async(messages,onChunk,agent,phase)=>{
          signal.throwIfAborted();
          const selected=selectModel(agent);
          const statusKey=agent==='argus'?'argus':'spectra';
          const metrics:PassMetrics={agent,phase,model:selected,durationMs:0};
          trace.state.passes.push(metrics);
          trace.update({stage:phase,model:selected,[statusKey]:'Loading / generating'});
          const contextSize = Number(process.env.OPENEX_NUM_CTX || 6144);
          const output=model==='dual'?(mode==='quick'?(agent==='spectra'?320:280):(agent==='spectra'?480:420)):mode==='quick'?320:768;
          const fitted=fitPrompt(messages,contextSize,output);
          const inputHash=createHash('sha256').update(JSON.stringify({fitted,output,model})).digest('hex');
          const cached=await loadCheckpoint(session.owner,caseId,phase,inputHash,selected);
          if(cached){onChunk(cached.assessment);await saveBrainPass(runId,agent,cached.model,cached.assessment);await saveCheckpoint(runId,phase,inputHash,cached.model,cached.assessment);trace.update({[statusKey]:'Resumed checkpoint'});return {reply:cached.assessment,model:cached.model};}
          const pass=await streamOllamaChat(baseUrl,selected,fitted,text=>{
            if(trace.state.firstTokenMs===undefined) trace.update({firstTokenMs:Date.now()-trace.started});
            onChunk(text);
          },signal,'',undefined,{
            context:contextSize, output,
            keepAlive: model==='dual' && phase!=='ARGUS factual verification' ? '0s' : '30s',
            onMetrics:patch=>{Object.assign(metrics,patch);trace.update({[statusKey]:patch.retrying?'Retrying connection':'Generating'});}
          });
          metrics.model=pass.model;
          if(metrics.truncated){const notice='\n\n[Output limit reached. This assessment is incomplete; request a focused follow-up for omitted details.]';pass.reply+=notice;onChunk(notice);}
          await saveBrainPass(runId,agent,pass.model,pass.reply);
          if(!metrics.truncated)await saveCheckpoint(runId,phase,inputHash,pass.model,pass.reply);
          trace.update({[statusKey]:'Completed',health:'Model responded'});
          return pass;
        },text=>send({type:'delta',text}),stage=>trace.update({stage}),signal,bdContext?.kind==='study'?bdContext.referenceOutcome.slice(0,1800):undefined,mode==='quick',taskGraph=>trace.update({taskGraph}));
        const unknown=[...new Set((result.reply.match(/\bE\d+\b/g)||[]).filter(id=>Number(id.slice(1))<1||Number(id.slice(1))>documents.length))];
        if(unknown.length){const notice='\n\nCitation audit: unrecognized evidence references '+unknown.join(', ')+'. These claims require human review.';result.reply+=notice;send({type:'delta',text:notice});}
        if(catalogHits.length){const refs='\n\n## Owner knowledge-base references\n'+catalogHits.map((hit,i)=>'- K'+(i+1)+': '+hit.title+' | '+hit.source+' | '+hit.jurisdiction+' | '+(hit.page?'page '+hit.page:'offset '+hit.offset)+' | document '+hit.document_id+' | '+hit.verification+' / source '+hit.source_status).join('\n');result.reply+=refs;send({type:'delta',text:refs});}
        trace.update({stage:'Completed'});
        await finishBrainRun(runId,'completed',result.reply,trace.state);
        send({type:'done',cleanText:result.reply,sources:liveNewsSources,followUps:[],searchQueries:liveNewsQueries,progress:trace.state});
      } catch(err) {
        const message=signal.aborted?(controller.signal.aborted?'Cancelled by user.':'Intelligence request timed out. Retry with fewer documents.'):(err instanceof Error?err.message:'Intelligence execution failed.');
        trace.update({stage:controller.signal.aborted?'Cancelled':'Failed',health:message});
        if(brainRun) await finishBrainRun(brainRun.id,controller.signal.aborted?'cancelled':'failed',message,trace.state).catch(()=>{});
        send({type:'error',error:message,progress:trace.state});
      } finally {
        clearInterval(heartbeat);
        clearInterval(residencyTimer);
        release?.();
        res.end();
      }
      return;
    }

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

      const targetModel = ollamaModel?.trim() || process.env.OLLAMA_MODEL || 'sec-math-llm';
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

      const controller = new AbortController();
      res.on('close', () => controller.abort());
      let release: (()=>void)|undefined;
      try {
        if(['localhost','127.0.0.1','[::1]'].includes(new URL(baseUrl).hostname)) release=await acquireInference(AbortSignal.any([controller.signal,AbortSignal.timeout(480000)]),position=>sendEvent({type:'meta',stage:'Queued for local CPU',queuePosition:position}));
        const accumulated = await streamOllamaChat(baseUrl, targetModel, messages, (chunk) => {
          const markerIdx = chunk.toLowerCase().indexOf('<follow_ups>');
          if (markerIdx === -1) {
            sendEvent({ type: 'delta', text: chunk });
          }
        }, controller.signal);
        sendEvent({ type: 'meta', backendModel: accumulated.model, searchQueries: [], providerNote: `Connected via Ollama (${accumulated.model}).` });
        const { cleanText, followUps } = parseFollowUps(accumulated.reply);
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
      } finally { release?.(); }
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

  app.listen(PORT, '127.0.0.1', () => {
    console.log(`Openex server listening on http://127.0.0.1:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start Openex server:', err);
  process.exit(1);
});
