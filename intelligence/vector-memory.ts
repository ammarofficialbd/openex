import { createHash } from 'node:crypto';
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';

type MemoryRecord = { id: string; name: string; text: string; kind: 'evidence' | 'experience' };
type MemoryChunk = MemoryRecord & { pointId: string; offset: number; length: number };
type VectorPayload = { owner_id: string; case_id: string; record_id: string; kind: MemoryRecord['kind']; offset: number; length: number };
type VectorHit = { id: string; score: number; payload: VectorPayload };

const model = () => process.env.OPENEX_EMBEDDING_MODEL || 'embeddinggemma:300m';
const hash = (value: string) => createHash('sha256').update(value).digest('hex');
const collection = () => `openex_memory_v1_${hash(model()).slice(0, 12)}`;
const qdrantUrl = () => (process.env.QDRANT_URL || 'http://127.0.0.1:6333').replace(/\/$/, '');
const enabled = () => process.env.QDRANT_ENABLED !== 'false';
const collectionPath = () => `/collections/${collection()}`;
const scopeFilter = (owner: string, caseId: string, kind?: MemoryRecord['kind']) => ({ must: [
  { key: 'owner_id', match: { value: owner } },
  { key: 'case_id', match: { value: caseId } },
  ...(kind ? [{ key: 'kind', match: { value: kind } }] : []),
] });

