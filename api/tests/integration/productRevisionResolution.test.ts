import 'reflect-metadata';
import {strict as assert} from 'node:assert';
import {test} from 'node:test';
import {randomUUID} from 'node:crypto';
import knex,{type Knex} from 'knex';
import {createDatabaseConfig} from '../../src/config/database';
import type {KnexService} from '../../src/db/knex.service';
import {ProductGroupService} from '../../src/modules/product-group/product-group.service';
import {ProductGroupRepository} from '../../src/modules/product-group/product-group.repository';
import {ProductRevisionService} from '../../src/modules/product-group/productRevision.service';
import {NiaPolicy} from '../../src/modules/nia/nia.policy';
import {OperationsWork} from '../../src/modules/operations/operationsWork';
import {revisionResolution} from '../../src/modules/product-group/productRevisionResolution';

test('a stale model image removal must not accidentally remove the next current image',()=>{
  const resolution=revisionResolution({child_edit:{kind:'variant.update',variant_id:randomUUID(),values:{image_file_id:null}}},{images:[{file_id:randomUUID()}]},{images:[{file_id:randomUUID()}]});
  assert.equal(resolution.can_apply,false);
});

test('stale product changes are resolved against a reviewed current source and close their old work',async suite=>{
  assert.match(process.env.DATABASE_NAME??'',/_qa_nia_\d{13}$/);
  const db=knex(createDatabaseConfig());class Rollback extends Error{}
  try{await assert.rejects(db.transaction(async trx=>{
    const row=await trx('admin_user as u').join('admin_user_role as ur','u.id','ur.admin_user_id').join('admin_role as r','r.id','ur.admin_role_id').where({'r.code':'super_admin','u.status':'active'}).whereNull('u.deleted_at').first('u.id');assert.ok(row);
    const actor=await new NiaPolicy({db:trx}as unknown as KnexService).actor(row.id);
    const source=await trx('product_group').where({publish_status:'published',review_status:'approved',status:'active'}).whereNull('deleted_at').first();assert.ok(source);
    const files=await trx('file_metadata').whereNull('deleted_at').where('mime_type','like','image/%').limit(3).pluck('id');assert.equal(files.length,3);
    const group=randomUUID();await trx('product_group').insert({...source,id:group,slug:`qa-resolve-${group}`,name:'Current product',view_count:0});
    const services=(scope:Knex.Transaction)=>{const connection={db:scope}as unknown as KnexService;return {groups:new ProductGroupService(new ProductGroupRepository(connection)),revisions:new ProductRevisionService(connection),work:new OperationsWork(connection)};};
    const isolated=async(name:string,run:(scope:Knex.Transaction)=>Promise<void>)=>suite.test(name,async()=>{await assert.rejects(trx.transaction(async scope=>{await run(scope);throw new Rollback();}),Rollback);});
    const image=(id:string)=>({file_id:id,product_variant_id:null,alt_text:null});
    const propose=async(scope:Knex.Transaction,images:ReturnType<typeof image>[])=>{const {groups}=services(scope),context=await groups.listProductImages(group,actor.id),saved=await groups.replaceProductImages(group,{images,expected_fingerprint:context.edit_fingerprint},actor);assert.ok('revision'in saved&&saved.revision);return saved.revision.id;};

    await isolated('additive gallery resolution retains a concurrent image and closes the superseded task atomically',async scope=>{
      const original=await propose(scope,[image(files[0])]);const {revisions,work}=services(scope);
      const other=await propose(scope,[image(files[1])]);await revisions.decide(group,other,actor.id,'publish');
      const preview=await revisions.resolutionPreview(group,original,actor.id);
      assert.equal(preview.has_changes,true);assert.equal(preview.can_apply,true);
      const resolved=await revisions.resolve(group,original,actor.id,'apply',preview.current_fingerprint);
      assert.equal(resolved.revision.status,'published');
      assert.deepEqual(new Set(await scope('product_image').where({product_group_id:group}).whereNull('deleted_at').pluck('file_id')),new Set([files[0],files[1]]));
      assert.equal((await scope('product_group_revision').where({id:original}).first()).status,'rejected');
      assert.ok(!(await work.list(actor.id,{view:'mine',source:'product_revision'})).items.some(item=>item.source_record_id===original));
      const count=Number((await scope('product_group_revision').where({product_group_id:group}).count('* as n').first())!.n);
      assert.equal((await revisions.resolve(group,original,actor.id,'apply',preview.current_fingerprint)).replayed,true);
      assert.equal((await revisions.resolve(group.toUpperCase(),original.toUpperCase(),actor.id,'apply',preview.current_fingerprint)).replayed,true);
      assert.equal(Number((await scope('product_group_revision').where({product_group_id:group}).count('* as n').first())!.n),count);
    });
    await isolated('already applied gallery intent closes the old request without rewriting live rows',async scope=>{
      const original=await propose(scope,[image(files[0])]),{revisions}=services(scope);
      const other=await propose(scope,[image(files[0]),image(files[1])]);await revisions.decide(group,other,actor.id,'publish');
      const before=await scope('product_image').where({product_group_id:group}).orderBy('id');
      const preview=await revisions.resolutionPreview(group,original,actor.id);assert.equal(preview.has_changes,false);
      await revisions.resolve(group,original,actor.id,'apply',preview.current_fingerprint);
      assert.deepEqual(await scope('product_image').where({product_group_id:group}).orderBy('id'),before);
      assert.equal((await scope('product_group_revision').where({id:original}).first()).status,'rejected');
    });
    await isolated('a change after preview blocks resolution and retains the pending request',async scope=>{
      const original=await propose(scope,[image(files[0])]),{revisions}=services(scope),preview=await revisions.resolutionPreview(group,original,actor.id);
      await scope('product_group').where({id:group}).update({name:'Concurrent name'});
      await assert.rejects(revisions.resolve(group,original,actor.id,'apply',preview.current_fingerprint),{code:'PRODUCT_REVISION_STALE'});
      assert.equal((await scope('product_group_revision').where({id:original}).first()).status,'pending_review');
      assert.equal(Number((await scope('product_image').where({product_group_id:group}).count('* as n').first())!.n),0);
    });
    await isolated('keeping current content closes just the selected request with an audit reason',async scope=>{
      const original=await propose(scope,[image(files[0])]),{revisions}=services(scope),preview=await revisions.resolutionPreview(group,original,actor.id);
      await revisions.resolve(group,original,actor.id,'keep',preview.current_fingerprint);
      const stored=await scope('product_group_revision').where({id:original}).first();assert.equal(stored.status,'rejected');assert.match(stored.review_reason,/Giữ nội dung hiện tại/);
      assert.equal(Number((await scope('product_image').where({product_group_id:group}).count('* as n').first())!.n),0);
    });
    await isolated('metadata resolution changes only proposed fields and preserves newer unrelated values',async scope=>{
      const {groups,revisions}=services(scope),current=await scope('product_group').where({id:group}).first();
      const saved=await groups.updateProductGroup(group,{name:'Reviewed name',expected_updated_at:new Date(current.updated_at).toISOString()},actor);assert.ok('revision'in saved);
      await scope('product_group').where({id:group}).update({short_description:'Newer description'});
      const preview=await revisions.resolutionPreview(group,saved.revision.id,actor.id);
      await revisions.resolve(group,saved.revision.id,actor.id,'apply',preview.current_fingerprint);
      const after=await scope('product_group').where({id:group}).first();assert.equal(after.name,'Reviewed name');assert.equal(after.short_description,'Newer description');
    });
    await isolated('revoked reviewer authority fails before resolving or exposing a preview',async scope=>{
      const original=await propose(scope,[image(files[0])]),{revisions}=services(scope);
      const editor=await scope('admin_user as u').whereNot('u.id',actor.id).where({status:'active'}).whereNull('deleted_at').first('u.id');
      if(!editor)return;
      await scope('admin_user_role').where({admin_user_id:editor.id}).delete();
      await assert.rejects(revisions.resolutionPreview(group,original,editor.id),{code:'PERMISSION_DENIED'});
    });
    await isolated('NIA cannot choose an overwritten field on behalf of the user even with a valid worker lease',async scope=>{
      const {groups,revisions}=services(scope),current=await scope('product_group').where({id:group}).first();
      const saved=await groups.updateProductGroup(group,{name:'Old proposed name',expected_updated_at:new Date(current.updated_at).toISOString()},actor);assert.ok('revision'in saved);
      await scope('product_group').where({id:group}).update({name:'Newer current name'});
      const preview=await revisions.resolutionPreview(group,saved.revision.id,actor.id);assert.equal(preview.requires_choice,true);
      const conversationId=randomUUID(),workflowId=randomUUID(),leaseId=randomUUID();
      await scope('nia_conversation').insert({id:conversationId,owner_id:actor.id,title:'Làm giúp tôi'});
      await scope('nia_workflow').insert({id:workflowId,conversation_id:conversationId,request_key:randomUUID(),question:'Làm giúp tôi',lease_id:leaseId,status:'running'});
      await assert.rejects(revisions.resolve(group,saved.revision.id,actor.id,'apply',preview.current_fingerprint,{workflowId,leaseId,conversationId,signal:new AbortController().signal}),{code:'PRODUCT_REVISION_REVIEW_REQUIRED'});
      assert.equal((await scope('product_group').where({id:group}).first()).name,'Newer current name');
      assert.equal((await scope('product_group_revision').where({id:saved.revision.id}).first()).status,'pending_review');
    });
    throw new Rollback();
  }),Rollback);}finally{await db.destroy();}
});
