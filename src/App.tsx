import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  Home,
  Compass,
  Layers,
  Bookmark,
  Clock,
  Settings,
  User as UserIcon,
  Plus,
  X,
  SquarePen,
  Pin,
  Share2,
  Sun,
  Moon,
  PanelLeft,
  Menu,
  ArrowUpRight,
  Zap,
  FileText,
  GraduationCap,
  ShieldCheck,
} from 'lucide-react';
import {

  onAuthStateChanged,

  ensureUserProfile,
  updateUserPreferences,
  loadUserConversations,
  loadConversationMessages,
  upsertConversation,
  deleteUserConversation,
  saveMessage,
  loadUserSpaces,
  saveUserSpace,
  deleteUserSpace,
  addSpaceDocument,
  deleteSpaceDocument,
  loadUserLibrary,
  saveLibraryBookmark,
  removeLibraryBookmark,
  logoutUser,
  generateId,
  type User,
} from './lib/database';
import { PLAN_CONFIG, SUGGESTED_QUERIES } from './config/models';
import type {
  AttachmentItem,
  ConversationItem,
  DiscoverArticle,
  FocusCategory,
  LibraryBookmarkItem,
  MessageItem,
  NavSection,
  PlanTier,
  ResearchReportData,
  SearchModeId,
  SourceItem,
  SpaceItem,
  ThemeMode,
} from './types';
import { BrandLogo, OpenexMark } from './components/BrandLogo';
import { SearchComposer } from './components/SearchComposer';
import { BangladeshView } from './components/BangladeshView';
import { AnswerView } from './components/AnswerView';
import { ReportView } from './components/ReportView';
import { DiscoverView } from './components/DiscoverView';
import { SpacesView } from './components/SpacesView';
import { LibraryView, HistoryView } from './components/LibraryHistoryView';
import { OwnerConsole } from './components/OwnerConsole';
import { SettingsView, ProfileView } from './components/SettingsProfileView';
import { AuthModal } from './components/AuthModal';
import { EcosystemLauncher, type EcosystemApp } from './components/EcosystemLauncher';
import { ErrorBoundary } from './components/ErrorBoundary';

const GUEST_STORAGE_KEY = 'openex_guest_state_v1';
const THEME_STORAGE_KEY = 'openex_theme_v1';
const USAGE_STORAGE_KEY = 'openex_daily_usage_v1';
const OLLAMA_STORAGE_KEY = 'openex_ollama_v1';
const isAgentModel = (model: string) => ['argus', 'spectra', 'dual'].includes(model);

function getGreeting(): string {
  const hour = new Date().getHours();
  if (hour < 12) return 'Good morning';
  if (hour < 18) return 'Good afternoon';
  return 'Good evening';
}

function getTodayKey(): string {
  return new Date().toISOString().slice(0, 10);
}

function loadDailyUsage(): number {
  try {
    const raw = localStorage.getItem(USAGE_STORAGE_KEY);
    if (!raw) return 0;
    const parsed = JSON.parse(raw) as { date?: string; count?: number };
    return parsed.date === getTodayKey() ? Number(parsed.count || 0) : 0;
  } catch {
    return 0;
  }
}

function incrementDailyUsage(): number {
  const next = loadDailyUsage() + 1;
  try {
    localStorage.setItem(USAGE_STORAGE_KEY, JSON.stringify({ date: getTodayKey(), count: next }));
  } catch {
    // ignore storage errors
  }
  return next;
}

const SUGGESTION_ICONS = [Zap, FileText, GraduationCap];