async function qdrant<T>(endpoint: string, method = 'GET', body?: unknown, signal?: AbortSignal): Promise<T> {
  if(!['localhost','127.0.0.1','[::1]'].includes(new URL(qdrantUrl()).hostname))throw Error('Private evidence requires local Qdrant.');
  const response = await fetch(`${qdrantUrl()}${endpoint}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...(process.env.QDRANT_API_KEY ? { 'api-key': process.env.QDRANT_API_KEY } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: signal ? AbortSignal.any([signal,AbortSignal.timeout(10_000)]) : AbortSignal.timeout(10_000),
  });
  if (!response.ok) throw new Error(`Qdrant ${method} ${endpoint}: HTTP ${response.status}`);
  return await response.json() as T;
}

export async function startLocalVectorMemory() {
  if (!enabled()) return false;
  try { await qdrant('/collections'); return true; } catch (error) {
    // A running service with rejected credentials should not be started a second time.
    if (error instanceof Error && error.message.includes('HTTP')) return false;
  }
  const executable = process.env.QDRANT_BINARY;
  if (!executable || !existsSync(executable)) return false;
  const directory = path.dirname(executable);
  const child = spawn(executable, [], {
    cwd: directory, detached: true, windowsHide: true, stdio: 'ignore',
    env: { ...process.env, QDRANT__SERVICE__HOST: '127.0.0.1', QDRANT__TELEMETRY_DISABLED: 'true',
      QDRANT__SERVICE__ENABLE_CORS: 'false', ...(process.env.QDRANT_API_KEY ? { QDRANT__SERVICE__API_KEY: process.env.QDRANT_API_KEY } : {}),
      QDRANT__STORAGE__STORAGE_PATH: path.join(directory, 'storage'), QDRANT__STORAGE__SNAPSHOTS_PATH: path.join(directory, 'snapshots') },
  });
  child.on('error', error => console.warn('Cannot start local Qdrant:', error.message));
  child.unref();
  for (let i = 0; i < 20; i++) {
    await new Promise(resolve => setTimeout(resolve, 500));
    try { await qdrant('/collections'); return true; } catch { /* Wait for initialization. */ }
  }
  return false;
}

async function embed(inputs: string[],signal?:AbortSignal) {
  const url = (process.env.OPENEX_EMBEDDING_URL || 'http://127.0.0.1:11434').replace(/\/$/, '');
  if (!['localhost', '127.0.0.1', '[::1]'].includes(new URL(url).hostname)) throw new Error('The intelligence embedding endpoint must be local.');
  const response = await fetch(`${url}/api/embed`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: signal ? AbortSignal.any([signal,AbortSignal.timeout(90_000)]) : AbortSignal.timeout(90_000),
    body: JSON.stringify({ model: model(), input: inputs, truncate: true, keep_alive: '2m' }),
  });
  if (!response.ok) throw new Error(`Local embedding model returned HTTP ${response.status}.`);
  const { embeddings } = await response.json() as { embeddings: number[][] };
  if (!Array.isArray(embeddings) || embeddings.length !== inputs.length || embeddings.some(vector => !vector.length || vector.some(value => !Number.isFinite(value)))) throw new Error('Invalid embedding response.');
  return embeddings;
}

async function ensureCollection(size: number,signal?:AbortSignal) {
  const { result } = await qdrant<{ result: { exists: boolean } }>(`${collectionPath()}/exists`,'GET',undefined,signal);
  if (!result.exists) {
    await qdrant(collectionPath(), 'PUT', { vectors: { size, distance: 'Cosine', on_disk: true }, on_disk_payload: true },signal);
    for (const field_name of ['owner_id', 'case_id', 'kind']) await qdrant(`${collectionPath()}/index?wait=true`, 'PUT', { field_name, field_schema: 'keyword' },signal);
  }
}

function chunks(records: MemoryRecord[]): MemoryChunk[] {
  const result: MemoryChunk[] = [];
  for (const record of records) {
    for (let offset = 0; offset < record.text.length; offset += 650) {
      const text = record.text.slice(offset, offset + 750);
      const id = hash(`${record.kind}:${record.id}:${offset}:${text}`).slice(0, 32);
      const pointId = `${id.slice(0,8)}-${id.slice(8,12)}-${id.slice(12,16)}-${id.slice(16,20)}-${id.slice(20)}`;
      result.push({ ...record, text, pointId, offset, length: text.length });
    }
  }
  return result.sort((a,b) => a.offset - b.offset);
}

let vectorQueue: Promise<unknown> = Promise.resolve();
function serial<T>(job: () => Promise<T>): Promise<T> {
  const next = vectorQueue.then(job);
  vectorQueue = next.catch(() => {});
  return next;
}

export function retrieveSemanticMemory(owner: string, caseId: string, objective: string, records: MemoryRecord[], requestSignal?: AbortSignal) {
  if (!enabled() || !records.length) return Promise.resolve(null);
  const signal=requestSignal?AbortSignal.any([requestSignal,AbortSignal.timeout(15000)]):AbortSignal.timeout(15000);
  const job=serial(async () => {
    signal.throwIfAborted();
    // Check the database first so unavailable Qdrant does not trigger embedding work.
    await qdrant('/collections','GET',undefined,signal);
    const [query] = await embed([`task: search result | query: ${objective}`],signal);
    await ensureCollection(query.length,signal);
    const candidates = chunks(records);
    const pending: MemoryChunk[] = [];
    // Bounded indexing per retrieval; subsequent requests resume by deterministic point ID.
    for (let i = 0; i < candidates.length && pending.length < 32; i += 128) {
      const batch = candidates.slice(i, i + 128);
      const { result } = await qdrant<{ result: { id: string }[] }>(`${collectionPath()}/points`, 'POST', { ids: batch.map(item => item.pointId), with_payload: false, with_vector: false },signal);
      const existing = new Set(result.map(point => point.id));
      pending.push(...batch.filter(item => !existing.has(item.pointId)).slice(0, 32 - pending.length));
    }
    for (let i = 0; i < pending.length; i += 8) {
      const batch = pending.slice(i, i + 8);
      const vectors = await embed(batch.map(item => `title: ${item.name} | text: ${item.text}`),signal);
      const points = batch.map((item, index) => ({ id: item.pointId, vector: vectors[index], payload: {
        owner_id: owner, case_id: caseId, record_id: item.id, kind: item.kind, offset: item.offset, length: item.length,
      } }));
      await qdrant(`${collectionPath()}/points?wait=true`, 'PUT', { points },signal);
    }
    const byId = new Map(records.map(record => [record.id, record]));
    async function find(kind: MemoryRecord['kind'], limit: number) {
      const { result } = await qdrant<{ result: { points: VectorHit[] } }>(`${collectionPath()}/points/query`, 'POST', { query, filter: scopeFilter(owner, caseId, kind), limit: limit * 5, with_payload: true, with_vector: false },signal);
      const selected = new Map<string, { id: string; name: string; text: string; score: number }>();
      for (const hit of result.points) {
        const record = byId.get(hit.payload.record_id);
        if (!record || record.kind !== kind || selected.has(record.id)) continue;
        const excerpt = record.text.slice(hit.payload.offset, hit.payload.offset + hit.payload.length);
        selected.set(record.id, { id: record.id, name: record.name, text: kind === 'evidence' && excerpt.length < record.text.length ? `${excerpt}\n[Relevant excerpt; full record retained locally.]` : excerpt, score: hit.score });
        if (selected.size >= limit) break;
      }
      return [...selected.values()];
    }
    const [documents, lessons] = await Promise.all([find('evidence', 5), find('experience', 3)]);
    return { documents, lessons: lessons.map(item => item.text) };
  });
  return new Promise<Awaited<typeof job>>((resolve,reject)=>{
    const cancel=()=>reject(signal.reason);
    signal.addEventListener('abort',cancel,{once:true});
    if(signal.aborted)cancel();
    job.then(resolve,reject).finally(()=>signal.removeEventListener('abort',cancel));
  });
}

export function deleteCaseVectors(owner: string, caseId: string) {
  return serial(async () => {
    // Remove vectors for every OpenEx embedding-model collection, including previous versions.
    const { result } = await qdrant<{ result: { collections: { name: string }[] } }>('/collections');
    for (const item of result.collections.filter(item => item.name.startsWith('openex_memory_v1_'))) {
      await qdrant(`/collections/${item.name}/points/delete?wait=true`, 'POST', { filter: scopeFilter(owner, caseId) });
    }
  });
}

export async function vectorMemoryStatus(owner: string, caseId: string) {
  if (!enabled()) return { connected: false, points: 0, model: model() };
  try {
    const { result } = await qdrant<{ result: { exists: boolean } }>(`${collectionPath()}/exists`);
    const points = result.exists ? (await qdrant<{ result: { count: number } }>(`${collectionPath()}/points/count`, 'POST', { filter: scopeFilter(owner, caseId), exact: true })).result.count : 0;
    return { connected: true, points, model: model() };
  } catch { return { connected: false, points: 0, model: model() }; }
}
