import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HybridIndex, pageChunks, reciprocalRankFusion } from './hybrid-rag';
test('page chunks retain original page and offset',()=>{
  const text='[Page 1]\nFirst document.\n[Page 2]\nSecond evidence.';
  const chunks=pageChunks(text);
  assert.deepEqual(chunks.map(c=>c.page),[1,2]);
  assert.ok(chunks[1].body.includes('Second evidence'));assert.equal(text.slice(chunks[1].offset,chunks[1].offset+chunks[1].body.length),chunks[1].body);
});
test('SQLite FTS incremental search isolates owners and raw cross-case evidence',async()=>{
  const index=new HybridIndex(':memory:');
  try{
    const doc={id:'evidence1',name:'Invoice ledger',text:'[Page 3]\nThe invoice was paid on June 1.'};
    assert.equal(index.index('owner','case1',[doc]).added,1);
    assert.equal(index.index('owner','case1',[doc]).reused,1);
    index.index('other','case1',[{...doc,id:'private'}]);
    index.index('owner','case2',[{...doc,id:'raw2'},{id:'method',name:'Reviewed method',text:'Cross-check invoice date with receipt.',classification:'reviewed_method',verification:'human_reviewed'}]);
    const result=await index.retrieve('owner','case1','invoice',false);
    assert.deepEqual(result.hits.map(hit=>hit.document_id),['evidence1']);
    assert.equal(result.hits[0].page,3);
    assert.deepEqual(result.knowledge.map(hit=>hit.document_id),['method']);
    index.removeCase('owner','case1');assert.equal(index.stats('owner','case1').chunks,0);
    assert.equal(index.stats('other','case1').chunks,1);
  }finally{index.close();}
});
test('reciprocal rank fusion favors results in both lists',()=>{
  assert.equal(reciprocalRankFusion([{id:'a'},{id:'b'}],[{id:'c'},{id:'b'}])[0].id,'b');
});
