import 'reflect-metadata';
import {strict as assert} from 'node:assert';
import {test} from 'node:test';
import {randomUUID} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import knex from 'knex';
import {createDatabaseConfig} from '../../src/config/database';
import type {KnexService} from '../../src/db/knex.service';
import {lockMediaProducts} from '../../src/modules/mediaIntake/mediaProductChanges';
import {TechnicalDocumentRepository} from '../../src/modules/technical-document/technical-document.repository';
import {ProductGroupRepository} from '../../src/modules/product-group/product-group.repository';

test('ordinary document creation and media confirmation serialize on the product before locking its model',{timeout:30000},async()=>{
  assert.match(process.env.DATABASE_NAME??'',/_qa_nia_\d{13}$/);assert.equal(process.env.AI_PROVIDER,'openai');assert.equal(process.env.AI_LIVE_REQUESTS_ENABLED,'true');
  const db=knex(createDatabaseConfig()),group=randomUUID(),variant=randomUUID();
  let release!:()=>void,ready!:()=>void,pidReady!:(pid:number)=>void;
  const locked=new Promise<void>(resolve=>{ready=resolve;}),proceed=new Promise<void>(resolve=>{release=resolve;}),documentPid=new Promise<number>(resolve=>{pidReady=resolve;});
  let media:Promise<unknown>|undefined,document:Promise<unknown>|undefined;
  try{
    const category=await db('product_category').where({status:'active'}).whereNotNull('parent_id').whereNull('deleted_at').first('id');assert.ok(category);
    const image=await db('file_metadata').whereNull('deleted_at').where('mime_type','like','image/%').first('id');assert.ok(image);
    await db('product_group').insert({id:group,name:'QA media/document locks',slug:`qa-media-document-${group}`,category_id:category.id,status:'active',review_status:'draft',publish_status:'unpublished'});
    await db('product_variant').insert({id:variant,product_group_id:group,sku:`PRIVATE-${variant}`,model_code:`Maker-001-${variant}`,variant_name:'QA media document model',status:'active',review_status:'draft',publish_status:'unpublished'});
    media=db.transaction(async trx=>{
      await trx('product_group').where({id:group}).forUpdate().first('id');ready();await proceed;
      await lockMediaProducts(trx,{mode:'attach',attachments:[{kind:'image',product_group_id:group,product_variant_id:variant,set_thumbnail:false}]},image.id);
    });media.catch(()=>ready());await locked;
    document=db.transaction(async trx=>{
      pidReady(Number((await trx.raw('select pg_backend_pid() as pid')).rows[0].pid));
      await new TechnicalDocumentRepository({db:trx}as unknown as KnexService).create({product_group_id:group,product_variant_id:variant,file_id:image.id,document_name:'QA concurrent document',document_type:'other',is_public:false},trx);
    });document.catch(()=>release());
    const pid=await documentPid;let waiting=false;
    for(let attempt=0;attempt<120;attempt++){
      if((await db.raw('select pg_blocking_pids(?) as blockers',[pid])).rows[0].blockers.length){waiting=true;break;}
      await delay(25);
    }
    assert.equal(waiting,true,'The document writer must actually wait on the product lock');release();
    const outcomes=await Promise.allSettled([media,document]);
    assert.deepEqual(outcomes.map(result=>result.status==='fulfilled'?'fulfilled':result.reason?.code??'rejected'),['fulfilled','fulfilled']);
    assert.equal(Number((await db('technical_document').where({product_group_id:group}).count('* as total').first())!.total),1);
  }finally{
    release();await Promise.allSettled([media,document].filter((value):value is Promise<unknown>=>!!value));
    await db.transaction(async trx=>{
      const documents=await trx('technical_document').where({product_group_id:group}).pluck('id');
      if(documents.length)await trx('file_usage').where({entity_type:'technical_document'}).whereIn('entity_id',documents).delete();
      await trx('technical_document').where({product_group_id:group}).delete();await trx('product_variant').where({id:variant}).delete();await trx('product_group').where({id:group}).delete();
    });await db.destroy();
  }
});

