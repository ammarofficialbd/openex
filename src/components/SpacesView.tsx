import React, { useState, useRef } from 'react';
import {
  FileText,
  FolderPlus,
  Layers,
  MessageSquare,
  Plus,
  Share2,
  Trash2,
  Upload,
  Check,
  ArrowRight,
} from 'lucide-react';
import type { ConversationItem, PlanTier, SpaceItem } from '../types';

interface SpacesViewProps {
  spaces: SpaceItem[];
  conversations: ConversationItem[];
  plan: PlanTier;
  onCreateSpace: (name: string, description: string, instructions: string) => void;
  onUpdateSpace: (space: SpaceItem) => void;
  onDeleteSpace: (spaceId: string) => void;
  onAddDocument: (spaceId: string, name: string, mimeType: string, sizeBytes: number, excerpt: string) => void;
  onDeleteDocument: (spaceId: string, docId: string) => void;
  onStartSearchInSpace: (spaceId: string) => void;
  onOpenConversation: (convId: string) => void;
  onUpgradePrompt: () => void;
}

export const SpacesView: React.FC<SpacesViewProps> = ({
  spaces,
  conversations,
  plan,
  onCreateSpace,
  onUpdateSpace,
  onDeleteSpace,
  onAddDocument,
  onDeleteDocument,
  onStartSearchInSpace,
  onOpenConversation,
  onUpgradePrompt,
}) => {
  const [selectedId, setSelectedId] = useState<string | null>(spaces[0]?.id || null);
  const [creating, setCreating] = useState(false);
  const [newName, setNewName] = useState('');
  const [newDesc, setNewDesc] = useState('');
  const [newInstructions, setNewInstructions] = useState('');
  const [copiedLink, setCopiedLink] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const maxSpaces = plan === 'pro' ? 50 : 3;
  const activeSpace = spaces.find((s) => s.id === selectedId) || spaces[0] || null;
  const linkedConvs = activeSpace
    ? conversations.filter((c) => c.spaceId === activeSpace.id)
    : [];

  const handleCreate = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newName.trim()) return;
    if (spaces.length >= maxSpaces) {
      onUpgradePrompt();
      return;
    }
    onCreateSpace(newName.trim(), newDesc.trim(), newInstructions.trim());
    setNewName('');
    setNewDesc('');
    setNewInstructions('');
    setCreating(false);
  };

  const handleUploadDoc = async (e: React.ChangeEvent<HTMLInputElement>) => {
    if (!activeSpace) return;
    const files = Array.from(e.target.files || []);
    for (const file of files) {
      const text = await file.text();
      onAddDocument(activeSpace.id, file.name, file.type || 'text/plain', file.size, text.slice(0, 19000));
    }
    if (fileRef.current) fileRef.current.value = '';
  };

  const handleShareToggle = () => {
    if (!activeSpace) return;
    const nextShared = !activeSpace.shared;
    onUpdateSpace({ ...activeSpace, shared: nextShared, updatedAt: new Date().toISOString() });
    if (nextShared) {
      navigator.clipboard.writeText(`${window.location.origin}/?space=${activeSpace.id}`).catch(() => {});
      setCopiedLink(true);
      setTimeout(() => setCopiedLink(false), 2000);
    }
  };

  return (
    <div className="h-full overflow-y-auto px-4 py-8 sm:px-8 lg:px-12">
      <div className="mx-auto max-w-[1040px] space-y-6 pb-12">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between border-b border-zinc-200/80 dark:border-zinc-800 pb-6">
          <div>
            <h1 className="font-display text-3xl font-bold tracking-tight text-zinc-900 dark:text-zinc-50">
              Spaces
            </h1>
            <p className="mt-1.5 text-sm text-zinc-500 dark:text-zinc-400">
              Dedicated research workspaces with custom AI instructions and uploaded documents.
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              if (spaces.length >= maxSpaces) {
                onUpgradePrompt();
                return;
              }
              setCreating((v) => !v);
            }}
            className="inline-flex items-center gap-2 rounded-lg bg-emerald-600 px-4 py-2 text-xs font-medium text-white hover:bg-emerald-700 transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>New Space</span>
          </button>
        </div>

        {/* Create Space inline panel */}
        {creating && (
          <form
            onSubmit={handleCreate}
            className="rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#14161A] p-5 space-y-4"
          >
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-medium text-zinc-700 dark:text-zinc-300 mb-1.5">
                  Space name
                </label>
                <input
                  type="text"
                  required
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  placeholder="e.g., Grid Energy Thesis"
                  className="w-full rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900 px-3 py-2 text-sm text-zinc-900 dark:text-zinc-100 focus:border-emerald-500 focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-zinc-700 dark:text-zinc-300 mb-1.5">
                  Description
                </label>
                <input
                  type="text"
                  value={newDesc}
                  onChange={(e) => setNewDesc(e.target.value)}
                  placeholder="Short scope of this research workspace"
                  className="w-full rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900 px-3 py-2 text-sm text-zinc-900 dark:text-zinc-100 focus:border-emerald-500 focus:outline-none"
                />
              </div>
            </div>
            <div>
              <label className="block text-xs font-medium text-zinc-700 dark:text-zinc-300 mb-1.5">
                Custom AI instructions
              </label>
              <textarea
                rows={3}
                value={newInstructions}
                onChange={(e) => setNewInstructions(e.target.value)}
                placeholder="Guide tone, citation format, or domain focus for every answer in this Space..."
                className="w-full rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900 px-3 py-2 text-sm text-zinc-900 dark:text-zinc-100 focus:border-emerald-500 focus:outline-none"
              />
            </div>
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setCreating(false)}
                className="rounded-lg px-3.5 py-2 text-xs font-medium text-zinc-600 hover:bg-zinc-100 dark:text-zinc-400 dark:hover:bg-zinc-800 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="rounded-lg bg-emerald-600 px-4 py-2 text-xs font-medium text-white hover:bg-emerald-700 cursor-pointer"
              >
                Create Space
              </button>
            </div>
          </form>
        )}

        {spaces.length === 0 && !creating ? (
          <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-zinc-300 dark:border-zinc-800 bg-white/60 dark:bg-[#14161A]/60 py-16 px-6 text-center">
            <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-xl bg-emerald-50 dark:bg-emerald-950/50 text-emerald-600 dark:text-emerald-400">
              <FolderPlus className="h-6 w-6" />
            </div>
            <h2 className="font-display text-base font-semibold text-zinc-900 dark:text-zinc-100">
              No Spaces yet
            </h2>
            <p className="mt-1.5 max-w-sm text-sm text-zinc-500 dark:text-zinc-400">
              Create a Space to organize uploaded reference documents, custom instructions, and related searches together.
            </p>
            <button
              type="button"
              onClick={() => setCreating(true)}
              className="mt-5 inline-flex items-center gap-2 rounded-lg bg-emerald-600 px-4 py-2 text-xs font-medium text-white hover:bg-emerald-700 cursor-pointer"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>Create your first Space</span>
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            {/* Space List */}
            <div className="lg:col-span-4 space-y-2">
              {spaces.map((space) => {
                const selected = activeSpace?.id === space.id;
                return (
                  <button
                    key={space.id}
                    type="button"
                    onClick={() => setSelectedId(space.id)}
                    className={`w-full rounded-xl border p-4 text-left transition-colors cursor-pointer ${
                      selected
                        ? 'border-emerald-500/50 bg-emerald-50/50 dark:bg-emerald-950/20'
                        : 'border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#14161A] hover:border-zinc-300 dark:hover:border-zinc-700'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-display text-sm font-semibold text-zinc-900 dark:text-zinc-100 truncate">
                        {space.name}
                      </span>
                      <Layers className={`h-3.5 w-3.5 shrink-0 ${selected ? 'text-emerald-600' : 'text-zinc-400'}`} />
                    </div>
                    {space.description && (
                      <p className="mt-1 line-clamp-2 text-xs text-zinc-500 dark:text-zinc-400">
                        {space.description}
                      </p>
                    )}
                    <div className="mt-2.5 flex items-center gap-2 text-[11px] text-zinc-400 tabular-nums">
                      <span>{space.documents.length} docs</span>
                      <span aria-hidden="true">·</span>
                      <span>{space.shared ? 'Shared link on' : 'Private'}</span>
                    </div>
                  </button>
                );
              })}
            </div>

            {/* Active Space Workspace Detail */}
            {activeSpace && (
              <div className="lg:col-span-8 space-y-5">
                <div className="rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#14161A] p-6 space-y-5">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <h2 className="font-display text-xl font-bold text-zinc-900 dark:text-zinc-50">
                        {activeSpace.name}
                      </h2>
                      <p className="mt-1 text-sm text-zinc-500 dark:text-zinc-400">
                        {activeSpace.description || 'Dedicated research workspace.'}
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={handleShareToggle}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-200 dark:border-zinc-700 px-3 py-1.5 text-xs font-medium text-zinc-700 hover:bg-zinc-50 dark:text-zinc-200 dark:hover:bg-zinc-800 cursor-pointer"
                      >
                        {copiedLink ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Share2 className="h-3.5 w-3.5" />}
                        <span>{copiedLink ? 'Link copied' : activeSpace.shared ? 'Shared' : 'Share'}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => onStartSearchInSpace(activeSpace.id)}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-emerald-700 cursor-pointer"
                      >
                        <span>Ask in Space</span>
                        <ArrowRight className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        aria-label="Delete Space"
                        onClick={() => {
                          onDeleteSpace(activeSpace.id);
                          setSelectedId(null);
                        }}
                        className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-zinc-400 hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-950/40 dark:hover:text-red-400 cursor-pointer"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  </div>

                  {/* Custom AI instructions */}
                  <div>
                    <label className="block text-xs font-medium text-zinc-600 dark:text-zinc-400 mb-1.5">
                      Custom AI instructions
                    </label>
                    <textarea
                      rows={3}
                      value={activeSpace.instructions}
                      onChange={(e) =>
                        onUpdateSpace({
                          ...activeSpace,
                          instructions: e.target.value,
                          updatedAt: new Date().toISOString(),
                        })
                      }
                      placeholder="Add standing instructions applied to every query inside this Space..."
                      className="w-full rounded-xl border border-zinc-200 dark:border-zinc-700 bg-zinc-50/70 dark:bg-zinc-900/70 px-3.5 py-2.5 text-sm text-zinc-800 dark:text-zinc-200 focus:border-emerald-500 focus:outline-none"
                    />
                  </div>

                  {/* Reference Documents */}
                  <div>
                    <div className="flex items-center justify-between mb-2.5">
                      <span className="text-xs font-medium text-zinc-600 dark:text-zinc-400">
                        Reference documents ({activeSpace.documents.length})
                      </span>
                      <div>
                        <input
                          ref={fileRef}
                          type="file"
                          multiple
                          accept=".txt,.md,.csv,.json"
                          className="hidden"
                          onChange={handleUploadDoc}
                        />
                        <button
                          type="button"
                          onClick={() => fileRef.current?.click()}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-200 dark:border-zinc-700 px-3 py-1.5 text-xs font-medium text-zinc-700 hover:bg-zinc-50 dark:text-zinc-200 dark:hover:bg-zinc-800 cursor-pointer"
                        >
                          <Upload className="h-3.5 w-3.5" />
                          <span>Upload text/md/csv</span>
                        </button>
                      </div>
                    </div>

                    {activeSpace.documents.length === 0 ? (
                      <div className="rounded-xl border border-dashed border-zinc-200 dark:border-zinc-800 py-6 text-center text-xs text-zinc-400">
                        Upload notes, research abstracts, or CSV excerpts to ground Space answers.
                      </div>
                    ) : (
                      <div className="divide-y divide-zinc-100 dark:divide-zinc-800 border border-zinc-200 dark:border-zinc-800 rounded-xl overflow-hidden">
                        {activeSpace.documents.map((doc) => (
                          <div
                            key={doc.id}
                            className="flex items-center justify-between gap-3 px-4 py-2.5 bg-zinc-50/40 dark:bg-zinc-900/30"
                          >
                            <div className="flex items-center gap-2.5 min-w-0">
                              <FileText className="h-4 w-4 text-emerald-600 shrink-0" />
                              <div className="min-w-0">
                                <div className="truncate text-xs font-medium text-zinc-900 dark:text-zinc-100">
                                  {doc.name}
                                </div>
                                <div className="text-[11px] text-zinc-400 tabular-nums">
                                  {(doc.sizeBytes / 1024).toFixed(1)} KB
                                </div>
                              </div>
                            </div>
                            <button
                              type="button"
                              aria-label={`Remove ${doc.name}`}
                              onClick={() => onDeleteDocument(activeSpace.id, doc.id)}
                              className="text-zinc-400 hover:text-red-600 cursor-pointer"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* Linked Conversations */}
                  <div>
                    <div className="mb-2 text-xs font-medium text-zinc-600 dark:text-zinc-400">
                      Saved threads ({linkedConvs.length})
                    </div>
                    {linkedConvs.length === 0 ? (
                      <p className="text-xs text-zinc-400">
                        Queries launched from this Space will appear here.
                      </p>
                    ) : (
                      <div className="divide-y divide-zinc-100 dark:divide-zinc-800 border-t border-zinc-100 dark:border-zinc-800">
                        {linkedConvs.map((c) => (
                          <button
                            key={c.id}
                            type="button"
                            onClick={() => onOpenConversation(c.id)}
                            className="flex w-full items-center justify-between gap-3 py-2.5 text-left hover:text-emerald-700 dark:hover:text-emerald-400 cursor-pointer"
                          >
                            <span className="inline-flex items-center gap-2 text-sm text-zinc-800 dark:text-zinc-200 truncate">
                              <MessageSquare className="h-3.5 w-3.5 text-zinc-400 shrink-0" />
                              <span className="truncate">{c.title}</span>
                            </span>
                            <span className="text-xs text-zinc-400 shrink-0 tabular-nums">
                              {new Date(c.updatedAt).toLocaleDateString()}
                            </span>
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
