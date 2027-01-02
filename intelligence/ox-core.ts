import { cpus, freemem, totalmem } from 'node:os';
import { randomUUID } from 'node:crypto';

export type Agent = 'argus' | 'spectra';
export type PassMetrics = {
  agent: Agent; phase: string; model: string; durationMs: number; firstTokenMs?: number;
  promptTokens?: number; outputTokens?: number; tokensPerSecond?: number; loadMs?: number; truncated?: boolean; retrying?: boolean;
};
export type Progress = {
  requestId: string; stage: string; elapsedMs: number; queuePosition: number;
  argus: string; spectra: string; model?: string; health: string;
  firstTokenMs?: number; documentMs?: number; cacheHits: number; cacheRequests: number;
  passes: PassMetrics[]; ramUsedBytes: number; ramTotalBytes: number; cpuPercent?: number;
  modelVramBytes?: number;
  rag?: {latencyMs:number;chunks:number;embedded:number;added:number;reused:number;semantic:boolean;cacheHit:boolean};
  corpus?: {latencyMs:number;hits:number;semantic:boolean;cacheHit:boolean};
  taskGraph?: {id:string;dependsOn:string[];status:string}[];
};

type Waiter = { start: () => void; update: (position: number) => void };
const waiting: Waiter[] = [];
let active = false;
function advance() {
  if (!active && waiting.length) {
    active = true;
    waiting.shift()!.start();
  }
  waiting.forEach((entry, index) => entry.update(index + 1));
}

// One CPU inference slot, including evidence retrieval and model switching.
// Cancellation removes queued work immediately.
export function acquireInference(signal: AbortSignal, update: (position: number) => void): Promise<() => void> {
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    const entry: Waiter = {
      update,
      start() {
        signal.removeEventListener('abort', cancel);
        let released = false;
        resolve(() => { if (!released) { released = true; active = false; advance(); } });
      },
    };
    function cancel() {
      const index = waiting.indexOf(entry);
      if (index >= 0) waiting.splice(index, 1);
      reject(signal.reason);
      advance();
    }
    signal.addEventListener('abort', cancel, { once: true });
    waiting.push(entry);
    advance();
  });
}

export function tryAcquireBackground(signal:AbortSignal) {
  if(active||waiting.length||freemem()<1536*1024*1024||signal.aborted)return null;
  return acquireInference(signal,()=>{});
}

function cpuSample() {
  return cpus().reduce((sample, cpu) => ({
    idle: sample.idle + cpu.times.idle,
    total: sample.total + Object.values(cpu.times).reduce((a,b)=>a+b,0),
  }), { idle: 0, total: 0 });
}

export function createTrace(emit: (progress: Progress) => void) {
  const started = Date.now();
  let previous = cpuSample();
  let sampledAt=Date.now();
  const state: Progress = {
    requestId: randomUUID(), stage: 'Request received', elapsedMs: 0, queuePosition: 0,
    argus: 'Waiting', spectra: 'Waiting', health: 'Checking', cacheHits: 0, cacheRequests: 0,
    passes: [], ramUsedBytes: totalmem() - freemem(), ramTotalBytes: totalmem(),
  };
  const update = (patch: Partial<Progress> = {}) => {
    Object.assign(state, patch);
    if(Date.now()-sampledAt>=500){
      const next = cpuSample();
      const total = next.total - previous.total;
      if (total > 0) state.cpuPercent = Math.round(100 * (1 - (next.idle - previous.idle) / total));
      previous = next;sampledAt=Date.now();
    }
    state.elapsedMs = Date.now() - started;
    state.ramUsedBytes = totalmem() - freemem();
    emit({ ...state, passes: [...state.passes] });
  };
  return { state, update, started };
}

export function selectModel(agent: Agent) {
  return agent === 'argus'
    ? process.env.OPENEX_INTELLIGENCE_MODEL || 'qwen3.5:4b'
    : process.env.OPENEX_LEGAL_MODEL || 'adrienbrault/saul-instruct-v1:Q4_K_M';
}

