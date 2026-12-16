import {strict as assert} from 'node:assert';
import {test} from 'node:test';
import {mediaReplyConfirmsTarget,mediaReplyFingerprint,replyModelCode,type SavedMediaReply} from '../../src/modules/nia/nia.media-reply';

test('short affirmative model answers are exact codes; negations and descriptions cannot select a nearby model',()=>{
  for(const value of ['SCUE2','Đúng là SCUE2','mã đúng là SCUE2','Model: SCUE2.'])assert.equal(replyModelCode(value),'SCUE2');
  assert.equal(replyModelCode('SC68N/C1063'),'SC68NC1063');
  for(const value of ['không phải SCUE2','SCUE2 hoặc SCU','chưa có sản phẩm','SCUE2, nhưng không đúng loại'])assert.notEqual(replyModelCode(value),'SCUE2');
});

test('a human media choice is limited to its exact file, target and current versions',()=>{
  const before={item:{id:'item',batch_id:'batch',updated_at:new Date('2026-12-16T00:00:00Z')},file:{id:'file',updated_at:new Date('2026-12-16T00:00:00Z')},group:{id:'group',updated_at:new Date('2026-12-16T00:00:00Z')},variant:{id:'variant',updated_at:new Date('2026-12-16T00:00:00Z')}};
  const reply:SavedMediaReply={request:{workflow_id:'flow',item_id:'item',answer:'My choice'},batch_id:'batch',filename:'photo.webp',kind:'image',selection:{product_group_id:'group',product_variant_id:'variant',label:'Chosen model',fingerprint:mediaReplyFingerprint(before)}};
  assert.equal(mediaReplyConfirmsTarget(reply,{before}),true);
  for(const [section,change] of [['item',{id:'other'}],['item',{batch_id:'other'}],['file',{id:'replaced'}],['group',{id:'other'}],['variant',{id:'other'}],['variant',{model_code:'changed'}],['group',{updated_at:new Date('2026-12-16T00:00:01Z')}]] as const){
    assert.equal(mediaReplyConfirmsTarget(reply,{before:{...before,[section]:{...before[section],...change}}}),false);
  }
  assert.equal(mediaReplyConfirmsTarget({...reply,selection:undefined},{before}),false);
  assert.equal(mediaReplyConfirmsTarget(undefined,{before}),false);
});
