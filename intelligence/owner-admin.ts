import { randomBytes, timingSafeEqual } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { cpus, freemem, totalmem } from 'node:os';
import type { Express, Request, Response, NextFunction } from 'express';
import { z } from 'zod';
import { corpusDirectory, corpusStore, startCorpusWorker } from './corpus';
import { acquireInference, selectModel } from './ox-core';

const sessions=new Map<string,number>();
const cookieName='openex_owner';
const local=(req:Request)=>['127.0.0.1','::1','::ffff:127.0.0.1'].includes(req.socket.remoteAddress||'');
function cookie(req:Request){return req.headers.cookie?.split(';').map(s=>s.trim()).find(s=>s.startsWith(cookieName+'='))?.slice(cookieName.length+1)||'';}
export function ownerAuthorized(req:Request){
  const key=cookie(req),expires=sessions.get(key);
  if(!expires||expires<Date.now()){if(key)sessions.delete(key);return false;}return local(req);
}
function ownerKey(){
  const filename=join(corpusDirectory(),'owner-key.txt');mkdirSync(dirname(filename),{recursive:true});
  try{writeFileSync(filename,randomBytes(32).toString('hex')+'\n',{flag:'wx',mode:0o600});}catch(error){if((error as NodeJS.ErrnoException).code!=='EEXIST')throw error;}
  return readFileSync(filename,'utf8').trim();
}
function validKey(value:string,expected:string){const a=Buffer.from(value),b=Buffer.from(expected);return a.length===b.length&&timingSafeEqual(a,b);}
const reviewStatus=z.enum(['pending','source_reviewed','rejected']);
const offset=(req:Request)=>Math.max(0,Math.min(100000,Number(req.query.offset)||0));
const evaluationRuns=new Set<string>();
function cpuSnapshot(){return cpus().reduce((total,cpu)=>({idle:total.idle+cpu.times.idle,sum:total.sum+Object.values(cpu.times).reduce((a,b)=>a+b,0)}),{idle:0,sum:0});}
let previousCpu=cpuSnapshot();
function cpuUsage(){const next=cpuSnapshot(),delta=next.sum-previousCpu.sum,idle=next.idle-previousCpu.idle;previousCpu=next;return delta>0?Math.round(100*(1-idle/delta)):undefined;}
async function runEvaluation(id:string,req:Request){
  const store=corpusStore();const example=store.evaluation(id);
  if(!example||evaluationRuns.has(id))return;
  evaluationRuns.add(id);const started=Date.now();const startRam=totalmem()-freemem();
  try{
    store.saveEvaluation(id,'',{status:'running'});
    const response=await fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/api/search',{method:'POST',headers:{'Content-Type':'application/json',Cookie:req.headers.cookie||''},signal:AbortSignal.timeout(9*60000),body:JSON.stringify({query:String(example.question),model:String(example.model),mode:'research',caseId:'owner-eval-'+id})});
    if(!response.ok||!response.body)throw Error('Evaluation request HTTP '+response.status);
    const reader=response.body.getReader(),decoder=new TextDecoder();let buffer='',final:any;
    while(true){const {done,value}=await reader.read();if(done)break;buffer+=decoder.decode(value,{stream:true});const frames=buffer.split('\n\n');buffer=frames.pop()||'';for(const frame of frames){if(!frame.startsWith('data:'))continue;const event=JSON.parse(frame.slice(5));if(event.type==='error')throw Error(event.error);if(event.type==='done')final=event;}}
    if(!final)throw Error('Evaluation ended before completion');
    const answer=String(final.cleanText||'');
    const normalized=(text:string)=>text.toLowerCase().replace(/\s+/g,' ').trim();
    const expected=String(example.expected).split('|').map(v=>normalized(v)).filter(Boolean);
    const matched=expected.filter(value=>normalized(answer).includes(value)).length;
    store.saveEvaluation(id,answer,{status:'completed',elapsedMs:Date.now()-started,expectedPhraseMatches:matched,expectedPhraseCount:expected.length,expectedSourcePresent:normalized(answer).includes(normalized(String(example.expected_source))),ramAtStart:startRam,ramAtEnd:totalmem()-freemem(),progress:final.progress});
  }catch(error){store.saveEvaluation(id,'',{status:'failed',elapsedMs:Date.now()-started,error:error instanceof Error?error.message:'Evaluation failed'});}
  finally{evaluationRuns.delete(id);}
}
export function installOwnerRoutes(app:Express){
  if(process.env.OPENEX_OWNER_DISABLED==='true')return;
  const secret=ownerKey();
  startCorpusWorker();
  let attempts=0,windowStart=Date.now();
  app.use('/api/owner',(req,res,next)=>{
    if(!local(req)){res.status(403).json({error:'Owner administration is local only.'});return;}
    const origin=req.get('origin');if(origin&&origin!==req.protocol+'://'+req.get('host')){res.status(403).json({error:'Invalid origin.'});return;}next();
  });
  app.get('/api/owner/session',(req,res)=>res.json({authenticated:ownerAuthorized(req)}));
  app.post('/api/owner/login',(req,res)=>{
    if(Date.now()-windowStart>60000){attempts=0;windowStart=Date.now();}
    if(attempts>=5){res.status(429).json({error:'Too many attempts. Wait one minute.'});return;}
    const value=String(req.body?.key||'');if(!validKey(value,secret)){attempts++;res.status(401).json({error:'Invalid owner key.'});return;}
    attempts=0;const token=randomBytes(32).toString('hex');sessions.set(token,Date.now()+12*3600000);
    res.cookie(cookieName,token,{httpOnly:true,sameSite:'strict',path:'/',maxAge:12*3600000});corpusStore().audit('owner_login');res.json({ok:true});
  });
  app.use('/api/owner',(req,res,next)=>{if(!ownerAuthorized(req)){res.status(401).json({error:'Owner sign-in required.'});return;}next();});
  const route=(method:'get'|'post',path:string,handler:(req:Request,res:Response)=>unknown)=>{
    app[method]('/api/owner'+path,(req,res)=>{Promise.resolve().then(()=>handler(req,res)).catch(error=>{if(!res.headersSent)res.status(error instanceof z.ZodError?400:500).json({error:error instanceof z.ZodError?'Invalid request fields.':error instanceof Error?error.message:'Owner request failed.'});});});
  };
  route('post','/logout',(req,res)=>{sessions.delete(cookie(req));res.clearCookie(cookieName,{path:'/'});res.json({ok:true});});
  route('get','/overview',async(_req,res)=>{
    const url=new URL(process.env.OLLAMA_BASE_URL||'http://127.0.0.1:11434');
    let models:unknown[]=[],loaded:unknown[]=[],connected=false;
    if(['localhost','127.0.0.1','[::1]'].includes(url.hostname))try{
      const [tags,ps]=await Promise.all(['/api/tags','/api/ps'].map(path=>fetch(new URL(path,url),{signal:AbortSignal.timeout(2500)})));
      if(tags.ok){models=(await tags.json() as {models:unknown[]}).models;connected=true;}if(ps.ok)loaded=(await ps.json() as {models:unknown[]}).models;
    }catch{/* show offline */}
    res.json({stats:corpusStore().stats(),hardware:{cpu:cpus()[0]?.model,cores:cpus().length,ramTotal:totalmem(),ramFree:freemem(),cpuPercent:cpuUsage()},ollama:{connected,models,loaded},agents:{argus:selectModel('argus'),spectra:selectModel('spectra'),embedding:process.env.OPENEX_EMBEDDING_MODEL||'embeddinggemma:300m'}});
  });
  route('get','/documents',(req,res)=>res.json(corpusStore().list(offset(req),String(req.query.q||'').slice(0,200))));
  route('post','/intake',(req,res)=>{
    const input=z.object({name:z.string().min(1).max(200),mimeType:z.string().max(150),content:z.string().max(7200000),caseTitle:z.string().max(200).optional(),caseId:z.string().regex(/^[a-zA-Z0-9_-]{1,120}$/).optional(),source:z.string().trim().min(2).max(1000),jurisdiction:z.string().trim().min(2).max(100),publicationDate:z.string().max(50).optional(),classification:z.enum(['court record','statute','report','case study','other']),authorized:z.literal(true)}).parse(req.body);
    res.json(corpusStore().intake(input));
  });
  route('post','/pause',(req,res)=>{corpusStore().setPaused(z.object({paused:z.boolean()}).parse(req.body).paused);res.json({ok:true});});
  route('post','/documents/:id/retry',(req,res)=>res.json({ok:corpusStore().retry(req.params.id)}));
  route('post','/documents/:id/review',(req,res)=>res.json({ok:corpusStore().review(req.params.id,reviewStatus.parse(req.body.status))}));
  route('get','/documents/:id/file',(req,res)=>{const file=corpusStore().original(req.params.id);if(!file){res.status(404).end();return;}res.attachment(String(file.name));res.type('application/octet-stream');res.send(Buffer.from(file.content as Uint8Array));});
  route('get','/sources',(req,res)=>res.json(corpusStore().sources(offset(req))));
  route('post','/sources/:id/review',(req,res)=>res.json({ok:corpusStore().reviewSource(req.params.id,reviewStatus.parse(req.body.status))}));
  route('get','/logs',(req,res)=>res.json(corpusStore().logs(offset(req))));
  route('post','/search',async(req,res)=>{
    const input=z.object({query:z.string().trim().min(1).max(2000),jurisdiction:z.string().max(100).optional(),verifiedOnly:z.boolean().optional(),semantic:z.boolean().optional()}).parse(req.body);
    const signal=AbortSignal.timeout(20000);let release:(()=>void)|undefined;
    try{if(input.semantic)release=await acquireInference(signal,()=>{});res.json(await corpusStore().search(input.query,input,signal));}finally{release?.();}
  });
  route('get','/evaluations',(_req,res)=>res.json(corpusStore().evaluations()));
  route('post','/evaluations',(req,res)=>{const input=z.object({question:z.string().trim().min(5).max(4000),expected:z.string().trim().min(1).max(4000),expectedSource:z.string().trim().min(1).max(500),model:z.enum(['argus','spectra','dual'])}).parse(req.body);res.json({id:corpusStore().createEvaluation(input.question,input.expected,input.expectedSource,input.model)});});
  route('post','/evaluations/:id/run',(req,res)=>{if(!corpusStore().evaluation(req.params.id)){res.status(404).json({error:'Example not found'});return;}if(evaluationRuns.size){res.status(409).json({error:'An evaluation is already running.'});return;}void runEvaluation(req.params.id,req);res.status(202).json({ok:true});});
  route('post','/evaluations/:id/review',(req,res)=>{const grade=z.object({evidence:z.number().min(0).max(1),citation:z.number().min(0).max(1),timeline:z.number().min(0).max(1),legal:z.number().min(0).max(1),hallucination:z.number().min(0).max(1),retrieval:z.number().min(0).max(1),notes:z.string().max(3000)}).parse(req.body);corpusStore().reviewEvaluation(req.params.id,grade);res.json({ok:true});});
  route('get','/backups',(_req,res)=>res.json(corpusStore().backups()));
  route('post','/backups',async(_req,res)=>res.json({id:await corpusStore().createBackup()}));
  route('get','/backups/:id',(req,res)=>{res.download(corpusStore().backupPath(req.params.id));});
  route('post','/backups/:id/restore',(req,res)=>{z.object({confirmed:z.literal(true)}).parse(req.body);res.json({restored:corpusStore().restore(req.params.id)});});
}
