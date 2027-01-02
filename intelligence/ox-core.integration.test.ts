import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';

test('HTTP SSE integrates MySQL evidence, sequential mocked Ollama passes, metrics, cache and errors', {timeout:45000}, async()=>{
  const models=['qwen3.5:4b','adrienbrault/saul-instruct-v1:Q4_K_M'];
  const calls:{model:string;messages:{content:string}[]}[]=[];
  let fail=false;
  let failSpectra=false;
  let transient=false;
  const mock=createServer(async(req,res)=>{
    if(req.url==='/api/tags'){res.end(JSON.stringify({models:models.map(name=>({name}))}));return;}
    if(req.url==='/api/ps'){res.end(JSON.stringify({models:[{size_vram:0}]}));return;}
    if(req.url!=='/api/chat'){res.statusCode=404;res.end();return;}
    const chunks:Buffer[]=[];for await(const chunk of req)chunks.push(Buffer.from(chunk));
    const body=JSON.parse(Buffer.concat(chunks).toString());
    calls.push(body);assert.equal(body.options.num_ctx,4096);
    if(transient){transient=false;res.statusCode=503;res.end('temporary failure');return;}
    if(fail||failSpectra&&body.model===models[1]){res.statusCode=500;res.end('synthetic inference failure');return;}
    res.setHeader('Content-Type','application/x-ndjson');
    await delay(20);
    res.write(JSON.stringify({model:body.model,message:{content:'Synthetic assessment E1.'},done:false})+'\n');
    await delay(20);
    res.end(JSON.stringify({model:body.model,done:true,load_duration:1000000,prompt_eval_count:50,eval_count:5,eval_duration:25000000})+'\n');
  });
  mock.listen(0,'127.0.0.1');await once(mock,'listening');
  const mockPort=(mock.address() as {port:number}).port;
  const reservation=createServer();reservation.listen(0,'127.0.0.1');await once(reservation,'listening');
  const port=(reservation.address() as {port:number}).port;await new Promise<void>(resolve=>reservation.close(()=>resolve()));
  const child=spawn(process.execPath,['--import','tsx','server.ts'],{env:{...process.env,PORT:String(port),NODE_ENV:'production',OLLAMA_BASE_URL:'http://127.0.0.1:'+mockPort,OPENEX_INTELLIGENCE_MODEL:models[0],OPENEX_LEGAL_MODEL:models[1],OPENEX_INLINE_SEMANTIC:'false',OPENEX_BACKGROUND_INDEX:'false',OPENEX_OWNER_DISABLED:'true',OPENEX_RAG_PATH:':memory:',QDRANT_ENABLED:'false'},stdio:['ignore','pipe','pipe'],windowsHide:true});
  let logs='';child.stdout.on('data',chunk=>{logs+=chunk;});child.stderr.on('data',chunk=>{logs+=chunk;});
  const base='http://127.0.0.1:'+port;
  const caseId='performance-test-'+randomUUID();
  let cookie='';
  try{
    let ready=false;
    for(let i=0;i<100;i++){try{const r=await fetch(base+'/api/health',{signal:AbortSignal.timeout(500)});if(r.ok){ready=true;break;}}catch{}if(child.exitCode!==null)break;await delay(150);}
    assert.ok(ready,'Test server did not start: '+logs);
    const session=await fetch(base+'/api/auth/session');
    assert.equal(session.status,200);
    cookie=session.headers.getSetCookie().find(value=>value.startsWith('openex_guest='))!.split(';')[0];
    const headers={'Content-Type':'application/json',Cookie:cookie};
    const attachment={name:'synthetic.txt',mimeType:'text/plain',kind:'text',content:'RAW_DOCUMENT_SENTINEL: invoice A was paid on 1 June.'};
    const request=async()=>{
      const started=performance.now();
      const r=await fetch(base+'/api/search',{method:'POST',headers,body:JSON.stringify({caseId,query:'Review invoice A',model:'dual',mode:'research',attachments:[attachment,{...attachment,name:'second.txt',content:'Synthetic second document'}]}),signal:AbortSignal.timeout(10000)});
      assert.equal(r.status,200);
      const reader=r.body!.getReader();const decoder=new TextDecoder();let buffer='';const events:any[]=[];let firstMeta=0,firstDelta=0;
      while(true){const {done,value}=await reader.read();if(done)break;buffer+=decoder.decode(value,{stream:true});const frames=buffer.split('\n\n');buffer=frames.pop()||'';for(const frame of frames){if(!frame.startsWith('data:'))continue;const event=JSON.parse(frame.slice(5));events.push(event);if(event.type==='meta'&&!firstMeta)firstMeta=performance.now()-started;if(event.type==='delta'&&!firstDelta)firstDelta=performance.now()-started;}}
      return {events,firstMeta,firstDelta,total:performance.now()-started};
    };
    const first=await request();
    assert.deepEqual(calls.map(c=>c.model),[models[0],models[1],models[0]]);
    assert.ok(!calls[1].messages.some(m=>m.content.includes('RAW_DOCUMENT_SENTINEL')));
    const done=first.events.find(e=>e.type==='done');
    assert.ok(done);
    assert.equal(done.progress.passes.length,3);
    assert.equal(done.progress.cacheHits,0);
    assert.equal(done.progress.rag.chunks,2);
    assert.equal(done.progress.rag.added,2);
    const privateRequest=await fetch(base+'/api/search',{method:'POST',headers,body:JSON.stringify({caseId,query:'Review invoice A',model:'openex-core'})});
    assert.equal(privateRequest.status,400);
    assert.ok(done.progress.taskGraph.every((task:{status:string})=>task.status==='completed'));
    assert.ok(first.firstMeta<first.firstDelta && first.firstDelta<first.total);
    transient=true;
    const second=await request();
    assert.equal(second.events.find(e=>e.type==='done').progress.cacheHits,2);
    assert.ok(second.events.some(e=>e.progress?.argus==='Retrying connection'));
    assert.equal(second.events.find(e=>e.type==='done').progress.rag.reused,2);
    failSpectra=true;
    const interrupted=await request();assert.ok(interrupted.events.some(e=>e.type==='error'));
    failSpectra=false;const callCount=calls.length;
    const resumed=await request();assert.ok(resumed.events.some(e=>e.type==='done'));
    assert.deepEqual(calls.slice(callCount).map(c=>c.model),[models[1],models[0]]);
    assert.ok(resumed.events.some(e=>e.progress?.argus==='Resumed checkpoint'));
    fail=true;
    const failed=await request();
    assert.match(failed.events.find(e=>e.type==='error').error,/synthetic inference failure/);
    const history=await fetch(base+'/api/brain/'+caseId,{headers});
    const brain=await history.json();
    assert.equal(brain.evidence.length,2);
    assert.ok(brain.proposals.some((proposal:{status:string})=>proposal.status==='pending'));
    assert.ok(brain.runs.some((r:{status:string})=>r.status==='failed'));
    assert.ok(brain.runs.some((r:{id:string;performance_metrics?:{requestId:string}})=>r.id===done.progress.requestId&&r.performance_metrics?.requestId===r.id));
    console.log(JSON.stringify({mockedHttpBenchmark:{firstProgressMs:Math.round(first.firstMeta),firstOutputMs:Math.round(first.firstDelta),totalMs:Math.round(first.total),repeatTotalMs:Math.round(second.total),coldCacheHits:0,repeatCacheHits:2}}));
  }finally{
    if(cookie)await fetch(base+'/api/data/conversations/'+caseId,{method:'DELETE',headers:{Cookie:cookie},signal:AbortSignal.timeout(5000)}).catch(()=>{});
    child.kill();await new Promise<void>(resolve=>mock.close(()=>resolve()));
  }
});
