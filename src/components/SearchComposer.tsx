import React, { useState, useRef, useEffect } from 'react';
import {
  Paperclip,
  Mic,
  MicOff,
  ArrowUp,
  ChevronDown,
  Zap,
  Target,
  FileText,
  GraduationCap,
  PenLine,
  Code2,
  X,
  Square,
  File as FileIcon,
  Image as ImageIcon,
  Lock,
} from 'lucide-react';
import { SEARCH_MODES, AI_MODELS } from '../config/models';
import { OpenexMark } from './BrandLogo';
import type { AttachmentItem, FocusCategory, PlanTier, SearchModeId } from '../types';

const MODE_ICONS: Record<SearchModeId, React.ComponentType<{ className?: string }>> = {
  quick: Zap,
  focus: Target,
  research: FileText,
  academic: GraduationCap,
  writing: PenLine,
  coding: Code2,
};

const FOCUS_CATEGORIES: Array<{ id: FocusCategory; label: string }> = [
  { id: 'all', label: 'All Web' },
  { id: 'tech', label: 'Technology' },
  { id: 'science', label: 'Science' },
  { id: 'business', label: 'Business' },
  { id: 'news', label: 'World News' },
];

interface SearchComposerProps {
  value: string;
  onChange: (value: string) => void;
  onSubmit: (attachments: AttachmentItem[]) => void;
  onStop?: () => void;
  isStreaming?: boolean;
  mode: SearchModeId;
  onModeChange: (mode: SearchModeId) => void;
  focusCategory: FocusCategory;
  onFocusCategoryChange: (cat: FocusCategory) => void;
  model: string;
  onModelChange: (modelId: string) => void;
  plan: PlanTier;
  onUpgradePrompt: () => void;
  showModeTabs?: boolean;
  compact?: boolean;
  autoFocus?: boolean;
  placeholder?: string;
  intelligenceOnly?: boolean;
}

