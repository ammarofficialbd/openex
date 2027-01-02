import React, { useEffect, useState } from 'react';
import { Database, FileText, X, RefreshCw } from 'lucide-react';
import { MarkdownRenderer } from './MarkdownRenderer';

type Brain = {
  hybrid?:{chunks:number;embedded:number};
  proposals?:{run_id:string;proposal:string;status:string}[];
  evidence: { id: string; name: string; sha256: string; created_at: string }[];
  runs: { id: string; agent: string; objective: string; assessment: string | null; status: string; retrieval_mode?: string; performance_metrics?: import("../../intelligence/ox-core").Progress; created_at: string; passes: {agent: string; model: string; assessment: string}[] }[];
  experiences: { id: string; lesson: string; review_status: string }[];
  vector?: { connected: boolean; points: number; model: string };
  files?: {id:string;name:string;sha256:string;size_bytes:number;extraction:string}[];
};

export function CaseMemory({ caseId, onClose }: { caseId: string; onClose: () => void }) {
  const [brain, setBrain] = useState<Brain | null>(null);
  const [error, setError] = useState('');
  const [runId, setRunId] = useState('');
  const [lesson, setLesson] = useState('');
  const [busy, setBusy] = useState(false);
  const endpoint = `/api/brain/${encodeURIComponent(caseId)}`;

  const refresh = async () => {
    setError('');
    const response = await fetch(endpoint);
    if (!response.ok) throw new Error('Unable to load case memory.');
    setBrain(await response.json());
  };
  useEffect(() => { refresh().catch(err => setError(err.message)); }, [caseId]);

  const saveLesson = async (event: React.FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      const response = await fetch(`${endpoint}/experience`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ runId, lesson }) });
      if (!response.ok) throw new Error((await response.json()).error || 'Unable to save experience.');
      setLesson('');
      await refresh();
    } catch (err) { setError(err instanceof Error ? err.message : 'Unable to save experience.'); }
    finally { setBusy(false); }
  };

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/35 backdrop-blur-[2px]" onClick={onClose}>
      <aside role="dialog" aria-modal="true" aria-label="Case memory" onClick={event => event.stopPropagation()} className="flex h-full w-full max-w-xl flex-col border-l border-zinc-200 bg-white shadow-2xl dark:border-zinc-800 dark:bg-[#14161a]">
        <header className="flex items-center justify-between border-b border-zinc-200 p-5 dark:border-zinc-800">
          <div className="flex items-center gap-3"><Database className="h-5 w-5 text-emerald-600" /><div><h2 className="font-semibold">Case memory</h2><p className="text-xs text-zinc-500">OpenEx Second Brain · MySQL</p></div></div>
          <div className="flex gap-2"><button title="Refresh memory" onClick={() => refresh().catch(err => setError(err.message))} className="rounded-lg p-2 hover:bg-zinc-100 dark:hover:bg-zinc-800"><RefreshCw className="h-4 w-4" /></button><button aria-label="Close case memory" onClick={onClose} className="rounded-lg p-2 hover:bg-zinc-100 dark:hover:bg-zinc-800"><X className="h-5 w-5" /></button></div>
        </header>
        <div className="flex-1 space-y-6 overflow-y-auto p-5 text-sm">
          {error && <p role="alert" className="rounded-lg bg-red-50 p-3 text-red-700 dark:bg-red-950/40 dark:text-red-300">{error}</p>}
          {!brain && !error && <p className="text-zinc-500">Loading stored case records…</p>}
          {brain && <>
            <div className="rounded-lg border border-zinc-200 p-3 dark:border-zinc-800">
              <div className="flex items-center justify-between gap-2"><span className="font-semibold">Semantic memory</span><span className={brain.vector?.connected ? 'text-xs text-emerald-600 dark:text-emerald-400' : 'text-xs text-zinc-500'}>{brain.vector?.connected ? 'Qdrant connected' : 'MySQL fallback'}</span></div>
              <p className="mt-1 text-xs text-zinc-500">{brain.vector?.points ?? 0} indexed evidence and experience chunks · {brain.vector?.model || 'Local embeddings'}</p>
            </div>
            {brain.hybrid&&<div className="rounded-lg border border-zinc-200 p-3 dark:border-zinc-800"><h3 className="font-semibold">Hybrid RAG index</h3><p className="text-xs text-zinc-500">{brain.hybrid.chunks} searchable chunks ? {brain.hybrid.embedded} embedded</p></div>}
            {Boolean(brain.proposals?.length)&&<section><h3 className="mb-3 font-semibold">Knowledge update proposals</h3>{brain.proposals?.map(proposal=><details key={proposal.run_id} className="mb-2 rounded-lg border border-zinc-200 p-3 dark:border-zinc-800"><summary className="cursor-pointer">Review proposal ? {proposal.status}</summary><MarkdownRenderer content={proposal.proposal}/>{proposal.status==="pending"&&<button type="button" className="mt-2 text-emerald-600 underline" onClick={()=>{setRunId(proposal.run_id);setLesson("");}}>Select run for human-reviewed lesson below</button>}</details>)}</section>}
            <section><h3 className="mb-3 font-semibold">Evidence archive <span className="text-zinc-500">({brain.evidence.length})</span></h3>
              {Boolean(brain.files?.length)&&<div className="mb-3 space-y-2">{brain.files?.map(file=><a key={file.id} href={`/api/brain/${encodeURIComponent(caseId)}/files/${file.id}`} download className="block rounded-lg border border-zinc-200 p-3 hover:border-emerald-500 dark:border-zinc-800"><p className="break-words font-medium">{file.name} · Download original</p><p className="mt-1 text-xs text-zinc-500">{file.extraction} · {file.size_bytes.toLocaleString()} bytes</p><p title={file.sha256} className="truncate text-xs font-mono text-zinc-500">File SHA-256 {file.sha256}</p></a>)}</div>}
              {brain.evidence.length === 0 && <p className="text-zinc-500">Attach a text document to build the evidence archive.</p>}
              <div className="space-y-2">{brain.evidence.map(doc => <div key={doc.id} className="flex gap-3 rounded-lg border border-zinc-200 p-3 dark:border-zinc-800"><FileText className="mt-1 h-4 w-4 shrink-0 text-emerald-600" /><div className="min-w-0"><p className="break-words font-medium">{doc.name}</p><p title={doc.sha256} className="truncate font-mono text-xs text-zinc-500">Record SHA-256 {doc.sha256}</p></div></div>)}</div>
            </section>
            <section><h3 className="mb-3 font-semibold">Intelligence history <span className="text-zinc-500">({brain.runs.length})</span></h3>
              {brain.runs.length === 0 && <p className="text-zinc-500">No intelligence runs yet.</p>}
              <div className="space-y-2">{brain.runs.map(run => <details key={run.id} className="rounded-lg border border-zinc-200 p-3 dark:border-zinc-800"><summary className="cursor-pointer"><span className="font-medium uppercase">{run.agent}</span><span className="ml-2 text-xs text-zinc-500">{run.status}</span>{run.retrieval_mode && <span className="ml-2 text-xs text-zinc-500">{run.retrieval_mode}</span>}<div className="mt-1 truncate text-zinc-600 dark:text-zinc-300">{run.objective}</div></summary>{run.performance_metrics&&<div className="mt-3 rounded-md bg-zinc-100 p-2 text-xs dark:bg-zinc-900">OX-Core ? {(run.performance_metrics.elapsedMs/1000).toFixed(1)}s total ? first token {run.performance_metrics.firstTokenMs===undefined?'?':(run.performance_metrics.firstTokenMs/1000).toFixed(1)+'s'} ? {run.performance_metrics.passes.map(pass=>pass.agent.toUpperCase()+' '+(pass.tokensPerSecond?.toFixed(1)??'?')+' tok/s').join(' ? ')}</div>}<div className="mt-3 text-zinc-600 dark:text-zinc-300"><MarkdownRenderer content={run.assessment || 'Assessment unavailable.'} /></div>{run.passes?.map((pass, i) => <details key={i} className="mt-3 border-t border-zinc-200 pt-2 dark:border-zinc-800"><summary className="cursor-pointer text-xs text-zinc-500">{pass.agent.toUpperCase()} · {pass.model}</summary><div className="mt-2"><MarkdownRenderer content={pass.assessment} /></div></details>)}</details>)}</div>
            </section>
            <section><h3 className="mb-3 font-semibold">Reviewed experience <span className="text-zinc-500">({brain.experiences.length})</span></h3>
              <div className="space-y-2">{brain.experiences.map(item => <div key={item.id} className="rounded-lg border border-emerald-200 bg-emerald-50/40 p-3 dark:border-emerald-900 dark:bg-emerald-950/20"><p>{item.lesson}</p><p className="mt-1 text-xs text-emerald-700 dark:text-emerald-300">Human reviewed</p></div>)}</div>
              <form onSubmit={saveLesson} className="mt-4 space-y-3 rounded-lg border border-zinc-200 p-3 dark:border-zinc-800">
                <label className="block font-medium" htmlFor="review-run">Review an assessment</label>
                <select id="review-run" required value={runId} onChange={e => setRunId(e.target.value)} className="w-full rounded-lg border border-zinc-200 bg-transparent p-2 dark:border-zinc-700"><option value="">Select completed run</option>{brain.runs.filter(run => run.status === 'completed').map(run => <option value={run.id} key={run.id}>{run.agent.toUpperCase()} · {run.objective.slice(0,70)}</option>)}</select>
                <label htmlFor="review-lesson" className="block text-xs text-zinc-500">Write a lesson you have checked against the evidence.</label>
                <textarea id="review-lesson" value={lesson} onChange={e => setLesson(e.target.value)} required minLength={10} maxLength={2000} rows={3} className="w-full rounded-lg border border-zinc-200 bg-transparent p-2 dark:border-zinc-700" placeholder="Reusable investigative method or corrected observation…" />
                <button disabled={busy || !runId || lesson.trim().length < 10} className="rounded-lg bg-emerald-600 px-3 py-2 font-medium text-white disabled:opacity-40">Save reviewed lesson</button>
              </form>
            </section>
          </>}
        </div>
      </aside>
    </div>
  );
}
