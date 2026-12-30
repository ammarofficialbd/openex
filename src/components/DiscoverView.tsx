import React, { useState, useMemo } from 'react';
import { ArrowUpRight, Bookmark, Compass, Search } from 'lucide-react';
import { DISCOVER_ARTICLES, DISCOVER_CATEGORIES, TRENDING_TOPICS } from '../data/discover';
import type { DiscoverArticle, LibraryBookmarkItem } from '../types';

interface DiscoverViewProps {
  onExplorePrompt: (prompt: string, title?: string) => void;
  bookmarks: LibraryBookmarkItem[];
  onToggleArticleBookmark: (article: DiscoverArticle) => void;
}

const ImageWithFallback: React.FC<{ src?: string; alt: string; className?: string }> = ({
  src,
  alt,
  className = '',
}) => {
  const [failed, setFailed] = useState(false);

  if (!src || failed) {
    return (
      <div
        className={`flex items-center justify-center bg-gradient-to-br from-zinc-100 via-emerald-50/40 to-zinc-200 dark:from-zinc-900 dark:via-emerald-950/30 dark:to-zinc-800 ${className}`}
      >
        <Compass className="h-8 w-8 text-emerald-600/50 dark:text-emerald-400/50" />
      </div>
    );
  }

  return (
    <img
      src={src}
      alt={alt}
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
      className={className}
    />
  );
};

