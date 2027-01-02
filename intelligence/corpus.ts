import { DatabaseSync, backup } from 'node:sqlite';
import { randomUUID, createHash } from 'node:crypto';
import { mkdirSync, existsSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { HybridIndex, reciprocalRankFusion, localEmbed } from './hybrid-rag';
import { extractEvidenceFile } from './evidence-files';
import { tryAcquireBackground } from './ox-core';

export const LOCAL_OWNER='local-owner';
export const corpusDirectory=()=>resolve(process.env.OPENEX_CORPUS_DIR||'.openex-data/corpus');
const digest=(bytes:Buffer)=>createHash('sha256').update(bytes).digest('hex');
type Intake={name:string;mimeType:string;content:string;caseTitle?:string;caseId?:string;source:string;jurisdiction:string;publicationDate?:string;classification:string};
type CorpusRow={id:string;owner_id:string;case_id:string;title:string;name:string;mime_type:string;content:Uint8Array;sha256:string;source_id:string;source_reference:string;jurisdiction:string;publication_date:string;classification:string;verification_status:string;status:string};
type CatalogHit={id:string;document_id:string;case_id:string;title:string;body:string;page:number|null;offset:number;source:string;publication_date:string;jurisdiction:string;verification:string;source_status:string;score:number;vector?:string};
export class CorpusStore {
  readonly index:HybridIndex;readonly db:DatabaseSync;
  constructor(filename:string){
    this.index=new HybridIndex(filename);this.db=this.index.db;
    this.db.exec(`CREATE TABLE IF NOT EXISTS corpus_sources(id TEXT PRIMARY KEY,owner_id TEXT NOT NULL,organization_id TEXT,access_scope TEXT NOT NULL DEFAULT 'private',reference TEXT NOT NULL,verification_status TEXT NOT NULL DEFAULT 'pending',created_at TEXT DEFAULT CURRENT_TIMESTAMP,UNIQUE(owner_id,reference));
      CREATE TABLE IF NOT EXISTS corpus_documents(id TEXT PRIMARY KEY,owner_id TEXT NOT NULL,organization_id TEXT,access_scope TEXT NOT NULL DEFAULT 'private',case_id TEXT NOT NULL,title TEXT NOT NULL,name TEXT NOT NULL,mime_type TEXT NOT NULL,content BLOB NOT NULL,sha256 TEXT NOT NULL,source_id TEXT NOT NULL,source_reference TEXT NOT NULL,jurisdiction TEXT NOT NULL,publication_date TEXT NOT NULL,classification TEXT NOT NULL,verification_status TEXT NOT NULL DEFAULT 'pending',status TEXT NOT NULL DEFAULT 'queued',extraction TEXT,extracted_text TEXT,error TEXT,created_at TEXT DEFAULT CURRENT_TIMESTAMP,updated_at TEXT DEFAULT CURRENT_TIMESTAMP,UNIQUE(owner_id,case_id,sha256));
      CREATE INDEX IF NOT EXISTS corpus_jobs ON corpus_documents(owner_id,status,created_at);
      CREATE INDEX IF NOT EXISTS corpus_hash ON corpus_documents(owner_id,sha256);
      CREATE INDEX IF NOT EXISTS corpus_case ON corpus_documents(owner_id,case_id);
      CREATE INDEX IF NOT EXISTS corpus_chunk_hash ON chunks(owner,hash);
      CREATE TABLE IF NOT EXISTS corpus_audit(id INTEGER PRIMARY KEY AUTOINCREMENT,owner_id TEXT NOT NULL,action TEXT NOT NULL,resource_id TEXT,detail TEXT,created_at TEXT DEFAULT CURRENT_TIMESTAMP);
      CREATE TABLE IF NOT EXISTS corpus_evaluations(id TEXT PRIMARY KEY,owner_id TEXT NOT NULL,organization_id TEXT,access_scope TEXT DEFAULT 'private',question TEXT NOT NULL,expected TEXT NOT NULL,expected_source TEXT NOT NULL,model TEXT NOT NULL,answer TEXT,metrics TEXT,review TEXT,created_at TEXT DEFAULT CURRENT_TIMESTAMP);
      CREATE TABLE IF NOT EXISTS corpus_settings(key TEXT PRIMARY KEY,value TEXT NOT NULL);
      UPDATE corpus_documents SET status='queued' WHERE status='processing';`);
    const columns=this.db.prepare('PRAGMA table_info(corpus_documents)').all();if(!columns.some(column=>column.name==='metadata_suggestions'))this.db.exec('ALTER TABLE corpus_documents ADD COLUMN metadata_suggestions TEXT');
    this.db.prepare("UPDATE corpus_evaluations SET metrics=? WHERE metrics LIKE '%\"status\":\"running\"%'").run(JSON.stringify({status:'interrupted',error:'Server restarted. Run the evaluation again.'}));
  }
  audit(action:string,id='',detail=''){this.db.prepare('INSERT INTO corpus_audit(owner_id,action,resource_id,detail) VALUES(?,?,?,?)').run(LOCAL_OWNER,action,id,detail.slice(0,1000));}
  intake(input:Intake){
    const bytes=Buffer.from(input.content,'base64');
    if(!bytes.length||bytes.length>5*1024*1024)throw Error('Choose a nonempty file up to 5 MB.');
    if(!/\.(pdf|docx|txt|md|csv|json|tsv)$/i.test(input.name))throw Error('Supported documents: PDF, DOCX, TXT, MD, CSV, JSON, TSV.');
    const hash=digest(bytes);
    const existing=input.caseId?this.db.prepare('SELECT id,case_id,status FROM corpus_documents WHERE owner_id=? AND case_id=? AND sha256=?').get(LOCAL_OWNER,input.caseId,hash):this.db.prepare('SELECT id,case_id,status FROM corpus_documents WHERE owner_id=? AND sha256=?').get(LOCAL_OWNER,hash);
    if(existing)return {...existing,duplicate:true};
    const id=randomUUID(),caseId=input.caseId||randomUUID();
    this.db.exec('BEGIN IMMEDIATE');
    try{
      this.db.prepare('INSERT OR IGNORE INTO corpus_sources(id,owner_id,reference) VALUES(?,?,?)').run(randomUUID(),LOCAL_OWNER,input.source);
      const source=this.db.prepare('SELECT id FROM corpus_sources WHERE owner_id=? AND reference=?').get(LOCAL_OWNER,input.source)!;
      this.db.prepare('INSERT INTO corpus_documents(id,owner_id,case_id,title,name,mime_type,content,sha256,source_id,source_reference,jurisdiction,publication_date,classification) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)').run(id,LOCAL_OWNER,caseId,input.caseTitle||input.name,input.name,input.mimeType,bytes,hash,String(source.id),input.source,input.jurisdiction,input.publicationDate||'',input.classification);
      this.audit('queued',id,input.name);this.db.exec('COMMIT');
      return {id,case_id:caseId,status:'queued',duplicate:false};
    }catch(error){this.db.exec('ROLLBACK');throw error;}
  }
  paused(){return this.db.prepare("SELECT value FROM corpus_settings WHERE key='paused'").get()?.value==='true';}
  setPaused(paused:boolean){this.db.prepare("INSERT OR REPLACE INTO corpus_settings VALUES('paused',?)").run(String(paused));this.audit(paused?'paused':'resumed');}
  async processNext(signal?:AbortSignal){
    if(this.paused())return false;
    const row=this.db.prepare("SELECT * FROM corpus_documents WHERE owner_id=? AND status='queued' ORDER BY created_at,id LIMIT 1").get(LOCAL_OWNER) as unknown as CorpusRow|undefined;
    if(!row)return false;
    this.db.prepare("UPDATE corpus_documents SET status='processing',updated_at=CURRENT_TIMESTAMP WHERE id=?").run(row.id);
    const started=Date.now();
    try{
      signal?.throwIfAborted();
      const cached=this.db.prepare("SELECT extracted_text,extraction FROM corpus_documents WHERE owner_id=? AND sha256=? AND id<>? AND extracted_text IS NOT NULL AND status IN ('indexed','partial') LIMIT 1").get(LOCAL_OWNER,row.sha256,row.id);
      const document=cached?{text:String(cached.extracted_text),original:{extraction:String(cached.extraction)}}:await extractEvidenceFile({name:row.name,mimeType:row.mime_type,kind:'binary',content:Buffer.from(row.content).toString('base64')},LOCAL_OWNER,signal);
      signal?.throwIfAborted();
      const extraction=document.original?.extraction||'unknown';
      const status=extraction==='needs transcription'?'needs_transcription':extraction.startsWith('partial')?'partial':'indexed';
      if(status!=='needs_transcription')this.index.index(LOCAL_OWNER,row.case_id,[{id:row.id,name:row.title,text:document.text,source:row.source_reference,date:row.publication_date,type:row.name.split('.').at(-1),jurisdiction:row.jurisdiction,classification:'evidence',verification:row.verification_status}]);
      const suggestions:Record<string,string>={};
      for(const [key,pattern] of Object.entries({caseTitle:/^\s*(?:case title|title)\s*[:\-]\s*(.{3,180})$/im,caseNumber:/^\s*(?:case (?:no|number|id)\.?|appeal no\.?)\s*[:\-]\s*(.{2,120})$/im,jurisdiction:/^\s*jurisdiction\s*[:\-]\s*(.{2,100})$/im,date:/^\s*(?:publication date|judgment date|date)\s*[:\-]\s*(.{2,60})$/im})){const match=document.text.match(pattern);if(match)suggestions[key]=match[1].trim();}
      this.db.prepare('UPDATE corpus_documents SET status=?,extraction=?,extracted_text=?,metadata_suggestions=?,error=NULL,updated_at=CURRENT_TIMESTAMP WHERE id=?').run(status,extraction,document.text,JSON.stringify(suggestions),row.id);
      this.audit(status,row.id,Date.now()-started+' ms');return true;
    }catch(error){
      const status=signal?.aborted?'queued':'failed';
      this.db.prepare('UPDATE corpus_documents SET status=?,error=?,updated_at=CURRENT_TIMESTAMP WHERE id=?').run(status,error instanceof Error?error.message:'Extraction failed',row.id);
      this.audit(status,row.id);return true;
    }
  }
  retry(id:string){const result=this.db.prepare("UPDATE corpus_documents SET status='queued',error=NULL WHERE id=? AND owner_id=? AND status='failed'").run(id,LOCAL_OWNER);if(result.changes)this.audit('retry',id);return result.changes>0;}
  review(id:string,status:'pending'|'source_reviewed'|'rejected'){
    const result=this.db.prepare('UPDATE corpus_documents SET verification_status=?,updated_at=CURRENT_TIMESTAMP WHERE id=? AND owner_id=?').run(status,id,LOCAL_OWNER);
    if(result.changes){this.db.prepare('UPDATE chunks SET verification=? WHERE document_id=? AND owner=?').run(status,id,LOCAL_OWNER);this.audit('document_review',id,status);}return result.changes>0;
  }
  reviewSource(id:string,status:'pending'|'source_reviewed'|'rejected'){
    const result=this.db.prepare('UPDATE corpus_sources SET verification_status=? WHERE id=? AND owner_id=?').run(status,id,LOCAL_OWNER);
    if(result.changes)this.audit('source_review',id,status);return result.changes>0;
  }
  stats(){
    const counts=this.db.prepare('SELECT status,count(*) AS count FROM corpus_documents WHERE owner_id=? GROUP BY status').all(LOCAL_OWNER);
    const cases=this.db.prepare('SELECT count(DISTINCT case_id) AS count FROM corpus_documents WHERE owner_id=?').get(LOCAL_OWNER)!;
    const chunks=this.db.prepare('SELECT count(*) AS count FROM chunks WHERE owner=?').get(LOCAL_OWNER)!;
    const embedded=this.db.prepare('SELECT count(*) AS count FROM chunks c JOIN embeddings e ON e.owner=c.owner AND e.hash=c.hash AND e.model=? WHERE c.owner=?').get(process.env.OPENEX_EMBEDDING_MODEL||'embeddinggemma:300m',LOCAL_OWNER)!;
    return {counts,cases:Number(cases.count),chunks:Number(chunks.count),embedded:Number(embedded.count),paused:this.paused()};
  }
  list(offset=0,search=''){
    return this.db.prepare('SELECT id,case_id,title,name,sha256,source_id,source_reference,jurisdiction,publication_date,classification,verification_status,status,extraction,error,metadata_suggestions,created_at FROM corpus_documents WHERE owner_id=? AND (title LIKE ? OR name LIKE ? OR case_id=?) ORDER BY created_at DESC,id LIMIT 50 OFFSET ?').all(LOCAL_OWNER,'%'+search+'%','%'+search+'%',search,offset);
  }
  sources(offset=0){return this.db.prepare('SELECT id,reference,verification_status,created_at FROM corpus_sources WHERE owner_id=? ORDER BY created_at DESC LIMIT 50 OFFSET ?').all(LOCAL_OWNER,offset);}
  logs(offset=0){return this.db.prepare('SELECT action,resource_id,detail,created_at FROM corpus_audit WHERE owner_id=? ORDER BY id DESC LIMIT 100 OFFSET ?').all(LOCAL_OWNER,offset);}
  original(id:string){return this.db.prepare('SELECT name,content,mime_type FROM corpus_documents WHERE owner_id=? AND id=?').get(LOCAL_OWNER,id);}
  async search(query:string,options:{jurisdiction?:string;verifiedOnly?:boolean;semantic?:boolean}={},signal?:AbortSignal){
    const started=Date.now();
    const terms=[...new Set(query.match(/[\p{L}\p{M}\p{N}]{2,}/gu)||[])].slice(0,32);
    const args=[LOCAL_OWNER,options.jurisdiction||'',options.jurisdiction||''];
    const filter="c.owner=? AND (?='' OR d.jurisdiction=?) AND d.status IN ('indexed','partial') AND d.verification_status<>'rejected' AND s.verification_status<>'rejected'"+(options.verifiedOnly?" AND d.verification_status='source_reviewed' AND s.verification_status='source_reviewed'":'');
    const columns='c.id,c.document_id,c.case_id,c.title,c.body,c.page,c.offset,c.source,c.publication_date,c.jurisdiction,d.verification_status AS verification,s.verification_status AS source_status';
    const joins='JOIN corpus_documents d ON d.id=c.document_id JOIN corpus_sources s ON s.id=d.source_id';
    const lexical=terms.length?this.db.prepare(`SELECT ${columns},bm25(lexical) AS score FROM lexical JOIN chunks c ON c.id=lexical.id ${joins} WHERE lexical MATCH ? AND ${filter} ORDER BY score LIMIT 100`).all(terms.map(term=>'"'+term+'"').join(' OR '),...args) as CatalogHit[]:[];
    let vector:CatalogHit[]=[];let cacheHit=false;
    if(options.semantic){
      const model=process.env.OPENEX_EMBEDDING_MODEL||'embeddinggemma:300m';
      // Bounded semantic candidates: lexical shortlist plus a bounded corpus sample.
      const ids=lexical.map(hit=>hit.id);
      const shortlist=ids.length?this.db.prepare(`SELECT ${columns},e.vector,0 AS score FROM chunks c ${joins} JOIN embeddings e ON e.owner=c.owner AND e.hash=c.hash AND e.model=? WHERE ${filter} AND c.id IN (${ids.map(()=>'?').join(',')})`).all(model,...args,...ids) as CatalogHit[]:[];
      const extra=this.db.prepare(`SELECT ${columns},e.vector,0 AS score FROM chunks c ${joins} JOIN embeddings e ON e.owner=c.owner AND e.hash=c.hash AND e.model=? WHERE ${filter} ORDER BY c.id LIMIT 300`).all(model,...args) as CatalogHit[];
      const candidates=[...new Map([...shortlist,...extra].map(hit=>[hit.id,hit])).values()];
      if(candidates.length)try{
        const hash=digest(Buffer.from(query));const cached=this.db.prepare('SELECT vector FROM query_cache WHERE owner=? AND hash=? AND model=? AND created>?').get(LOCAL_OWNER,hash,model,Date.now()-86400000);
        let embedding:number[];if(cached){embedding=JSON.parse(String(cached.vector));cacheHit=true;}else{[embedding]=await localEmbed([query],signal);this.db.prepare('INSERT OR REPLACE INTO query_cache VALUES(?,?,?,?,?)').run(LOCAL_OWNER,hash,model,JSON.stringify(embedding),Date.now());}
        vector=candidates.map(hit=>{const v=JSON.parse(hit.vector!) as number[];let dot=0,a=0,b=0;for(let i=0;i<Math.min(v.length,embedding.length);i++){dot+=v[i]*embedding[i];a+=v[i]**2;b+=embedding[i]**2;}const {vector:_,...rest}=hit;return {...rest,score:a&&b?dot/Math.sqrt(a*b):0};}).sort((a,b)=>b.score-a.score).slice(0,24);
      }catch(error){signal?.throwIfAborted();console.warn('Corpus vectors deferred:',error instanceof Error?error.message:error);}
    }
    const hits=reciprocalRankFusion(lexical,vector).slice(0,12);
    return {hits,semantic:vector.length>0,cacheHit,latencyMs:Date.now()-started};
  }
  createEvaluation(question:string,expected:string,expectedSource:string,model:string){const id=randomUUID();this.db.prepare('INSERT INTO corpus_evaluations(id,owner_id,question,expected,expected_source,model) VALUES(?,?,?,?,?,?)').run(id,LOCAL_OWNER,question,expected,expectedSource,model);this.audit('evaluation_created',id);return id;}
  evaluations(){return this.db.prepare('SELECT * FROM corpus_evaluations WHERE owner_id=? ORDER BY created_at DESC LIMIT 100').all(LOCAL_OWNER);}
  evaluation(id:string){return this.db.prepare('SELECT * FROM corpus_evaluations WHERE id=? AND owner_id=?').get(id,LOCAL_OWNER);}
  saveEvaluation(id:string,answer:string,metrics:unknown){this.db.prepare('UPDATE corpus_evaluations SET answer=?,metrics=?,review=NULL WHERE id=? AND owner_id=?').run(answer,JSON.stringify(metrics),id,LOCAL_OWNER);this.audit('evaluation_executed',id);}
  reviewEvaluation(id:string,review:unknown){this.db.prepare('UPDATE corpus_evaluations SET review=? WHERE id=? AND owner_id=?').run(JSON.stringify(review),id,LOCAL_OWNER);this.audit('evaluation_reviewed',id);}
  async createBackup(){
    const directory=join(corpusDirectory(),'backups');mkdirSync(directory,{recursive:true});const id=randomUUID()+'.sqlite';
    await backup(this.db,join(directory,id));this.audit('backup_created',id);return id;
  }
  backups(){const directory=join(corpusDirectory(),'backups');return existsSync(directory)?readdirSync(directory).filter(name=>/^[a-f0-9-]{36}\.sqlite$/.test(name)):[];}
  backupPath(id:string){if(!/^[a-f0-9-]{36}\.sqlite$/.test(id)||!this.backups().includes(id))throw Error('Backup not found');return join(corpusDirectory(),'backups',id);}
  restore(id:string){
    const source=new DatabaseSync(this.backupPath(id),{readOnly:true});let restored=0;
    try{
      this.db.exec('BEGIN IMMEDIATE');
      try{
        for(const row of source.prepare('SELECT * FROM corpus_sources WHERE owner_id=?').iterate(LOCAL_OWNER))this.db.prepare('INSERT OR IGNORE INTO corpus_sources(id,owner_id,organization_id,access_scope,reference,verification_status,created_at) VALUES(?,?,?,?,?,?,?)').run(row.id,row.owner_id,row.organization_id,row.access_scope,row.reference,row.verification_status,row.created_at);
        for(const row of source.prepare('SELECT * FROM corpus_documents WHERE owner_id=?').iterate(LOCAL_OWNER)){
          const sourceId=this.db.prepare('SELECT id FROM corpus_sources WHERE owner_id=? AND reference=?').get(LOCAL_OWNER,row.source_reference)?.id;
          if(!sourceId)throw Error('Backup contains missing source');
          restored+=Number(this.db.prepare("INSERT OR IGNORE INTO corpus_documents(id,owner_id,organization_id,access_scope,case_id,title,name,mime_type,content,sha256,source_id,source_reference,jurisdiction,publication_date,classification,verification_status,status,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,'queued',?)").run(row.id,row.owner_id,row.organization_id,row.access_scope,row.case_id,row.title,row.name,row.mime_type,row.content,row.sha256,sourceId,row.source_reference,row.jurisdiction,row.publication_date,row.classification,row.verification_status,row.created_at).changes);
        }
        for(const row of source.prepare('SELECT * FROM corpus_evaluations WHERE owner_id=?').iterate(LOCAL_OWNER))this.db.prepare('INSERT OR IGNORE INTO corpus_evaluations VALUES(?,?,?,?,?,?,?,?,?,?,?,?)').run(row.id,row.owner_id,row.organization_id,row.access_scope,row.question,row.expected,row.expected_source,row.model,row.answer,row.metrics,row.review,row.created_at);
        this.audit('backup_restored',id,String(restored));this.db.exec('COMMIT');
      }catch(error){this.db.exec('ROLLBACK');throw error;}
    }finally{source.close();}
    return restored;
  }
  close(){this.index.close();}
}
let store:CorpusStore|undefined;
export function corpusStore(){return store??=new CorpusStore(join(corpusDirectory(),'corpus-v1.sqlite'));}
export function startCorpusWorker(){
  if(process.env.OPENEX_CORPUS_WORKER==='false')return;
  const timer=setInterval(async()=>{
    const signal=AbortSignal.timeout(20000);const slot=tryAcquireBackground(signal);if(!slot)return;
    const release=await slot;try{
      const corpus=corpusStore();if(corpus.paused())return;
      let processed=false;for(let i=0;i<4&&!signal.aborted;i++){const next=await corpus.processNext(signal);if(!next)break;processed=true;}if(!processed&&!signal.aborted)await corpus.index.embedBatch(signal);
    }catch(error){console.warn('Corpus job deferred:',error instanceof Error?error.message:error);}finally{release();}
  },2500);timer.unref();
}
