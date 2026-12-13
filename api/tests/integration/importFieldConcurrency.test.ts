import 'reflect-metadata';
import {strict as assert} from 'node:assert';
import {randomUUID} from 'node:crypto';
import {test} from 'node:test';
import {setTimeout as delay} from 'node:timers/promises';
import knex, {type Knex} from 'knex';
import type {CurrentUser} from '../../src/common/auth/auth.types';
import {LogicUserReferenceRepository} from '../../src/common/users/logic-user-reference.repository';
import {createDatabaseConfig} from '../../src/config/database';
import type {KnexService} from '../../src/db/knex.service';
import {AuthRepository} from '../../src/modules/auth/auth.repository';
import {createImportFieldPreview,reviewImportFieldPreview} from '../../src/modules/import-workspace/importFieldPreviews';
import {ImportWorkspaceRepository} from '../../src/modules/import-workspace/import-workspace.repository';
import {ImportWorkspaceService} from '../../src/modules/import-workspace/import-workspace.service';

function deferred<T>() {
  let resolve!:(value:T)=>void,reject!:(reason:unknown)=>void;
  const promise=new Promise<T>((accept,fail)=>{resolve=accept;reject=fail;});
  return {promise,resolve,reject};
}

async function waitForBlocker(db:Knex,pid:number,blockerPid:number,message:string) {
  for(let attempt=0;attempt<160;attempt++) {
    const result=await db.raw('select pg_blocking_pids(?) as blockers',[pid]);
    if((result.rows[0].blockers as number[]).includes(blockerPid))return;
    await delay(25);
  }
  assert.fail(message);
}

type ApplyResult=Awaited<ReturnType<ImportWorkspaceService['applyImportBatch']>>;

