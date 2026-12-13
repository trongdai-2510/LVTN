import 'reflect-metadata';
import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { randomUUID } from 'node:crypto';
import knex from 'knex';
import * as jwt from 'jsonwebtoken';
import { createDatabaseConfig } from '../../src/config/database';
import { getEnv } from '../../src/config/env';
import type { KnexService } from '../../src/db/knex.service';
import { loadProductChildSource, mutateProductChild } from '../../src/modules/product-group/productChildRevision';
import { productChildFingerprint } from '../../src/modules/product-group/productChildRevisionPolicy';
import { ProductRevisionService } from '../../src/modules/product-group/productRevision.service';
import { loadSources } from '../../src/modules/operations/operationsSources';
import { OperationsWork } from '../../src/modules/operations/operationsWork';
import { OperationsInbox } from '../../src/modules/operations/operationsInbox';
import { OperationsWorker } from '../../src/modules/operations/operationsWorker';
import { OperationsStream } from '../../src/modules/operations/operationsStream';
import {revisionBlockedSql} from '../../src/modules/product-group/productRevisionSql';
import type {ChildRevisionScope} from '../../src/modules/product-group/productChildRevisionPolicy';

test('child revisions preserve work freshness and current variant privacy in delivery, counts and inbox mutations',async suite=>{
  assert.match(process.env.DATABASE_NAME??'',/_qa_nia_\d{13}$/);
  assert.equal(process.env.AI_PROVIDER,'openai');assert.equal(process.env.AI_LIVE_REQUESTS_ENABLED,'true');
  const db=knex(createDatabaseConfig());class Rollback extends Error {}
  try{await assert.rejects(db.transaction(async trx=>{
    const group=randomUUID(),variant=randomUUID(),attribute=randomUUID(),actor=randomUUID(),role=randomUUID(),decider=randomUUID();
    const category=await trx('product_category as c').join('product_category as p','p.id','c.parent_id').where({'c.status':'active','p.status':'active'}).whereNull('c.deleted_at').whereNull('p.deleted_at').whereNull('p.parent_id').first('c.id');
    const title=`QA child work ${group}`;
    await trx('product_group').insert({id:group,name:title,slug:`qa-child-work-${group}`,category_id:category.id,status:'active',review_status:'approved',publish_status:'published'});
    await trx('product_variant').insert({id:variant,product_group_id:group,sku:`PRIVATE-${variant}`,model_code:`Maker-${variant}`,variant_name:'QA model',status:'active',review_status:'approved',publish_status:'published'});
    await trx('variant_attribute').insert({id:attribute,product_variant_id:variant,attribute_name:'Công suất',attribute_value:'100 W'});
    await trx('admin_role').insert({id:role,code:`qa_child_work_${role}`,name:'QA child work',status:'active'});
    const perms=await trx('admin_permission').whereIn('code',['product_group.read','product_variant.read','product_variant.update']).select('id','code');assert.equal(perms.length,3);
    await trx('admin_role_permission').insert(perms.map(p=>({admin_role_id:role,admin_permission_id:p.id})));
    await trx('admin_user').insert([actor,decider].map(id=>({id,email:`${id}@qa.invalid`,display_name:'QA child work',password_hash:'not-a-login-hash',status:'active'})));
    await trx('admin_user_role').insert({admin_user_id:actor,admin_role_id:role});
    const superRole=await trx('admin_role').where({code:'super_admin'}).first('id');assert.ok(superRole);
    await trx('admin_user_role').insert({admin_user_id:decider,admin_role_id:superRole.id});
    const connection={db:trx} as unknown as KnexService,work=new OperationsWork(connection),inbox=new OperationsInbox(connection),worker=new OperationsWorker(connection),stream=new OperationsStream(connection);
    const source=await loadProductChildSource(trx,group,'attributes',variant,'share');
    const result=await mutateProductChild(trx,{group_id:group,actor_id:actor,expected_fingerprint:productChildFingerprint(source),edit:{kind:'attribute.update',variant_id:variant,record_id:attribute,values:{attribute_value:'150 W'}}},async()=>{throw new Error('Must propose');});
    assert.equal(result.kind,'pending_review');if(result.kind!=='pending_review')throw new Error('Expected revision');const revision=result.revision.id;
    const load=async()=>(await loadSources(trx,'product_revision',[revision])).get(revision)!;
    await suite.test('fresh child work is pending with accurate blocked totals; raw changes create a real blocker',async()=>{
      assert.equal((await load()).blocker_reason,null);
      const mine=await work.list(actor,{source:'product_revision',q:title});assert.equal(mine.pagination.total,1);assert.equal(mine.items[0].work_state,'work_pending');
      assert.equal((await work.list(actor,{source:'product_revision',view:'blocked',q:title})).pagination.total,0);
      await assert.rejects(trx.transaction(async save=>{
        await save('variant_attribute').where({id:attribute}).update({attribute_value:'120 W'});
        assert.ok((await loadSources(save,'product_revision',[revision])).get(revision)!.blocker_reason);
        const changed=await new OperationsWork({db:save} as unknown as KnexService).list(actor,{source:'product_revision',view:'blocked',q:title});assert.equal(changed.pagination.total,1);assert.equal(changed.items[0].work_state,'blocked');
        throw new Rollback();
      }),Rollback);
    });
    await suite.test('SQL freshness matches the complete snapshot across variant, group highlight and gallery scopes',async()=>{
      const highlight=randomUUID();
      await trx('product_highlight_spec').insert({id:highlight,product_group_id:group,source_type:'manual',display_label:'Vật liệu',display_value:'Steel',sort_order:0});
      for(const scope of ['variant','highlights','gallery'] as ChildRevisionScope[]){
        await assert.rejects(trx.transaction(async save=>{
          const context=await loadProductChildSource(save,group,scope,scope==='variant'?variant:undefined,'share');
          const [stored]=await save('product_group_revision').insert({product_group_id:group,author_id:actor,status:'pending_review',base_snapshot:context,base_fingerprint:productChildFingerprint(context),patch:{child_edit:{kind:scope==='variant'?'variant.update':scope==='gallery'?'gallery.replace':'highlight.update',...(scope==='variant'?{variant_id:variant}:{})}},patch_fingerprint:'a'.repeat(64)}).returning('id');
          const blocked=async()=>!!(await save('product_group_revision as s').join('product_group as g','g.id','s.product_group_id').where('s.id',stored.id).select({blocked:revisionBlockedSql(save,'s','g')}).first()).blocked;
          assert.equal(await blocked(),false,scope);
          await save('product_group').where({id:group}).increment('view_count',1);assert.equal(await blocked(),false,`${scope} public view`);
          if(scope==='variant')await save('product_variant').where({id:variant}).update({detailed_description:'Changed'});
          else if(scope==='highlights')await save('product_highlight_spec').where({id:highlight}).update({display_value:'Brass'});
          else await save('product_group').where({id:group}).update({publish_status:'unpublished'});
          assert.equal(await blocked(),true,`${scope} source change`);
          throw new Rollback();
        }),Rollback);
      }
    });
    const decisions=new ProductRevisionService(connection);
    const reject=async(id:string)=>{
      await decisions.decide(group,id,decider,'reject','Giữ thông số công bố');
      return(await trx('business_event').where({source_record_id:id,type:'review_decided'}).first('id')).id as string;
    };
    const deliver=async(eventId:string)=>{const jobs=await worker.claim(10,[eventId]);assert.equal(jobs.length,1);await worker.process(jobs[0]);await worker.process(jobs[0]);};
    let notification:string,nextRevision:string;
    await suite.test('the real review service creates one decision event and ordinary worker delivery is replay safe',async()=>{
      const event=await reject(revision);await deliver(event);
      const list=await inbox.list(actor,{source:'product_revision'});assert.equal(list.items.length,1);assert.equal(list.unread_count,1);notification=list.items[0].id;
      assert.equal((await decisions.decide(group,revision,decider,'reject','Giữ thông số công bố')).replayed,true);
      assert.equal(Number((await trx('business_event').where({source_record_id:revision,type:'review_decided'}).count('* as total').first())!.total),1);
      const context=await loadProductChildSource(trx,group,'attributes',variant,'share');
      const next=await mutateProductChild(trx,{group_id:group,actor_id:actor,expected_fingerprint:productChildFingerprint(context),edit:{kind:'attribute.update',variant_id:variant,record_id:attribute,values:{attribute_value:'200 W'}}},async()=>{throw new Error('Must propose');});
      assert.equal(next.kind,'pending_review');if(next.kind!=='pending_review')throw new Error('Expected revision');nextRevision=next.revision.id;
    });
    await suite.test('revoking variant read hides list, exact totals, badge and SSE; read-all cannot mark hidden recipients',async()=>{
      const account=await trx('admin_user').where({id:actor}).first('updated_at');
      const token=jwt.sign({sub:actor,revision:new Date(account.updated_at).getTime()},getEnv().jwt.accessSecret,{expiresIn:60});
      const p=perms.find(p=>p.code==='product_variant.read')!;
      await trx('admin_role_permission').where({admin_role_id:role,admin_permission_id:p.id}).delete();
      for(const view of ['mine','blocked','completed']){const hidden=await work.list(actor,{source:'product_revision',view,q:title});assert.equal(hidden.pagination.total,0);assert.equal(hidden.items.length,0);}
      const hidden=await inbox.list(actor,{});assert.equal(hidden.unread_count,0);assert.equal(hidden.items.length,0);assert.ok(!JSON.stringify(hidden).includes(title));
      assert.equal((await stream.snapshot(actor,token)).unread_count,0);
      await assert.rejects(inbox.update(actor,notification,{read:true}),{code:'NOT_FOUND'});
      await inbox.markAllRead(actor,'product_revision');
      const recipients=await trx('operations_notification_recipient').where({admin_user_id:actor});assert.equal(recipients.length,1);assert.ok(recipients.every(r=>r.read_at===null));
      const denied=await reject(nextRevision);await deliver(denied);assert.equal(Number((await trx('operations_notification').where({event_id:denied}).count('* as total').first())!.total),0);
      await trx('admin_role_permission').insert({admin_role_id:role,admin_permission_id:p.id});
      assert.equal((await inbox.list(actor,{})).unread_count,1);assert.equal((await work.list(actor,{source:'product_revision',view:'completed',q:title})).pagination.total,2);
    });
    throw new Rollback();
  }),Rollback);}finally{await db.destroy();}
});
