import {test} from 'node:test';
import {mediaLinkMatchesModel} from '../../src/modules/nia/nia.media-link';
import {strict as assert} from 'node:assert';
import {mediaBatchSource} from '../../src/modules/nia/nia.media-context';

test('large media batches expose unfinished files rather than the first applied files',()=>{
  const items=Array.from({length:350},(_,i)=>({id:`old-${i}`,status:'applied',original_filename:'old.webp',source_path:'old',candidates:[],mime_type:'image/webp'}));
  items.push({id:'unresolved',status:'unmatched',original_filename:'01_SCUE.webp',source_path:'sino/SCUE/01_SCUE.webp',candidates:[],mime_type:'image/webp'});
  const detail={batch:{id:'batch'},items} as unknown as Parameters<typeof mediaBatchSource>[0];
  const data=mediaBatchSource(detail);
  assert.equal(data.counts.total,351);assert.equal(data.counts.unfinished,1);assert.equal(data.items[0].id,'unresolved');assert.equal(data.is_complete,true);
  assert.equal(mediaBatchSource(detail,'SCUE').items[0].id,'unresolved');
  const trimmed=mediaBatchSource(detail,'old',5);assert.equal(trimmed.items.length,5);assert.equal(trimmed.matched_items,350);assert.equal(trimmed.is_complete,false);
});

test('automatic media links require a full model code, not a prefix or similar product',()=>{
  const preview=(filename:string,model:string,observed:string[]=[])=>({before:{file:{original_filename:filename},item:{source_path:`sino/img/${filename}`,local_analysis:{observed_codes:observed}},variant:{model_code:model}}});
  assert.equal(mediaLinkMatchesModel(preview('01_SCU.webp','SCUE2')),false);
  assert.equal(mediaLinkMatchesModel(preview('01_SCUE.webp','SCUE2')),false);
  assert.equal(mediaLinkMatchesModel(preview('01_SCUE2.webp','scue2')),true);
  assert.equal(mediaLinkMatchesModel(preview('01_SC68NC3063.webp','SC68NC3063')),true);
  assert.equal(mediaLinkMatchesModel(preview('photo.webp','SCUE2',['SCUE2'])),true);
  assert.equal(mediaLinkMatchesModel({before:{file:{original_filename:'01_SCUE2.webp'},variant:null}}),false);
  assert.equal(mediaLinkMatchesModel({before:{file:{original_filename:'01_SINGLE-100W.webp'},variant:null,group:{model_code:'SINGLE-100W'}}}),true);
  assert.equal(mediaLinkMatchesModel({before:{file:{original_filename:'01_SINGLE-100W.webp'},variant:{model_code:'OTHER'},group:{model_code:'SINGLE-100W'}}}),false);
});

test('every unfinished media file can be inspected through explicit pages',()=>{
  const items=Array.from({length:45},(_,index)=>({id:`file-${index}`,status:'suggested',original_filename:`photo-${index}.webp`,source_path:'source',candidates:[],mime_type:'image/webp'}));
  const detail={batch:{id:'batch'},items}as unknown as Parameters<typeof mediaBatchSource>[0];
  const seen=[];for(let page=1;page<=3;page++){const result=mediaBatchSource(detail,undefined,20,page);seen.push(...result.items.map(item=>item.id));assert.equal(result.pagination.next_page,page<3?page+1:null);assert.equal(result.pagination.total,45);}
  assert.equal(new Set(seen).size,45);assert.equal(seen.length,45);
  items[0].status='applied';assert.equal(mediaBatchSource(detail,undefined,20,1).items[0].id,'file-1');
});
