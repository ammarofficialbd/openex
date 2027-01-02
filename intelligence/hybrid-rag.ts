import { DatabaseSync } from 'node:sqlite';
import { createHash } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

const VERSION=1;
const digest=(text:string)=>createHash('sha256').update(text).digest('hex');
const model=()=>process.env.OPENEX_EMBEDDING_MODEL||'embeddinggemma:300m';
export type IndexDocument={id:string;name:string;text:string;source?:string;date?:string;type?:string;jurisdiction?:string;classification?:'evidence'|'reviewed_method';verification?:string};
type Chunk={id:string;document_id:string;title:string;body:string;page:number|null;offset:number;hash:string;source:string;publication_date:string;jurisdiction:string;document_type:string;classification:string;verification:string;owner:string;case_id:string};
type Hit=Chunk&{score:number};
export function pageChunks(text:string){
  const pages=[...text.matchAll(/\[Page (\d+)\]\s*/g)];
  const sections=pages.length?[...(pages[0].index!>0?[{page:null,start:0,end:pages[0].index!}]:[]),...pages.map((match,i)=>({page:Number(match[1]),start:match.index!+match[0].length,end:pages[i+1]?.index??text.length}))]:[{page:null,start:0,end:text.length}];
  return sections.flatMap(section=>{
    const chunks:{page:number|null;offset:number;body:string}[]=[];
    for(let offset=section.start;offset<section.end;offset+=650){
      const body=text.slice(offset,Math.min(offset+750,section.end));
      if(body.trim())chunks.push({page:section.page,offset,body});
    }
    return chunks;
  });
}
export function reciprocalRankFusion<T extends {id:string}>(...lists:T[][]): (T&{score:number})[]{
  const scores=new Map<string,T&{score:number}>();
  for(const list of lists)list.forEach((item,index)=>{
    const previous=scores.get(item.id);scores.set(item.id,{...item,score:(previous?.score||0)+1/(60+index+1)});
  });
  return [...scores.values()].sort((a,b)=>b.score-a.score||a.id.localeCompare(b.id));
}
function cosine(a:number[],b:number[]){
  if(a.length!==b.length||!a.length)return -1;
  let dot=0,aa=0,bb=0;
  for(let i=0;i<a.length;i++){dot+=a[i]*b[i];aa+=a[i]*a[i];bb+=b[i]*b[i];}
  return aa&&bb?dot/Math.sqrt(aa*bb):-1;
}
export async function localEmbed(inputs:string[],signal?:AbortSignal){
  const url=new URL(process.env.OPENEX_EMBEDDING_URL||'http://127.0.0.1:11434');
  if(!['localhost','127.0.0.1','[::1]'].includes(url.hostname))throw Error('Embedding endpoint must be local.');
  const response=await fetch(new URL('/api/embed',url),{method:'POST',headers:{'Content-Type':'application/json'},signal:AbortSignal.any([signal??new AbortController().signal,AbortSignal.timeout(12000)]),body:JSON.stringify({model:model(),input:inputs,truncate:true,keep_alive:0})});
  if(!response.ok)throw Error('Embedding service HTTP '+response.status);
  const data=await response.json() as {embeddings:number[][]};
  if(data.embeddings?.length!==inputs.length||data.embeddings.some(v=>!v.length||v.some(n=>!Number.isFinite(n))))throw Error('Invalid embeddings');
  return data.embeddings;
}
export class HybridIndex{
  readonly db:DatabaseSync;
  constructor(filename:string){
    if(filename!==':memory:')mkdirSync(dirname(filename),{recursive:true});
    this.db=new DatabaseSync(filename);
    this.db.exec(`PRAGMA journal_mode=WAL; PRAGMA busy_timeout=3000;
      CREATE TABLE IF NOT EXISTS documents(owner TEXT,case_id TEXT,id TEXT,hash TEXT,version INTEGER,PRIMARY KEY(owner,case_id,id));
      CREATE TABLE IF NOT EXISTS chunks(id TEXT PRIMARY KEY,owner TEXT,case_id TEXT,document_id TEXT,title TEXT,body TEXT,page INTEGER,offset INTEGER,hash TEXT,source TEXT,publication_date TEXT,jurisdiction TEXT,document_type TEXT,classification TEXT,verification TEXT);
      CREATE INDEX IF NOT EXISTS chunks_scope ON chunks(owner,case_id,classification);
      CREATE VIRTUAL TABLE IF NOT EXISTS lexical USING fts5(id UNINDEXED,title,body,tokenize='unicode61 remove_diacritics 0');
      CREATE TABLE IF NOT EXISTS embeddings(owner TEXT,hash TEXT,model TEXT,vector TEXT,PRIMARY KEY(owner,hash,model));
      CREATE TABLE IF NOT EXISTS query_cache(owner TEXT,hash TEXT,model TEXT,vector TEXT,created INTEGER,PRIMARY KEY(owner,hash,model));`);
  }
  index(owner:string,caseId:string,docs:IndexDocument[]){
    let added=0,reused=0;
    this.db.exec('BEGIN IMMEDIATE');
    try{
      for(const doc of docs){
        const hash=digest(JSON.stringify(doc));
        const previous=this.db.prepare('SELECT hash,version FROM documents WHERE owner=? AND case_id=? AND id=?').get(owner,caseId,doc.id);
        if(previous?.hash===hash&&previous.version===VERSION){reused++;continue;}
        this.db.prepare('DELETE FROM lexical WHERE id IN (SELECT id FROM chunks WHERE owner=? AND case_id=? AND document_id=?)').run(owner,caseId,doc.id);
        this.db.prepare('DELETE FROM chunks WHERE owner=? AND case_id=? AND document_id=?').run(owner,caseId,doc.id);
        for(const chunk of pageChunks(doc.text)){
          const id=digest([owner,caseId,doc.id,chunk.offset,chunk.body].join('\0'));
          const contentHash=digest(chunk.body);
          this.db.prepare('INSERT INTO chunks VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)').run(id,owner,caseId,doc.id,doc.name,chunk.body,chunk.page,chunk.offset,contentHash,doc.source||doc.id,doc.date||'',doc.jurisdiction||'',doc.type||'document',doc.classification||'evidence',doc.verification||'unverified');
          this.db.prepare('INSERT INTO lexical VALUES(?,?,?)').run(id,doc.name,chunk.body);added++;
        }
        this.db.prepare('INSERT OR REPLACE INTO documents VALUES(?,?,?,?,?)').run(owner,caseId,doc.id,hash,VERSION);
      }
      this.db.exec('COMMIT');
      return {added,reused};
    }catch(err){this.db.exec('ROLLBACK');throw err;}
  }
  removeCase(owner:string,caseId:string){
    this.db.exec('BEGIN IMMEDIATE');
    try{
      this.db.prepare('DELETE FROM lexical WHERE id IN (SELECT id FROM chunks WHERE owner=? AND case_id=?)').run(owner,caseId);
      this.db.prepare('DELETE FROM chunks WHERE owner=? AND case_id=?').run(owner,caseId);
      this.db.prepare('DELETE FROM documents WHERE owner=? AND case_id=?').run(owner,caseId);
      this.db.prepare('DELETE FROM embeddings WHERE owner=? AND hash NOT IN (SELECT hash FROM chunks WHERE owner=?)').run(owner,owner);
      this.db.prepare('DELETE FROM query_cache WHERE owner=?').run(owner);
      this.db.exec('COMMIT');
    }catch(err){this.db.exec('ROLLBACK');throw err;}
  }
  stats(owner:string,caseId:string){
    return this.db.prepare('SELECT count(*) AS chunks,count(e.hash) AS embedded FROM chunks c LEFT JOIN embeddings e ON e.owner=c.owner AND e.hash=c.hash AND e.model=? WHERE c.owner=? AND c.case_id=?').get(model(),owner,caseId) as {chunks:number;embedded:number};
  }
  lexical(owner:string,caseId:string,query:string,knowledge=false):Hit[]{
    const terms=[...new Set(query.match(/[\p{L}\p{M}\p{N}]{2,}/gu)||[])].slice(0,32);
    if(!terms.length)return [];
    const expression=terms.map(term=>'"'+term.replaceAll('"','""')+'"').join(' OR ');
    const scope=knowledge?"c.case_id<>? AND c.classification='reviewed_method' AND c.verification='human_reviewed'":"c.case_id=? AND c.classification='evidence'";
    return this.db.prepare(`SELECT c.*,bm25(lexical) AS score FROM lexical JOIN chunks c ON c.id=lexical.id WHERE lexical MATCH ? AND c.owner=? AND ${scope} ORDER BY score LIMIT 24`).all(expression,owner,caseId) as Hit[];
  }
  async retrieve(owner:string,caseId:string,query:string,semantic:boolean,signal?:AbortSignal){
    const started=Date.now();const lexical=this.lexical(owner,caseId,query);
    let vector:Hit[]=[];let cacheHit=false;
    const rows=semantic?this.db.prepare("SELECT c.*,e.vector FROM chunks c JOIN embeddings e ON e.owner=c.owner AND e.hash=c.hash AND e.model=? WHERE c.owner=? AND c.case_id=? AND c.classification='evidence' LIMIT 2000").all(model(),owner,caseId) as (Chunk&{vector:string})[]:[];
    if(semantic&&rows.length){
      try{
        const hash=digest(query);const cached=this.db.prepare('SELECT vector FROM query_cache WHERE owner=? AND hash=? AND model=? AND created>?').get(owner,hash,model(),Date.now()-86400000);
        let embedding:number[];
        if(cached){embedding=JSON.parse(String(cached.vector));cacheHit=true;}
        else{[embedding]=await localEmbed([query],signal);this.db.prepare('INSERT OR REPLACE INTO query_cache VALUES(?,?,?,?,?)').run(owner,hash,model(),JSON.stringify(embedding),Date.now());}
        vector=rows.map(({vector,...chunk})=>({...chunk,score:cosine(embedding,JSON.parse(vector))})).sort((a,b)=>b.score-a.score).slice(0,24);
      }catch(error){signal?.throwIfAborted();console.warn('Hybrid semantic retrieval unavailable:',error instanceof Error?error.message:error);}
    }
    return {hits:reciprocalRankFusion(lexical,vector),knowledge:this.lexical(owner,caseId,query,true),semantic:vector.length>0,cacheHit,latencyMs:Date.now()-started};
  }
  async embedBatch(signal?:AbortSignal){
    const rows=this.db.prepare('SELECT c.owner,c.hash,min(c.body) AS body FROM chunks c LEFT JOIN embeddings e ON e.owner=c.owner AND e.hash=c.hash AND e.model=? WHERE e.hash IS NULL GROUP BY c.owner,c.hash LIMIT 8').all(model()) as {owner:string;hash:string;body:string}[];
    if(!rows.length)return 0;
    const vectors=await localEmbed(rows.map(row=>row.body),signal);
    const insert=this.db.prepare('INSERT OR IGNORE INTO embeddings VALUES(?,?,?,?)');
    rows.forEach((row,i)=>{
      if(this.db.prepare('SELECT 1 FROM chunks WHERE owner=? AND hash=? LIMIT 1').get(row.owner,row.hash))insert.run(row.owner,row.hash,model(),JSON.stringify(vectors[i]));
    });
    this.db.prepare('DELETE FROM query_cache WHERE created<?').run(Date.now()-86400000);
    return rows.length;
  }
  close(){this.db.close();}
}
let index:HybridIndex|undefined;
export function hybridIndex(){
  return index??=new HybridIndex(process.env.OPENEX_RAG_PATH||resolve('.openex-data','hybrid-v1.sqlite'));
}
