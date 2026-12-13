import { MockAiProvider } from '../fixtures/niaAi';
import 'reflect-metadata';
import {strict as assert} from 'node:assert';
import {test} from 'node:test';
import {randomUUID} from 'node:crypto';
import knex from 'knex';
import {createDatabaseConfig} from '../../src/config/database';
import type {KnexService} from '../../src/db/knex.service';
import {NiaPolicy} from '../../src/modules/nia/nia.policy';
import {NiaActions} from '../../src/modules/nia/nia.actions';
import {NiaTools} from '../../src/modules/nia/nia.tools';
import {NiaService} from '../../src/modules/nia/nia.service';
import {AiGateway} from '../../src/modules/nia/ai.provider';
import {ProductRevisionService} from '../../src/modules/product-group/productRevision.service';
import {VariantBulkAttributesService} from '../../src/modules/product-variant/variantBulkAttributes.service';
import {productChildFingerprint} from '../../src/modules/product-group/productChildRevisionPolicy';

test('NIA variant proposals use the actual attribute workflow with mock tool calling and atomic confirmation',async suite=>{
  assert.match(process.env.DATABASE_NAME??'',/_qa_nia_\d{13}$/);assert.equal(process.env.AI_PROVIDER,'openai');assert.equal(process.env.AI_LIVE_REQUESTS_ENABLED,'true');
  const db=knex(createDatabaseConfig());class Rollback extends Error{}
  try{await assert.rejects(db.transaction(async trx=>{
    const group=randomUUID(),variant=randomUUID(),actor=randomUUID(),reviewer=randomUUID(),role=randomUUID();
    const category=await trx('product_category as c').join('product_category as p','p.id','c.parent_id').where({'c.status':'active','p.status':'active'}).whereNull('c.deleted_at').whereNull('p.deleted_at').whereNull('p.parent_id').first('c.id');assert.ok(category);
    const file=await trx('file_metadata').whereNull('deleted_at').where('mime_type','like','image/%').first('id');assert.ok(file);
    await trx('product_group').insert({id:group,name:'QA NIA variant source',slug:`qa-nia-variant-${group}`,category_id:category.id,thumbnail_file_id:file.id,status:'active',review_status:'approved',publish_status:'published'});
    await trx('product_variant').insert({id:variant,product_group_id:group,sku:`PRIVATE-${variant}`,model_code:`Maker-001-AbC-${variant}`,variant_name:'QA NIA model',status:'active',review_status:'approved',publish_status:'published'});
    await trx('variant_attribute').insert([{product_variant_id:variant,attribute_name:'Công suất',attribute_value:'100 W'},{product_variant_id:variant,attribute_name:'Power Factor',attribute_value:'0.95'}]);
    await trx('admin_role').insert({id:role,code:`qa_nia_variant_${role}`,name:'QA NIA custom editor',status:'active'});
    const permissions=await trx('admin_permission').whereIn('code',['ai.use','product_variant.read','product_variant.update']).select('id','code');assert.equal(permissions.length,3);
    await trx('admin_role_permission').insert(permissions.map(row=>({admin_role_id:role,admin_permission_id:row.id})));
    await trx('admin_user').insert([{id:actor,email:`${actor}@qa.invalid`,display_name:'QA NIA editor',password_hash:'not-a-login-hash',status:'active'},{id:reviewer,email:`${reviewer}@qa.invalid`,display_name:'QA NIA reviewer',password_hash:'not-a-login-hash',status:'active'}]);
    const superRole=await trx('admin_role').where({code:'super_admin'}).first('id');assert.ok(superRole);await trx('admin_user_role').insert([{admin_user_id:actor,admin_role_id:role},{admin_user_id:reviewer,admin_role_id:superRole.id}]);
    async function isolated(name:string,body:(scope:{transaction:typeof trx;actions:NiaActions;tools:NiaTools;service:NiaService;conversation:string})=>Promise<void>){
      await suite.test(name,async()=>assert.rejects(trx.transaction(async transaction=>{
        const connection={db:transaction}as unknown as KnexService,policy=new NiaPolicy(connection),actions=new NiaActions(connection,policy);
        const forbidden=new Proxy({}, {get:()=>()=>{throw new Error('Unrelated business service accessed');}});
        const services=Array(15).fill(forbidden);
        services[1]={getProductVariantDetail:async(id:string)=>({product_variant:await transaction('product_variant').where({id}).first()}),listVariantAttributes:async(id:string)=>({items:await transaction('variant_attribute').where({product_variant_id:id}).orderBy('id')})};
        const tools=Reflect.construct(NiaTools,[policy,actions,...services])as NiaTools;
        const service=new NiaService(connection,policy,tools,actions,new MockAiProvider()as unknown as AiGateway),conversation=(await service.create(actor,'QA NIA variant')).id;
        await body({transaction,actions,tools,service,conversation});throw new Rollback();
      }),Rollback));
    }
    const args={variant_id:variant,attribute_name:'Công suất',attribute_value:'150 W',add_if_missing:false};
    await isolated('mock tool call prepares without changing live data; confirmation submits once and another actor publishes',async({transaction,actions,tools,service,conversation})=>{
      const connection={db:transaction}as unknown as KnexService;
      const mock=new MockAiProvider([{calls:[{call_id:'variant-change',name:'variant_prepare_update',arguments:args}],result:null,usage:{input_tokens:0,output_tokens:0}}]);
      const workflowService=new NiaService(connection,new NiaPolicy(connection),tools,actions,mock as unknown as AiGateway);
      const before=await transaction('product_variant').where({id:variant}).first(),attributes=await transaction('variant_attribute').where({product_variant_id:variant}).orderBy('id');
      const sent=await workflowService.send(conversation,actor,'QA đổi đúng Công suất',randomUUID(),{resource:'variant',id:variant});assert.equal(sent.status,'awaiting_confirmation');
      const proposal=(await service.detail(conversation,actor)).proposals[0];assert.ok(proposal);assert.equal(JSON.stringify(proposal).includes('PRIVATE-'),false);
      assert.deepEqual(await transaction('variant_attribute').where({product_variant_id:variant}).orderBy('id'),attributes);
      const confirmed=await actions.confirm(proposal.id,actor);assert.equal(confirmed.replayed,false);assert.equal(confirmed.result?.state,'pending_review');
      assert.equal((await actions.confirm(proposal.id,actor)).replayed,true);
      const revisions=await transaction('product_group_revision').where({product_group_id:group});assert.equal(revisions.length,1);
      assert.deepEqual(await transaction('variant_attribute').where({product_variant_id:variant}).orderBy('id'),attributes);
      await assert.rejects(new ProductRevisionService(connection).decide(group,revisions[0].id,actor,'publish'),{code:'AUTH_FORBIDDEN'});
      await new ProductRevisionService(connection).decide(group,revisions[0].id,reviewer,'publish');
      assert.equal(((await service.detail(conversation,actor)).proposals[0].result as {review_status?:string})?.review_status,'published');
      assert.equal((await transaction('variant_attribute').where({product_variant_id:variant,attribute_name:'Công suất'}).first()).attribute_value,'150 W');
      assert.equal((await transaction('variant_attribute').where({product_variant_id:variant,attribute_name:'Power Factor'}).first()).attribute_value,'0.95');
      assert.deepEqual(await transaction('product_variant').where({id:variant}).first(),before);
      assert.equal((await transaction('nia_workflow').where({id:sent.workflow_id}).first()).status,'completed');
    });
    await isolated('stale raw attributes reject confirmation and retain the pending proposal without a revision',async({transaction,actions,tools,conversation})=>{
      const prepared=await tools.execute('variant_prepare_update',args,actor,conversation),id=(prepared.data as {proposal_id:string}).proposal_id;
      await transaction('variant_attribute').where({product_variant_id:variant,attribute_name:'Công suất'}).update({attribute_value:'200 W'});
      await assert.rejects(actions.confirm(id,actor),{code:'NIA_STALE_PROPOSAL'});
      assert.equal((await transaction('nia_action_proposal').where({id}).first()).status,'pending');assert.equal((await transaction('product_group_revision').where({product_group_id:group})).length,0);
    });
    await isolated('full technical before/after stays reviewable beyond 2500 characters and preserves numeric technical values',async({transaction,tools,service,conversation})=>{
      const before=`0123456789 ${'A'.repeat(2600)} OLD`,after=`0123456789 ${'A'.repeat(2600)} NEW`;
      await transaction('variant_attribute').insert({product_variant_id:variant,attribute_name:'Ghi chú kỹ thuật',attribute_value:before});
      const prepared=await tools.execute('variant_prepare_update',{...args,attribute_name:'Ghi chú kỹ thuật',attribute_value:after},actor,conversation);
      const toolPreview=(prepared.data as {preview:{before:string;after:string}}).preview;assert.equal(toolPreview.before,before);assert.equal(toolPreview.after,after);
      const preview=(await service.detail(conversation,actor)).proposals[0].preview as {before:string;after:string};assert.equal(preview.before,before);assert.equal(preview.after,after);
    });
    await isolated('a reused bulk preview expiring during the final NIA audit rolls back the entire confirmation',async({transaction,actions,conversation})=>{
      const connection={db:transaction}as unknown as KnexService,bulk=new VariantBulkAttributesService(connection),first=await bulk.preview(actor,{attribute_name:args.attribute_name,attribute_value:args.attribute_value,add_if_missing:false,variant_ids:[variant],request_key:randomUUID()});
      const old=await transaction('product_variant_attribute_bulk').where({id:first.id}).first(),key=randomUUID(),input={...old.input,request_key:key},jobId=randomUUID();
      await transaction('product_variant_attribute_bulk').insert({...old,id:jobId,request_key:key,input:JSON.stringify(input),preview:JSON.stringify(old.preview),results:JSON.stringify({}),input_fingerprint:productChildFingerprint(input),created_at:transaction.raw("clock_timestamp()-interval '29 minutes'"),expires_at:transaction.raw("clock_timestamp()+interval '1 second'")});
      const proposal=await actions.prepare(conversation,actor,{resource:'variant',target_id:variant,operation:'attribute',value:{attribute_name:args.attribute_name,attribute_value:args.attribute_value,add_if_missing:false}},key),trigger=`qa_nia_expiry_${randomUUID().replaceAll('-','')}`;
      await transaction.raw(`CREATE FUNCTION ${trigger}() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.entity_type='product_variant' AND NEW.new_value->>'proposal_id'='${proposal.id}' THEN PERFORM pg_sleep(1.2); END IF; RETURN NEW; END $$; CREATE TRIGGER ${trigger} BEFORE INSERT ON audit_log FOR EACH ROW EXECUTE FUNCTION ${trigger}()`);
      await assert.rejects(actions.confirm(proposal.id,actor),{code:'NIA_PROPOSAL_EXPIRED'});
      assert.equal((await transaction('nia_action_proposal').where({id:proposal.id}).first()).status,'pending');assert.equal((await transaction('product_group_revision').where({product_group_id:group})).length,0);
      assert.deepEqual((await transaction('product_variant_attribute_bulk').where({id:jobId}).first()).results,{});
    });
    await isolated('wrong owners, revoked writers, unsupported units and arbitrary fields cannot execute a proposal',async({transaction,actions,tools,conversation})=>{
      for(const patch of [{attribute_name:'Power Factor',attribute_value:'150 W'},{attribute_value:''},{attribute_value:'150 W',sku:'FORGED'}])await assert.rejects(tools.execute('variant_prepare_update',{...args,...patch},actor,conversation));
      const prepared=await tools.execute('variant_prepare_update',args,actor,conversation),id=(prepared.data as {proposal_id:string}).proposal_id;
      await assert.rejects(actions.confirm(id,reviewer),{code:'NOT_FOUND'});
      await transaction('admin_role_permission').where({admin_role_id:role,admin_permission_id:permissions.find(row=>row.code==='product_variant.update')!.id}).delete();
      await assert.rejects(actions.confirm(id,actor),{code:'AUTH_FORBIDDEN'});assert.equal((await transaction('product_group_revision').where({product_group_id:group})).length,0);
    });
    await isolated('failure of the NIA final audit rolls back business revision, bulk result and proposal together',async({transaction,actions,tools,conversation})=>{
      const prepared=await tools.execute('variant_prepare_update',args,actor,conversation),id=(prepared.data as {proposal_id:string}).proposal_id,trigger=`qa_nia_variant_${randomUUID().replaceAll('-','')}`;
      await transaction.raw(`CREATE FUNCTION ${trigger}() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.entity_type='product_variant' AND NEW.new_value->>'proposal_id'='${id}' THEN RAISE EXCEPTION 'QA final NIA audit rejected'; END IF; RETURN NEW; END $$; CREATE TRIGGER ${trigger} BEFORE INSERT ON audit_log FOR EACH ROW EXECUTE FUNCTION ${trigger}()`);
      await assert.rejects(actions.confirm(id,actor),/QA final NIA audit rejected/);
      assert.equal((await transaction('nia_action_proposal').where({id}).first()).status,'pending');assert.equal((await transaction('product_group_revision').where({product_group_id:group})).length,0);
      const jobs=await transaction('product_variant_attribute_bulk').where({actor_id:actor});assert.equal(jobs.length,1);assert.deepEqual(jobs[0].results,{});
      await transaction.raw(`DROP TRIGGER ${trigger} ON audit_log; DROP FUNCTION ${trigger}()`);
      await actions.confirm(id,actor);assert.equal((await transaction('product_group_revision').where({product_group_id:group})).length,1);
    });
    throw new Rollback();
  }),Rollback);}finally{await db.destroy();}
});