export function evidenceExcerpt(text: string, objective: string, budget: number) {
  if (text.length <= budget) return text;
  const terms = [...new Set(objective.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) || [])];
  const chunks = [];
  const chunkSize=Math.max(180,Math.min(900,Math.floor((budget-100)/3)));
  for (let start=0; start<text.length; start+=chunkSize) {
    const content = text.slice(start,start+chunkSize+80);
    const lower = content.toLowerCase();
    chunks.push({ start, content, score: terms.filter(term=>lower.includes(term)).length });
  }
  const count = Math.max(1, Math.floor((budget-100)/(chunkSize+100)));
  const ranked=chunks.slice(1).sort((a,b)=>b.score-a.score || b.start-a.start);
  const chosen = count===1 ? [chunks.slice().sort((a,b)=>b.score-a.score || a.start-b.start)[0]] : [chunks[0],...ranked.slice(0,count-1)];
  return chosen.sort((a,b)=>a.start-b.start).map(chunk=>`[Offset ${chunk.start}] ${chunk.content}`).join('\n').slice(0,budget) + '\n[Selected excerpts; full document archived. Conclusions are limited to these excerpts.]';
}


type PromptMessage = {role:'system'|'user'|'assistant';content:string};
function estimatedTokens(text:string) {
  let ascii=0,other=0;
  for(const character of text) {if(character.codePointAt(0)!<128)ascii++;else other++;}
  return Math.ceil(ascii/3+other*1.8);
}

// Conservative estimate, reserving output and chat-template space. Model telemetry
// supplies actual prompt token counts after each pass.
export function fitPrompt(messages:PromptMessage[], context:number, output:number):PromptMessage[] {
  const budget=context-output-192;
  const total=messages.reduce((sum,message)=>sum+estimatedTokens(message.content)+12,0);
  if(total<=budget)return messages;
  const index=messages.findIndex(message=>message.content.includes('Authorized evidence excerpts:\n'));
  if(index<0)throw new Error('Prompt exceeds the local context budget. Shorten the request.');
  const message=messages[index];
  const marker='Authorized evidence excerpts:\n';
  const start=message.content.indexOf(marker)+marker.length;
  const end=message.content.indexOf('\nReviewed lessons:',start);
  const prefix=message.content.slice(0,start);
  const suffix=end<0?'':message.content.slice(end);
  const evidence=message.content.slice(start,end<0?undefined:end);
  const blocks=evidence.split(/\n(?=E\d+ ? )/);
  const allowance=budget-(total-estimatedTokens(evidence))-blocks.length*28;
  if(allowance<blocks.length*70){
    const keep=Math.max(1,Math.floor(Math.max(allowance,200)/90));
    const trimmed=blocks.slice(0,keep).map(block=>{
      let excerpt='';let estimate=0;
      const cap=Math.max(80,Math.floor(Math.max(allowance,200)/keep)-20);
      for(const character of block){estimate+=character.codePointAt(0)!<128?1/3:1.8;if(estimate>cap)break;excerpt+=character;}
      return excerpt+'\n[Additional excerpt omitted to fit local context.]';
    }).join('\n')+(blocks.length>keep?`\n[${blocks.length-keep} older evidence items omitted to fit local context.]`:'');
    return messages.map((item,i)=>i===index?{...item,content:prefix+trimmed+suffix}:item);
  }
  const blockBudget=Math.floor(allowance/blocks.length);
  const limited=blocks.map(block=>{
    if(estimatedTokens(block)<=blockBudget)return block;
    let excerpt='';
    let estimate=0;
    for(const character of block){
      estimate+=character.codePointAt(0)!<128?1/3:1.8;
      if(estimate>blockBudget)break;
      excerpt+=character;
    }
    return excerpt+'\n[Additional excerpt omitted to fit local context.]';
  }).join('\n');
  return messages.map((item,i)=>i===index?{...item,content:prefix+limited+suffix}:item);
}