for(const field of ['thumbnail_file_id','seo_og_image_file_id']as const)test(`ordinary ${field} replacement and media lock their entire file sets before FK writes`,{timeout:30000},async()=>{
  assert.match(process.env.DATABASE_NAME??'',/_qa_nia_\d{13}$/);assert.equal(process.env.AI_PROVIDER,'openai');assert.equal(process.env.AI_LIVE_REQUESTS_ENABLED,'true');
  const db=knex(createDatabaseConfig()),groups=[randomUUID(),randomUUID()];
  let release!:()=>void,ready!:()=>void,pidReady!:(pid:number)=>void;
  const locked=new Promise<void>(resolve=>{ready=resolve;}),proceed=new Promise<void>(resolve=>{release=resolve;}),writerPid=new Promise<number>(resolve=>{pidReady=resolve;});
  let media:Promise<unknown>|undefined,writer:Promise<unknown>|undefined;
  try{
    const candidates=await db('product_category as c').join('product_category as p','p.id','c.parent_id').where({'c.status':'active','p.status':'active'}).whereNull('c.deleted_at').whereNull('p.deleted_at').whereNull('p.parent_id').select('c.id','c.parent_id');
    const categories=[candidates[0],candidates.find(row=>row.parent_id!==candidates[0]?.parent_id)];assert.ok(categories.every(Boolean),'Two independent category branches are required');
    const files=await db('file_metadata').whereNull('deleted_at').where('mime_type','like','image/%').orderBy('id').limit(2).pluck('id');assert.equal(files.length,2);
    const connection={db}as unknown as KnexService;
    await db('product_group').insert(groups.map((id,index)=>({id,name:'QA image field locks',slug:`qa-image-field-${id}`,category_id:categories[index]!.id,status:'active',review_status:'draft',publish_status:'unpublished'})));
    await new ProductGroupRepository(connection).replaceProductImages(groups[0],[{file_id:files[0],product_variant_id:null,alt_text:'QA retained image'}]);
    await new ProductGroupRepository(connection).update(groups[1],{[field]:files[0]});
    media=db.transaction(async trx=>{
      const attachments=[{kind:'image' as const,product_group_id:groups[0],product_variant_id:null,set_thumbnail:false}];
      await lockMediaProducts(trx,{mode:'attach',attachments},files[0]);ready();await proceed;
      await lockMediaProducts(trx,{mode:'attach',attachments},files[1]);
    });media.catch(()=>ready());await locked;
    writer=db.transaction(async trx=>{
      pidReady(Number((await trx.raw('select pg_backend_pid() as pid')).rows[0].pid));
      return new ProductGroupRepository({db:trx}as unknown as KnexService).update(groups[1],{[field]:files[1]});
    });writer.catch(()=>release());
    const pid=await writerPid;let waiting=false;
    for(let attempt=0;attempt<120;attempt++){if((await db.raw('select pg_blocking_pids(?) as blockers',[pid])).rows[0].blockers.length){waiting=true;break;}await delay(25);}
    assert.equal(waiting,true,'The image field writer must actually wait on the old file');release();
    const outcomes=await Promise.allSettled([media,writer]);assert.deepEqual(outcomes.map(result=>result.status==='fulfilled'?'fulfilled':result.reason?.code??'rejected'),['fulfilled','fulfilled']);
    assert.equal((await db('product_group').where({id:groups[1]}).first(field))[field],files[1]);
  }finally{
    release();await Promise.allSettled([media,writer].filter((value):value is Promise<unknown>=>!!value));
    await db.transaction(async trx=>{
      const images=await trx('product_image').whereIn('product_group_id',groups).pluck('id');if(images.length)await trx('file_usage').where({entity_type:'product_image'}).whereIn('entity_id',images).delete();
      await trx('file_usage').where({entity_type:'product_group'}).whereIn('entity_id',groups).delete();await trx('product_image').whereIn('product_group_id',groups).delete();await trx('product_group').whereIn('id',groups).delete();
    });await db.destroy();
  }
});