interface SpeechRecognitionInstance {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onresult: ((event: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

export const SearchComposer: React.FC<SearchComposerProps> = ({
  value,
  onChange,
  onSubmit,
  onStop,
  isStreaming = false,
  mode,
  onModeChange,
  focusCategory,
  onFocusCategoryChange,
  model,
  onModelChange,
  plan,
  onUpgradePrompt,
  showModeTabs = true,
  compact = false,
  autoFocus = false,
  placeholder,
  intelligenceOnly = false,
}) => {
  const [attachments, setAttachments] = useState<AttachmentItem[]>([]);
  const [modelOpen, setModelOpen] = useState(false);
  const [isListening, setIsListening] = useState(false);
  const [voiceError, setVoiceError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const dropdownRef = useRef<HTMLDivElement>(null);
  const recognitionRef = useRef<SpeechRecognitionInstance | null>(null);

  const activeMode = SEARCH_MODES.find((m) => m.id === mode) || SEARCH_MODES[0];
  const activeModel = AI_MODELS.find((m) => m.id === model) || AI_MODELS[0];
  const intelligenceActive = ['argus', 'spectra', 'dual'].includes(model);

  useEffect(() => {
    const handleOutside = (e: MouseEvent) => {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target as Node)) {
        setModelOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, []);

  useEffect(() => {
    if (!textareaRef.current) return;
    textareaRef.current.style.height = 'auto';
    const nextHeight = Math.min(textareaRef.current.scrollHeight, compact ? 140 : 180);
    textareaRef.current.style.height = `${Math.max(nextHeight, compact ? 44 : 58)}px`;
  }, [value, compact]);

  const handleFilesSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []).slice(0, 4);
    const maxMb = intelligenceActive ? 5 : plan === 'pro' ? 20 : 5;
    const maxBytes = maxMb * 1024 * 1024;
    const processed: AttachmentItem[] = [];

    for (const file of files) {
      if (file.size > maxBytes) {
        setVoiceError(`"${file.name}" exceeds your ${maxMb}MB limit.`);
        continue;
      }
      const id = `att_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
      if (intelligenceActive) {
        const dataUrl = await readAsDataUrl(file);
        const base64 = dataUrl.split(',')[1] || '';
        processed.push({ id,name:file.name,mimeType:file.type||'application/octet-stream',sizeBytes:file.size,kind:file.type.startsWith('image/')?'image':/\.pdf$/i.test(file.name)?'pdf':'binary',content:base64,localOnly:true });
        continue;
      }
      if (file.type.startsWith('image/')) {
        const dataUrl = await readAsDataUrl(file);
        const base64 = dataUrl.split(',')[1] || '';
        processed.push({
          id,
          name: file.name,
          mimeType: file.type,
          sizeBytes: file.size,
          kind: 'image',
          content: base64,
          previewUrl: dataUrl,
        });
      } else if (file.type === 'application/pdf') {
        const dataUrl = await readAsDataUrl(file);
        const base64 = dataUrl.split(',')[1] || '';
        processed.push({
          id,
          name: file.name,
          mimeType: file.type,
          sizeBytes: file.size,
          kind: 'pdf',
          content: base64,
        });
      } else {
        const text = await file.text();
        processed.push({
          id,
          name: file.name,
          mimeType: file.type || 'text/plain',
          sizeBytes: file.size,
          kind: 'text',
          content: text.slice(0, 20000),
        });
      }
    }

    if (processed.length > 0) {
      setAttachments((prev) => [...prev, ...processed].slice(0, 4));
      setVoiceError(null);
    }
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const toggleVoice = () => {
    setVoiceError(null);
    if (isListening && recognitionRef.current) {
      recognitionRef.current.stop();
      setIsListening(false);
      return;
    }

    const w = window as unknown as {
      SpeechRecognition?: new () => SpeechRecognitionInstance;
      webkitSpeechRecognition?: new () => SpeechRecognitionInstance;
    };
    const SpeechRec = w.SpeechRecognition || w.webkitSpeechRecognition;
    if (!SpeechRec) {
      setVoiceError('Voice input is not supported in this browser.');
      return;
    }

    const recognition = new SpeechRec();
    recognition.continuous = false;
    recognition.interimResults = true;
    recognition.lang = 'en-US';
    const initialText = value ? `${value.trim()} ` : '';

    recognition.onresult = (event) => {
      let transcript = '';
      for (let i = 0; i < event.results.length; i++) {
        transcript += event.results[i][0]?.transcript || '';
      }
      onChange(`${initialText}${transcript}`);
    };
    recognition.onerror = () => {
      setIsListening(false);
      setVoiceError('Microphone access denied or unavailable.');
    };
    recognition.onend = () => {
      setIsListening(false);
    };

    recognitionRef.current = recognition;
    try {
      recognition.start();
      setIsListening(true);
    } catch {
      setIsListening(false);
    }
  };

  const handleSubmit = () => {
    if (isStreaming) return;
    if (!value.trim() && attachments.length === 0) return;
    onSubmit(attachments);
    setAttachments([]);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSubmit();
    }
  };

  const canSend = value.trim().length > 0 || attachments.length > 0;

  return (
    <div className="w-full">
      {/* Attached search mode tabs along the top edge matching the minimalist reference layout */}
      {showModeTabs && intelligenceActive && (
        <div className="flex flex-wrap items-center gap-1.5 px-3 pb-2" role="group" aria-label="Intelligence modes">
          {AI_MODELS.filter(item => ['argus', 'spectra', 'dual'].includes(item.id)).map(item => (
            <button key={item.id} type="button" aria-pressed={model === item.id} onClick={() => onModelChange(item.id)}
              className={`rounded-lg px-3 py-2 text-xs font-semibold transition-colors ${model === item.id ? 'bg-emerald-50 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300' : 'text-zinc-500 hover:bg-zinc-100 dark:hover:bg-zinc-800'}`}>
              {item.label}
            </button>
          ))}
        </div>
      )}
      {showModeTabs && !intelligenceActive && (
        <div
          role="tablist"
          aria-label="Search modes"
          className="flex items-end gap-1 overflow-x-auto px-3 no-scrollbar"
        >
          {SEARCH_MODES.map((m) => {
            const Icon = MODE_ICONS[m.id];
            const active = m.id === mode;
            return (
              <button
                key={m.id}
                role="tab"
                type="button"
                aria-selected={active}
                onClick={() => onModeChange(m.id)}
                className={`relative inline-flex items-center gap-1.5 rounded-t-xl border px-3.5 py-2 text-[13px] font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                  active
                    ? 'border-zinc-200 dark:border-zinc-700 border-b-white dark:border-b-[#17191E] bg-white dark:bg-[#17191E] text-zinc-900 dark:text-zinc-50 z-10'
                    : 'border-transparent bg-zinc-100/75 dark:bg-zinc-900/50 text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100'
                }`}
              >
                <Icon className={`h-3.5 w-3.5 ${active ? 'text-emerald-600 dark:text-emerald-400' : ''}`} />
                <span>{m.shortLabel}</span>
              </button>
            );
          })}
        </div>
      )}

      {/* Main Rounded Composer Box */}
      <div
        className={`relative w-full border border-zinc-200 dark:border-zinc-700/90 bg-white dark:bg-[#17191E] shadow-[0_8px_30px_rgba(15,23,42,0.04)] dark:shadow-[0_12px_32px_rgba(0,0,0,0.28)] transition-colors focus-within:border-emerald-600/60 dark:focus-within:border-emerald-500/50 ${
          showModeTabs ? 'rounded-2xl -mt-px' : 'rounded-2xl'
        }`}
      >
        {/* Optional Focus category selector row */}
        {intelligenceActive && (
          <div className="flex items-center gap-1.5 border-b border-zinc-100 dark:border-zinc-800 px-3.5 py-2 text-xs">
            <span className="text-zinc-500 mr-1">Specialty</span>
            {[{ id: 'all' as const, label: 'General · Qwen' }, { id: 'legal' as const, label: 'Legal · SaulLM' }].map(option => (
              <button key={option.id} type="button" aria-pressed={option.id === 'legal' ? focusCategory === 'legal' : focusCategory !== 'legal'} onClick={() => onFocusCategoryChange(option.id)}
                className={`rounded-md px-2 py-1 font-medium ${(option.id === 'legal' ? focusCategory === 'legal' : focusCategory !== 'legal') ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300' : 'text-zinc-500 hover:bg-zinc-100 dark:hover:bg-zinc-800'}`}>
                {option.label}
              </button>
            ))}
          </div>
        )}
        {mode === 'focus' && !intelligenceActive && (
          <div className="flex items-center gap-1 overflow-x-auto border-b border-zinc-100 dark:border-zinc-800 px-3.5 py-2">
            {FOCUS_CATEGORIES.map((cat) => (
              <button
                key={cat.id}
                type="button"
                onClick={() => onFocusCategoryChange(cat.id)}
                className={`rounded-md px-2.5 py-1 text-xs font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                  focusCategory === cat.id
                    ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300'
                    : 'text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100'
                }`}
              >
                {cat.label}
              </button>
            ))}
          </div>
        )}

