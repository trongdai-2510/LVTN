import 'reflect-metadata';
import {strict as assert} from 'node:assert';
import {test} from 'node:test';
import {randomUUID} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import knex from 'knex';
import {createDatabaseConfig} from '../../src/config/database';
import type {KnexService} from '../../src/db/knex.service';
import {ProductGroupRepository} from '../../src/modules/product-group/product-group.repository';
import {PRODUCT_IMAGE_GALLERY_ENTITY_TYPE} from '../../src/modules/product-group/product-group.types';
import {mutateProductChild} from '../../src/modules/product-group/productChildRevision';
import {ProductVariantRepository} from '../../src/modules/product-variant/product-variant.repository';

for(const operation of ['gallery','variant metadata','image append'] as const)test(`child mutation and existing ${operation} acquire parent before variant without a database deadlock`, {timeout:30000},async()=>{
  assert.match(process.env.DATABASE_NAME??'',/_qa_nia_\d{13}$/);assert.equal(process.env.AI_PROVIDER,'openai');assert.equal(process.env.AI_LIVE_REQUESTS_ENABLED,'true');
  const db=knex(createDatabaseConfig()),group=randomUUID(),variant=randomUUID(),actor=randomUUID(),role=randomUUID();
  let releaseFirst!:()=>void,signalFirst!:(error?:unknown)=>void,signalPid!:(pid:number)=>void;
  const firstLocked=new Promise<void>((resolve,reject)=>{signalFirst=error=>error?reject(error):resolve();}),secondWaiting=new Promise<void>(resolve=>{releaseFirst=resolve;}),pidReady=new Promise<number>(resolve=>{signalPid=resolve;});
  let first:Promise<unknown>|undefined,second:Promise<unknown>|undefined;
  try{
    const file=await db('file_metadata').whereNull('deleted_at').where('mime_type','like','image/%').first('id');assert.ok(file,'QA requires a real image record');
    await db.transaction(async trx=>{
      const category=await trx('product_category as c').join('product_category as p','p.id','c.parent_id').where({'c.status':'active','p.status':'active'}).whereNull('c.deleted_at').whereNull('p.deleted_at').whereNull('p.parent_id').first('c.id');assert.ok(category);
      await trx('product_group').insert({id:group,name:'QA lock ordering',slug:`qa-lock-${group}`,category_id:category.id,status:'active',review_status:'draft',publish_status:'unpublished'});
      await trx('product_variant').insert({id:variant,product_group_id:group,sku:`PRIVATE-${variant}`,model_code:`Maker-${variant}`,variant_name:'QA gallery model',status:'active',review_status:'draft',publish_status:'unpublished'});
      await trx('admin_role').insert({id:role,code:`qa_locks_${role.slice(0,8)}`,name:'QA lock actor',status:'active'});
      const permissions=await trx('admin_permission').whereIn('code',['product_group.read','product_group.update','product_variant.read']).select('id');assert.equal(permissions.length,3);
      await trx('admin_role_permission').insert(permissions.map(row=>({admin_role_id:role,admin_permission_id:row.id})));
      await trx('admin_user').insert({id:actor,email:`${actor}@qa.invalid`,display_name:'QA lock actor',password_hash:'not-a-login-hash',status:'active'});await trx('admin_user_role').insert({admin_user_id:actor,admin_role_id:role});
    });
    const images=[{file_id:file.id,product_variant_id:variant,alt_text:'QA exact model'}];
    first=mutateProductChild(db,{group_id:group,actor_id:actor,edit:{kind:'gallery.replace',images}},async trx=>{
      signalFirst();await secondWaiting;
      return new ProductGroupRepository({db:trx} as unknown as KnexService).replaceProductImages(group,images);
    });
    first.catch(error=>{signalFirst(error);});
    await firstLocked;
    second=db.transaction(async trx=>{
      signalPid(Number((await trx.raw('select pg_backend_pid() as pid')).rows[0].pid));
      const bound={db:trx} as unknown as KnexService;
      if(operation==='gallery')return new ProductGroupRepository(bound).replaceProductImages(group,images);
      if(operation==='image append')return new ProductGroupRepository(bound).appendProductImage({productGroupId:group,productVariantId:variant,fileId:file.id,altText:null,reopenReview:false,transaction:trx});
      return new ProductVariantRepository(bound).update(variant,{detailed_description:'QA metadata after parent wait'});
    });
    second.catch(()=>{releaseFirst();});
    const pid=await pidReady;
    let blocked=false;for(let attempt=0;attempt<120;attempt++){
      const result=await db.raw('select pg_blocking_pids(?) as blockers',[pid]);
      if(result.rows[0].blockers.length){blocked=true;break;}await delay(25);
    }
    assert.equal(blocked,true,'The second real repository operation must wait on the first parent transaction');
    releaseFirst();const results=await Promise.allSettled([first,second]);
    assert.deepEqual(results.map(result=>result.status==='rejected'?(result.reason?.code??'rejected'):'fulfilled'),['fulfilled','fulfilled']);
    const stored=await db('product_image').where({product_group_id:group}).whereNull('deleted_at');assert.equal(stored.length,1);assert.equal(stored[0].product_variant_id,variant);assert.equal(stored[0].file_id,file.id);
    if(operation==='variant metadata')assert.equal((await db('product_variant').where({id:variant}).first('detailed_description')).detailed_description,'QA metadata after parent wait');
  }finally{
    releaseFirst();await Promise.allSettled([first,second].filter((value):value is Promise<unknown>=>value!==undefined));
    await db.transaction(async trx=>{
      const images=await trx('product_image').where({product_group_id:group}).pluck('id');
      if(images.length)await trx('file_usage').where({entity_type:PRODUCT_IMAGE_GALLERY_ENTITY_TYPE}).whereIn('entity_id',images).delete();
      await trx('product_image').where({product_group_id:group}).delete();await trx('product_variant').where({id:variant}).delete();await trx('product_group').where({id:group}).delete();
      await trx('admin_user_role').where({admin_user_id:actor}).delete();await trx('admin_user').where({id:actor}).delete();await trx('admin_role_permission').where({admin_role_id:role}).delete();await trx('admin_role').where({id:role}).delete();
    });
    await db.destroy();
  }
});
