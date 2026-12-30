import React, { useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  Download,
  ExternalLink,
  FolderOpen,
  Maximize2,
  Minimize2,
  RefreshCw,
  X,
} from 'lucide-react';
import type { AttachmentItem, FocusCategory, PlanTier, ResearchReportData, SearchModeId, SourceItem } from '../types';
import { MarkdownRenderer } from './MarkdownRenderer';
import { SearchComposer } from './SearchComposer';

interface ReportViewProps {
  question: string;
  answerText: string;
  sources: SourceItem[];
  report: ResearchReportData | null;
  isGenerating: boolean;
  onGenerateReport: () => void;
  onClose: () => void;
  onAskFollowUp: (prompt: string, attachments: AttachmentItem[]) => void;
  mode: SearchModeId;
  onModeChange: (m: SearchModeId) => void;
  focusCategory: FocusCategory;
  onFocusCategoryChange: (c: FocusCategory) => void;
  model: string;
  onModelChange: (m: string) => void;
  plan: PlanTier;
  onUpgradePrompt: () => void;
  isStreaming: boolean;
  onStop: () => void;
}

export const ReportView: React.FC<ReportViewProps> = ({
  question,
  answerText,
  sources,
  report,
  isGenerating,
  onGenerateReport,
  onClose,
  onAskFollowUp,
  mode,
  onModeChange,
  focusCategory,
  onFocusCategoryChange,
  model,
  onModelChange,
  plan,
  onUpgradePrompt,
  isStreaming,
  onStop,
}) => {
  const [expanded, setExpanded] = useState(false);
  const [openSections, setOpenSections] = useState<Record<string, boolean>>({});
  const [discussionInput, setDiscussionInput] = useState('');

  const toggleSection = (id: string) => {
    setOpenSections((prev) => ({
      ...prev,
      [id]: prev[id] === undefined ? false : !prev[id],
    }));
  };

  const isSectionOpen = (id: string) => openSections[id] !== false;

  const handleDownloadMarkdown = () => {
    const title = report?.title || question;
    const lines: string[] = [
      `# ${title}`,
      ``,
      `*Date:* ${report?.date || new Date().toLocaleDateString()}`,
      `*Question:* ${question}`,
      ``,
    ];
    if (report) {
      lines.push(`## Abstract`, ``, report.abstract, ``);
      for (const sec of report.sections) {
        lines.push(`## ${sec.title}`, ``, sec.content, ``);
      }
      if (report.references.length > 0) {
        lines.push(`## References`, ``);
        for (const ref of report.references) {
          lines.push(`${ref.index}. [${ref.title}](${ref.url})`);
        }
      }
    } else {
      lines.push(answerText);
      if (sources.length > 0) {
        lines.push(``, `## References`, ``);
        sources.forEach((s, i) => lines.push(`${i + 1}. [${s.title}](${s.url})`));
      }
    }
    const blob = new Blob([lines.join('\n')], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `openex-report-${Date.now()}.md`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="flex h-full min-h-0 flex-col lg:flex-row gap-4 p-4">
      {/* Left pane: Formal Research Report */}
      <div
        className={`flex min-h-0 flex-col rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#14161A] overflow-hidden transition-all ${
          expanded ? 'flex-1' : 'flex-1 lg:basis-[63%]'
        }`}
      >
        <div className="flex items-center justify-between border-b border-zinc-100 dark:border-zinc-800 px-5 py-3">
          <div className="flex items-center gap-2 text-sm font-medium text-zinc-900 dark:text-zinc-100">
            <span>Research Report</span>
          </div>
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => setExpanded((v) => !v)}
              aria-label={expanded ? 'Exit full width' : 'Expand report'}
              className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-zinc-500 hover:bg-zinc-100 hover:text-zinc-900 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-100 cursor-pointer"
            >
              {expanded ? <Minimize2 className="h-4 w-4" /> : <Maximize2 className="h-4 w-4" />}
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close report view"
              className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-zinc-500 hover:bg-zinc-100 hover:text-zinc-900 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-100 cursor-pointer"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto px-6 py-7 lg:px-10">
          {isGenerating ? (
            <div className="max-w-2xl space-y-5 animate-pulse">
              <div className="h-3.5 w-32 rounded bg-zinc-200 dark:bg-zinc-800" />
              <div className="h-8 w-4/5 rounded bg-zinc-200 dark:bg-zinc-800" />
              <div className="space-y-2.5 pt-2">
                <div className="h-4 w-full rounded bg-zinc-100 dark:bg-zinc-800/80" />
                <div className="h-4 w-11/12 rounded bg-zinc-100 dark:bg-zinc-800/80" />
                <div className="h-4 w-3/4 rounded bg-zinc-100 dark:bg-zinc-800/80" />
              </div>
              <div className="h-6 w-40 rounded bg-zinc-200 dark:bg-zinc-800 pt-4" />
              <div className="space-y-2.5">
                <div className="h-4 w-full rounded bg-zinc-100 dark:bg-zinc-800/80" />
                <div className="h-4 w-5/6 rounded bg-zinc-100 dark:bg-zinc-800/80" />
              </div>
            </div>
          ) : report ? (
            <article className="max-w-2xl space-y-6">
              <div>
                <div className="text-xs text-zinc-400 dark:text-zinc-500 tabular-nums">
                  {report.date}
                </div>
                <h1 className="mt-2 font-display text-2xl font-bold tracking-tight text-zinc-900 dark:text-zinc-50 leading-snug text-balance">
                  {report.title}
                </h1>
              </div>

              {report.abstract && (
                <div className="text-[15px] leading-relaxed text-zinc-700 dark:text-zinc-300">
                  <MarkdownRenderer content={report.abstract} sources={sources} />
                </div>
              )}

              <div className="divide-y divide-zinc-100 dark:divide-zinc-800 border-t border-zinc-100 dark:border-zinc-800">
                {report.sections.map((section) => {
                  const open = isSectionOpen(section.id);
                  return (
                    <section key={section.id} className="py-4">
                      <button
                        type="button"
                        onClick={() => toggleSection(section.id)}
                        className="flex w-full items-center justify-between text-left cursor-pointer group"
                      >
                        <h2 className="font-display text-xs font-semibold tracking-wide text-emerald-700 dark:text-emerald-400">
                          {section.title}
                        </h2>
                        {open ? (
                          <ChevronDown className="h-4 w-4 text-zinc-400 group-hover:text-zinc-700 dark:group-hover:text-zinc-200" />
                        ) : (
                          <ChevronRight className="h-4 w-4 text-zinc-400 group-hover:text-zinc-700 dark:group-hover:text-zinc-200" />
                        )}
                      </button>
                      {open && (
                        <div className="mt-3 text-[14.5px] leading-relaxed text-zinc-700 dark:text-zinc-300">
                          <MarkdownRenderer content={section.content} sources={sources} />
                        </div>
                      )}
                    </section>
                  );
                })}

                {report.references.length > 0 && (
                  <section className="py-4">
                    <h2 className="font-display text-xs font-semibold tracking-wide text-emerald-700 dark:text-emerald-400 mb-3">
                      References
                    </h2>
                    <ol className="space-y-2 text-xs text-zinc-600 dark:text-zinc-400">
                      {report.references.map((ref) => (
                        <li key={ref.url} className="flex items-start gap-2">
                          <span className="font-mono text-zinc-400 tabular-nums">{ref.index}.</span>
                          <a
                            href={ref.url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="hover:text-emerald-700 dark:hover:text-emerald-400 inline-flex items-center gap-1 transition-colors"
                          >
                            <span>{ref.title}</span>
                            <ExternalLink className="h-3 w-3 shrink-0 opacity-60" />
                          </a>
                        </li>
                      ))}
                    </ol>
                  </section>
                )}
              </div>
            </article>
          ) : (
            <div className="max-w-2xl space-y-5">
              <h1 className="font-display text-xl font-bold text-zinc-900 dark:text-zinc-100">
                {question}
              </h1>
              <MarkdownRenderer content={answerText} sources={sources} />
              <button
                type="button"
                onClick={onGenerateReport}
                className="inline-flex items-center gap-2 rounded-lg bg-emerald-600 px-4 py-2 text-xs font-medium text-white hover:bg-emerald-700 transition-colors cursor-pointer"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                <span>Structure Full Report</span>
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Right pane: Report Actions + Discussion thread matching reference video */}
      {!expanded && (
        <div className="flex min-h-0 flex-col gap-4 lg:basis-[37%]">
          <div className="rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#14161A] p-4">
            <div className="text-sm font-medium text-zinc-900 dark:text-zinc-100 mb-3">Report</div>
            <div className="flex items-center justify-between gap-3">
              <button
                type="button"
                onClick={onGenerateReport}
                disabled={isGenerating}
                className="inline-flex items-center gap-2 rounded-lg border border-zinc-200 dark:border-zinc-700 px-3 py-2 text-xs font-medium text-zinc-700 hover:bg-zinc-50 dark:text-zinc-200 dark:hover:bg-zinc-800 transition-colors cursor-pointer whitespace-nowrap disabled:opacity-60"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${isGenerating ? 'animate-spin' : ''}`} />
                <span>{report ? 'Regenerate Report' : 'Generate Report'}</span>
              </button>
              <button
                type="button"
                onClick={handleDownloadMarkdown}
                className="inline-flex items-center gap-2 rounded-lg bg-emerald-600 px-4 py-2 text-xs font-medium text-white hover:bg-emerald-700 transition-colors cursor-pointer whitespace-nowrap"
              >
                <Download className="h-3.5 w-3.5" />
                <span>Download</span>
              </button>
            </div>
          </div>

          <div className="flex flex-1 min-h-[280px] flex-col rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#14161A] overflow-hidden">
            <div className="border-b border-zinc-100 dark:border-zinc-800 px-4 py-3 text-sm font-medium text-zinc-900 dark:text-zinc-100">
              Discussion
            </div>
            <div className="flex flex-1 flex-col items-center justify-center px-6 text-center">
              <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-xl bg-emerald-50 dark:bg-emerald-950/50 text-emerald-600 dark:text-emerald-400">
                <FolderOpen className="h-6 w-6" />
              </div>
              <p className="max-w-[220px] text-xs leading-relaxed text-zinc-500 dark:text-zinc-400">
                Ask anything about this report, its evidence, or the sources that drive it.
              </p>
            </div>
            <div className="p-3 border-t border-zinc-100 dark:border-zinc-800">
              <SearchComposer
                value={discussionInput}
                onChange={setDiscussionInput}
                onSubmit={(atts) => {
                  const text = discussionInput.trim();
                  if (!text && atts.length === 0) return;
                  onAskFollowUp(text, atts);
                  setDiscussionInput('');
                  onClose();
                }}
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
                placeholder="Ask anything..."
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