test('document file replacement and media gallery input locks cannot deadlock through a foreign key share lock',{timeout:30000},async()=>{
  assert.match(process.env.DATABASE_NAME??'',/_qa_nia_\d{13}$/);assert.equal(process.env.AI_PROVIDER,'openai');assert.equal(process.env.AI_LIVE_REQUESTS_ENABLED,'true');
  const db=knex(createDatabaseConfig()),groups=[randomUUID(),randomUUID()];
  let release!:()=>void,ready!:()=>void,pidReady!:(pid:number)=>void;
  const locked=new Promise<void>(resolve=>{ready=resolve;}),proceed=new Promise<void>(resolve=>{release=resolve;}),documentPid=new Promise<number>(resolve=>{pidReady=resolve;});
  let media:Promise<unknown>|undefined,document:Promise<unknown>|undefined;
  try{
    const category=await db('product_category').where({status:'active'}).whereNotNull('parent_id').whereNull('deleted_at').first('id');assert.ok(category);
    const files=await db('file_metadata').whereNull('deleted_at').where('mime_type','like','image/%').orderBy('id').limit(2).pluck('id');assert.equal(files.length,2);
    await db('product_group').insert(groups.map(id=>({id,name:'QA media/document file locks',slug:`qa-media-doc-file-${id}`,category_id:category.id,status:'active',review_status:'draft',publish_status:'unpublished'})));
    const connection={db}as unknown as KnexService;
    await new ProductGroupRepository(connection).replaceProductImages(groups[0],[{file_id:files[0],product_variant_id:null,alt_text:'QA retained file'}]);
    const existing=await new TechnicalDocumentRepository(connection).create({product_group_id:groups[1],file_id:files[0],document_name:'QA old file',document_type:'other',is_public:false});
    media=db.transaction(async trx=>{
      await trx('product_group').where({id:groups[0]}).forUpdate().first('id');
      await trx('file_metadata').where({id:files[0]}).forUpdate().first('id');ready();await proceed;
      await lockMediaProducts(trx,{mode:'attach',attachments:[{kind:'image',product_group_id:groups[0],product_variant_id:null,set_thumbnail:false}]},files[1]);
    });media.catch(()=>ready());await locked;
    document=db.transaction(async trx=>{
      pidReady(Number((await trx.raw('select pg_backend_pid() as pid')).rows[0].pid));
      await new TechnicalDocumentRepository({db:trx}as unknown as KnexService).update(existing.id,{file_id:files[1]});
    });document.catch(()=>release());
    const pid=await documentPid;let waiting=false;
    for(let attempt=0;attempt<120;attempt++){
      if((await db.raw('select pg_blocking_pids(?) as blockers',[pid])).rows[0].blockers.length){waiting=true;break;}
      await delay(25);
    }
    assert.equal(waiting,true,'The document must actually wait on the old file');release();
    const outcomes=await Promise.allSettled([media,document]);
    assert.deepEqual(outcomes.map(result=>result.status==='fulfilled'?'fulfilled':result.reason?.code??'rejected'),['fulfilled','fulfilled']);
    assert.equal((await db('technical_document').where({id:existing.id}).first('file_id')).file_id,files[1]);
  }finally{
    release();await Promise.allSettled([media,document].filter((value):value is Promise<unknown>=>!!value));
    await db.transaction(async trx=>{
      const documents=await trx('technical_document').whereIn('product_group_id',groups).pluck('id'),images=await trx('product_image').whereIn('product_group_id',groups).pluck('id');
      if(documents.length)await trx('file_usage').where({entity_type:'technical_document'}).whereIn('entity_id',documents).delete();
      if(images.length)await trx('file_usage').where({entity_type:'product_image'}).whereIn('entity_id',images).delete();
      await trx('technical_document').whereIn('product_group_id',groups).delete();await trx('product_image').whereIn('product_group_id',groups).delete();await trx('product_group').whereIn('id',groups).delete();
    });await db.destroy();
  }
});
