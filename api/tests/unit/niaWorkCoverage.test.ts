import {strict as assert} from 'node:assert';
import {test} from 'node:test';
import {isWholeWorkRequest,workCoverageGaps,workMissingInformation,mediaMissingReply} from '../../src/modules/nia/nia.work-coverage';
const overview={tool_name:'operations_overview',data:{counts:{open:2},items:[{id:'first',source_module:'media',title:'Đợt một'},{id:'second',source_module:'media',title:'Đợt hai'}]}};
const applied=(batch_id:string,remaining_eligible:number)=>({tool_name:'media_apply_matches',data:{batch_id,remaining_eligible}});

test('media summary uses saved counts and asks one concrete question instead of appending a second file',()=>{
 const source={evidence_id:'saved',tool_name:'media_apply_matches',data:{batch_id:'first',processed_now:3,pending_review:2,failed_count:1,remaining_eligible:0,needs_information:10,missing_examples:[{filename:'01_SCUE.webp'},{filename:'01_SC68NC1063.webp'}]}};
 const reply=mediaMissingReply([source])!;
 assert.match(reply.answer,/Đã xử lý 3 tệp/);assert.match(reply.answer,/2 thay đổi đang chờ duyệt/);assert.match(reply.answer,/1 tệp chưa lưu được/);assert.match(reply.answer,/Còn 10 tệp/);assert.match(reply.answer,/01_SCUE\.webp/);assert.doesNotMatch(reply.answer,/01_SC68NC1063/);assert.equal(reply.answer.split('?').length,2);assert.deepEqual(reply.source_ids,['saved']);
 assert.equal(mediaMissingReply([{...source,data:{...source.data,remaining_eligible:1}}]),null);
 assert.match(mediaMissingReply([{...source,data:{...source.data,processed_now:0,pending_review:0,failed_count:0}}])!.answer,/Chưa gán thêm tệp/);
 assert.equal(mediaMissingReply([{...source,data:{...source.data,needs_information:0,missing_examples:[]}}]),null);
 const known={...source,data:{...source.data,missing_examples:[{filename:'01_SCUE.webp',sources:[{model_code:'SCUE'}]}]}};
 assert.match(mediaMissingReply([known])!.answer,/sản phẩm nào trong danh mục/);assert.doesNotMatch(mediaMissingReply([known])!.answer,/Bạn cho biết mã trên tem/);
});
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
