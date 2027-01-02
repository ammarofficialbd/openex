import assert from 'node:assert/strict';
import {test} from 'node:test';
import {createServer} from 'node:http';
import {once} from 'node:events';
import {spawn} from 'node:child_process';
import {mkdtempSync,readFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {CorpusStore} from './corpus';

test('owner HTTP access, intake, corpus retrieval, evaluation and backup are protected', {timeout:45000},async()=>{
  const directory=mkdtempSync(join(tmpdir(),'openex-owner-http-'));
  let lastPrompt='';
  const mock=createServer(async(req,res)=>{
    if(req.url==='/api/tags'){res.end(JSON.stringify({models:[{name:'qwen3.5:4b'},{name:'adrienbrault/saul-instruct-v1:Q4_K_M'}]}));return;}
    if(req.url==='/api/ps'){res.end(JSON.stringify({models:[]}));return;}
    if(req.url==='/api/chat'){
      const chunks:Buffer[]=[];for await(const chunk of req)chunks.push(Buffer.from(chunk));
      const payload=JSON.parse(Buffer.concat(chunks).toString());lastPrompt=payload.messages.map((m:{content:string})=>m.content).join('\n');
      const reply='June 1, K1.';
      res.write(JSON.stringify({model:payload.model,message:{content:reply},done:false})+'\n');
      res.end(JSON.stringify({model:payload.model,done:true,prompt_eval_count:50,eval_count:5,eval_duration:25000000})+'\n');return;
    }
    res.statusCode=404;res.end();
  });
  mock.listen(0,'127.0.0.1');await once(mock,'listening');const mockPort=(mock.address() as {port:number}).port;
  const reservation=createServer();reservation.listen(0,'127.0.0.1');await once(reservation,'listening');const port=(reservation.address() as {port:number}).port;await new Promise<void>(resolve=>reservation.close(()=>resolve()));
  const base='http://127.0.0.1:'+port;
  const child=spawn(process.execPath,['--import','tsx','server.ts'],{env:{...process.env,PORT:String(port),NODE_ENV:'production',OLLAMA_BASE_URL:'http://127.0.0.1:'+mockPort,OPENEX_CORPUS_DIR:directory,OPENEX_CORPUS_WORKER:'false',OPENEX_BACKGROUND_INDEX:'false',OPENEX_RAG_PATH:':memory:',OPENEX_INLINE_SEMANTIC:'false',QDRANT_ENABLED:'false'},stdio:['ignore','pipe','pipe'],windowsHide:true});
  let logs='';child.stdout.on('data',c=>logs+=c);child.stderr.on('data',c=>logs+=c);
  let cookie='',guest='',evaluationId='';
  const caseId='owner-test-'+crypto.randomUUID();
  async function request(path:string,body?:unknown,authenticated=true){
    return fetch(base+path,{method:body===undefined?'GET':'POST',headers:{'Content-Type':'application/json',Cookie:authenticated?[cookie,guest].filter(Boolean).join('; '):guest},body:body===undefined?undefined:JSON.stringify(body),signal:AbortSignal.timeout(10000)});
  }
  try{
    let ready=false;for(let i=0;i<100;i++){try{if((await fetch(base+'/api/health',{signal:AbortSignal.timeout(500)})).ok){ready=true;break;}}catch{}if(child.exitCode!==null)break;await delay(150);}assert.ok(ready,logs);
    assert.equal((await request('/api/owner/overview',undefined,false)).status,401);
    const invalid=await request('/api/owner/login',{key:'wrong'},false);assert.equal(invalid.status,401);
    const key=readFileSync(join(directory,'owner-key.txt'),'utf8').trim();
    const login=await request('/api/owner/login',{key},false);assert.equal(login.status,200);cookie=login.headers.getSetCookie().find(v=>v.startsWith('openex_owner='))!.split(';')[0];
    const auth=await request('/api/auth/session',undefined,false);guest=auth.headers.getSetCookie().find(v=>v.startsWith('openex_guest='))!.split(';')[0];
    assert.equal((await request('/api/owner/overview')).status,200);
    const payload={name:'receipt.txt',mimeType:'text/plain',content:Buffer.from('[Page 2]\nInvoice A was paid on June 1.').toString('base64'),source:'Synthetic registry',jurisdiction:'Bangladesh',classification:'case study',authorized:true};
    assert.equal((await request('/api/owner/intake',{...payload,authorized:false})).status,400);
    const intake=await request('/api/owner/intake',payload);assert.equal(intake.status,200);const doc=await intake.json();
    const worker=new CorpusStore(join(directory,'corpus-v1.sqlite'));try{assert.equal(await worker.processNext(),true);}finally{worker.close();}
    const search=await (await request('/api/owner/search',{query:'invoice'})).json();assert.equal(search.hits[0].page,2);
    assert.equal((await request('/api/owner/documents/'+doc.id+'/file',undefined,false)).status,401);
    const ownerAnswer=await request('/api/search',{query:'Invoice payment date?',caseId,model:'argus',mode:'quick'});
    const stream=await ownerAnswer.text();assert.ok(stream.includes('Owner knowledge-base references'));assert.ok(lastPrompt.includes('Invoice A was paid on June 1.'));
    const publicAnswer=await request('/api/search',{query:'Invoice payment date?',caseId:caseId+'-guest',model:'argus',mode:'quick'},false);await publicAnswer.text();assert.ok(!lastPrompt.includes('Invoice A was paid on June 1.'));
    const evaluation=await request('/api/owner/evaluations',{question:'Invoice payment date?',expected:'June 1',expectedSource:'Synthetic registry',model:'argus'});evaluationId=(await evaluation.json()).id;
    assert.equal((await request('/api/owner/evaluations/'+evaluationId+'/run',{})).status,202);
    let completed=false;for(let i=0;i<30;i++){const rows=await (await request('/api/owner/evaluations')).json();const row=rows.find((item:{id:string})=>item.id===evaluationId);if(row.metrics&&JSON.parse(row.metrics).status==='completed'){assert.equal(JSON.parse(row.metrics).expectedPhraseMatches,1);assert.equal(JSON.parse(row.metrics).expectedSourcePresent,true);completed=true;break;}await delay(100);}assert.ok(completed,'Evaluation did not finish');
    assert.equal((await request('/api/owner/backups',{})).status,200);
    assert.equal((await request('/api/owner/logout',{})).status,200);
    assert.equal((await request('/api/owner/documents')).status,401);
  }finally{
    for(const id of [caseId,caseId+'-guest',...(evaluationId?['owner-eval-'+evaluationId]:[])])if(guest)await fetch(base+'/api/data/conversations/'+id,{method:'DELETE',headers:{Cookie:guest},signal:AbortSignal.timeout(5000)}).catch(()=>{});
    child.kill();await once(child,'exit').catch(()=>{});await new Promise<void>(resolve=>mock.close(()=>resolve()));rmSync(directory,{recursive:true,force:true});
  }
});
