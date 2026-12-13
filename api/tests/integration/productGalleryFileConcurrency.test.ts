import 'reflect-metadata';
import {strict as assert} from 'node:assert';
import {test} from 'node:test';
import {randomUUID} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import knex from 'knex';
import {createDatabaseConfig} from '../../src/config/database';
import type {KnexService} from '../../src/db/knex.service';
import type {CurrentUser} from '../../src/common/auth/auth.types';
import {ProductGroupRepository} from '../../src/modules/product-group/product-group.repository';
import {ProductGroupService} from '../../src/modules/product-group/product-group.service';
import {ProductVariantRepository} from '../../src/modules/product-variant/product-variant.repository';
import {ProductVariantService} from '../../src/modules/product-variant/product-variant.service';

test('gallery and model image writes on separate category branches lock the same old/new files without a deadlock',{timeout:30000},async()=>{
  assert.match(process.env.DATABASE_NAME??'',/_qa_nia_\d{13}$/);assert.equal(process.env.AI_PROVIDER,'openai');assert.equal(process.env.AI_LIVE_REQUESTS_ENABLED,'true');
  const db=knex(createDatabaseConfig()),groups=[randomUUID(),randomUUID()],variant=randomUUID(),actorId=randomUUID(),role=randomUUID();
  let release!:()=>void,locked!:(error?:unknown)=>void,pidReady!:(pid:number)=>void;
  const ready=new Promise<void>((resolve,reject)=>{locked=error=>error?reject(error):resolve();}),continueGallery=new Promise<void>(resolve=>{release=resolve;}),secondPid=new Promise<number>(resolve=>{pidReady=resolve;});
  let first:Promise<unknown>|undefined,second:Promise<unknown>|undefined;
  try{
    const candidates=await db('product_category as c').join('product_category as p','p.id','c.parent_id').where({'c.status':'active','p.status':'active'}).whereNull('c.deleted_at').whereNull('p.deleted_at').whereNull('p.parent_id').select('c.id','c.parent_id');
    const categories=[candidates[0],candidates.find(row=>row.parent_id!==candidates[0]?.parent_id)];assert.ok(categories.every(Boolean),'QA needs two independent category branches');
    const files=await db('file_metadata').whereNull('deleted_at').where('mime_type','like','image/%').orderBy('id').limit(2).pluck('id');assert.equal(files.length,2);
    await db.transaction(async trx=>{
      await trx('admin_role').insert({id:role,code:`qa_gallery_files_${role}`,name:'QA gallery file locks',status:'active'});
      const permissions=await trx('admin_permission').whereIn('code',['product_group.read','product_group.update','product_variant.read','product_variant.update']).select('id');assert.equal(permissions.length,4);
      await trx('admin_role_permission').insert(permissions.map(row=>({admin_role_id:role,admin_permission_id:row.id})));
      await trx('admin_user').insert({id:actorId,email:`${actorId}@qa.invalid`,display_name:'QA file locks',password_hash:'not-a-login-hash',status:'active'});await trx('admin_user_role').insert({admin_user_id:actorId,admin_role_id:role});
      await trx('product_group').insert(groups.map((id,index)=>({id,name:'QA independent gallery locks',slug:`qa-gallery-file-${id}`,category_id:categories[index]!.id,status:'active',review_status:'draft',publish_status:'unpublished'})));
      await trx('product_variant').insert({id:variant,product_group_id:groups[1],sku:`PRIVATE-${variant}`,model_code:`Maker-${variant}`,variant_name:'QA image model',status:'active',review_status:'draft',publish_status:'unpublished'});
      const repository=new ProductGroupRepository({db:trx}as unknown as KnexService);
      await repository.replaceProductImages(groups[0],[{file_id:files[0],product_variant_id:null,alt_text:'Old gallery'}]);
      await repository.replaceProductImages(groups[1],[{file_id:files[0],product_variant_id:variant,alt_text:'Old model'}]);
    });
    const actor:CurrentUser={id:actorId,email:'',display_name:'QA',status:'active',roles:[],permissions:[]};
    first=db.transaction(async trx=>{
      const repository=new ProductGroupRepository({db:trx}as unknown as KnexService);
      return repository.withGalleryEditContext(groups[0],actorId,async bound=>{
        await trx('file_metadata').where({id:files[0]}).forUpdate().first('id');locked();await continueGallery;
        return new ProductGroupService(bound).replaceProductImages(groups[0],{images:[{file_id:files[1],product_variant_id:null,alt_text:'New gallery'}]},actor);
      });
    });first.catch(error=>locked(error));await ready;
    second=db.transaction(async trx=>{
      pidReady(Number((await trx.raw('select pg_backend_pid() as pid')).rows[0].pid));const connection={db:trx}as unknown as KnexService;
      return new ProductVariantService(new ProductVariantRepository(connection),new ProductGroupService(new ProductGroupRepository(connection))).updateProductVariant(variant,{image_file_id:files[1]},actor);
    });second.catch(()=>release());
    const pid=await secondPid;let waiting=false;
    for(let attempt=0;attempt<120;attempt++){if((await db.raw('select pg_blocking_pids(?) as blockers',[pid])).rows[0].blockers.length){waiting=true;break;}await delay(25);}
    assert.equal(waiting,true,'The model writer must wait on the old file lock');release();
    const outcomes=await Promise.allSettled([first,second]);assert.deepEqual(outcomes.map(result=>result.status==='fulfilled'?'fulfilled':result.reason?.code??'rejected'),['fulfilled','fulfilled']);
    for(const group of groups){const images=await db('product_image').where({product_group_id:group}).whereNull('deleted_at');assert.equal(images.length,1);assert.equal(images[0].file_id,files[1]);}
  }finally{
    release();await Promise.allSettled([first,second].filter((value):value is Promise<unknown>=>!!value));
    await db.transaction(async trx=>{
      const images=await trx('product_image').whereIn('product_group_id',groups).pluck('id');if(images.length)await trx('file_usage').where({entity_type:'product_image'}).whereIn('entity_id',images).delete();
      await trx('product_image').whereIn('product_group_id',groups).delete();await trx('product_variant').where({id:variant}).delete();await trx('product_group').whereIn('id',groups).delete();await trx('admin_user_role').where({admin_user_id:actorId}).delete();await trx('admin_user').where({id:actorId}).delete();await trx('admin_role_permission').where({admin_role_id:role}).delete();await trx('admin_role').where({id:role}).delete();
    });await db.destroy();
  }
});
