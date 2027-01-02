import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {zipSync,strToU8} from 'fflate';
import {CorpusStore} from './corpus';
import {extractEvidenceFile} from './evidence-files';

const intake=(name:string,text:string,extra:Record<string,unknown>={})=>({name,mimeType:'text/plain',content:Buffer.from(text).toString('base64'),source:'Synthetic registry',jurisdiction:'Bangladesh',classification:'case study',...extra});
test('durable corpus queues, deduplicates, resumes and filters reviewed sources',async()=>{
  const dir=mkdtempSync(join(tmpdir(),'openex-corpus-test-'));const file=join(dir,'corpus.sqlite');
  let store=new CorpusStore(file);
  try{
    const first=store.intake(intake('receipt.txt','[Page 2]\nInvoice A paid on June 1.'));
    assert.equal(first.duplicate,false);
    assert.equal(store.intake(intake('receipt-copy.txt','[Page 2]\nInvoice A paid on June 1.')).duplicate,true);
    store.db.prepare("UPDATE corpus_documents SET status='processing' WHERE id=?").run(String(first.id));
    store.close();store=new CorpusStore(file);
    assert.equal(store.stats().counts[0].status,'queued');
    assert.equal(await store.processNext(),true);
    const result=await store.search('invoice');
    assert.equal(result.hits[0].page,2);
    assert.equal(result.hits[0].verification,'pending');
    assert.equal((await store.search('invoice',{verifiedOnly:true})).hits.length,0);
    const source=store.sources()[0];store.reviewSource(String(source.id),'source_reviewed');store.review(String(first.id),'source_reviewed');
    assert.equal((await store.search('invoice',{verifiedOnly:true})).hits.length,1);
    assert.equal((await store.search('invoice',{jurisdiction:'Other'})).hits.length,0);
    store.reviewSource(String(source.id),'rejected');
    assert.equal((await store.search('invoice')).hits.length,0);
    assert.equal(store.original(String(first.id))?.name,'receipt.txt');
    store.setPaused(true);assert.equal(await store.processNext(),false);
  }finally{store.close();rmSync(dir,{recursive:true,force:true});}
});
test('DOCX extraction preserves paragraph structure without fictional pages',async()=>{
  const xml='<w:document xmlns:w="x"><w:body><w:p><w:r><w:t>Invoice &amp; receipt</w:t></w:r></w:p><w:p><w:r><w:t>June 1</w:t></w:r></w:p></w:body></w:document>';
  const data=zipSync({'word/document.xml':strToU8(xml)});
  const document=await extractEvidenceFile({name:'case.docx',mimeType:'application/vnd.openxmlformats-officedocument.wordprocessingml.document',kind:'binary',content:Buffer.from(data).toString('base64')});
  assert.equal(document.original?.extraction,'DOCX text');assert.match(document.text,/\[Paragraph 1\] Invoice & receipt/);assert.match(document.text,/\[Paragraph 2\] June 1/);
});
test('backup snapshot and nondestructive recovery restore original and review metadata',async()=>{
  const dir=mkdtempSync(join(tmpdir(),'openex-backup-test-'));const previous=process.env.OPENEX_CORPUS_DIR;process.env.OPENEX_CORPUS_DIR=dir;
  const original=new CorpusStore(join(dir,'original.sqlite')),restore=new CorpusStore(join(dir,'restore.sqlite'));
  try{
    const doc=original.intake(intake('sample.txt','Synthetic legal receipt'));await original.processNext();original.review(String(doc.id),'source_reviewed');
    const evaluation=original.createEvaluation('When was payment recorded?','June','Synthetic registry','argus');
    const id=await original.createBackup();assert.ok(original.backups().includes(id));
    assert.equal(restore.restore(id),1);assert.equal(restore.restore(id),0);
    assert.equal(restore.original(String(doc.id))?.name,'sample.txt');
    assert.equal(restore.list()[0].verification_status,'source_reviewed');
    assert.equal(restore.evaluation(evaluation)?.question,'When was payment recorded?');
    assert.equal(await restore.processNext(),true);assert.equal((await restore.search('legal')).hits.length,1);
  }finally{original.close();restore.close();if(previous===undefined)delete process.env.OPENEX_CORPUS_DIR;else process.env.OPENEX_CORPUS_DIR=previous;rmSync(dir,{recursive:true,force:true});}
});
