import React, { useState, useMemo } from 'react';
import {
  ArrowUpRight,
  Bookmark,
  Clock,
  Pin,
  Search,
  Trash2,
} from 'lucide-react';
import type { ConversationItem, LibraryBookmarkItem } from '../types';
import { DISCOVER_ARTICLES } from '../data/discover';

interface LibraryViewProps {
  conversations: ConversationItem[];
  bookmarks: LibraryBookmarkItem[];
  onOpenConversation: (convId: string) => void;
  onExplorePrompt: (prompt: string, title?: string) => void;
  onRemoveBookmark: (bookmarkId: string) => void;
  onToggleConvBookmark: (convId: string) => void;
}

export const LibraryView: React.FC<LibraryViewProps> = ({
  conversations,
  bookmarks,
  onOpenConversation,
  onExplorePrompt,
  onRemoveBookmark,
  onToggleConvBookmark,
}) => {
  const [filter, setFilter] = useState<'all' | 'conversations' | 'articles'>('all');
  const savedConvs = useMemo(() => conversations.filter((c) => c.bookmarked), [conversations]);
  const savedArticles = useMemo(() => bookmarks.filter((b) => b.kind === 'article'), [bookmarks]);

  const showConvs = filter === 'all' || filter === 'conversations';
  const showArticles = filter === 'all' || filter === 'articles';
  const isEmpty = savedConvs.length === 0 && savedArticles.length === 0;

  return (
    <div className="h-full overflow-y-auto px-4 py-8 sm:px-8 lg:px-12">
      <div className="mx-auto max-w-[960px] space-y-6 pb-12">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between border-b border-zinc-200/80 dark:border-zinc-800 pb-6">
          <div>
            <h1 className="font-display text-3xl font-bold tracking-tight text-zinc-900 dark:text-zinc-50">
              Library
            </h1>
            <p className="mt-1.5 text-sm text-zinc-500 dark:text-zinc-400">
              Your saved answers, research reports, and curated reading list.
            </p>
          </div>
          <div className="flex items-center gap-1 rounded-lg bg-zinc-100/90 dark:bg-zinc-900 p-1">
            {(['all', 'conversations', 'articles'] as const).map((tab) => (
              <button
                key={tab}
                type="button"
                onClick={() => setFilter(tab)}
                className={`rounded-md px-3 py-1.5 text-xs font-medium capitalize whitespace-nowrap transition-colors cursor-pointer ${
                  filter === tab
                    ? 'bg-white dark:bg-zinc-800 text-zinc-900 dark:text-zinc-50 shadow-sm'
                    : 'text-zinc-600 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100'
                }`}
              >
                {tab}
              </button>
            ))}
          </div>
        </div>

        {isEmpty ? (
          <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-zinc-300 dark:border-zinc-800 py-16 px-6 text-center">
            <Bookmark className="h-7 w-7 text-zinc-300 dark:text-zinc-600 mb-3" />
            <h2 className="font-display text-base font-semibold text-zinc-900 dark:text-zinc-100">
              Your Library is empty
            </h2>
            <p className="mt-1 text-sm text-zinc-500 dark:text-zinc-400 max-w-sm">
              Bookmark any answer thread or Discover briefing to build your personal reference collection.
            </p>
          </div>
        ) : (
          <div className="divide-y divide-zinc-200/70 dark:divide-zinc-800 border-t border-zinc-200/70 dark:border-zinc-800">
            {showConvs &&
              savedConvs.map((conv) => (
                <div
                  key={conv.id}
                  className="flex items-center justify-between gap-4 py-4 group"
                >
                  <button
                    type="button"
                    onClick={() => onOpenConversation(conv.id)}
                    className="min-w-0 flex-1 text-left cursor-pointer"
                  >
                    <div className="flex items-center gap-2 text-xs text-zinc-400">
                      <span className="capitalize">{conv.mode}</span>
                      <span aria-hidden="true">·</span>
                      <span className="tabular-nums">{new Date(conv.updatedAt).toLocaleDateString()}</span>
                    </div>
                    <div className="mt-1 font-display text-[15px] font-semibold text-zinc-900 dark:text-zinc-100 group-hover:text-emerald-700 dark:group-hover:text-emerald-400 truncate transition-colors">
                      {conv.title}
                    </div>
                  </button>
                  <button
                    type="button"
                    aria-label="Remove bookmark"
                    onClick={() => onToggleConvBookmark(conv.id)}
                    className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-emerald-600 hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer shrink-0"
                  >
                    <Bookmark className="h-4 w-4 fill-current" />
                  </button>
                </div>
              ))}

            {showArticles &&
              savedArticles.map((art) => {
                const source = DISCOVER_ARTICLES.find((a) => a.id === art.refId);
                return (
                  <div
                    key={art.id}
                    className="flex items-center justify-between gap-4 py-4 group"
                  >
                    <button
                      type="button"
                      onClick={() =>
                        onExplorePrompt(source?.explorePrompt || art.title, art.title)
                      }
                      className="min-w-0 flex-1 text-left cursor-pointer"
                    >
                      <div className="flex items-center gap-2 text-xs text-zinc-400">
                        <span>{art.category}</span>
                        <span aria-hidden="true">·</span>
                        <span>Discover briefing</span>
                      </div>
                      <div className="mt-1 font-display text-[15px] font-semibold text-zinc-900 dark:text-zinc-100 group-hover:text-emerald-700 dark:group-hover:text-emerald-400 truncate transition-colors">
                        {art.title}
                      </div>
                    </button>
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() =>
                          onExplorePrompt(source?.explorePrompt || art.title, art.title)
                        }
                        className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-zinc-400 hover:text-emerald-600 hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer"
                      >
                        <ArrowUpRight className="h-4 w-4" />
                      </button>
                      <button
                        type="button"
                        aria-label="Remove saved article"
                        onClick={() => onRemoveBookmark(art.id)}
                        className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-zinc-400 hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-950/40 cursor-pointer"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  </div>
                );
              })}
          </div>
        )}
      </div>
    </div>
  );
};

