import 'reflect-metadata';
import {strict as assert} from 'node:assert';
import {test} from 'node:test';
import {randomUUID} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import knex from 'knex';
import {createDatabaseConfig} from '../../src/config/database';
import type {KnexService} from '../../src/db/knex.service';
import {NiaActions} from '../../src/modules/nia/nia.actions';
import {NiaPolicy} from '../../src/modules/nia/nia.policy';
import {readVariantAttributeTarget,confirmVariantAttribute} from '../../src/modules/nia/nia.variant-actions';
import {VariantBulkAttributesService} from '../../src/modules/product-variant/variantBulkAttributes.service';

test('NIA retained preview and concurrent direct bulk apply serialize without a SHARE-to-UPDATE deadlock',{timeout:30000},async()=>{
  assert.match(process.env.DATABASE_NAME??'',/_qa_nia_\d{13}$/);assert.equal(process.env.AI_PROVIDER,'openai');assert.equal(process.env.AI_LIVE_REQUESTS_ENABLED,'true');
  const db=knex(createDatabaseConfig()),group=randomUUID(),variant=randomUUID(),actor=randomUUID(),conversation=randomUUID(),connection={db}as unknown as KnexService;
  let release!:()=>void,ready!:()=>void,pidReady!:(pid:number)=>void;
  const proceed=new Promise<void>(resolve=>{release=resolve;}),locked=new Promise<void>(resolve=>{ready=resolve;}),pidPromise=new Promise<number>(resolve=>{pidReady=resolve;});
  let nia:Promise<unknown>|undefined,direct:Promise<unknown>|undefined;
  try{
    const category=await db('product_category as c').join('product_category as p','p.id','c.parent_id').where({'c.status':'active','p.status':'active'}).whereNull('c.deleted_at').whereNull('p.deleted_at').whereNull('p.parent_id').first('c.id'),role=await db('admin_role').where({code:'super_admin'}).first('id');assert.ok(category);assert.ok(role);
    await db('admin_user').insert({id:actor,email:`${actor}@qa.invalid`,display_name:'QA NIA lock boundary',password_hash:'not-a-login-hash',status:'active'});await db('admin_user_role').insert({admin_user_id:actor,admin_role_id:role.id});
    await db('product_group').insert({id:group,name:'QA NIA lock boundary',slug:`qa-nia-lock-${group}`,category_id:category.id,status:'active',review_status:'draft',publish_status:'unpublished'});
    await db('product_variant').insert({id:variant,product_group_id:group,sku:`PRIVATE-${variant}`,model_code:`Maker-001-${variant}`,variant_name:'QA NIA draft',status:'active',review_status:'draft',publish_status:'unpublished'});
    await db('variant_attribute').insert({product_variant_id:variant,attribute_name:'Công suất',attribute_value:'100 W'});await db('nia_conversation').insert({id:conversation,owner_id:actor,title:'QA NIA locking'});
    const proposal=await new NiaActions(connection,new NiaPolicy(connection)).prepare(conversation,actor,{resource:'variant',target_id:variant,operation:'attribute',value:{attribute_name:'Công suất',attribute_value:'150 W',add_if_missing:false}},randomUUID()),jobId=(proposal.preview as {bulk_preview_id:string}).bulk_preview_id;
    nia=db.transaction(async trx=>{
      await trx.raw("set local statement_timeout='10s'");await readVariantAttributeTarget(trx,actor,proposal.preview);ready();await proceed;
      return confirmVariantAttribute(trx,actor,variant,proposal.preview);
    });nia.catch(()=>{ready();release();});await locked;
    direct=db.transaction(async trx=>{await trx.raw("set local statement_timeout='10s'");pidReady(Number((await trx.raw('select pg_backend_pid() as pid')).rows[0].pid));return new VariantBulkAttributesService({db:trx}as unknown as KnexService).apply(actor,jobId,{variant_ids:[variant]});});direct.catch(()=>release());
    const pid=await pidPromise;let waiting=false;for(let attempt=0;attempt<120;attempt++){if((await db.raw('select pg_blocking_pids(?) as blockers',[pid])).rows[0].blockers.length){waiting=true;break;}await delay(25);}
    assert.equal(waiting,true,'Direct apply must actually wait at the retained NIA job lock');release();await Promise.all([nia,direct]);
    assert.equal((await db('variant_attribute').where({product_variant_id:variant,attribute_name:'Công suất'}).first()).attribute_value,'150 W');
    assert.equal(Number((await db('audit_log').where({entity_id:jobId}).whereRaw("new_value->>'operation'='apply_row'").count('* as total').first())!.total),1);
  }finally{
    release();await Promise.allSettled([nia,direct].filter((value):value is Promise<unknown>=>!!value));
    await db.transaction(async trx=>{await trx('nia_conversation').where({id:conversation}).delete();await trx('product_variant_attribute_bulk').where({actor_id:actor}).delete();await trx('variant_attribute').where({product_variant_id:variant}).delete();await trx('product_variant').where({id:variant}).delete();await trx('product_group').where({id:group}).delete();await trx('audit_log').where({actor_id:actor}).delete();await trx('admin_user_role').where({admin_user_id:actor}).delete();await trx('admin_user').where({id:actor}).delete();});await db.destroy();
  }
});