export const DiscoverView: React.FC<DiscoverViewProps> = ({
  onExplorePrompt,
  bookmarks,
  onToggleArticleBookmark,
}) => {
  const [category, setCategory] = useState<string>('For You');

  const bookmarkedIds = useMemo(
    () => new Set(bookmarks.filter((b) => b.kind === 'article').map((b) => b.refId)),
    [bookmarks]
  );

  const filteredArticles = useMemo(() => {
    if (category === 'For You') return DISCOVER_ARTICLES;
    return DISCOVER_ARTICLES.filter((a) => a.category === category);
  }, [category]);

  const leadArticle = filteredArticles[0];
  const restArticles = filteredArticles.slice(1);

  return (
    <div className="h-full overflow-y-auto px-4 py-8 sm:px-8 lg:px-12">
      <div className="mx-auto max-w-[1040px] space-y-8 pb-12">
        {/* Header */}
        <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between border-b border-zinc-200/80 dark:border-zinc-800 pb-6">
          <div>
            <h1 className="font-display text-3xl font-bold tracking-tight text-zinc-900 dark:text-zinc-50">
              Discover
            </h1>
            <p className="mt-1.5 text-sm text-zinc-500 dark:text-zinc-400">
              Curated briefings across technology, science, global policy, and markets.
            </p>
          </div>

          {/* Interactive category filter tabs */}
          <div className="flex items-center gap-1 overflow-x-auto rounded-lg bg-zinc-100/90 dark:bg-zinc-900 p-1">
            {DISCOVER_CATEGORIES.map((cat) => {
              const active = category === cat;
              return (
                <button
                  key={cat}
                  type="button"
                  onClick={() => setCategory(cat)}
                  className={`rounded-md px-3 py-1.5 text-xs font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                    active
                      ? 'bg-white dark:bg-zinc-800 text-zinc-900 dark:text-zinc-50 shadow-sm'
                      : 'text-zinc-600 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100'
                  }`}
                >
                  {cat}
                </button>
              );
            })}
          </div>
        </div>

        {/* Lead Feature Article */}
        {leadArticle && (
          <article className="group grid grid-cols-1 lg:grid-cols-12 gap-0 overflow-hidden rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#14161A]">
            <div className="lg:col-span-7 relative min-h-[260px] lg:min-h-[340px] overflow-hidden">
              <ImageWithFallback
                src={leadArticle.image}
                alt={leadArticle.title}
                className="h-full w-full object-cover transition-transform duration-500 group-hover:scale-[1.02]"
              />
            </div>
            <div className="lg:col-span-5 flex flex-col justify-between p-6 lg:p-8">
              <div>
                <div className="flex items-center gap-2 text-xs text-zinc-500 dark:text-zinc-400">
                  <span className="font-medium text-emerald-700 dark:text-emerald-400">
                    {leadArticle.category}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span>{leadArticle.publishedAt}</span>
                  <span aria-hidden="true">·</span>
                  <span>{leadArticle.readTime}</span>
                </div>
                <h2 className="mt-3 font-display text-2xl font-bold leading-snug tracking-tight text-zinc-900 dark:text-zinc-50 text-balance">
                  {leadArticle.title}
                </h2>
                <p className="mt-3 text-sm leading-relaxed text-zinc-600 dark:text-zinc-400">
                  {leadArticle.summary}
                </p>
              </div>
              <div className="mt-6 flex items-center justify-between pt-4 border-t border-zinc-100 dark:border-zinc-800">
                <button
                  type="button"
                  onClick={() => onExplorePrompt(leadArticle.explorePrompt, leadArticle.title)}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-4 py-2 text-xs font-medium text-white hover:bg-emerald-700 transition-colors cursor-pointer"
                >
                  <span>Explore with Openex</span>
                  <ArrowUpRight className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  aria-label="Bookmark article"
                  onClick={() => onToggleArticleBookmark(leadArticle)}
                  className={`inline-flex h-8 w-8 items-center justify-center rounded-lg border transition-colors cursor-pointer ${
                    bookmarkedIds.has(leadArticle.id)
                      ? 'border-emerald-600/40 bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300'
                      : 'border-zinc-200 dark:border-zinc-700 text-zinc-500 hover:text-zinc-900 dark:hover:text-zinc-100'
                  }`}
                >
                  <Bookmark
                    className={`h-3.5 w-3.5 ${bookmarkedIds.has(leadArticle.id) ? 'fill-current' : ''}`}
                  />
                </button>
              </div>
            </div>
          </article>
        )}

        {/* Trending Topics Strip */}
        <div className="flex flex-wrap items-center gap-x-5 gap-y-2 border-y border-zinc-200/70 dark:border-zinc-800 py-3.5 text-xs">
          <span className="font-medium text-zinc-400 dark:text-zinc-500 shrink-0">Trending</span>
          {TRENDING_TOPICS.map((topic) => (
            <button
              key={topic}
              type="button"
              onClick={() =>
                onExplorePrompt(
                  `Provide a concise, up-to-date synthesis of recent developments in ${topic}.`,
                  topic
                )
              }
              className="inline-flex items-center gap-1.5 font-medium text-zinc-700 hover:text-emerald-700 dark:text-zinc-300 dark:hover:text-emerald-400 transition-colors cursor-pointer whitespace-nowrap"
            >
              <Search className="h-3 w-3 text-zinc-400" />
              <span>{topic}</span>
            </button>
          ))}
        </div>

        {/* Curated Articles Grid */}
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
          {restArticles.map((article) => {
            const saved = bookmarkedIds.has(article.id);
            return (
              <article
                key={article.id}
                className="group flex flex-col overflow-hidden rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#14161A] transition-colors hover:border-zinc-300 dark:hover:border-zinc-700"
              >
                {article.image ? (
                  <div className="aspect-[16/10] w-full overflow-hidden">
                    <ImageWithFallback
                      src={article.image}
                      alt={article.title}
                      className="h-full w-full object-cover transition-transform duration-500 group-hover:scale-[1.03]"
                    />
                  </div>
                ) : (
                  <div className="flex aspect-[16/10] w-full flex-col justify-between bg-gradient-to-br from-zinc-50 via-white to-emerald-50/50 dark:from-zinc-900 dark:via-[#14161A] dark:to-emerald-950/30 p-5 border-b border-zinc-100 dark:border-zinc-800">
                    <span className="font-display text-xs font-semibold text-emerald-700 dark:text-emerald-400">
                      {article.category}
                    </span>
                    <span className="font-display text-sm font-semibold text-zinc-800 dark:text-zinc-200">
                      {article.source}
                    </span>
                  </div>
                )}

                <div className="flex flex-1 flex-col justify-between p-5">
                  <div>
                    <div className="flex items-center gap-2 text-xs text-zinc-500 dark:text-zinc-400">
                      <span>{article.category}</span>
                      <span aria-hidden="true">·</span>
                      <span>{article.publishedAt}</span>
                    </div>
                    <h3 className="mt-2 font-display text-[16px] font-semibold leading-snug text-zinc-900 dark:text-zinc-50 group-hover:text-emerald-700 dark:group-hover:text-emerald-400 transition-colors">
                      <button
                        type="button"
                        onClick={() => onExplorePrompt(article.explorePrompt, article.title)}
                        className="text-left cursor-pointer"
                      >
                        {article.title}
                      </button>
                    </h3>
                    <p className="mt-2 line-clamp-2 text-xs leading-relaxed text-zinc-600 dark:text-zinc-400">
                      {article.summary}
                    </p>
                  </div>

                  <div className="mt-4 flex items-center justify-between pt-3 border-t border-zinc-100 dark:border-zinc-800/80">
                    <button
                      type="button"
                      onClick={() => onExplorePrompt(article.explorePrompt, article.title)}
                      className="inline-flex items-center gap-1 text-xs font-medium text-emerald-700 hover:text-emerald-800 dark:text-emerald-400 dark:hover:text-emerald-300 cursor-pointer"
                    >
                      <span>Research topic</span>
                      <ArrowUpRight className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      aria-label={saved ? 'Remove bookmark' : 'Save article'}
                      onClick={() => onToggleArticleBookmark(article)}
                      className={`inline-flex h-7 w-7 items-center justify-center rounded-md transition-colors cursor-pointer ${
                        saved
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : 'text-zinc-400 hover:text-zinc-800 dark:hover:text-zinc-100'
                      }`}
                    >
                      <Bookmark className={`h-3.5 w-3.5 ${saved ? 'fill-current' : ''}`} />
                    </button>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      </div>
    </div>
  );
};
