import 'reflect-metadata';
import {strict as assert} from 'node:assert';
import {test} from 'node:test';
import {randomUUID} from 'node:crypto';
import knex from 'knex';
import {createDatabaseConfig} from '../../src/config/database';
import type {KnexService} from '../../src/db/knex.service';
import {NiaActions} from '../../src/modules/nia/nia.actions';
import {NiaPolicy} from '../../src/modules/nia/nia.policy';
import {readMediaSourceModels} from '../../src/modules/nia/nia.media-sources';
import {OperationsWork} from '../../src/modules/operations/operationsWork';
import {ImportWorkspaceService} from '../../src/modules/import-workspace/import-workspace.service';
import {ImportWorkspaceRepository} from '../../src/modules/import-workspace/import-workspace.repository';
import {LogicUserReferenceRepository} from '../../src/common/users/logic-user-reference.repository';
import {MediaIntakeService} from '../../src/modules/mediaIntake/mediaIntakeService';
import {MediaIntakeRepository} from '../../src/modules/mediaIntake/mediaIntakeRepository';
import {TechnicalDocumentRepository} from '../../src/modules/technical-document/technical-document.repository';
import type {LocalMediaAnalysis} from '../../src/modules/mediaIntake/localMediaAnalysis';
import {PageContentService} from '../../src/modules/page-content/page-content.service';
import {PageContentRepository} from '../../src/modules/page-content/page-content.repository';