interface HistoryViewProps {
  conversations: ConversationItem[];
  onOpenConversation: (convId: string) => void;
  onTogglePin: (convId: string) => void;
  onDeleteConversation: (convId: string) => void;
}

export const HistoryView: React.FC<HistoryViewProps> = ({
  conversations,
  onOpenConversation,
  onTogglePin,
  onDeleteConversation,
}) => {
  const [search, setSearch] = useState('');

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const sorted = [...conversations].sort((a, b) => {
      if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
      return new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime();
    });
    if (!q) return sorted;
    return sorted.filter((c) => c.title.toLowerCase().includes(q));
  }, [conversations, search]);

  return (
    <div className="h-full overflow-y-auto px-4 py-8 sm:px-8 lg:px-12">
      <div className="mx-auto max-w-[960px] space-y-6 pb-12">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between border-b border-zinc-200/80 dark:border-zinc-800 pb-6">
          <div>
            <h1 className="font-display text-3xl font-bold tracking-tight text-zinc-900 dark:text-zinc-50">
              Search History
            </h1>
            <p className="mt-1.5 text-sm text-zinc-500 dark:text-zinc-400">
              Browse, search, pin, and revisit past explorations.
            </p>
          </div>
          <div className="relative w-full sm:w-64">
            <Search className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-zinc-400" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Filter history..."
              className="w-full rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-[#14161A] pl-9 pr-3 py-2 text-xs text-zinc-900 dark:text-zinc-100 focus:border-emerald-500 focus:outline-none"
            />
          </div>
        </div>

        {filtered.length === 0 ? (
          <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-zinc-300 dark:border-zinc-800 py-16 px-6 text-center">
            <Clock className="h-7 w-7 text-zinc-300 dark:text-zinc-600 mb-3" />
            <h2 className="font-display text-base font-semibold text-zinc-900 dark:text-zinc-100">
              No matching searches
            </h2>
            <p className="mt-1 text-sm text-zinc-500 dark:text-zinc-400">
              Start an exploration from Home to build your history.
            </p>
          </div>
        ) : (
          <div className="divide-y divide-zinc-200/70 dark:divide-zinc-800 border-t border-zinc-200/70 dark:border-zinc-800">
            {filtered.map((conv) => (
              <div
                key={conv.id}
                className="flex items-center justify-between gap-4 py-3.5 group"
              >
                <button
                  type="button"
                  onClick={() => onOpenConversation(conv.id)}
                  className="min-w-0 flex-1 text-left cursor-pointer"
                >
                  <div className="flex items-center gap-2 font-display text-[14.5px] font-semibold text-zinc-900 dark:text-zinc-100 group-hover:text-emerald-700 dark:group-hover:text-emerald-400 transition-colors">
                    {conv.pinned && <Pin className="h-3.5 w-3.5 text-emerald-600 shrink-0" />}
                    <span className="truncate">{conv.title}</span>
                  </div>
                  <div className="mt-0.5 flex items-center gap-2 text-xs text-zinc-400 tabular-nums">
                    <span className="capitalize">{conv.mode}</span>
                    <span aria-hidden="true">·</span>
                    <span>{new Date(conv.updatedAt).toLocaleString()}</span>
                  </div>
                </button>
                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    aria-label={conv.pinned ? 'Unpin' : 'Pin conversation'}
                    onClick={() => onTogglePin(conv.id)}
                    className={`inline-flex h-8 w-8 items-center justify-center rounded-lg transition-colors cursor-pointer ${
                      conv.pinned
                        ? 'text-emerald-600 bg-emerald-50 dark:bg-emerald-950/50'
                        : 'text-zinc-400 hover:bg-zinc-100 hover:text-zinc-800 dark:hover:bg-zinc-800 dark:hover:text-zinc-200'
                    }`}
                  >
                    <Pin className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    aria-label="Delete conversation"
                    onClick={() => onDeleteConversation(conv.id)}
                    className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-zinc-400 hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-950/40 dark:hover:text-red-400 cursor-pointer"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