        {/* Attached files preview row */}
        {attachments.length > 0 && (
          <div className="flex flex-wrap items-center gap-2 px-4 pt-3">
            {attachments.map((att) => (
              <div
                key={att.id}
                className="inline-flex items-center gap-2 rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-800/70 px-2.5 py-1.5 text-xs text-zinc-700 dark:text-zinc-200"
              >
                {att.kind === 'image' ? (
                  <ImageIcon className="h-3.5 w-3.5 text-emerald-600 shrink-0" />
                ) : (
                  <FileIcon className="h-3.5 w-3.5 text-zinc-500 shrink-0" />
                )}
                <span className="max-w-[160px] truncate">{att.name}</span>
                <button
                  type="button"
                  aria-label={`Remove ${att.name}`}
                  onClick={() => setAttachments((prev) => prev.filter((item) => item.id !== att.id))}
                  className="text-zinc-400 hover:text-zinc-800 dark:hover:text-zinc-100 cursor-pointer"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            ))}
          </div>
        )}

        {/* Textarea */}
        <textarea
          ref={textareaRef}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={handleKeyDown}
          autoFocus={autoFocus}
          rows={compact ? 1 : 2}
          placeholder={intelligenceActive ? (model === 'argus' ? 'Describe the case or attach evidence to investigate…' : model === 'spectra' ? 'What claim or evidence should SPECTRA review?' : 'Ask both agents to assess a case…') : placeholder || activeMode.placeholder}
          aria-label="Search query"
          className={`w-full resize-none bg-transparent text-[15px] leading-relaxed text-zinc-900 placeholder:text-zinc-400 dark:text-zinc-100 dark:placeholder:text-zinc-500 focus:outline-none ${
            compact ? 'px-4 pt-3.5 pb-2' : 'px-5 pt-4 pb-3'
          }`}
        />

        {/* Inline voice/file error */}
        {voiceError && (
          <div className="px-4 pb-1 text-xs text-amber-700 dark:text-amber-400">{voiceError}</div>
        )}

