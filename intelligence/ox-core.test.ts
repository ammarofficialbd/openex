import assert from 'node:assert/strict';
import { test } from 'node:test';
import { acquireInference, createTrace, evidenceExcerpt, fitPrompt, selectModel } from './ox-core';
import { runIntelligence } from './core';
import { extractEvidenceFile } from './evidence-files';

test('queue is FIFO, cancelled waiters are removed, release is idempotent', async () => {
  const first = await acquireInference(new AbortController().signal,()=>{});
  const cancelled = new AbortController();
  const position: number[]=[];
  const second = acquireInference(cancelled.signal,p=>position.push(p));
  const third = acquireInference(new AbortController().signal,p=>position.push(p));
  cancelled.abort();
  await assert.rejects(second,{name:'AbortError'});
  assert.deepEqual(position,[1,1,2,1]);
  first(); first();
  const release = await third;
  release();
});

test('dual streams ARGUS before SPECTRA and sends only the evidence package to legal analysis', async () => {
  const calls:string[]=[];
  const chunks:string[]=[];
  const stages:string[]=[];
  const raw='RAW_DOCUMENT_SENTINEL';
  const result=await runIntelligence('dual',[{role:'user',content:'Objective: Review\nAuthorized evidence excerpts:\n'+raw}],async(messages,stream,agent)=>{
    calls.push(agent);
    const input=messages.map(message=>message.content).join('\n');
    if(agent==='spectra') {
      assert.ok(chunks.includes('Evidence package'));
      assert.ok(input.includes('Evidence package'));
      assert.ok(!input.includes(raw));
    }
    const text=calls.length===1?'Evidence package':calls.length===2?'Legal analysis':'Verified facts';
    stream(text);
    return {reply:text,model:selectModel(agent)};
  },chunk=>chunks.push(chunk),stage=>stages.push(stage),new AbortController().signal);
  assert.deepEqual(calls,['argus','spectra','argus']);
  assert.equal(stages.length,3);
  assert.ok(result.reply.includes('Human review is required'));
  assert.ok(result.reply.includes('Legal analysis'));
});

test('single-agent paths invoke only their selected agent',async()=>{
  for(const mode of ['argus','spectra'] as const){
    const calls:string[]=[];
    await runIntelligence(mode,[],async(_messages,stream,agent)=>{
      calls.push(agent);stream('answer');return {reply:'answer',model:selectModel(agent)};
    },()=>{},()=>{},new AbortController().signal);
    assert.deepEqual(calls,[mode]);
  }
});

test('cancellation between model passes prevents subsequent inference',async()=>{
  const controller=new AbortController();
  let calls=0;
  await assert.rejects(runIntelligence('dual',[],async()=>{
    calls++;controller.abort();return {reply:'draft',model:'test'};
  },()=>{},()=>{},controller.signal),{name:'AbortError'});
  assert.equal(calls,1);
});

test('keyword excerpts can include relevant text near the end and disclose omissions',()=>{
  const text='Background. '.repeat(500)+'Invoice Z was disputed on June 12.';
  const selected=evidenceExcerpt(text,'Invoice disputed',1200);
  assert.ok(selected.includes('Invoice Z was disputed'));
  assert.ok(selected.includes('Selected excerpts'));
  assert.ok(selected.length<1400);
  assert.equal(evidenceExcerpt('Complete evidence','review',1000),'Complete evidence');
});

test('attachment cache is scoped to owner and preserves original bytes',async()=>{
  const attachment={name:'synthetic.txt',kind:'binary' as const,mimeType:'text/plain',content:Buffer.from('Synthetic evidence').toString('base64')};
  const hits:boolean[]=[];
  const first=await extractEvidenceFile(attachment,'test-owner-one',undefined,hit=>hits.push(hit));
  const second=await extractEvidenceFile(attachment,'test-owner-one',undefined,hit=>hits.push(hit));
  await extractEvidenceFile(attachment,'test-owner-two',undefined,hit=>hits.push(hit));
  assert.deepEqual(hits,[false,true,false]);
  assert.equal(first.text,second.text);
  assert.deepEqual(first.original?.bytes,second.original?.bytes);
});

test('progress includes unique request ID, measured memory and elapsed time',()=>{
  const seen:string[]=[];
  const first=createTrace(progress=>{seen.push(progress.requestId);assert.ok(progress.ramTotalBytes>0);});
  first.update({stage:'Checking'});
  const second=createTrace(progress=>seen.push(progress.requestId));
  second.update();
  assert.notEqual(seen[0],seen[1]);
});

test('context fitting preserves objective, source labels and omission notices',()=>{
  const input=[{role:'system' as const,content:'Respect evidence.'},{role:'user' as const,content:'Objective: Review\nAuthorized evidence excerpts:\nE1 ? First\n'+'\u09AC'.repeat(4500)+'\nE2 ? Second\n'+'\u09AC'.repeat(4500)+'\nReviewed lessons: None.'}];
  const fitted=fitPrompt(input,4096,300).map(message=>message.content).join(' ');
  assert.ok(fitted.includes('Objective: Review'));
  assert.ok(fitted.includes('E1 ? First'));
  assert.ok(fitted.includes('E2 ? Second'));
  assert.ok(fitted.includes('Additional excerpt omitted'));
  assert.ok(fitted.includes('Reviewed lessons: None.'));
  assert.ok(fitted.length<4500);
});

test('quick dual requests use short tasks while research retains study sections',async()=>{
  const prompts:string[]=[];
  const generate=async(messages:{role:string;content:string}[],stream:(text:string)=>void,agent:'argus'|'spectra')=>{
    prompts.push(messages[0].content);stream('Brief assessment');return {reply:'Brief assessment',model:selectModel(agent)};
  };
  await runIntelligence('dual',[],generate,()=>{},()=>{},new AbortController().signal,undefined,true);
  assert.ok(prompts[0].includes('55 words'));
  assert.ok(prompts[1].includes('60 words'));
  assert.ok(prompts[2].includes('exactly three short bullets'));
  prompts.length=0;
  await runIntelligence('dual',[],generate,()=>{},()=>{},new AbortController().signal,'Reference result');
  assert.ok(prompts[2].includes('Lessons learned'));
  assert.ok(prompts[2].includes('Potential questions'));
});
