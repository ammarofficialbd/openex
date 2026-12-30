import React, { useState, useRef, useEffect } from 'react';
import {
  Bookmark,
  Check,
  Copy,
  ExternalLink,
  FileText,
  Globe,
  RotateCcw,
  Share2,
  ThumbsDown,
  ThumbsUp,
  ArrowRight,
  Trash2,
} from 'lucide-react';
import type {
  AttachmentItem,
  ConversationItem,
  FocusCategory,
  PlanTier,
  SearchModeId,
} from '../types';
import { MarkdownRenderer } from './MarkdownRenderer';
import { SearchComposer } from './SearchComposer';

interface AnswerViewProps {
  conversation: ConversationItem;
  inputValue: string;
  onInputChange: (v: string) => void;
  onSubmit: (prompt: string, attachments: AttachmentItem[]) => void;
  onStop: () => void;
  onRegenerate: (assistantMsgId: string) => void;
  onFeedback: (msgId: string, feedback: 'up' | 'down') => void;
  onToggleBookmark: () => void;
  onShare: () => void;
  onDeleteConversation: () => void;
  onOpenReport: (question: string, answer: string, sources: ConversationItem['messages'][0]['sources']) => void;
  mode: SearchModeId;
  onModeChange: (mode: SearchModeId) => void;
  focusCategory: FocusCategory;
  onFocusCategoryChange: (cat: FocusCategory) => void;
  model: string;
  onModelChange: (modelId: string) => void;
  plan: PlanTier;
  onUpgradePrompt: () => void;
  isStreaming: boolean;
}