        {/* Bottom action bar */}
        <div className="flex items-center justify-between gap-2 px-3 pb-3 pt-1">
          <div className="flex items-center gap-1.5">
            <input
              ref={fileInputRef}
              type="file"
              multiple
              accept={intelligenceActive ? '.txt,.md,.csv,.json,.tsv,.pdf,.docx,.xlsx,image/*,audio/*' : '.txt,.md,.csv,.json,.pdf,image/*'}
              className="hidden"
              onChange={handleFilesSelected}
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              title={intelligenceActive ? 'Archive original evidence (text and searchable PDF analyzed; other files need transcription)' : 'Attach file (Text, Markdown, CSV, PDF, or Image)'}
              aria-label="Attach file"
              className="inline-flex h-8 w-8 items-center justify-center rounded-full border border-zinc-200/80 dark:border-zinc-700 text-zinc-500 hover:bg-zinc-100 hover:text-zinc-900 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-100 transition-colors cursor-pointer"
            >
              <Paperclip className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={toggleVoice}
              title={isListening ? 'Stop voice input' : 'Voice input'}
              aria-label={isListening ? 'Stop voice input' : 'Start voice input'}
              className={`inline-flex h-8 w-8 items-center justify-center rounded-full border transition-colors cursor-pointer ${
                isListening
                  ? 'border-emerald-500 bg-emerald-50 text-emerald-700 dark:bg-emerald-950/70 dark:text-emerald-300'
                  : 'border-zinc-200/80 dark:border-zinc-700 text-zinc-500 hover:bg-zinc-100 hover:text-zinc-900 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-100'
              }`}
            >
              {isListening ? <MicOff className="h-3.5 w-3.5" /> : <Mic className="h-3.5 w-3.5" />}
            </button>

            {/* AI Model selector */}
            <div ref={dropdownRef} className="relative ml-0.5">
              <button
                type="button"
                onClick={() => setModelOpen((open) => !open)}
                className="inline-flex h-8 items-center gap-1.5 rounded-full border border-zinc-200/90 dark:border-zinc-700 bg-zinc-50/70 dark:bg-zinc-800/60 px-2.5 text-xs font-medium text-zinc-700 hover:bg-zinc-100 dark:text-zinc-200 dark:hover:bg-zinc-800 whitespace-nowrap shrink-0 transition-colors cursor-pointer"
              >
                <OpenexMark className="h-3.5 w-3.5 shrink-0" />
                <span>{activeModel.label}</span>
                <ChevronDown className="h-3 w-3 text-zinc-400" />
              </button>

              {modelOpen && (
                <div className="absolute bottom-full left-0 mb-2 w-72 max-h-[60vh] overflow-y-auto rounded-xl border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-[#1A1D23] p-1.5 shadow-xl z-50">
                  <div className="px-2.5 py-1.5 text-[11px] font-medium text-zinc-400 dark:text-zinc-500">
                    Select intelligence agent or model
                  </div>
                  {AI_MODELS.filter(item=>!intelligenceOnly||['argus','spectra','dual'].includes(item.id)).map((item) => {
                    const locked = item.tier === 'pro' && plan !== 'pro';
                    const selected = item.id === model;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => {
                          setModelOpen(false);
                          if (locked) {
                            onUpgradePrompt();
                            return;
                          }
                          onModelChange(item.id);
                        }}
                        className={`flex w-full items-start justify-between gap-2 rounded-lg px-2.5 py-2 text-left transition-colors cursor-pointer ${
                          selected
                            ? 'bg-emerald-50 dark:bg-emerald-950/40'
                            : 'hover:bg-zinc-100 dark:hover:bg-zinc-800/80'
                        }`}
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5 text-xs font-semibold text-zinc-900 dark:text-zinc-100">
                            <span>{item.label}</span>
                            {item.tier === 'pro' && (
                              <span className="text-[10px] font-medium text-emerald-700 dark:text-emerald-400">
                                Pro
                              </span>
                            )}
                          </div>
                          <div className="mt-0.5 text-[11px] leading-snug text-zinc-500 dark:text-zinc-400">
                            {item.description}
                          </div>
                        </div>
                        {locked && <Lock className="h-3.5 w-3.5 text-zinc-400 shrink-0 mt-0.5" />}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          </div>

          {/* Submit / Stop circular action button */}
          {isStreaming ? (
            <button
              type="button"
              onClick={onStop}
              aria-label="Stop generating"
              className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-zinc-900 text-white hover:bg-zinc-700 dark:bg-zinc-100 dark:text-zinc-900 dark:hover:bg-zinc-300 transition-colors cursor-pointer shrink-0"
            >
              <Square className="h-3 w-3 fill-current" />
            </button>
          ) : (
            <button
              type="button"
              onClick={handleSubmit}
              disabled={!canSend}
              aria-label="Submit search"
              className={`inline-flex h-8 w-8 items-center justify-center rounded-full transition-colors shrink-0 ${
                canSend
                  ? 'bg-emerald-600 text-white hover:bg-emerald-700 dark:bg-emerald-500 dark:text-zinc-950 dark:hover:bg-emerald-400 cursor-pointer'
                  : 'bg-zinc-200 text-zinc-400 dark:bg-zinc-800 dark:text-zinc-600 cursor-not-allowed'
              }`}
            >
              <ArrowUp className="h-4 w-4 stroke-[2.2]" />
            </button>
          )}
        </div>
      </div>
    </div>
  );
};

function readAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}
