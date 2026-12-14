import {strict as assert} from 'node:assert';
import {test} from 'node:test';
import {isWholeWorkRequest,workCoverageGaps,workMissingInformation} from '../../src/modules/nia/nia.work-coverage';
const overview={tool_name:'operations_overview',data:{counts:{open:2},items:[{id:'first',source_module:'media',title:'Đợt một'},{id:'second',source_module:'media',title:'Đợt hai'}]}};
const applied=(batch_id:string,remaining_eligible:number)=>({tool_name:'media_apply_matches',data:{batch_id,remaining_eligible}});
test('missing media information uses the latest saved result and a concrete source filename',()=>{
  const sources=[{tool_name:'media_batch',data:{batch:{id:'first'},counts:{unfinished:41},items:[{original_filename:'old.webp'}]}},{tool_name:'media_apply_matches',data:{batch_id:'first',needs_information:1,missing_examples:[{filename:'01_SCSS.webp'}]}}];
  assert.deepEqual(workMissingInformation(sources),[{count:1,filename:'01_SCSS.webp'}]);
  assert.deepEqual(workMissingInformation([...sources,{tool_name:'media_apply_matches',data:{batch_id:'first',needs_information:0}}]),[]);
});
test('ordinary requests for all remaining work enable coverage checks',()=>{assert.equal(isWholeWorkRequest('làm hết công việc còn lại ở Tổng quan'),true);assert.equal(isWholeWorkRequest('kiểm tra tất cả việc còn thiếu'),true);assert.equal(isWholeWorkRequest('Sản phẩm này tên gì?'),false);});
test('checking one batch cannot support a conclusion about both batches',()=>{const gaps=workCoverageGaps([overview,applied('first',0),{tool_name:'operations_work_detail',data:{source_record_id:'second'}}]);assert.equal(gaps.length,1);assert.equal(gaps[0].id,'second');});
test('remaining eligible files stay actionable until the final chunk, while genuinely unresolved files can be reported',()=>{
  assert.equal(workCoverageGaps([overview,applied('first',0),applied('second',293)])[0].id,'second');
  assert.deepEqual(workCoverageGaps([overview,applied('first',0),applied('second',293),applied('second',0)]),[]);
});
test('an overview with three priority items does not hide uninspected work on another page',()=>{
  assert.ok(workCoverageGaps([{tool_name:'operations_overview',data:{counts:{open:21},items:[]}}]).some(gap=>!gap.id));
});