export const AnswerView: React.FC<AnswerViewProps> = ({
  conversation,
  inputValue,
  onInputChange,
  onSubmit,
  onStop,
  onRegenerate,
  onFeedback,
  onToggleBookmark,
  onShare,
  onDeleteConversation,
  onOpenReport,
  mode,
  onModeChange,
  focusCategory,
  onFocusCategoryChange,
  model,
  onModelChange,
  plan,
  onUpgradePrompt,
  isStreaming,
}) => {
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const bottomRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [conversation.messages.length, isStreaming]);

  const handleCopy = (id: string, text: string) => {
    navigator.clipboard.writeText(text).catch(() => {});
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 1800);
  };

  return (
    <div className="flex h-full min-h-0 flex-col">
      {/* Scrollable Answer Thread */}
      <div className="flex-1 overflow-y-auto px-4 py-6 sm:px-8">
        <div className="mx-auto max-w-[820px] space-y-10 pb-8">
          {conversation.messages.map((msg, idx) => {
            if (msg.role === 'user') {
              return (
                <div key={msg.id} className="flex flex-col items-end gap-2">
                  <div className="max-w-[82%] rounded-2xl border border-zinc-200 dark:border-zinc-700/80 bg-white dark:bg-[#191C22] px-4 py-2.5 text-[14.5px] leading-relaxed text-zinc-900 dark:text-zinc-100 shadow-[0_2px_10px_rgba(15,23,42,0.03)]">
                    {msg.content}
                  </div>
                  {msg.attachments && msg.attachments.length > 0 && (
                    <div className="flex flex-wrap justify-end gap-2 text-xs text-zinc-500">
                      {msg.attachments.map((att) => (
                        <span key={att.id} className="inline-flex items-center gap-1">
                          <FileText className="h-3 w-3" />
                          <span>{att.name}</span>
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              );
            }

            const prevUserMsg = conversation.messages[idx - 1];
            const questionForReport = prevUserMsg?.role === 'user' ? prevUserMsg.content : conversation.title;

            return (
              <div key={msg.id} className="space-y-4">
                {/* Quiet search query trace while streaming or grounded */}
                {msg.searchQueries && msg.searchQueries.length > 0 && msg.isStreaming && (
                  <div className="flex items-center gap-2 text-xs text-zinc-500 dark:text-zinc-400">
                    <Globe className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                    <span className="truncate">
                      Searching web · {msg.searchQueries.join(' / ')}
                    </span>
                  </div>
                )}

                {/* Error state */}
                {msg.error && (
                  <div className="rounded-xl border border-red-200 dark:border-red-900/60 bg-red-50/70 dark:bg-red-950/30 px-4 py-3 text-sm text-red-700 dark:text-red-300">
                    {msg.error}
                  </div>
                )}

                {/* Streamed answer content */}
                <div className="text-zinc-800 dark:text-zinc-200">
                  {msg.content ? (
                    <MarkdownRenderer content={msg.content} sources={msg.sources} />
                  ) : msg.isStreaming ? (
                    <div className="space-y-2.5 animate-pulse py-2">
                      <div className="h-4 w-11/12 rounded bg-zinc-200/80 dark:bg-zinc-800" />
                      <div className="h-4 w-4/5 rounded bg-zinc-200/80 dark:bg-zinc-800" />
                      <div className="h-4 w-2/3 rounded bg-zinc-100 dark:bg-zinc-800/70" />
                    </div>
                  ) : null}
                </div>

                {/* Horizontal Source Preview Cards matching reference layout */}
                {msg.sources && msg.sources.length > 0 && (
                  <div className="pt-2">
                    <div className="mb-2 text-xs font-medium text-zinc-500 dark:text-zinc-400">
                      Sources · {msg.sources.length}
                    </div>
                    <div className="flex gap-3 overflow-x-auto pb-2 snap-x">
                      {msg.sources.map((src, sIdx) => (
                        <a
                          key={src.id || src.url}
                          href={src.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="group snap-start flex min-w-[220px] max-w-[240px] flex-col justify-between rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#17191E] p-3 transition-colors hover:border-emerald-500/60 dark:hover:border-emerald-500/50 shrink-0"
                        >
                          <div className="line-clamp-2 text-[12.5px] font-medium leading-snug text-zinc-900 dark:text-zinc-100 group-hover:text-emerald-700 dark:group-hover:text-emerald-400 transition-colors">
                            <span className="mr-1.5 font-mono text-[11px] text-emerald-600 dark:text-emerald-400 tabular-nums">
                              [{sIdx + 1}]
                            </span>
                            {src.title}
                          </div>
                          <div className="mt-2.5 flex items-center gap-1.5 text-[11px] text-zinc-500 dark:text-zinc-400">
                            <ExternalLink className="h-3 w-3 shrink-0" />
                            <span className="truncate">{src.domain}</span>
                          </div>
                        </a>
                      ))}
                    </div>
                  </div>
                )}

                {/* Action Toolbar */}
                {!msg.isStreaming && msg.content && (
                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => handleCopy(msg.id, msg.content)}
                        className="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs text-zinc-500 hover:bg-zinc-100 hover:text-zinc-900 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-100 transition-colors cursor-pointer"
                      >
                        {copiedId === msg.id ? (
                          <Check className="h-3.5 w-3.5 text-emerald-600" />
                        ) : (
                          <Copy className="h-3.5 w-3.5" />
                        )}
                        <span>{copiedId === msg.id ? 'Copied' : 'Copy'}</span>
                      </button>

                      <button
                        type="button"
                        onClick={onShare}
                        className="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs text-zinc-500 hover:bg-zinc-100 hover:text-zinc-900 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-100 transition-colors cursor-pointer"
                      >
                        <Share2 className="h-3.5 w-3.5" />
                        <span>Share</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => onOpenReport(questionForReport, msg.content, msg.sources)}
                        className="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs text-zinc-500 hover:bg-zinc-100 hover:text-emerald-700 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-emerald-400 transition-colors cursor-pointer"
                      >
                        <FileText className="h-3.5 w-3.5" />
                        <span>Report view</span>
                      </button>
                    </div>

                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        aria-label="Helpful answer"
                        onClick={() => onFeedback(msg.id, 'up')}
                        className={`inline-flex h-7 w-7 items-center justify-center rounded-lg transition-colors cursor-pointer ${
                          msg.feedback === 'up'
                            ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300'
                            : 'text-zinc-400 hover:bg-zinc-100 hover:text-zinc-800 dark:hover:bg-zinc-800 dark:hover:text-zinc-200'
                        }`}
                      >
                        <ThumbsUp className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        aria-label="Not helpful"
                        onClick={() => onFeedback(msg.id, 'down')}
                        className={`inline-flex h-7 w-7 items-center justify-center rounded-lg transition-colors cursor-pointer ${
                          msg.feedback === 'down'
                            ? 'bg-zinc-200 text-zinc-900 dark:bg-zinc-700 dark:text-zinc-100'
                            : 'text-zinc-400 hover:bg-zinc-100 hover:text-zinc-800 dark:hover:bg-zinc-800 dark:hover:text-zinc-200'
                        }`}
                      >
                        <ThumbsDown className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        aria-label="Regenerate answer"
                        title="Regenerate"
                        onClick={() => onRegenerate(msg.id)}
                        className="inline-flex h-7 w-7 items-center justify-center rounded-lg text-zinc-400 hover:bg-zinc-100 hover:text-zinc-800 dark:hover:bg-zinc-800 dark:hover:text-zinc-200 transition-colors cursor-pointer"
                      >
                        <RotateCcw className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        aria-label="Bookmark conversation"
                        title={conversation.bookmarked ? 'Remove bookmark' : 'Save to Library'}
                        onClick={onToggleBookmark}
                        className={`inline-flex h-7 w-7 items-center justify-center rounded-lg transition-colors cursor-pointer ${
                          conversation.bookmarked
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : 'text-zinc-400 hover:bg-zinc-100 hover:text-zinc-800 dark:hover:bg-zinc-800 dark:hover:text-zinc-200'
                        }`}
                      >
                        <Bookmark className={`h-3.5 w-3.5 ${conversation.bookmarked ? 'fill-current' : ''}`} />
                      </button>
                      <button
                        type="button"
                        aria-label="Delete conversation"
                        title="Delete conversation"
                        onClick={onDeleteConversation}
                        className="inline-flex h-7 w-7 items-center justify-center rounded-lg text-zinc-400 hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-950/40 dark:hover:text-red-400 transition-colors cursor-pointer"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                )}

                {/* Related Follow-Up Questions */}
                {!msg.isStreaming && msg.followUps && msg.followUps.length > 0 && idx === conversation.messages.length - 1 && (
                  <div className="pt-4">
                    <div className="mb-1 text-xs font-medium text-zinc-500 dark:text-zinc-400">
                      Related questions
                    </div>
                    <div className="divide-y divide-zinc-200/70 dark:divide-zinc-800 border-t border-zinc-200/70 dark:border-zinc-800">
                      {msg.followUps.map((q) => (
                        <button
                          key={q}
                          type="button"
                          onClick={() => onSubmit(q, [])}
                          className="group flex w-full items-center justify-between gap-4 py-3 text-left text-[14px] text-zinc-700 hover:text-emerald-700 dark:text-zinc-300 dark:hover:text-emerald-400 transition-colors cursor-pointer"
                        >
                          <span>{q}</span>
                          <ArrowRight className="h-4 w-4 text-zinc-400 group-hover:text-emerald-600 dark:group-hover:text-emerald-400 group-hover:translate-x-0.5 transition-all shrink-0" />
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            );
          })}
          <div ref={bottomRef} />
        </div>
      </div>

      {/* Persistent Bottom Composer */}
      <div className="border-t border-zinc-200/60 dark:border-zinc-800/70 bg-white/80 dark:bg-[#101216]/85 backdrop-blur-md px-4 pb-4 pt-3 sm:px-8">
        <div className="mx-auto max-w-[820px]">
          <SearchComposer
            value={inputValue}
            onChange={onInputChange}
            onSubmit={(atts) => onSubmit(inputValue, atts)}
            onStop={onStop}
            isStreaming={isStreaming}
            mode={mode}
            onModeChange={onModeChange}
            focusCategory={focusCategory}
            onFocusCategoryChange={onFocusCategoryChange}
            model={model}
            onModelChange={onModelChange}
            plan={plan}
            onUpgradePrompt={onUpgradePrompt}
            showModeTabs={false}
            compact
            placeholder="Ask a follow-up question..."
          />
          <div className="mt-2 text-center text-[11px] text-zinc-400 dark:text-zinc-500">
            Openex cites live retrieved sources. Verify critical claims against primary references.
          </div>
        </div>
      </div>
    </div>
  );
};
