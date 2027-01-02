import React, { useState } from 'react';
import { Check, Download, Loader2, LogOut, Monitor, Moon, Server, Sun, User as UserIcon } from 'lucide-react';
import { AI_MODELS, PLAN_CONFIG, SEARCH_MODES } from '../config/models';
import type { ConversationItem, PlanTier, SearchModeId, ThemeMode } from '../types';
import type { User } from '../lib/database';

interface SettingsViewProps {
  theme: ThemeMode;
  onThemeChange: (t: ThemeMode) => void;
  defaultMode: SearchModeId;
  onDefaultModeChange: (m: SearchModeId) => void;
  defaultModel: string;
  onDefaultModelChange: (id: string) => void;
  ollamaBaseUrl: string;
  onOllamaBaseUrlChange: (url: string) => void;
  ollamaModel: string;
  onOllamaModelChange: (model: string) => void;
  conversations: ConversationItem[];
  plan: PlanTier;
  onUpgradePrompt: () => void;
}

export const SettingsView: React.FC<SettingsViewProps> = ({
  theme,
  onThemeChange,
  defaultMode,
  onDefaultModeChange,
  defaultModel,
  onDefaultModelChange,
  ollamaBaseUrl,
  onOllamaBaseUrlChange,
  ollamaModel,
  onOllamaModelChange,
  conversations,
  plan,
  onUpgradePrompt,
}) => {
  const [testingOllama, setTestingOllama] = useState(false);
  const [ollamaStatus, setOllamaStatus] = useState<{
    ok: boolean;
    message: string;
    models?: string[];
  } | null>(null);

  const handleTestOllama = async () => {
    setTestingOllama(true);
    setOllamaStatus(null);
    try {
      const res = await fetch('/api/ollama/tags', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ baseUrl: ollamaBaseUrl }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        error?: string;
        models?: string[];
        baseUrl?: string;
      };
      if (!res.ok || !data.ok) {
        setOllamaStatus({
          ok: false,
          message: data.error || 'Could not reach Ollama bridge.',
        });
      } else {
        const list = data.models || [];
        setOllamaStatus({
          ok: true,
          message:
            list.length > 0
              ? `Connected (${list.length} model${list.length === 1 ? '' : 's'} found).`
              : 'Connected, but no pulled models were returned.',
          models: list,
        });
      }
    } catch {
      setOllamaStatus({
        ok: false,
        message: 'Failed to reach Openex server proxy (/api/ollama/tags).',
      });
    } finally {
      setTestingOllama(false);
    }
  };
  const handleExport = () => {
    const blob = new Blob([JSON.stringify(conversations, null, 2)], {
      type: 'application/json',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `openex-history-${Date.now()}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="h-full overflow-y-auto px-4 py-8 sm:px-8 lg:px-12">
      <div className="mx-auto max-w-[760px] space-y-8 pb-12">
        <div className="border-b border-zinc-200/80 dark:border-zinc-800 pb-6">
          <h1 className="font-display text-3xl font-bold tracking-tight text-zinc-900 dark:text-zinc-50">
            Settings
          </h1>
          <p className="mt-1.5 text-sm text-zinc-500 dark:text-zinc-400">
            Configure appearance, default search behavior, and data export.
          </p>
        </div>

        {/* Appearance */}
        <section className="space-y-3">
          <h2 className="font-display text-sm font-semibold text-zinc-900 dark:text-zinc-100">
            Appearance
          </h2>
          <div className="grid grid-cols-3 gap-3 max-w-md">
            {(
              [
                { id: 'light', label: 'Light', Icon: Sun },
                { id: 'dark', label: 'Dark', Icon: Moon },
                { id: 'system', label: 'System', Icon: Monitor },
              ] as const
            ).map(({ id, label, Icon }) => {
              const active = theme === id;
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => onThemeChange(id)}
                  className={`flex items-center justify-center gap-2 rounded-xl border py-2.5 text-xs font-medium transition-colors cursor-pointer ${
                    active
                      ? 'border-emerald-600 bg-emerald-50 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300'
                      : 'border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#14161A] text-zinc-600 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100'
                  }`}
                >
                  <Icon className="h-3.5 w-3.5" />
                  <span>{label}</span>
                </button>
              );
            })}
          </div>
        </section>

        {/* Search defaults */}
        <section className="space-y-4 border-t border-zinc-200/70 dark:border-zinc-800 pt-6">
          <h2 className="font-display text-sm font-semibold text-zinc-900 dark:text-zinc-100">
            Search defaults
          </h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-zinc-500 dark:text-zinc-400 mb-1.5">
                Default search mode
              </label>
              <select
                value={defaultMode}
                onChange={(e) => onDefaultModeChange(e.target.value as SearchModeId)}
                className="w-full rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-[#14161A] px-3 py-2 text-sm text-zinc-900 dark:text-zinc-100 focus:border-emerald-500 focus:outline-none"
              >
                {SEARCH_MODES.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.label}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-zinc-500 dark:text-zinc-400 mb-1.5">
                Default AI model
              </label>
              <select
                value={defaultModel}
                onChange={(e) => {
                  const chosen = AI_MODELS.find((m) => m.id === e.target.value);
                  if (chosen?.tier === 'pro' && plan !== 'pro') {
                    onUpgradePrompt();
                    return;
                  }
                  onDefaultModelChange(e.target.value);
                }}
                className="w-full rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-[#14161A] px-3 py-2 text-sm text-zinc-900 dark:text-zinc-100 focus:border-emerald-500 focus:outline-none"
              >
                {AI_MODELS.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.label} {m.tier === 'pro' ? '(Pro)' : ''}
                  </option>
                ))}
              </select>
            </div>
          </div>
        </section>

        {/* Local Ollama Bridge */}
        <section className="space-y-4 border-t border-zinc-200/70 dark:border-zinc-800 pt-6">
          <div className="flex items-center gap-2">
            <Server className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
            <h2 className="font-display text-sm font-semibold text-zinc-900 dark:text-zinc-100">
              Local Ollama Bridge
            </h2>
          </div>
          <p className="text-xs leading-relaxed text-zinc-500 dark:text-zinc-400">
            Select <span className="font-medium text-zinc-700 dark:text-zinc-300">Ollama · sec-math-llm</span> in the model selector to stream replies through Openex&apos;s server-side proxy (<span className="font-mono">/api/chat</span>). Run Openex locally for <span className="font-mono">http://localhost:11434</span>, or enter an HTTPS tunnel URL when using the hosted preview.
          </p>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-zinc-500 dark:text-zinc-400 mb-1.5">
                Ollama Base URL
              </label>
              <input
                type="url"
                value={ollamaBaseUrl}
                onChange={(e) => onOllamaBaseUrlChange(e.target.value)}
                placeholder="http://localhost:11434"
                className="w-full rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-[#14161A] px-3 py-2 text-sm font-mono text-zinc-900 dark:text-zinc-100 focus:border-emerald-500 focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-zinc-500 dark:text-zinc-400 mb-1.5">
                Model name
              </label>
              <input
                type="text"
                value={ollamaModel}
                onChange={(e) => onOllamaModelChange(e.target.value)}
                placeholder="sec-math-llm"
                className="w-full rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-[#14161A] px-3 py-2 text-sm font-mono text-zinc-900 dark:text-zinc-100 focus:border-emerald-500 focus:outline-none"
              />
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              disabled={testingOllama}
              onClick={handleTestOllama}
              className="inline-flex items-center gap-2 rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-[#14161A] px-4 py-2 text-xs font-medium text-zinc-800 hover:bg-zinc-50 dark:text-zinc-200 dark:hover:bg-zinc-800 transition-colors cursor-pointer disabled:opacity-60"
            >
              {testingOllama ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
              <span>{testingOllama ? 'Testing...' : 'Test connection'}</span>
            </button>
            <button
              type="button"
              onClick={() => onDefaultModelChange('ollama-qwen')}
              className="inline-flex items-center gap-2 rounded-lg bg-emerald-600 px-4 py-2 text-xs font-medium text-white hover:bg-emerald-700 transition-colors cursor-pointer"
            >
              <span>Use Ollama as default</span>
            </button>
          </div>
          {ollamaStatus && (
            <div
              className={`rounded-xl border px-3.5 py-2.5 text-xs leading-relaxed ${
                ollamaStatus.ok
                  ? 'border-emerald-200 dark:border-emerald-900/60 bg-emerald-50/60 dark:bg-emerald-950/30 text-emerald-800 dark:text-emerald-300'
                  : 'border-amber-200 dark:border-amber-900/60 bg-amber-50/60 dark:bg-amber-950/30 text-amber-800 dark:text-amber-300'
              }`}
            >
              <div>{ollamaStatus.message}</div>
              {ollamaStatus.models && ollamaStatus.models.length > 0 && (
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {ollamaStatus.models.map((m) => (
                    <button
                      key={m}
                      type="button"
                      onClick={() => onOllamaModelChange(m)}
                      className="rounded-md border border-emerald-300/60 dark:border-emerald-800 bg-white/80 dark:bg-zinc-900/70 px-2 py-0.5 font-mono text-[11px] hover:border-emerald-500 cursor-pointer"
                    >
                      {m}
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}
        </section>

        {/* Export */}
        <section className="space-y-3 border-t border-zinc-200/70 dark:border-zinc-800 pt-6">
          <h2 className="font-display text-sm font-semibold text-zinc-900 dark:text-zinc-100">
            Data & portability
          </h2>
          <p className="text-xs text-zinc-500 dark:text-zinc-400">
            Download all local and synced conversation threads as structured JSON.
          </p>
          <button
            type="button"
            onClick={handleExport}
            className="inline-flex items-center gap-2 rounded-lg border border-zinc-200 dark:border-zinc-700 px-4 py-2 text-xs font-medium text-zinc-800 hover:bg-zinc-50 dark:text-zinc-200 dark:hover:bg-zinc-800 cursor-pointer"
          >
            <Download className="h-3.5 w-3.5" />
            <span>Export conversations ({conversations.length})</span>
          </button>
        </section>
      </div>
    </div>
  );
};

interface ProfileViewProps {
  user: User | null;
  plan: PlanTier;
  dailySearchCount: number;
  onOpenAuth: () => void;
  onLogout: () => void;
}

export const ProfileView: React.FC<ProfileViewProps> = ({
  user,
  plan,
  dailySearchCount,
  onOpenAuth,
  onLogout,
}) => {
  const [notice, setNotice] = useState<string | null>(null);
  const currentConfig = PLAN_CONFIG[plan];

  return (
    <div className="h-full overflow-y-auto px-4 py-8 sm:px-8 lg:px-12">
      <div className="mx-auto max-w-[920px] space-y-8 pb-12">
        <div className="border-b border-zinc-200/80 dark:border-zinc-800 pb-6">
          <h1 className="font-display text-3xl font-bold tracking-tight text-zinc-900 dark:text-zinc-50">
            Profile & Plans
          </h1>
          <p className="mt-1.5 text-sm text-zinc-500 dark:text-zinc-400">
            Manage your Openex account, daily usage, and subscription tier.
          </p>
        </div>

        {/* Account summary card */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#14161A] p-6">
          <div className="flex items-center gap-4">
            {user?.photoURL ? (
              <img
                src={user.photoURL}
                alt={user.displayName || 'User avatar'}
                referrerPolicy="no-referrer"
                className="h-14 w-14 rounded-full object-cover border border-zinc-200 dark:border-zinc-700"
              />
            ) : (
              <div className="flex h-14 w-14 items-center justify-center rounded-full bg-zinc-100 dark:bg-zinc-800 text-zinc-500">
                <UserIcon className="h-6 w-6" />
              </div>
            )}
            <div>
              <div className="font-display text-lg font-bold text-zinc-900 dark:text-zinc-50">
                {user ? user.displayName || 'Openex Explorer' : 'Guest Session'}
              </div>
              <div className="text-xs text-zinc-500 dark:text-zinc-400">
                {user ? user.email : 'Sign in to save history, Spaces, and Library in your local database.'}
              </div>
              <div className="mt-1.5 flex items-center gap-2 text-xs text-zinc-500 dark:text-zinc-400 tabular-nums">
                <span className="font-medium text-emerald-700 dark:text-emerald-400">
                  {currentConfig.name}
                </span>
                <span aria-hidden="true">·</span>
                <span>
                  {dailySearchCount} / {currentConfig.dailySearchLimit} searches today
                </span>
              </div>
            </div>
          </div>

          {user ? (
            <button
              type="button"
              onClick={onLogout}
              className="inline-flex items-center gap-2 rounded-lg border border-zinc-200 dark:border-zinc-700 px-4 py-2 text-xs font-medium text-zinc-700 hover:bg-zinc-50 dark:text-zinc-200 dark:hover:bg-zinc-800 cursor-pointer shrink-0"
            >
              <LogOut className="h-3.5 w-3.5" />
              <span>Sign out</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={onOpenAuth}
              className="rounded-lg bg-emerald-600 px-4 py-2 text-xs font-medium text-white hover:bg-emerald-700 cursor-pointer shrink-0"
            >
              Sign in to Openex
            </button>
          )}
        </div>

        {notice && (
          <div className="rounded-xl border border-emerald-200 dark:border-emerald-900/60 bg-emerald-50/60 dark:bg-emerald-950/30 px-4 py-3 text-xs text-emerald-800 dark:text-emerald-300">
            {notice}
          </div>
        )}

        {/* Free vs Pro Comparison */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          {(['free', 'pro'] as const).map((tier) => {
            const cfg = PLAN_CONFIG[tier];
            const isCurrent = plan === tier;
            return (
              <div
                key={tier}
                className={`flex flex-col justify-between rounded-2xl border p-6 ${
                  tier === 'pro'
                    ? 'border-emerald-600/50 bg-white dark:bg-[#14161A]'
                    : 'border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#14161A]'
                }`}
              >
                <div>
                  <div className="text-xs font-medium text-emerald-700 dark:text-emerald-400">
                    {cfg.audience}
                  </div>
                  <div className="mt-2 flex items-baseline justify-between gap-2">
                    <h2 className="font-display text-xl font-bold text-zinc-900 dark:text-zinc-50">
                      {cfg.name}
                    </h2>
                    <div className="font-display text-2xl font-bold text-zinc-900 dark:text-zinc-50 tabular-nums">
                      {cfg.priceMonthly}
                      <span className="text-xs font-normal text-zinc-500">/mo</span>
                    </div>
                  </div>
                  <ul className="mt-5 space-y-2.5 text-sm text-zinc-600 dark:text-zinc-300">
                    {cfg.features.map((feat) => (
                      <li key={feat} className="flex items-start gap-2.5">
                        <Check className="h-4 w-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
                        <span>{feat}</span>
                      </li>
                    ))}
                  </ul>
                </div>

                <div className="mt-6 pt-4 border-t border-zinc-100 dark:border-zinc-800">
                  {isCurrent ? (
                    <div className="text-center text-xs font-medium text-zinc-500 py-2">
                      Current plan
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() =>
                        setNotice(
                          'Openex Pro billing can be connected to Stripe in your deployment environment. Configurable limits are defined in src/config/models.ts.'
                        )
                      }
                      className="w-full rounded-lg bg-emerald-600 py-2.5 text-xs font-medium text-white hover:bg-emerald-700 transition-colors cursor-pointer"
                    >
                      Upgrade to {cfg.name}
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
};
