import 'reflect-metadata';
import {strict as assert} from 'node:assert';
import {test} from 'node:test';
import {randomUUID} from 'node:crypto';
import knex from 'knex';
import {createDatabaseConfig} from '../../src/config/database';
import type {KnexService} from '../../src/db/knex.service';
import type {CurrentUser} from '../../src/common/auth/auth.types';
import {LogicUserReferenceRepository} from '../../src/common/users/logic-user-reference.repository';
import {TechnicalDocumentRepository} from '../../src/modules/technical-document/technical-document.repository';
import {MediaIntakeRepository} from '../../src/modules/mediaIntake/mediaIntakeRepository';
import {MediaIntakeService} from '../../src/modules/mediaIntake/mediaIntakeService';
import type {LocalMediaAnalysis} from '../../src/modules/mediaIntake/localMediaAnalysis';
import {ProductRevisionService} from '../../src/modules/product-group/productRevision.service';

test('100 media files match locally, preserve public galleries until review and replay without duplicate proposals',{timeout:90000},async()=>{
  assert.match(process.env.DATABASE_NAME??'',/_qa_nia_\d{13}$/);assert.equal(process.env.AI_PROVIDER,'openai');assert.equal(process.env.AI_LIVE_REQUESTS_ENABLED,'true');
  const db=knex(createDatabaseConfig());class Rollback extends Error{}
  try{await assert.rejects(db.transaction(async trx=>{
    const editor=randomUUID(),reviewer=randomUUID(),role=randomUUID(),groups=Array.from({length:100},()=>randomUUID());
    const category=await trx('product_category as c').join('product_category as p','p.id','c.parent_id').where({'c.status':'active','p.status':'active'}).whereNull('c.deleted_at').whereNull('p.deleted_at').whereNull('p.parent_id').first('c.id');assert.ok(category);
    const files=await trx('file_metadata').whereNull('deleted_at').where('mime_type','like','image/%').whereRaw("original_filename ~ '^[a-zA-Z0-9._-]+$'").orderBy('id').limit(100).select('id','original_filename');assert.equal(files.length,100);
    const codes=['product_group.read','product_group.update','product_variant.read','file.read','file.create'];
    await trx('admin_role').insert({id:role,code:`qa_media_bulk_${role}`,name:'QA 100-file media editor',status:'active'});
    const permissions=await trx('admin_permission').whereIn('code',codes).select('id');assert.equal(permissions.length,codes.length);
    await trx('admin_role_permission').insert(permissions.map(row=>({admin_role_id:role,admin_permission_id:row.id})));
    await trx('admin_user').insert([editor,reviewer].map(id=>({id,email:`${id}@qa.invalid`,display_name:'QA bulk media actor',password_hash:'not-a-login-hash',status:'active'})));
    const superRole=await trx('admin_role').where({code:'super_admin'}).first('id');assert.ok(superRole);
    await trx('admin_user_role').insert([{admin_user_id:editor,admin_role_id:role},{admin_user_id:reviewer,admin_role_id:superRole.id}]);
    await trx('product_group').insert(groups.map(id=>({id,name:'QA 100-file product',slug:`qa-100-media-${id}`,category_id:category.id,thumbnail_file_id:files[0].id,status:'active',review_status:'approved',publish_status:'published'})));
    const connection={db:trx}as unknown as KnexService;
    let aiCalls=0;
    const forbiddenAi=new Proxy({}, {get:()=>()=>{aiCalls++;throw new Error('Bulk media must not invoke AI');}})as LocalMediaAnalysis;
    const media=new MediaIntakeService(new MediaIntakeRepository(connection,new TechnicalDocumentRepository(connection)),new LogicUserReferenceRepository(connection),forbiddenAi);
    const actor:CurrentUser={id:editor,email:'',display_name:'QA',status:'active',roles:['cached_role'],permissions:codes};
    const batch=await media.createBatch({batch_name:'QA 100-file local matching'},actor);
    for(const [index,file]of files.entries()){
      const added=await media.addItem(batch.batch.id,{file_id:file.id,source_path:`qa/${index}/${file.original_filename}`},actor);assert.ok(added.item);
    }
    const analyzed=await media.analyzeBatch(batch.batch.id,actor);assert.equal(analyzed.items.length,100);assert.equal(aiCalls,0);
    for(const [index,item]of analyzed.items.entries())await media.confirmItem(batch.batch.id,item.id,{mode:'attach',attachments:[{kind:'image',product_group_id:groups[index],product_variant_id:null,set_thumbnail:false}]},actor);
    const applied=await media.applyBatch(batch.batch.id,actor);assert.equal(applied.applied,0);assert.equal(applied.pending_review,100);assert.deepEqual(applied.errors,[]);assert.equal(applied.batch.status,'applied');
    const summaries=await trx('business_event').where({source_module:'media',source_record_id:batch.batch.id,type:'media_completed'});assert.equal(summaries.length,1,'One completed media batch produces one summary, not one notification per file');assert.equal(summaries[0].payload.total_files,100);assert.equal(summaries[0].payload.processed_files,100);assert.equal(summaries[0].payload.pending_product_revisions,100);
    assert.equal(Number((await trx('product_image').whereIn('product_group_id',groups).whereNull('deleted_at').count('* as total').first())!.total),0);
    const proposals=await trx('product_group_revision').whereIn('product_group_id',groups).orderBy('id');assert.equal(proposals.length,100);assert.ok(proposals.every(row=>row.status==='pending_review'));
    assert.equal(Number((await trx('business_event').where({source_module:'product_revision',type:'review_requested'}).whereIn('source_record_id',proposals.map(row=>row.id)).count('* as total').first())!.total),100);
    const replay=await media.applyBatch(batch.batch.id,actor);assert.equal(replay.applied,0);assert.equal(replay.pending_review,0);assert.deepEqual(replay.errors,[]);
    assert.equal(Number((await trx('business_event').where({source_module:'media',source_record_id:batch.batch.id,type:'media_completed'}).count('* as total').first())!.total),1);
    assert.equal(Number((await trx('product_group_revision').whereIn('product_group_id',groups).count('* as total').first())!.total),100);
    await new ProductRevisionService(connection).decide(proposals[0].product_group_id,proposals[0].id,reviewer,'publish');
    assert.equal(Number((await trx('product_image').whereIn('product_group_id',groups).whereNull('deleted_at').count('* as total').first())!.total),1);
    const refreshed=await media.getBatch(batch.batch.id,actor),results=refreshed.items.flatMap(item=>item.applied_result as Array<{review_status:string}>);
    assert.equal(results.filter(row=>row.review_status==='published').length,1);assert.equal(results.filter(row=>row.review_status==='pending_review').length,99);assert.equal(aiCalls,0);
    throw new Rollback();
  }),Rollback);}finally{await db.destroy();}
});