test('NIA original business writes: selected Import fields, media links, content drafts and multiple models',async suite=>{
  assert.match(process.env.DATABASE_NAME??'',/_qa_nia_\d{13}$/);
  const db=knex(createDatabaseConfig());class Rollback extends Error{}
  try { await assert.rejects(db.transaction(async trx=>{
    const connection={db:trx} as unknown as KnexService,policy=new NiaPolicy(connection);
    const row=await trx('admin_user as u').join('admin_user_role as ur','ur.admin_user_id','u.id').join('admin_role as r','r.id','ur.admin_role_id').where({'r.code':'super_admin','u.status':'active'}).whereNull('u.deleted_at').first('u.id','u.logic_user_id');assert.ok(row);
    const actor=await policy.actor(row.id);
    const category=await trx('product_category as c').join('product_category as p','p.id','c.parent_id').where({'c.status':'active','p.status':'active'}).whereNull('c.deleted_at').whereNull('p.deleted_at').whereNull('p.parent_id').first('c.id','c.name','p.name as main_name');assert.ok(category);
    const file=await trx('file_metadata').whereNull('deleted_at').where('mime_type','like','image/%').first('id');assert.ok(file);
    const group=randomUUID(),variant=randomUUID(),variant2=randomUUID(),batch=randomUUID(),pendingGroup=randomUUID(),pendingVariant=randomUUID(),code=randomUUID(),model=`QA-Ab100-${randomUUID()}`;
    await trx('product_group').insert({id:group,name:'QA NIA field group',slug:`qa-nia-fields-${group}`,category_id:category.id,short_description:'Keep original description',status:'active',review_status:'draft',publish_status:'unpublished'});
    await trx('product_variant').insert([{id:variant,product_group_id:group,external_code:code,sku:`PRIVATE-${variant}`,model_code:model,variant_name:'QA model one',public_price_mode:'public_price',public_price_amount:100000,status:'active',review_status:'draft',publish_status:'unpublished'},{id:variant2,product_group_id:group,sku:`PRIVATE-${variant2}`,model_code:`QA-Ab200-${randomUUID()}`,variant_name:'QA model two',status:'active',review_status:'draft',publish_status:'unpublished'}]);
    await trx('variant_attribute').insert([variant,variant2].flatMap(id=>[{product_variant_id:id,attribute_name:'Công suất',attribute_value:'100 W'},{product_variant_id:id,attribute_name:'Power Factor',attribute_value:'0.95'}]));
    await trx('import_batch').insert({id:batch,source_file_name:'qa-nia-fields.xlsx',source_file_id:file.id,uploaded_by:row.logic_user_id,status:'ready_to_apply',total_rows:1,column_mapping:JSON.stringify({product_group_column:'Nhóm',product_variant_column:'Tên',short_description_column:'Mô tả',model_code_column:'Model',public_price_column:'Giá',spec_columns:[],attribute_columns:['Công suất'],brand_column:null,category_sub_column:'Danh mục'})});
    await trx('pending_product_group').insert({id:pendingGroup,import_batch_id:batch,external_code:randomUUID(),product_name:'QA NIA field group',main_category_name:category.main_name,category_name:category.name,short_description:'Do not apply this description',status:'approved',mapped_official_id:group});
    await trx('pending_variant').insert({id:pendingVariant,import_batch_id:batch,pending_product_group_id:pendingGroup,external_code:code,model_code:model,variant_name:'QA model one',public_price_mode:'contact_for_quote',public_price_amount:null,status:'approved',mapped_official_id:variant});
    await trx('raw_data').insert({import_batch_id:batch,row_number:2,external_code:code,raw_content:JSON.stringify({cells:{Model:model,Giá:'','Công suất':'150 W'}})});
    async function isolated(name:string,body:(scope:typeof trx,actions:NiaActions,conversation:string)=>Promise<void>){await suite.test(name,async()=>assert.rejects(trx.transaction(async scope=>{
      const cx={db:scope} as unknown as KnexService,actions=new NiaActions(cx,new NiaPolicy(cx)),conversation=randomUUID();await scope('nia_conversation').insert({id:conversation,owner_id:actor.id,title:'QA NIA business'});await body(scope,actions,conversation);throw new Rollback();
    }),Rollback));}
    await isolated('batch media work applies only exact model matches and leaves similar names for the user',async(scope,actions,conversation)=>{
      const cx={db:scope}as unknown as KnexService,media=new MediaIntakeService(new MediaIntakeRepository(cx,new TechnicalDocumentRepository(cx)),new LogicUserReferenceRepository(cx),{}as LocalMediaAnalysis);
      const batch=await media.createBatch({batch_name:'QA exact matches'},actor),added=await media.addItem(batch.batch.id,{file_id:file.id},actor);assert.ok(added.item);
      await scope('media_intake_item').where({id:added.item.id}).update({status:'suggested',source_path:`photos/${model}/image.webp`,candidates:JSON.stringify([{groupId:group,variantId:variant}])});
      const foreignFile=await scope('file_metadata').whereNull('deleted_at').whereNot({id:file.id}).where('mime_type','like','image/%').first();assert.ok(foreignFile);
      await scope('file_metadata').where({id:foreignFile.id}).update({original_filename:'QA-no-matching-model.webp'});
      const missing=await media.addItem(batch.batch.id,{file_id:foreignFile.id},actor);assert.ok(missing.item);
      await scope('media_intake_item').where({id:missing.item.id}).update({status:'unmatched',candidates:'[]'});
      const workflow=randomUUID(),lease=randomUUID();await scope('nia_workflow').insert({id:workflow,conversation_id:conversation,request_key:randomUUID(),question:'Làm hết công việc còn lại',status:'running',lease_id:lease});
      const guard={workflowId:workflow,leaseId:lease,signal:new AbortController().signal};
      const result=await actions.applyMediaMatches(batch.batch.id,actor.id,conversation,guard);
      assert.equal(result.processed_now,1,JSON.stringify(result));assert.equal(result.remaining_eligible,0);assert.equal(result.needs_information,1);
      assert.equal((await scope('media_intake_item').where({id:added.item.id}).first()).status,'applied');assert.equal((await scope('media_intake_item').where({id:missing.item.id}).first()).status,'unmatched');
      const again=await actions.applyMediaMatches(batch.batch.id,actor.id,conversation,guard);assert.equal(again.processed_now,0);
      await scope('nia_workflow').where({id:workflow}).update({status:'paused'});await assert.rejects(actions.applyMediaMatches(batch.batch.id,actor.id,conversation,guard),{code:'AI_CANCELLED'});
    });
    await isolated('an applied import plus the exact code in the current title identifies a differently stored model without renaming it',async(scope,actions,conversation)=>{
      const brand=await scope('brand').where({status:'active'}).whereNull('deleted_at').first('id','name');assert.ok(brand);
      await scope('product_group').where({id:group}).update({brand_id:brand.id});
      const stored=model.replace('Ab100','A100');await scope('product_variant').where({id:variant}).update({model_code:stored,variant_name:`Cáp ${model}`});
      await scope('import_batch').where({id:batch}).update({status:'applied'});
      await scope('raw_data').where({import_batch_id:batch}).update({raw_content:JSON.stringify({cells:{Model:model,'Tên':`Cáp ${model}`,'Thương hiệu':brand.name}})});
      await scope('file_metadata').where({id:file.id}).update({original_filename:`01_${model.replace(/[^a-z0-9]/gi,'')}.webp`});
      const cx={db:scope}as unknown as KnexService,media=new MediaIntakeService(new MediaIntakeRepository(cx,new TechnicalDocumentRepository(cx)),new LogicUserReferenceRepository(cx),{}as LocalMediaAnalysis);
      const intake=await media.createBatch({batch_name:'QA imported manufacturer code'},actor),added=await media.addItem(intake.batch.id,{file_id:file.id},actor);assert.ok(added.item);
      const proposal=await actions.prepare(conversation,actor.id,{resource:'media',target_id:added.item.id,operation:'link',value:{batch_id:intake.batch.id,product_group_id:group,product_variant_id:variant,kind:'image'}},randomUUID());
      assert.ok((proposal.preview as {before:{verified_model_source:unknown}}).before.verified_model_source);
      assert.ok(proposal.required_permissions.includes('import.read'));
      const hidden=await readMediaSourceModels(scope,[{id:added.item.id,original_filename:`01_${model.replace(/[^a-z0-9]/gi,'')}.webp`}],false);
      assert.equal(hidden[0].sources.length,0);assert.equal(hidden[0].matches.length,0);
      const original=(await scope('raw_data').where({import_batch_id:batch}).first()).raw_content;
      await scope('raw_data').where({import_batch_id:batch}).update({raw_content:JSON.stringify({cells:{Model:model,'Tên':`Cáp ${model}`,'Thương hiệu':'OTHER BRAND'}})});
      await assert.rejects(actions.executeRequested(proposal.id,actor.id,conversation),{code:'NIA_STALE_PROPOSAL'});
      assert.equal((await scope('media_intake_item').where({id:added.item.id}).first()).status,'pending');
      await scope('raw_data').where({import_batch_id:batch}).update({raw_content:JSON.stringify(original)});
      const result=await actions.executeRequested(proposal.id,actor.id,conversation);assert.equal(result.state,'applied');
      assert.equal((await scope('product_variant').where({id:variant}).first()).model_code,stored);
      assert.equal((await scope('media_intake_item').where({id:added.item.id}).first()).status,'applied');
    });
    await isolated('Import previews and applies only a reviewed field; confirmation replay never reapplies the batch',async(scope,actions,conversation)=>{
      const cx={db:scope} as unknown as KnexService,imports=new ImportWorkspaceService(new ImportWorkspaceRepository(cx),new LogicUserReferenceRepository(cx));
      const preview=await imports.createFieldPreview(batch,actor,randomUUID()),field=preview.fields.find(f=>f.label==='Công suất');assert.ok(field);
      const proposal=await actions.prepare(conversation,actor.id,{resource:'import',target_id:batch,operation:'apply',value:{preview_id:preview.id,expected_version:preview.version,selected_keys:[field.key]}},randomUUID());
      assert.equal((await scope('variant_attribute').where({product_variant_id:variant,attribute_name:'Công suất'}).first()).attribute_value,'100 W');
      const result=await actions.confirm(proposal.id,actor.id);assert.equal(result.status,'completed');
      assert.equal((await scope('variant_attribute').where({product_variant_id:variant,attribute_name:'Công suất'}).first()).attribute_value,'150 W');
      assert.equal((await scope('product_group').where({id:group}).first()).short_description,'Keep original description');
      assert.equal((await scope('product_variant').where({id:variant}).first()).public_price_amount,100000);
      assert.equal((await actions.confirm(proposal.id,actor.id)).replayed,true);
    });
    await isolated('a mixed Import batch cannot create records outside the approved field preview',async(scope,actions,conversation)=>{
      const cx={db:scope} as unknown as KnexService,imports=new ImportWorkspaceService(new ImportWorkspaceRepository(cx),new LogicUserReferenceRepository(cx));
      const newCode=randomUUID();await scope('pending_variant').insert({id:randomUUID(),import_batch_id:batch,pending_product_group_id:pendingGroup,external_code:newCode,model_code:`QA-new-${newCode}`,variant_name:'Must be reviewed in Import Workspace',public_price_mode:'contact_for_quote',status:'approved'});
      await scope('raw_data').insert({import_batch_id:batch,row_number:3,external_code:newCode,raw_content:JSON.stringify({cells:{Model:`QA-new-${newCode}`}})});
      const preview=await imports.createFieldPreview(batch,actor,randomUUID()),field=preview.fields.find(f=>f.label==='Công suất')!;
      const before=Number((await scope('product_variant').count('* as n').first())!.n);
      await assert.rejects(actions.prepare(conversation,actor.id,{resource:'import',target_id:batch,operation:'apply',value:{preview_id:preview.id,expected_version:preview.version,selected_keys:[field.key]}},randomUUID()),{code:'NIA_IMPORT_CREATION_REVIEW_REQUIRED'});
      assert.equal(Number((await scope('product_variant').count('* as n').first())!.n),before);
    });
    await isolated('a changed Import source blocks the prepared action atomically',async(scope,actions,conversation)=>{
      const cx={db:scope} as unknown as KnexService,imports=new ImportWorkspaceService(new ImportWorkspaceRepository(cx),new LogicUserReferenceRepository(cx));
      const preview=await imports.createFieldPreview(batch,actor,randomUUID()),field=preview.fields.find(f=>f.label==='Công suất')!;
      const proposal=await actions.prepare(conversation,actor.id,{resource:'import',target_id:batch,operation:'apply',value:{preview_id:preview.id,expected_version:preview.version,selected_keys:[field.key]}},randomUUID());
      await scope('variant_attribute').where({product_variant_id:variant,attribute_name:'Power Factor'}).update({attribute_value:'0.9'});
      await assert.rejects(actions.confirm(proposal.id,actor.id),{code:'IMPORT_FIELD_SOURCE_CHANGED'});
      assert.equal((await scope('nia_action_proposal').where({id:proposal.id}).first()).status,'pending');
      assert.equal((await scope('import_batch').where({id:batch}).first()).status,'ready_to_apply');
    });
    await isolated('NIA links an image to the verified product code without requiring a variant',async(scope,actions,conversation)=>{
      await scope('product_group').where({id:group}).update({model_code:model});
      await scope('product_variant').where({product_group_id:group}).update({deleted_at:scope.fn.now()});
      const cx={db:scope}as unknown as KnexService,media=new MediaIntakeService(new MediaIntakeRepository(cx,new TechnicalDocumentRepository(cx)),new LogicUserReferenceRepository(cx),{}as LocalMediaAnalysis);
      const intake=await media.createBatch({batch_name:'QA single product'},actor),added=await media.addItem(intake.batch.id,{file_id:file.id},actor);assert.ok(added.item);
      await scope('media_intake_item').where({id:added.item.id}).update({source_path:`photos/${model}/image.webp`});
      const proposal=await actions.prepare(conversation,actor.id,{resource:'media',target_id:added.item.id,operation:'link',value:{batch_id:intake.batch.id,product_group_id:group,product_variant_id:null,kind:'image'}},randomUUID());
      const result=await actions.executeRequested(proposal.id,actor.id,conversation);assert.equal(result.state,'applied');
      assert.equal((await scope('media_intake_item').where({id:added.item.id}).first()).status,'applied');
      assert.equal(Number((await scope('product_variant').where({product_group_id:group}).whereNull('deleted_at').count('* as count').first())!.count),0);
    });
    await isolated('media linking uses the original confirmation and selected-item apply, with no AI job',async(scope,actions,conversation)=>{
      const cx={db:scope} as unknown as KnexService,media=new MediaIntakeService(new MediaIntakeRepository(cx,new TechnicalDocumentRepository(cx)),new LogicUserReferenceRepository(cx),{} as LocalMediaAnalysis);
      const intake=await media.createBatch({batch_name:'QA NIA media'},actor),added=await media.addItem(intake.batch.id,{file_id:file.id},actor);assert.ok(added.item);
      const proposal=await actions.prepare(conversation,actor.id,{resource:'media',target_id:added.item.id,operation:'link',value:{batch_id:intake.batch.id,product_group_id:group,product_variant_id:variant,kind:'image'}},randomUUID());
      const count=Number((await scope('media_ai_job').count('* as n').first())!.n);
      await actions.confirm(proposal.id,actor.id);
      assert.equal((await scope('media_intake_item').where({id:added.item.id}).first()).status,'applied');
      assert.equal(Number((await scope('media_ai_job').count('* as n').first())!.n),count);
      assert.equal((await actions.confirm(proposal.id,actor.id)).replayed,true);
    });
    await isolated('an explicitly requested Super Admin action publishes through the original review service',async(scope,actions,conversation)=>{
      await scope('product_group').where({id:group}).update({publish_status:'published',review_status:'approved',thumbnail_file_id:file.id});
      await scope('product_variant').where({id:variant}).update({publish_status:'published',review_status:'approved'});
      const proposal=await actions.prepare(conversation,actor.id,{resource:'variant',target_id:variant,operation:'attribute',value:{attribute_name:'Công suất',attribute_value:'150 W',add_if_missing:false}},randomUUID());
      const result=await actions.executeRequested(proposal.id,actor.id,conversation);
      assert.ok(['published','applied'].includes(String(result.state)));
      assert.equal((await scope('variant_attribute').where({product_variant_id:variant,attribute_name:'Công suất'}).first()).attribute_value,'150 W');
      if(result.revision_id)assert.equal((await scope('product_group_revision').where({id:result.revision_id}).first()).status,'published');
      await actions.executeRequested(proposal.id,actor.id,conversation);
      if(result.revision_id)assert.equal(Number((await scope('product_group_revision').where({id:result.revision_id}).count('* as n').first())!.n),1);
    });
    await isolated('Super Admin completes a requested published product description through a revision',async(scope,actions,conversation)=>{
      await scope('product_group').where({id:group}).update({publish_status:'published',review_status:'approved',thumbnail_file_id:file.id});
      const proposal=await actions.prepare(conversation,actor.id,{resource:'product',target_id:group,operation:'description',value:'QA verified replacement description'},randomUUID());
      const result=await actions.executeRequested(proposal.id,actor.id,conversation);
      assert.equal(result.state,'published');
      assert.equal((await scope('product_group').where({id:group}).first()).short_description,'QA verified replacement description');
    });
    await isolated('a writer sends a requested product change to the Super Admin work queue',async(scope,_actions,_conversation)=>{
      const writer=randomUUID(),role=randomUUID();
      await scope('admin_role').insert({id:role,code:`qa_writer_${role}`,name:'QA writer',status:'active'});
      const grants=await scope('admin_permission').whereIn('code',['ai.use','product_group.read','product_group.update','product_variant.read','product_variant.update']).select('id');
      await scope('admin_role_permission').insert(grants.map(p=>({admin_role_id:role,admin_permission_id:p.id})));
      await scope('admin_user').insert({id:writer,email:`${writer}@qa.invalid`,display_name:'QA writer',password_hash:'not-a-login',status:'active'});
      await scope('admin_user_role').insert({admin_user_id:writer,admin_role_id:role});
      const cx={db:scope}as unknown as KnexService,actions=new NiaActions(cx,new NiaPolicy(cx)),conversation=randomUUID();
      await scope('nia_conversation').insert({id:conversation,owner_id:writer,title:'Làm giúp tôi'});
      await scope('product_group').where({id:group}).update({publish_status:'published',review_status:'approved',thumbnail_file_id:file.id});
      await scope('product_variant').where({id:variant}).update({publish_status:'published',review_status:'approved'});
      const proposal=await actions.prepare(conversation,writer,{resource:'variant',target_id:variant,operation:'attribute',value:{attribute_name:'Công suất',attribute_value:'150 W',add_if_missing:false}},randomUUID());
      const result=await actions.executeRequested(proposal.id,writer,conversation);
      assert.equal(result.state,'pending_review');
      assert.equal((await scope('variant_attribute').where({product_variant_id:variant,attribute_name:'Công suất'}).first()).attribute_value,'100 W');
      const work=await new OperationsWork(cx).list(actor.id,{view:'available',source:'product_revision'});
      assert.ok(work.items.some(item=>item.source_record_id===result.revision_id));
    });
    await isolated('a media link for a published product returns pending review without publishing',async(scope,actions,conversation)=>{
      await scope('product_group').where({id:group}).update({publish_status:'published',review_status:'approved',thumbnail_file_id:file.id});
      const cx={db:scope} as unknown as KnexService,media=new MediaIntakeService(new MediaIntakeRepository(cx,new TechnicalDocumentRepository(cx)),new LogicUserReferenceRepository(cx),{} as LocalMediaAnalysis);
      const intake=await media.createBatch({batch_name:'QA NIA review media'},actor),added=await media.addItem(intake.batch.id,{file_id:file.id},actor);assert.ok(added.item);
      const proposal=await actions.prepare(conversation,actor.id,{resource:'media',target_id:added.item.id,operation:'link',value:{batch_id:intake.batch.id,product_group_id:group,product_variant_id:variant,kind:'image'}},randomUUID());
      const before=await scope('product_image').where({product_group_id:group}).orderBy('id');
      const result=await actions.confirm(proposal.id,actor.id);assert.equal(result.result?.state,'pending_review');
      assert.deepEqual(await scope('product_image').where({product_group_id:group}).orderBy('id'),before);
    });
    await isolated('automatic media execution refuses a similar model before writing business data',async(scope,actions,conversation)=>{
      await scope('product_variant').where({id:variant}).update({model_code:`QA-${variant}-SCUE2`});
      await scope('file_metadata').where({id:file.id}).update({original_filename:`01_QA-${variant}-SCU.webp`});
      const cx={db:scope} as unknown as KnexService,media=new MediaIntakeService(new MediaIntakeRepository(cx,new TechnicalDocumentRepository(cx)),new LogicUserReferenceRepository(cx),{} as LocalMediaAnalysis);
      const intake=await media.createBatch({batch_name:'QA ambiguous image'},actor),added=await media.addItem(intake.batch.id,{file_id:file.id},actor);assert.ok(added.item);
      const proposal=await actions.prepare(conversation,actor.id,{resource:'media',target_id:added.item.id,operation:'link',value:{batch_id:intake.batch.id,product_group_id:group,product_variant_id:variant,kind:'image'}},randomUUID());
      const images=await scope('product_image').where({product_group_id:group});
      await assert.rejects(actions.executeRequested(proposal.id,actor.id,conversation),{code:'NIA_MEDIA_TARGET_UNVERIFIED'});
      assert.deepEqual(await scope('product_image').where({product_group_id:group}),images);
      assert.equal((await scope('media_intake_item').where({id:added.item.id}).first()).decision,null);
    });
    await isolated('Super Admin publishes a requested media link and repairs retained legacy file usage',async(scope,actions,conversation)=>{
      await scope('product_group').where({id:group}).update({publish_status:'published',review_status:'approved',thumbnail_file_id:file.id});
      const legacy=randomUUID(),legacyFile=randomUUID();
      await scope('file_metadata').insert({id:legacyFile,original_filename:'legacy.webp',stored_path:`qa-nia/${legacyFile}.webp`,file_size:0,mime_type:'image/webp',storage_location:'other',purpose:'product_image'});
      await scope('product_image').insert({id:legacy,product_group_id:group,product_variant_id:variant,file_id:legacyFile,sort_order:0});
      await scope('product_variant').where({id:variant}).update({model_code:'QA-IMAGE-100'});
      await scope('file_metadata').where({id:file.id}).update({original_filename:'01_QA-IMAGE-100.webp'});
      const cx={db:scope} as unknown as KnexService,media=new MediaIntakeService(new MediaIntakeRepository(cx,new TechnicalDocumentRepository(cx)),new LogicUserReferenceRepository(cx),{} as LocalMediaAnalysis);
      const intake=await media.createBatch({batch_name:'QA requested image'},actor),added=await media.addItem(intake.batch.id,{file_id:file.id},actor);assert.ok(added.item);
      const proposal=await actions.prepare(conversation,actor.id,{resource:'media',target_id:added.item.id,operation:'link',value:{batch_id:intake.batch.id,product_group_id:group,product_variant_id:variant,kind:'image'}},randomUUID());
      const result=await actions.executeRequested(proposal.id,actor.id,conversation);
      assert.equal(result.state,'published');
      assert.equal((await scope('product_group_revision').where({id:result.revision_id}).first()).status,'published');
      assert.ok(await scope('file_usage').where({entity_type:'product_image',entity_id:legacy,file_id:legacyFile}).whereNull('deleted_at').first());
      assert.equal((await scope('product_image').where({id:legacy}).first()).product_variant_id,variant);
    });
    await isolated('content saves an unpublished draft and never publishes it',async(scope,actions,conversation)=>{
      const cx={db:scope} as unknown as KnexService,contents=new PageContentService(new PageContentRepository(cx),new LogicUserReferenceRepository(cx));
      const page=await contents.createPageContent({title:'QA NIA draft',slug:`qa-nia-content-${randomUUID()}`,content_type:'page'},actor);
      const proposal=await actions.prepare(conversation,actor.id,{resource:'content',target_id:page.page_content.id,operation:'draft',value:'<p>Verified QA draft</p>'},randomUUID());
      await actions.confirm(proposal.id,actor.id);
      const saved=await scope('page_content').where({id:page.page_content.id}).first();assert.equal(saved.content_html,'<p>Verified QA draft</p>');assert.equal(saved.publish_status,'unpublished');assert.equal(saved.review_status,'draft');
    });
    await isolated('multiple model proposals allow partial approval and never edit a rejected model',async(scope,actions,conversation)=>{
      const first=await actions.prepare(conversation,actor.id,{resource:'variant',target_id:variant,operation:'attribute',value:{attribute_name:'Công suất',attribute_value:'150 W',add_if_missing:false}},randomUUID());
      const second=await actions.prepare(conversation,actor.id,{resource:'variant',target_id:variant2,operation:'attribute',value:{attribute_name:'Công suất',attribute_value:'200 W',add_if_missing:false}},randomUUID());
      await actions.confirm(first.id,actor.id);await actions.cancel(second.id,actor.id);
      assert.equal((await scope('variant_attribute').where({product_variant_id:variant,attribute_name:'Công suất'}).first()).attribute_value,'150 W');
      assert.equal((await scope('variant_attribute').where({product_variant_id:variant2,attribute_name:'Công suất'}).first()).attribute_value,'100 W');
      await assert.rejects(actions.confirm(second.id,actor.id),{code:'NIA_PROPOSAL_EXPIRED'});
    });
    throw new Rollback();
  }),Rollback); } finally {await db.destroy();}
});