for(const scenario of ['existing-only','mixed existing/new'] as const) {
  test(`import ${scenario}: crossed categories serialize after real waits and both batches commit`,{timeout:45000},async()=>{
    assert.match(process.env.DATABASE_NAME??'',/_qa_nia_\d{13}$/);
    assert.equal(process.env.AI_PROVIDER,'openai');
    assert.equal(process.env.AI_LIVE_REQUESTS_ENABLED,'true');
    const db=knex(createDatabaseConfig()),run=randomUUID(),actorId=randomUUID(),fileId=randomUUID(),rootId=randomUUID();
    const categoryIds=[randomUUID(),randomUUID()].sort(),batchIds=[randomUUID(),randomUUID()];
    const groupIdsByBatch=[[randomUUID(),randomUUID()].sort(),[randomUUID(),randomUUID()].sort()];
    const tag=`QA field locks ${run}`,rootName=`${tag} root`,categoryNames=categoryIds.map((_,index)=>`${tag} category ${index}`);
    const existingGroups:Array<{id:string;name:string;category_id:string;short_description:string}>=[];
    const pendingGroups:Array<{id:string;import_batch_id:string;external_code:string;product_name:string;main_category_name:string;category_name:string;short_description:string;status:string;mapped_official_id:string|null}>=[];
    const newPendingIds:string[]=[];
    const rootLocked=deferred<number>(),firstPidReady=deferred<number>(),secondPidReady=deferred<number>(),releaseRoot=deferred<void>();
    let blocker:Promise<unknown>|undefined,first:Promise<ApplyResult>|undefined,second:Promise<ApplyResult>|undefined;
    try {
      // All records are committed before concurrency begins, so every backend
      // observes the same real rows. Only the seeded role is reused, read-only.
      await db.transaction(async trx=>{
        const role=await trx('admin_role').where({code:'super_admin',status:'active'}).first('id');
        assert.ok(role,'QA requires the seeded Super Admin role');
        await trx('admin_user').insert({id:actorId,email:`${actorId}@qa.invalid`,display_name:tag,password_hash:'not-a-login-hash',status:'active'});
        await trx('admin_user_role').insert({admin_user_id:actorId,admin_role_id:role.id});
        await trx('file_metadata').insert({id:fileId,original_filename:`${run}.xlsx`,stored_path:`qa-import-field-locks/${run}.xlsx`,file_size:0,mime_type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',storage_location:'other',purpose:'import_file'});
        await trx('product_category').insert({id:rootId,name:rootName,slug:`qa-field-root-${run}`,status:'active'});
        await trx('product_category').insert(categoryIds.map((id,index)=>({id,parent_id:rootId,name:categoryNames[index],slug:`qa-field-child-${index}-${run}`,status:'active'})));
        const mapping={product_group_column:'Group',product_variant_column:'Variant',short_description_column:'Description',category_main_column:'Root',category_sub_column:'Category',brand_column:null,public_price_column:null,spec_columns:[],attribute_columns:[]};
        await trx('import_batch').insert(batchIds.map((id,index)=>({id,batch_name:`${tag} batch ${index}`,source_file_name:`${run}-${index}.xlsx`,source_file_id:fileId,status:'ready_to_apply',total_rows:2,column_mapping:JSON.stringify(mapping)})));
        for(let batchIndex=0;batchIndex<2;batchIndex++) {
          for(let position=0;position<2;position++) {
            // The product UUID order is C1,C2 for A and C2,C1 for B.
            // Mixed batches instead retain one existing group and create the
            // other group in the competing import's existing category.
            const categoryIndex=batchIndex===0?position:1-position;
            const isNew=scenario==='mixed existing/new'&&position===1;
            const groupId=groupIdsByBatch[batchIndex][position],pendingId=randomUUID();
            const name=`${tag} ${isNew?'new':'existing'} ${batchIndex}-${position}`;
            if(!isNew)existingGroups.push({id:groupId,name,category_id:categoryIds[categoryIndex],short_description:`${tag} old ${batchIndex}-${position}`});
            else newPendingIds.push(pendingId);
            pendingGroups.push({id:pendingId,import_batch_id:batchIds[batchIndex],external_code:`qa-field-${randomUUID()}`,product_name:name,main_category_name:rootName,category_name:categoryNames[categoryIndex],short_description:`${tag} reviewed ${batchIndex}-${position}`,status:'approved',mapped_official_id:isNew?null:groupId});
          }
        }
        await trx('product_group').insert(existingGroups.map(group=>({...group,slug:`qa-field-group-${group.id}`,status:'active',review_status:'draft',publish_status:'unpublished'})));
        await trx('pending_product_group').insert(pendingGroups);
      });
      const connection={db} as unknown as KnexService;
      const actor:CurrentUser={id:actorId,email:`${actorId}@qa.invalid`,display_name:tag,status:'active',...await new AuthRepository(connection).getUserAccess(actorId)};
      const inputs:Array<{preview_id:string;expected_version:number}>=[];
      for(const batchId of batchIds) {
        const preview=await db.transaction(trx=>createImportFieldPreview(trx,batchId,actorId,randomUUID()));
        const keys=preview.fields.filter(field=>field.label==='Mô tả ngắn'&&field.state==='changed').map(field=>field.key);
        assert.equal(keys.length,scenario==='existing-only'?2:1);
        const reviewed=await db.transaction(trx=>reviewImportFieldPreview(trx,batchId,actorId,preview.id,preview.version,keys));
        inputs.push({preview_id:reviewed.id,expected_version:reviewed.version});
      }
      blocker=db.transaction(async trx=>{
        await trx.raw("set local statement_timeout='12s'");
        await trx('product_category').where({id:rootId}).forUpdate().first('id');
        rootLocked.resolve(Number((await trx.raw('select pg_backend_pid() as pid')).rows[0].pid));
        await releaseRoot.promise;
      });
      blocker.catch(error=>{rootLocked.reject(error);releaseRoot.resolve();});
      const blockerPid=await rootLocked.promise;
      const apply=(batchIndex:number,pidReady:ReturnType<typeof deferred<number>>)=>db.transaction(async trx=>{
        await trx.raw("set local statement_timeout='12s'");
        await trx.raw("set local lock_timeout='10s'");
        pidReady.resolve(Number((await trx.raw('select pg_backend_pid() as pid')).rows[0].pid));
        const bound={db:trx} as unknown as KnexService;
        return new ImportWorkspaceService(new ImportWorkspaceRepository(bound),new LogicUserReferenceRepository(bound)).applyImportBatch(batchIds[batchIndex],actor,inputs[batchIndex]);
      });
      first=apply(0,firstPidReady);
      first.catch(error=>{firstPidReady.reject(error);releaseRoot.resolve();});
      const firstPid=await firstPidReady.promise;
      await waitForBlocker(db,firstPid,blockerPid,'The first real import apply must wait on the held category root');
      second=apply(1,secondPidReady);
      second.catch(error=>{secondPidReady.reject(error);releaseRoot.resolve();});
      const secondPid=await secondPidReady.promise;
      assert.notEqual(firstPid,secondPid);
      assert.notEqual(firstPid,blockerPid);
      await waitForBlocker(db,secondPid,firstPid,'The crossed import must actually wait behind the first import');
      // Before the fix, B holds C2 while waiting for A's root lock. Releasing
      // the root makes A wait for C2 (during its second guard, or its new-group
      // FK insert in the mixed case), completing the original deadlock cycle.
      releaseRoot.resolve();
      await blocker;
      const results=await Promise.allSettled([first,second]);
      assert.deepEqual(results.map(result=>result.status==='rejected'?(result.reason?.code??String(result.reason)):'fulfilled'),['fulfilled','fulfilled']);
      for(const result of results)if(result.status==='fulfilled') {
        assert.equal(result.value.applied,true);
        assert.equal(result.value.result.created_product_groups,scenario==='existing-only'?0:1);
        assert.equal(result.value.result.updated_product_groups,scenario==='existing-only'?2:1);
      }
      for(const batchId of batchIds) {
        assert.equal((await db('import_batch').where({id:batchId}).first('status')).status,'applied');
        assert.equal((await db('import_field_preview').where({import_batch_id:batchId}).first('status')).status,'applied');
        assert.equal((await db('import_mapping').where({import_batch_id:batchId})).length,2);
      }
      for(const pending of pendingGroups) {
        const applied=await db('pending_product_group').where({id:pending.id}).first('status','mapped_official_id');
        assert.equal(applied.status,'applied');
        assert.ok(applied.mapped_official_id);
        const stored=await db('product_group').where({id:applied.mapped_official_id}).first('name','category_id','short_description');
        assert.equal(stored.name,pending.product_name);
        assert.equal(stored.category_id,categoryIds[categoryNames.indexOf(pending.category_name)]);
        assert.equal(stored.short_description,pending.short_description);
        if(pending.mapped_official_id)assert.equal(applied.mapped_official_id,pending.mapped_official_id);
      }
      assert.equal((await db('product_group_revision').whereIn('product_group_id',existingGroups.map(group=>group.id))).length,0);
    } finally {
      releaseRoot.resolve();
      await Promise.allSettled([blocker,first,second].filter((value):value is Promise<unknown>=>value!==undefined));
      try {
        await db.transaction(async trx=>{
          const createdIds=newPendingIds.length?await trx('pending_product_group').whereIn('id',newPendingIds).whereNotNull('mapped_official_id').pluck('mapped_official_id'):[];
          // Committed events retain their actor and source. Retire these QA
          // fixtures without deleting their immutable history or weakening FKs.
          await trx('import_batch').whereIn('id',batchIds).update({deleted_at:trx.fn.now()});
          await trx('product_group').whereIn('id',[...existingGroups.map(group=>group.id),...createdIds]).update({deleted_at:trx.fn.now()});
          await trx('file_metadata').where({id:fileId}).update({deleted_at:trx.fn.now()});
          await trx('product_category').whereIn('id',[rootId,...categoryIds]).update({deleted_at:trx.fn.now()});
          await trx('admin_user_role').where({admin_user_id:actorId}).delete();
          await trx('admin_user').where({id:actorId}).update({status:'locked'});
        });
      } finally {await db.destroy();}
    }
  });
}