function OpenexApp() {
  // Navigation & shell state
  const [activeNav, setActiveNav] = useState<NavSection>('home');
  const [sidebarExpanded, setSidebarExpanded] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  // Auth state
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);

  // Preferences
  const [theme, setTheme] = useState<ThemeMode>(() => {
    try {
      const saved = localStorage.getItem(THEME_STORAGE_KEY);
      if (saved === 'light' || saved === 'dark' || saved === 'system') return saved;
    } catch {
      // ignore
    }
    return 'light';
  });
  const [plan, setPlan] = useState<PlanTier>('free');
  const [defaultMode, setDefaultMode] = useState<SearchModeId>('quick');
  const [defaultModel, setDefaultModel] = useState<string>('argus');
  const [ollamaBaseUrl, setOllamaBaseUrl] = useState<string>(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(OLLAMA_STORAGE_KEY) || '{}') as { baseUrl?: string };
      if (typeof saved.baseUrl === 'string' && saved.baseUrl.trim()) return saved.baseUrl;
    } catch {
      // ignore
    }
    return 'http://localhost:11434';
  });
  const [ollamaModel, setOllamaModel] = useState<string>(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(OLLAMA_STORAGE_KEY) || '{}') as { model?: string };
      if (typeof saved.model === 'string' && saved.model.trim()) return saved.model;
    } catch {
      // ignore
    }
    return 'sec-math-llm';
  });
  const [dailySearchCount, setDailySearchCount] = useState<number>(() => loadDailyUsage());

  // Composer state
  const [mode, setMode] = useState<SearchModeId>('quick');
  const [focusCategory, setFocusCategory] = useState<FocusCategory>('all');
  const [model, setModel] = useState<string>('argus');
  const [queryInput, setQueryInput] = useState('');
  const [activeSpaceId, setActiveSpaceId] = useState<string>('');

  // Data state
  const [conversations, setConversations] = useState<ConversationItem[]>([]);

  const [openTabIds, setOpenTabIds] = useState<string[]>([]);
  const [activeConvId, setActiveConvId] = useState<string | null>(null);
  const [spaces, setSpaces] = useState<SpaceItem[]>([]);
  const [bookmarks, setBookmarks] = useState<LibraryBookmarkItem[]>([]);

  // Streaming & Report state
  const [isStreaming, setIsStreaming] = useState(false);
  const abortRef = useRef<AbortController | null>(null);
  const retryFiles = useRef<{id:string;files:AttachmentItem[]}|null>(null);
  const [reportState, setReportState] = useState<{
    open: boolean;
    question: string;
    answerText: string;
    sources: SourceItem[];
    report: ResearchReportData | null;
    isGenerating: boolean;
  }>({
    open: false,
    question: '',
    answerText: '',
    sources: [],
    report: null,
    isGenerating: false,
  });

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    setTimeout(() => {
      setToast((prev) => (prev === msg ? null : prev));
    }, 2600);
  }, []);

  // Apply Tailwind v4 `.dark` class cleanly to <html>
  useEffect(() => {
    const root = document.documentElement;
    const apply = (isDark: boolean) => {
      if (isDark) root.classList.add('dark');
      else root.classList.remove('dark');
    };

    try {
      localStorage.setItem(THEME_STORAGE_KEY, theme);
    } catch {
      // ignore
    }

    if (theme === 'system') {
      const mq = window.matchMedia('(prefers-color-scheme: dark)');
      apply(mq.matches);
      const listener = (e: MediaQueryListEvent) => apply(e.matches);
      mq.addEventListener('change', listener);
      return () => mq.removeEventListener('change', listener);
    }
    apply(theme === 'dark');
  }, [theme]);

  // Restore guest state before auth resolves
  const loadGuestState = useCallback(() => {
    try {
      const raw = localStorage.getItem(GUEST_STORAGE_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw) as {
        conversations?: ConversationItem[];
        spaces?: SpaceItem[];
        bookmarks?: LibraryBookmarkItem[];
      };
      if (Array.isArray(parsed.conversations)) setConversations(parsed.conversations);
      if (Array.isArray(parsed.spaces)) setSpaces(parsed.spaces);
      if (Array.isArray(parsed.bookmarks)) setBookmarks(parsed.bookmarks);
    } catch {
      // ignore malformed storage
    }
  }, []);

  // Hydrate a session-scoped MySQL workspace, including guest sessions.
  useEffect(() => {
    let revision = 0;
    const unsubscribe = onAuthStateChanged(async nextUser => {
      const current = ++revision;
      abortRef.current?.abort();
      retryFiles.current=null;
      setUser(nextUser);
      setAuthReady(false);
      setConversations([]);
      setSpaces([]);
      setBookmarks([]);
      setActiveConvId(null);
      setOpenTabIds([]);
      const uid = nextUser?.uid || '';
      let navigation: { nav?: NavSection; active?: string; tabs?: string[]; space?: string } = {};
      try { navigation = JSON.parse(sessionStorage.getItem('openex-navigation:' + uid) || '{}'); } catch { /* invalid navigation */ }
      try {
        if (nextUser) {
          const prefs = await ensureUserProfile(nextUser);
          if (current !== revision) return;
          setTheme(prefs.theme);
          setDefaultMode(prefs.defaultMode);
          setMode(prefs.defaultMode);
          setDefaultModel(prefs.defaultModel);
          setModel(prefs.defaultModel);
          setPlan(prefs.plan);
        }
        const [stored, storedSpaces, storedLibrary] = await Promise.all([
          loadUserConversations(uid), loadUserSpaces(uid), loadUserLibrary(uid),
        ]);
        const hydrated = await Promise.all(stored.map(async conv => ({ ...conv, messages: await loadConversationMessages(uid, conv.id) })));
        if (current !== revision) return;
        if (!nextUser && !stored.length && !storedSpaces.length && !storedLibrary.length) {
          // Import legacy guest browser records into the new local database once.
          let legacy: { conversations?: ConversationItem[]; spaces?: SpaceItem[]; bookmarks?: LibraryBookmarkItem[] } = {};
          try { legacy = JSON.parse(localStorage.getItem(GUEST_STORAGE_KEY) || '{}'); } catch { /* malformed legacy state */ }
          for (const conv of legacy.conversations || []) {
            await upsertConversation(uid, conv);
            for (const msg of conv.messages) await saveMessage(uid, conv.id, { ...msg, isStreaming: false });
          }
          for (const space of legacy.spaces || []) {
            await saveUserSpace(uid, space);
            for (const doc of space.documents) await addSpaceDocument(uid, space.id, doc);
          }
          for (const bookmark of legacy.bookmarks || []) await saveLibraryBookmark(uid, bookmark);
          if (current === revision) {
            loadGuestState();
            localStorage.removeItem(GUEST_STORAGE_KEY);
          }
        } else {
          setConversations(hydrated);
          setSpaces(storedSpaces);
          setBookmarks(storedLibrary);
          const target = hydrated.find(c => c.id === navigation.active);
          setActiveConvId(target?.id || null);
          setOpenTabIds((navigation.tabs || []).filter(id => hydrated.some(c => c.id === id)));
          setActiveSpaceId(storedSpaces.some(s => s.id === navigation.space) ? navigation.space! : '');
          setActiveNav(navigation.nav || 'home');
          if (target) { setModel(target.model); setMode(target.mode); if (target.bdKind) setFocusCategory('legal'); }
        }
      } catch (err) {
        if (current !== revision) return;
        if (!nextUser) loadGuestState();
        showToast(err instanceof Error ? err.message : 'Local database is unavailable.');
      } finally {
        if (current === revision) setAuthReady(true);
      }
    });
    return () => { revision++; unsubscribe(); };
  }, [loadGuestState, showToast]);

  useEffect(() => {
    if (!authReady) return;
    sessionStorage.setItem('openex-navigation:' + (user?.uid || ''), JSON.stringify({nav: activeNav, active: activeConvId, tabs: openTabIds, space: activeSpaceId}));
  }, [authReady, user?.uid, activeNav, activeConvId, openTabIds, activeSpaceId]);

  const activeConversation = useMemo(
    () => conversations.find((c) => c.id === activeConvId) || null,
    [conversations, activeConvId]
  );

  const activeSpace = useMemo(
    () => spaces.find((s) => s.id === (activeConversation?.spaceId || activeSpaceId)) || null,
    [spaces, activeConversation, activeSpaceId]
  );

  const openConversation = useCallback(
    async (convId: string) => {
      setActiveConvId(convId);
      setActiveNav('home');
      setReportState((prev) => ({ ...prev, open: false }));
      setOpenTabIds((prev) => (prev.includes(convId) ? prev : [...prev.slice(-4), convId]));

      // Lazy load messages from MySQL when opening a hydrated thread
      const target = conversations.find((c) => c.id === convId);
      if (target?.localOnly && isAgentModel(target.model)) setModel(target.model);
      if (target?.bdKind) { setFocusCategory('legal'); setActiveSpaceId(''); }
      if (authReady && target && target.messages.length === 0) {
        try {
          const msgs = await loadConversationMessages(user?.uid || '', convId);
          setConversations((prev) =>
            prev.map((c) => (c.id === convId ? { ...c, messages: msgs } : c))
          );
        } catch (err) {
          console.error('Failed loading conversation messages:', err);
        }
      }
    },
    [conversations, user, authReady]
  );

  const handleNewSearch = useCallback(() => {
    setActiveConvId(null);
    setActiveNav('home');
    setQueryInput('');
    setReportState((prev) => ({ ...prev, open: false }));
  }, []);

  const handleStopStreaming = useCallback(() => {
    if (abortRef.current) {
      abortRef.current.abort();
      abortRef.current = null;
    }
    setIsStreaming(false);
  }, []);

  const handleGenerateReport = useCallback(
    async (question: string, answerText: string, sources: SourceItem[]) => {
      setReportState({
        open: true,
        question,
        answerText,
        sources,
        report: null,
        isGenerating: true,
      });

      try {
        const res = await fetch('/api/report', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            question,
            answerContext: answerText,
            sources: sources.map((s) => ({ title: s.title, url: s.url, domain: s.domain })),
          }),
        });
        if (!res.ok) {
          const errData = (await res.json().catch(() => ({}))) as { error?: string };
          throw new Error(errData.error || 'Could not generate report.');
        }
        const data = (await res.json()) as ResearchReportData;
        setReportState((prev) => ({ ...prev, report: data, isGenerating: false }));
      } catch (err) {
        setReportState((prev) => ({ ...prev, isGenerating: false }));
        showToast(err instanceof Error ? err.message : 'Report generation failed.');
      }
    },
    [showToast]
  );

  // Core real-time SSE search runner
  const runSearch = useCallback(
    async (
      rawPrompt: string,
      attachments: AttachmentItem[] = [],
      opts?: { overrideTitle?: string; overrideConvId?: string; overrideHistory?: MessageItem[]; regenerateMsgId?: string }
    ) => {
      const prompt = rawPrompt.trim();
      if (!authReady) { showToast('Wait for the local database to connect.'); return; }
      if (!prompt && attachments.length === 0) return;
      if (!isAgentModel(model) && attachments.some(a=>a.localOnly)) { showToast('Select a local intelligence agent for private evidence.'); return; }

      const limit = PLAN_CONFIG[plan].dailySearchLimit;
      if (dailySearchCount >= limit) {
        showToast(`Daily limit reached (${limit} searches on ${PLAN_CONFIG[plan].name}).`);
        setActiveNav('profile');
        return;
      }

      if (abortRef.current) abortRef.current.abort();
      const controller = new AbortController();
      abortRef.current = controller;

      const localOnly = isAgentModel(model);
      const selectedConversation = conversations.find(c => c.id === (opts?.overrideConvId || activeConvId));
      const existingConv = selectedConversation && Boolean(selectedConversation.localOnly) === localOnly ? selectedConversation : undefined;
      const effectiveConvId = existingConv?.id || generateId('conv');
      const isNew = !existingConv;
      const spaceIdForConv = existingConv?.spaceId || activeSpaceId || '';
      const spaceForConv = spaces.find((s) => s.id === spaceIdForConv);

      const userMsg: MessageItem = {
        id: generateId('msg'),
        role: 'user',
        content: prompt || `Analyze attached file(s): ${attachments.map((a) => a.name).join(', ')}`,
        mode,
        model,
        sources: [],
        followUps: [],
        attachments: attachments.map((a) => ({
          id: a.id,
          name: a.name,
          mimeType: a.mimeType,
          sizeBytes: a.sizeBytes,
        })),
        feedback: 'none',
        createdAt: new Date().toISOString(),
      };

      const assistantMsgId = opts?.regenerateMsgId || generateId('msg');
      if(attachments.length) retryFiles.current={id:assistantMsgId,files:attachments};
      const assistantPlaceholder: MessageItem = {
        id: assistantMsgId,
        role: 'assistant',
        content: '',
        mode,
        model,
        sources: [],
        followUps: [],
        feedback: 'none',
        createdAt: new Date().toISOString(),
        isStreaming: true,
      };

      const priorHistory = (existingConv ? opts?.overrideHistory ?? existingConv.messages : []).filter(
        (m) => !m.isStreaming && m.content.trim().length > 0
      );

      let updatedConv: ConversationItem;
      if (opts?.regenerateMsgId && existingConv) {
        updatedConv = {
          ...existingConv,
          updatedAt: new Date().toISOString(),
          messages: existingConv.messages.map((m) =>
            m.id === opts.regenerateMsgId ? assistantPlaceholder : m
          ),
        };
      } else if (existingConv) {
        updatedConv = {
          ...existingConv,
          updatedAt: new Date().toISOString(),
          messages: [...existingConv.messages, userMsg, assistantPlaceholder],
        };
      } else {
        const title = (opts?.overrideTitle || prompt || attachments[0]?.name || 'New exploration')
          .slice(0, 72)
          .trim();
        updatedConv = {
          id: effectiveConvId,
          title,
          mode,
          model,
          localOnly,
          spaceId: spaceIdForConv,
          pinned: false,
          bookmarked: false,
          messages: [userMsg, assistantPlaceholder],
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        };
      }

      setConversations((prev) =>
        isNew ? [updatedConv, ...prev] : prev.map((c) => (c.id === effectiveConvId ? updatedConv : c))
      );
      setActiveConvId(effectiveConvId);
      setOpenTabIds((prev) =>
        prev.includes(effectiveConvId) ? prev : [...prev.slice(-4), effectiveConvId]
      );
      setActiveNav('home');
      setQueryInput('');
      setIsStreaming(true);
      setDailySearchCount(incrementDailyUsage());

      let finalAnswer = '';
      let finalSources: SourceItem[] = [];
      let finalFollowUps: string[] = [];
      let completed = false;
      let progress: MessageItem["intelligenceProgress"];
      const deadline = setTimeout(()=>controller.abort(new DOMException("Request deadline exceeded","TimeoutError")), 9*60_000);

      try {
        await upsertConversation(user?.uid || '', updatedConv);
        if (!opts?.regenerateMsgId) await saveMessage(user?.uid || '', effectiveConvId, userMsg);
        controller.signal.throwIfAborted();
        const response = await fetch('/api/search', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: controller.signal,
          body: JSON.stringify({
            query: userMsg.content,
            caseId: effectiveConvId,
            mode,
            model,
            focusCategory,
            ollamaBaseUrl,
            ollamaModel,
            history: priorHistory.filter(m => !localOnly || m.role === 'user' || m.model === model).slice(-8).map((m) => ({
              role: m.role,
              content: m.content.slice(0, 4000),
            })),
            spaceInstructions: spaceForConv?.instructions || '',
            spaceDocs:
              spaceForConv?.documents.slice(0, 4).map((d) => ({
                name: d.name,
                excerpt: d.excerpt.slice(0, 8000),
              })) || [],
            attachments: attachments.map((a) => ({
              name: a.name,
              mimeType: a.mimeType,
              kind: a.kind,
              content: a.content,
            })),
          }),
        });

        if (!response.ok || !response.body) {
          const errPayload = (await response.json().catch(() => ({}))) as { error?: string };
          throw new Error(errPayload.error || `Search request failed (${response.status}).`);
        }

        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';

        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const frames = buffer.split('\n\n');
          buffer = frames.pop() || '';

          for (const frame of frames) {
            const line = frame.trim();
            if (!line.startsWith('data:')) continue;
            const jsonStr = line.slice(5).trim();
            if (!jsonStr) continue;

            const event = JSON.parse(jsonStr) as {
              type: string;
              text?: string;
              searchQueries?: string[];
              sources?: SourceItem[];
              followUps?: string[];
              cleanText?: string;
              providerNote?: string | null;
              stage?: string;
              progress?: MessageItem["intelligenceProgress"];
              error?: string;
            };

            if(event.progress) progress=event.progress;
            if (event.type === 'meta') {
              if (event.providerNote) showToast(event.providerNote);
              setConversations((prev) =>
                prev.map((c) =>
                  c.id !== effectiveConvId
                    ? c
                    : {
                        ...c,
                        messages: c.messages.map((m) =>
                          m.id === assistantMsgId
                            ? { ...m, searchQueries: event.searchQueries || [], intelligenceStage: event.stage, intelligenceProgress: event.progress ?? m.intelligenceProgress }
                            : m
                        ),
                      }
                )
              );
            } else if (event.type === 'delta' && event.text) {
              finalAnswer += event.text;
              setConversations((prev) =>
                prev.map((c) =>
                  c.id !== effectiveConvId
                    ? c
                    : {
                        ...c,
                        messages: c.messages.map((m) =>
                          m.id === assistantMsgId ? { ...m, content: finalAnswer } : m
                        ),
                      }
                )
              );
            } else if (event.type === 'done') {
              completed = true;
              finalAnswer = event.cleanText ?? finalAnswer;
              finalSources = event.sources || [];
              finalFollowUps = event.followUps || [];
              setConversations((prev) =>
                prev.map((c) =>
                  c.id !== effectiveConvId
                    ? c
                    : {
                        ...c,
                        updatedAt: new Date().toISOString(),
                        messages: c.messages.map((m) =>
                          m.id === assistantMsgId
                            ? {
                                ...m,
                                content: finalAnswer,
                                sources: finalSources,
                                followUps: finalFollowUps,
                                intelligenceProgress: progress,
                                isStreaming: false,
                              }
                            : m
                        ),
                      }
                )
              );
            } else if (event.type === 'error') {
              throw new Error(event.error || 'Error streaming answer.');
            }
          }
        }

        controller.signal.throwIfAborted();
        if (!completed) throw new Error('The response ended before completion.');
        if(retryFiles.current?.id===assistantMsgId)retryFiles.current=null;
        if (authReady) {
          const savedAnswer: MessageItem = {
            ...assistantPlaceholder,
            intelligenceProgress: progress,
            content: finalAnswer,
            sources: finalSources,
            followUps: finalFollowUps,
            isStreaming: false,
          };
          try { await saveMessage(user?.uid || '', effectiveConvId,savedAnswer); }
          catch { showToast('Answer generated. Conversation save failed; retrying.'); void saveMessage(user?.uid || '',effectiveConvId,savedAnswer).catch(()=>showToast('The answer remains visible, but conversation save failed.')); }
        }
      } catch (err) {
        const failure = (err as Error).name === 'AbortError' ? 'Cancelled. You can retry the request.' : err instanceof Error ? err.message : 'Request failed.';
        if(authReady && (!abortRef.current || abortRef.current===controller)) void saveMessage(user?.uid || '',effectiveConvId,{...assistantPlaceholder,content:finalAnswer,isStreaming:false,error:failure,intelligenceProgress:progress}).catch(()=>{});
        if ((err as Error).name === 'AbortError') {
          setConversations((prev) =>
            prev.map((c) =>
              c.id !== effectiveConvId
                ? c
                : {
                    ...c,
                    messages: c.messages.map((m) =>
                      m.id === assistantMsgId ? { ...m, isStreaming: false, error: "Cancelled. You can retry the request." } : m
                    ),
                  }
            )
          );
        } else {
          const message = err instanceof Error ? err.message : 'Unable to reach Openex search API.';
          setConversations((prev) =>
            prev.map((c) =>
              c.id !== effectiveConvId
                ? c
                : {
                    ...c,
                    messages: c.messages.map((m) =>
                      m.id === assistantMsgId
                        ? { ...m, isStreaming: false, error: message, intelligenceProgress: progress }
                        : m
                    ),
                  }
            )
          );
        }
      } finally {
        clearTimeout(deadline);
        if(!completed && !controller.signal.aborted) controller.abort();
        if (abortRef.current === controller) { setIsStreaming(false); abortRef.current = null; }
      }
    },
    [activeConvId, activeSpaceId, conversations, dailySearchCount, focusCategory, mode, model, ollamaBaseUrl, ollamaModel, plan, showToast, spaces, user, authReady]
  );

  // Handlers
  const handleRegenerate = async (assistantMsgId: string) => {
    if (!activeConversation) return;
    if (Boolean(activeConversation.localOnly) !== isAgentModel(model)) {
      showToast('Select the original conversation type before regenerating.');
      return;
    }
    const idx = activeConversation.messages.findIndex((m) => m.id === assistantMsgId);
    if (idx <= 0) return;
    const userPromptMsg = activeConversation.messages[idx - 1];
    if (!userPromptMsg || userPromptMsg.role !== 'user') return;
    const retained=retryFiles.current?.id===assistantMsgId?retryFiles.current.files:[];
    if(activeConversation.localOnly && !retained.length && userPromptMsg.attachments?.length){
      try{
        const response=await fetch('/api/brain/'+encodeURIComponent(activeConversation.id),{signal:AbortSignal.timeout(5000)});
        if(!response.ok)throw new Error('Evidence archive unavailable');
        const brain=await response.json() as {files?:{name:string;size_bytes:number}[]};
        const missing=userPromptMsg.attachments.filter(attachment=>!brain.files?.some(file=>file.name===attachment.name&&file.size_bytes===attachment.sizeBytes));
        if(missing.length){setQueryInput(userPromptMsg.content);showToast('Reattach missing evidence files before retrying.');return;}
      }catch{showToast('Could not check the evidence archive. Try again.');return;}
    }
    runSearch(userPromptMsg.content, retained, {
      overrideConvId: activeConversation.id,
      overrideHistory: activeConversation.messages.slice(0, idx - 1),
      regenerateMsgId: assistantMsgId,
    });
  };

  const handleFeedback = (msgId: string, feedback: 'up' | 'down') => {
    if (!activeConversation) return;
    const nextConv: ConversationItem = {
      ...activeConversation,
      messages: activeConversation.messages.map((m) =>
        m.id === msgId
          ? { ...m, feedback: (m.feedback === feedback ? 'none' : feedback) as MessageItem['feedback'] }
          : m
      ),
    };
    setConversations((prev) => prev.map((c) => (c.id === activeConversation.id ? nextConv : c)));
    const updatedMsg = nextConv.messages.find((m) => m.id === msgId);
    if (authReady && updatedMsg) {
      saveMessage(user?.uid || '', activeConversation.id, updatedMsg).catch(() => {});
    }
    showToast('Feedback recorded.');
  };

  const handleTogglePin = (convId: string) => {
    const target = conversations.find((c) => c.id === convId);
    if (!target) return;
    const next = { ...target, pinned: !target.pinned, updatedAt: new Date().toISOString() };
    setConversations((prev) => prev.map((c) => (c.id === convId ? next : c)));
    if (authReady) upsertConversation(user?.uid || '', next).catch(() => {});
  };

  const handleToggleConvBookmark = (convId: string) => {
    const target = conversations.find((c) => c.id === convId);
    if (!target) return;
    const next = { ...target, bookmarked: !target.bookmarked, updatedAt: new Date().toISOString() };
    setConversations((prev) => prev.map((c) => (c.id === convId ? next : c)));
    if (authReady) upsertConversation(user?.uid || '', next).catch(() => {});
    showToast(next.bookmarked ? 'Saved to Library.' : 'Removed from Library.');
  };

  const handleDeleteConversation = (convId: string) => {
    setConversations((prev) => prev.filter((c) => c.id !== convId));
    setOpenTabIds((prev) => prev.filter((id) => id !== convId));
    if (activeConvId === convId) setActiveConvId(null);
    if (authReady) deleteUserConversation(user?.uid || '', convId).catch(() => {});
    showToast('Conversation deleted.');
  };

  const handleShare = () => {
    const url = activeConversation
      ? `${window.location.origin}/?q=${encodeURIComponent(activeConversation.title)}`
      : window.location.href;
    navigator.clipboard.writeText(url).catch(() => {});
    showToast('Share link copied to clipboard.');
  };

  const handleToggleArticleBookmark = (article: DiscoverArticle) => {
    const existing = bookmarks.find((b) => b.kind === 'article' && b.refId === article.id);
    if (existing) {
      setBookmarks((prev) => prev.filter((b) => b.id !== existing.id));
      if (authReady) removeLibraryBookmark(user?.uid || '', existing.id).catch(() => {});
      showToast('Removed from Library.');
      return;
    }
    const newItem: LibraryBookmarkItem = {
      id: generateId('bm'),
      kind: 'article',
      refId: article.id,
      title: article.title,
      summary: article.summary,
      category: article.category,
      createdAt: new Date().toISOString(),
    };
    setBookmarks((prev) => [newItem, ...prev]);
    if (authReady) saveLibraryBookmark(user?.uid || '', newItem).catch(() => {});
    showToast('Saved to Library.');
  };

  const handleRemoveBookmark = (bookmarkId: string) => {
    setBookmarks((prev) => prev.filter((b) => b.id !== bookmarkId));
    if (authReady) removeLibraryBookmark(user?.uid || '', bookmarkId).catch(() => {});
  };

  const handleCreateSpace = (name: string, description: string, instructions: string) => {
    const newSpace: SpaceItem = {
      id: generateId('space'),
      name,
      description,
      instructions,
      shared: false,
      documents: [],
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    setSpaces((prev) => [newSpace, ...prev]);
    if (authReady) saveUserSpace(user?.uid || '', newSpace).catch(() => {});
    showToast(`Created Space "${name}".`);
  };

  const handleUpdateSpace = (updated: SpaceItem) => {
    setSpaces((prev) => prev.map((s) => (s.id === updated.id ? updated : s)));
    if (authReady) saveUserSpace(user?.uid || '', updated).catch(() => {});
  };

  const handleDeleteSpace = (spaceId: string) => {
    setSpaces((prev) => prev.filter((s) => s.id !== spaceId));
    if (activeSpaceId === spaceId) setActiveSpaceId('');
    if (authReady) deleteUserSpace(user?.uid || '', spaceId).catch(() => {});
    showToast('Space deleted.');
  };

  const handleAddSpaceDoc = (
    spaceId: string,
    name: string,
    mimeType: string,
    sizeBytes: number,
    excerpt: string
  ) => {
    const newDoc = {
      id: generateId('doc'),
      name,
      mimeType,
      sizeBytes,
      excerpt,
      createdAt: new Date().toISOString(),
    };
    setSpaces((prev) =>
      prev.map((s) => (s.id === spaceId ? { ...s, documents: [...s.documents, newDoc] } : s))
    );
    if (authReady) addSpaceDocument(user?.uid || '', spaceId, newDoc).catch(() => {});
    showToast(`Added "${name}" to Space.`);
  };

  const handleDeleteSpaceDoc = (spaceId: string, docId: string) => {
    setSpaces((prev) =>
      prev.map((s) =>
        s.id === spaceId ? { ...s, documents: s.documents.filter((d) => d.id !== docId) } : s
      )
    );
    if (authReady) deleteSpaceDocument(user?.uid || '', spaceId, docId).catch(() => {});
  };

  const handleThemeChange = (nextTheme: ThemeMode) => {
    setTheme(nextTheme);
    if (user) updateUserPreferences(user?.uid || '', { theme: nextTheme }).catch(() => {});
  };

  const handleDefaultModeChange = (nextMode: SearchModeId) => {
    setDefaultMode(nextMode);
    setMode(nextMode);
    if (user) updateUserPreferences(user?.uid || '', { defaultMode: nextMode }).catch(() => {});
  };

  const handleDefaultModelChange = (nextModel: string) => {
    setDefaultModel(nextModel);
    setModel(nextModel);
    if (user) updateUserPreferences(user?.uid || '', { defaultModel: nextModel }).catch(() => {});
  };

  const handleLogout = async () => {
    await logoutUser();
    setConversations([]);
    setSpaces([]);
    setBookmarks([]);
    setOpenTabIds([]);
    setActiveConvId(null);
    setPlan('free');
    showToast('Signed out.');
  };

  const handleSelectEcosystemApp = (app: EcosystemApp) => {
    if (app.id === 'opendocs' || app.id === 'opendrive' || app.id === 'opennote') {
      setActiveNav('spaces');
      showToast(`Opening ${app.name} inside Openex Spaces.`);
      return;
    }
    if (app.id === 'evereview') {
      setMode('academic');
      setActiveConvId(null);
      setActiveNav('home');
      showToast('Switched to Academic mode for Evereview.');
      return;
    }
    if (app.id === 'openchat') {
      setMode('quick');
      setActiveConvId(null);
      setActiveNav('home');
      showToast('openChat workspace ready.');
      return;
    }
    if (app.id === 'wwb') {
      setMode('focus');
      setActiveConvId(null);
      setActiveNav('home');
      showToast('WWB web index active in Focus search.');
      return;
    }
    if (app.id === 'opensheet') {
      setMode('research');
      setActiveNav('home');
      showToast(`${app.name} preview — coming soon to your Openex suite.`);
      return;
    }
    showToast(`${app.name} — ${app.description} (coming soon).`);
  };

  const navItems: Array<{ id: NavSection; label: string; Icon: React.ComponentType<{ className?: string }> }> = [
    { id: 'home', label: 'Home', Icon: Home },
    { id: 'bangladesh', label: 'Bangladesh HQ', Icon: ShieldCheck },
    { id: 'owner', label: 'Owner console', Icon: ShieldCheck },
    { id: 'discover', label: 'Discover', Icon: Compass },
    { id: 'spaces', label: 'Spaces', Icon: Layers },
    { id: 'library', label: 'Library', Icon: Bookmark },
    { id: 'history', label: 'History', Icon: Clock },
  ];

  const firstName = user?.displayName?.split(' ')[0] || '';
  const suggestedList = SUGGESTED_QUERIES[mode] || SUGGESTED_QUERIES.quick;

  return (
    <div className="flex h-screen w-screen overflow-hidden bg-[#ECEEF0] dark:bg-[#08090B] md:p-2.5 lg:p-3 transition-colors">
      {/* Main rounded workspace frame inspired by reference layout */}
      <div className="relative flex flex-1 min-h-0 min-w-0 overflow-hidden md:rounded-[20px] border border-zinc-200/90 dark:border-zinc-800/90 bg-white dark:bg-[#0F1115] shadow-[0_6px_32px_rgba(15,23,42,0.04)]">
        {/* Mobile Sidebar Drawer */}
        <AnimatePresence>
          {mobileMenuOpen && (
            <>
              <motion.div
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                onClick={() => setMobileMenuOpen(false)}
                className="fixed inset-0 z-40 bg-black/40 md:hidden"
              />
              <motion.aside
                initial={{ x: -240 }}
                animate={{ x: 0 }}
                exit={{ x: -240 }}
                transition={{ duration: 0.2 }}
                className="fixed inset-y-0 left-0 z-50 flex w-[236px] flex-col border-r border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#111318] p-3 md:hidden"
              >
                <div className="flex items-center justify-between px-2 py-2 mb-4">
                  <BrandLogo />
                  <button
                    type="button"
                    aria-label="Close navigation"
                    onClick={() => setMobileMenuOpen(false)}
                    className="p-1.5 text-zinc-500 cursor-pointer"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
                <nav className="space-y-1 flex-1">
                  {navItems.map(({ id, label, Icon }) => {
                    const active = activeNav === id;
                    return (
                      <button
                        key={id}
                        type="button"
                        onClick={() => {
                          setActiveNav(id);
                          setMobileMenuOpen(false);
                        }}
                        className={`flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium transition-colors cursor-pointer ${
                          active
                            ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300'
                            : 'text-zinc-600 hover:bg-zinc-100 dark:text-zinc-400 dark:hover:bg-zinc-800/70'
                        }`}
                      >
                        <Icon className="h-[18px] w-[18px] shrink-0" />
                        <span>{label}</span>
                      </button>
                    );
                  })}
                </nav>
                <div className="border-t border-zinc-100 dark:border-zinc-800 pt-2 space-y-1">
                  <button
                    type="button"
                    onClick={() => {
                      setActiveNav('profile');
                      setMobileMenuOpen(false);
                    }}
                    className="flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium text-zinc-600 hover:bg-zinc-100 dark:text-zinc-400 dark:hover:bg-zinc-800/70 cursor-pointer"
                  >
                    <UserIcon className="h-[18px] w-[18px]" />
                    <span>Profile</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setActiveNav('settings');
                      setMobileMenuOpen(false);
                    }}
                    className="flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium text-zinc-600 hover:bg-zinc-100 dark:text-zinc-400 dark:hover:bg-zinc-800/70 cursor-pointer"
                  >
                    <Settings className="h-[18px] w-[18px]" />
                    <span>Settings</span>
                  </button>
                </div>
              </motion.aside>
            </>
          )}
        </AnimatePresence>

        {/* Desktop Collapsible Slim Icon Rail */}
        <aside
          className={`hidden md:flex flex-col border-r border-zinc-200/70 dark:border-zinc-800/80 bg-zinc-50/60 dark:bg-[#111318] transition-all duration-200 shrink-0 ${
            sidebarExpanded ? 'w-[220px]' : 'w-[60px]'
          }`}
        >
          <div
            className={`flex h-[52px] items-center border-b border-zinc-200/50 dark:border-zinc-800/60 ${
              sidebarExpanded ? 'justify-between px-4' : 'justify-center'
            }`}
          >
            <button
              type="button"
              onClick={handleNewSearch}
              title="Openex Home"
              className="flex items-center cursor-pointer"
            >
              <BrandLogo compact={!sidebarExpanded} />
            </button>
            {sidebarExpanded && (
              <button
                type="button"
                aria-label="Collapse sidebar"
                onClick={() => setSidebarExpanded(false)}
                className="inline-flex h-7 w-7 items-center justify-center rounded-lg text-zinc-400 hover:bg-zinc-200/70 hover:text-zinc-800 dark:hover:bg-zinc-800 dark:hover:text-zinc-200 cursor-pointer"
              >
                <PanelLeft className="h-4 w-4" />
              </button>
            )}
          </div>

          <nav className="flex flex-1 flex-col gap-1 p-2.5">
            {!sidebarExpanded && (
              <button
                type="button"
                title="Expand sidebar"
                aria-label="Expand sidebar"
                onClick={() => setSidebarExpanded(true)}
                className="mb-2 mx-auto inline-flex h-9 w-9 items-center justify-center rounded-xl text-zinc-400 hover:bg-zinc-200/70 hover:text-zinc-800 dark:hover:bg-zinc-800 dark:hover:text-zinc-100 transition-colors cursor-pointer"
              >
                <PanelLeft className="h-[17px] w-[17px]" />
              </button>
            )}

            {navItems.map(({ id, label, Icon }) => {
              const active = activeNav === id;
              return (
                <button
                  key={id}
                  type="button"
                  title={label}
                  onClick={() => setActiveNav(id)}
                  className={`flex items-center rounded-xl transition-colors cursor-pointer whitespace-nowrap ${
                    sidebarExpanded ? 'gap-3 px-3 py-2.5 text-[13.5px] font-medium' : 'mx-auto h-9 w-9 justify-center'
                  } ${
                    active
                      ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300'
                      : 'text-zinc-500 hover:bg-zinc-200/60 hover:text-zinc-900 dark:text-zinc-400 dark:hover:bg-zinc-800/70 dark:hover:text-zinc-100'
                  }`}
                >
                  <Icon className="h-[18px] w-[18px] shrink-0" />
                  {sidebarExpanded && <span>{label}</span>}
                </button>
              );
            })}
          </nav>

          {/* Bottom Account + Settings */}
          <div className="flex flex-col gap-1.5 border-t border-zinc-200/60 dark:border-zinc-800/60 p-2.5">
            <button
              type="button"
              title={user ? user.displayName || 'Profile' : 'Sign in / Profile'}
              onClick={() => setActiveNav('profile')}
              className={`flex items-center rounded-xl transition-colors cursor-pointer whitespace-nowrap ${
                sidebarExpanded ? 'gap-3 px-3 py-2 text-xs font-medium' : 'mx-auto h-9 w-9 justify-center'
              } ${
                activeNav === 'profile'
                  ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300'
                  : 'text-zinc-500 hover:bg-zinc-200/60 hover:text-zinc-900 dark:text-zinc-400 dark:hover:bg-zinc-800/70 dark:hover:text-zinc-100'
              }`}
            >
              {user?.photoURL ? (
                <img
                  src={user.photoURL}
                  alt={user.displayName || 'Profile'}
                  referrerPolicy="no-referrer"
                  className="h-6 w-6 rounded-full object-cover shrink-0 border border-zinc-200 dark:border-zinc-700"
                />
              ) : (
                <UserIcon className="h-[18px] w-[18px] shrink-0" />
              )}
              {sidebarExpanded && (
                <span className="truncate">{user ? firstName || 'Profile' : 'Profile'}</span>
              )}
            </button>

            <button
              type="button"
              title="Settings"
              onClick={() => setActiveNav('settings')}
              className={`flex items-center rounded-xl transition-colors cursor-pointer whitespace-nowrap ${
                sidebarExpanded ? 'gap-3 px-3 py-2 text-xs font-medium' : 'mx-auto h-9 w-9 justify-center'
              } ${
                activeNav === 'settings'
                  ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300'
                  : 'text-zinc-500 hover:bg-zinc-200/60 hover:text-zinc-900 dark:text-zinc-400 dark:hover:bg-zinc-800/70 dark:hover:text-zinc-100'
              }`}
            >
              <Settings className="h-[18px] w-[18px] shrink-0" />
              {sidebarExpanded && <span>Settings</span>}
            </button>
          </div>
        </aside>

        {/* Right Main Column */}
        <div className="flex flex-1 min-w-0 min-h-0 flex-col">
          {/* Minimalist Top Bar with Browser-Style Tabs matching reference image */}
          <header className="flex h-[52px] shrink-0 items-center justify-between gap-4 border-b border-zinc-200/60 dark:border-zinc-800/70 bg-white/90 dark:bg-[#0F1115]/90 backdrop-blur px-3 sm:px-4">
            {/* Left: Mobile toggle + Open conversation tab strip */}
            <div className="flex min-w-0 flex-1 items-center gap-2 overflow-x-auto no-scrollbar">
              <button
                type="button"
                aria-label="Open navigation"
                onClick={() => setMobileMenuOpen(true)}
                className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-zinc-600 hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-zinc-800 md:hidden cursor-pointer"
              >
                <Menu className="h-4 w-4" />
              </button>

              <div className="md:hidden shrink-0 mr-1">
                <BrandLogo />
              </div>

              {openTabIds.map((tabId) => {
                const tabConv = conversations.find((c) => c.id === tabId);
                if (!tabConv) return null;
                const isActive = activeNav === 'home' && activeConvId === tabId;
                return (
                  <div
                    key={tabId}
                    onClick={() => openConversation(tabId)}
                    role="button"
                    tabIndex={0}
                    onKeyDown={(e) => e.key === 'Enter' && openConversation(tabId)}
                    className={`group inline-flex h-8 max-w-[200px] items-center gap-2 rounded-full border px-3 text-xs font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                      isActive
                        ? 'border-emerald-500/40 bg-emerald-50/70 text-zinc-900 dark:bg-emerald-950/35 dark:text-zinc-100'
                        : 'border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#15181E] text-zinc-600 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100'
                    }`}
                  >
                    <OpenexMark className="h-3.5 w-3.5 shrink-0" />
                    <span className="truncate">{tabConv.title}</span>
                    <button
                      type="button"
                      aria-label={`Close ${tabConv.title}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        setOpenTabIds((prev) => prev.filter((id) => id !== tabId));
                        if (activeConvId === tabId) setActiveConvId(null);
                      }}
                      className="text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100 cursor-pointer"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </div>
                );
              })}

              <button
                type="button"
                onClick={handleNewSearch}
                title="New search"
                aria-label="New search tab"
                className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-zinc-500 hover:bg-zinc-100 hover:text-zinc-900 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-100 transition-colors cursor-pointer"
              >
                <Plus className="h-4 w-4" />
              </button>
            </div>

            {/* Right: Minimal functional toolbar actions */}
            <div className="flex items-center gap-1 shrink-0">
              {activeNav === 'home' && activeConversation && (
                <>
                  <button
                    type="button"
                    title="New search"
                    aria-label="New search"
                    onClick={handleNewSearch}
                    className="inline-flex h-8 w-8 items-center justify-center rounded-full border border-zinc-200/80 dark:border-zinc-800 text-zinc-500 hover:bg-zinc-100 hover:text-zinc-900 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-100 cursor-pointer"
                  >
                    <SquarePen className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    title={activeConversation.pinned ? 'Unpin' : 'Pin'}
                    aria-label="Pin conversation"
                    onClick={() => handleTogglePin(activeConversation.id)}
                    className={`hidden sm:inline-flex h-8 w-8 items-center justify-center rounded-full border border-zinc-200/80 dark:border-zinc-800 transition-colors cursor-pointer ${
                      activeConversation.pinned
                        ? 'text-emerald-600 border-emerald-400/50 bg-emerald-50/70 dark:bg-emerald-950/40'
                        : 'text-zinc-500 hover:bg-zinc-100 hover:text-zinc-900 dark:text-zinc-400 dark:hover:bg-zinc-800'
                    }`}
                  >
                    <Pin className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    title="Share link"
                    aria-label="Share link"
                    onClick={handleShare}
                    className="hidden sm:inline-flex h-8 w-8 items-center justify-center rounded-full border border-zinc-200/80 dark:border-zinc-800 text-zinc-500 hover:bg-zinc-100 hover:text-zinc-900 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-100 cursor-pointer"
                  >
                    <Share2 className="h-3.5 w-3.5" />
                  </button>
                </>
              )}

              <button
                type="button"
                aria-label="Toggle theme"
                title="Toggle light/dark mode"
                onClick={() => {
                  const isDark = document.documentElement.classList.contains('dark');
                  handleThemeChange(isDark ? 'light' : 'dark');
                }}
                className="inline-flex h-8 w-8 items-center justify-center rounded-full border border-zinc-200/80 dark:border-zinc-800 text-zinc-500 hover:bg-zinc-100 hover:text-zinc-900 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-100 transition-colors cursor-pointer"
              >
                <Sun className="h-3.5 w-3.5 hidden dark:block" />
                <Moon className="h-3.5 w-3.5 block dark:hidden" />
              </button>

              {!user && authReady && (
                <button
                  type="button"
                  onClick={() => setAuthModalOpen(true)}
                  className="ml-1 rounded-full bg-zinc-900 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-zinc-700 dark:bg-zinc-100 dark:text-zinc-900 dark:hover:bg-zinc-300 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  Sign in
                </button>
              )}
            </div>
          </header>

          {/* Main Content Viewport */}
          <main className="relative flex-1 min-h-0 overflow-hidden openex-dot-canvas">
            {/* Google-style 6-dot Openex Ecosystem launcher anchored right below Sign in */}
            {!reportState.open && (
              <div className="absolute right-3.5 top-3 z-30">
                <EcosystemLauncher onSelectApp={handleSelectEcosystemApp} />
              </div>
            )}
            {activeNav === 'home' && (
              <>
                {reportState.open ? (
                  <ReportView
                    question={reportState.question}
                    answerText={reportState.answerText}
                    sources={reportState.sources}
                    report={reportState.report}
                    isGenerating={reportState.isGenerating}
                    onGenerateReport={() =>
                      handleGenerateReport(
                        reportState.question,
                        reportState.answerText,
                        reportState.sources
                      )
                    }
                    onClose={() => setReportState((prev) => ({ ...prev, open: false }))}
                    onAskFollowUp={(prompt, atts) => runSearch(prompt, atts)}
                    mode={mode}
                    onModeChange={setMode}
                    focusCategory={focusCategory}
                    onFocusCategoryChange={setFocusCategory}
                    model={model}
                    onModelChange={setModel}
                    plan={plan}
                    onUpgradePrompt={() => setActiveNav('profile')}
                    isStreaming={isStreaming}
                    onStop={handleStopStreaming}
                  />
                ) : activeConversation ? (
                  <AnswerView
                    conversation={activeConversation}
                    inputValue={queryInput}
                    onInputChange={setQueryInput}
                    onSubmit={(prompt, atts) => runSearch(prompt, atts)}
                    onStop={handleStopStreaming}
                    onRegenerate={handleRegenerate}
                    onFeedback={handleFeedback}
                    onToggleBookmark={() => handleToggleConvBookmark(activeConversation.id)}
                    onShare={handleShare}
                    onDeleteConversation={() => handleDeleteConversation(activeConversation.id)}
                    onOpenReport={(q, a, s) => handleGenerateReport(q, a, s)}
                    mode={mode}
                    onModeChange={setMode}
                    focusCategory={focusCategory}
                    onFocusCategoryChange={setFocusCategory}
                    model={model}
                    onModelChange={setModel}
                    plan={plan}
                    onUpgradePrompt={() => setActiveNav('profile')}
                    isStreaming={isStreaming}
                  />
                ) : (
                  /* Homepage Empty State matching uploaded reference video */
                  <div className="flex h-full flex-col items-center justify-center overflow-y-auto px-4 py-10 sm:px-8">
                    <motion.div
                      initial={{ opacity: 0, y: 8 }}
                      animate={{ opacity: 1, y: 0 }}
                      transition={{ duration: 0.25 }}
                      className="w-full max-w-[780px] space-y-6"
                    >
                      {/* Wordmark & greeting */}
                      <div className="px-1">
                        <div className="mb-3">
                          <BrandLogo />
                        </div>
                        <h1 className="font-display text-[clamp(1.75rem,3vw,2.4rem)] font-bold leading-[1.15] tracking-[-0.025em] text-zinc-900 dark:text-zinc-50 text-balance">
                          {getGreeting()}
                          {firstName ? `, ${firstName}` : ''}.
                        </h1>
                        <p className="mt-1 font-display text-[clamp(1.25rem,2vw,1.65rem)] font-medium tracking-[-0.015em] text-zinc-500 dark:text-zinc-400">
                          Explore Beyond Answers.
                        </p>
                        {activeSpace && (
                          <div className="mt-3 inline-flex items-center gap-2 text-xs text-emerald-700 dark:text-emerald-400">
                            <Layers className="h-3.5 w-3.5" />
                            <span>Searching inside Space: {activeSpace.name}</span>
                            <button
                              type="button"
                              onClick={() => setActiveSpaceId('')}
                              className="text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200 cursor-pointer"
                            >
                              <X className="h-3 w-3" />
                            </button>
                          </div>
                        )}
                      </div>

                      {/* Large Conversational Search Composer with attached Mode Tabs */}
                      <SearchComposer
                        value={queryInput}
                        onChange={setQueryInput}
                        onSubmit={(atts) => runSearch(queryInput, atts)}
                        onStop={handleStopStreaming}
                        isStreaming={isStreaming}
                        mode={mode}
                        onModeChange={setMode}
                        focusCategory={focusCategory}
                        onFocusCategoryChange={setFocusCategory}
                        model={model}
                        onModelChange={setModel}
                        plan={plan}
                        onUpgradePrompt={() => setActiveNav('profile')}
                        showModeTabs
                        autoFocus
                      />

                      <div className="text-center text-[11.5px] text-zinc-400 dark:text-zinc-500">
                        Openex combines live web retrieval with cited synthesis. Always verify important details.
                      </div>

                      {/* 3 Contextual Suggested Query Cards */}
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5 pt-2">
                        {suggestedList.map((item, index) => {
                          const Icon = SUGGESTION_ICONS[index % SUGGESTION_ICONS.length];
                          return (
                            <button
                              key={item.title}
                              type="button"
                              onClick={() => runSearch(item.prompt)}
                              className="group flex flex-col justify-between rounded-xl border border-zinc-200/90 dark:border-zinc-800 bg-white/95 dark:bg-[#14161A]/95 p-4 text-left transition-all hover:border-emerald-500/50 dark:hover:border-emerald-500/40 hover:shadow-[0_6px_20px_rgba(5,150,105,0.06)] cursor-pointer"
                            >
                              <div>
                                <div className="flex items-center justify-between mb-2">
                                  <Icon className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
                                  <ArrowUpRight className="h-3.5 w-3.5 text-zinc-300 dark:text-zinc-600 group-hover:text-emerald-600 transition-colors" />
                                </div>
                                <div className="font-display text-[13px] font-semibold text-zinc-900 dark:text-zinc-100 leading-snug">
                                  {item.title}
                                </div>
                                <p className="mt-1.5 line-clamp-2 text-[12px] leading-relaxed text-zinc-500 dark:text-zinc-400">
                                  {item.prompt}
                                </p>
                              </div>
                            </button>
                          );
                        })}
                      </div>
                    </motion.div>
                  </div>
                )}
              </>
            )}

            {activeNav === 'discover' && (
              <DiscoverView
                onExplorePrompt={(prompt, title) => runSearch(prompt, [], { overrideTitle: title })}
                bookmarks={bookmarks}
                onToggleArticleBookmark={handleToggleArticleBookmark}
              />
            )}

            {activeNav === 'owner' && <OwnerConsole />}
            {activeNav === 'bangladesh' && (
              <BangladeshView
                onCreated={({conversation,prompt}) => {
                  setConversations(prev=>[conversation,...prev.filter(c=>c.id!==conversation.id)]);
                  setActiveConvId(conversation.id);
                  setOpenTabIds(prev=>[...prev.slice(-4),conversation.id]);
                  setActiveSpaceId('');
                  setModel(conversation.model);
                  setMode('research');
                  setFocusCategory('legal');
                  setQueryInput(prompt);
                  setReportState(prev=>({...prev,open:false}));
                  setActiveNav('home');
                }}
                onOpen={id=>openConversation(id)}
              />
            )}

            {activeNav === 'spaces' && (
              <SpacesView
                spaces={spaces}
                conversations={conversations}
                plan={plan}
                onCreateSpace={handleCreateSpace}
                onUpdateSpace={handleUpdateSpace}
                onDeleteSpace={handleDeleteSpace}
                onAddDocument={handleAddSpaceDoc}
                onDeleteDocument={handleDeleteSpaceDoc}
                onStartSearchInSpace={(id) => {
                  setActiveSpaceId(id);
                  setActiveConvId(null);
                  setActiveNav('home');
                }}
                onOpenConversation={openConversation}
                onUpgradePrompt={() => setActiveNav('profile')}
              />
            )}

            {activeNav === 'library' && (
              <LibraryView
                conversations={conversations}
                bookmarks={bookmarks}
                onOpenConversation={openConversation}
                onExplorePrompt={(prompt, title) => runSearch(prompt, [], { overrideTitle: title })}
                onRemoveBookmark={handleRemoveBookmark}
                onToggleConvBookmark={handleToggleConvBookmark}
              />
            )}

            {activeNav === 'history' && (
              <HistoryView
                conversations={conversations}
                onOpenConversation={openConversation}
                onTogglePin={handleTogglePin}
                onDeleteConversation={handleDeleteConversation}
              />
            )}

            {activeNav === 'settings' && (
              <SettingsView
                theme={theme}
                onThemeChange={handleThemeChange}
                defaultMode={defaultMode}
                onDefaultModeChange={handleDefaultModeChange}
                defaultModel={defaultModel}
                onDefaultModelChange={handleDefaultModelChange}
                ollamaBaseUrl={ollamaBaseUrl}
                onOllamaBaseUrlChange={(url) => {
                  setOllamaBaseUrl(url);
                  try {
                    localStorage.setItem(OLLAMA_STORAGE_KEY, JSON.stringify({ baseUrl: url, model: ollamaModel }));
                  } catch {
                    // ignore
                  }
                }}
                ollamaModel={ollamaModel}
                onOllamaModelChange={(nextModel) => {
                  setOllamaModel(nextModel);
                  try {
                    localStorage.setItem(OLLAMA_STORAGE_KEY, JSON.stringify({ baseUrl: ollamaBaseUrl, model: nextModel }));
                  } catch {
                    // ignore
                  }
                }}
                conversations={conversations}
                plan={plan}
                onUpgradePrompt={() => setActiveNav('profile')}
              />
            )}

            {activeNav === 'profile' && (
              <ProfileView
                user={user}
                plan={plan}
                dailySearchCount={dailySearchCount}
                onOpenAuth={() => setAuthModalOpen(true)}
                onLogout={handleLogout}
              />
            )}
          </main>
        </div>
      </div>

      {/* Auth Modal */}
      <AuthModal
        open={authModalOpen}
        onClose={() => setAuthModalOpen(false)}
        onSuccess={() => showToast('Signed in. Syncing your workspace.')}
      />

      {/* Minimal Toast Notification */}
      <AnimatePresence>
        {toast && (
          <motion.div
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 10 }}
            transition={{ duration: 0.18 }}
            className="fixed bottom-5 right-5 z-50 rounded-xl border border-zinc-200 dark:border-zinc-700 bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-900 px-4 py-2.5 text-xs font-medium shadow-lg"
          >
            {toast}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <OpenexApp />
    </ErrorBoundary>
  );
}
