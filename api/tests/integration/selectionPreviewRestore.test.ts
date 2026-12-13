import 'reflect-metadata';
import {strict as assert} from 'node:assert';
import {test} from 'node:test';
import {randomUUID} from 'node:crypto';
import knex from 'knex';
import {createDatabaseConfig} from '../../src/config/database';
import type {KnexService} from '../../src/db/knex.service';
import {SelectionConfigService} from '../../src/modules/product-selection/selectionConfig.service';
import {ProductSelectionService} from '../../src/modules/product-selection/productSelection.service';
import {TechnicalSpecRepository} from '../../src/modules/technical-specs/technicalSpec.repository';
import {buildTechnicalFacts} from '../../src/modules/technical-specs/technicalFacts';

test('selection preview is a simulation over current facts; restoring history creates an audited review proposal',async suite=>{
  assert.match(process.env.DATABASE_NAME??'',/_qa_nia_\d{13}$/);assert.equal(process.env.AI_PROVIDER,'openai');assert.equal(process.env.AI_LIVE_REQUESTS_ENABLED,'true');
  const db=knex(createDatabaseConfig());class Rollback extends Error{}
  try{await assert.rejects(db.transaction(async trx=>{
    const category=randomUUID(),other=randomUUID(),group=randomUUID(),variant=randomUUID(),actor=randomUUID(),unauthorized=randomUUID(),role=randomUUID();
    await trx('product_category').insert([category,other].map(id=>({id,name:'QA preview category',slug:`qa-preview-${id}`,status:'active'})));
    const superRole=await trx('admin_role').where({code:'super_admin'}).first('id');await trx('admin_role').insert({id:role,code:`qa_preview_${role}`,name:'QA category only',status:'active'});
    const read=await trx('admin_permission').where({code:'product_category.read'}).first('id');await trx('admin_role_permission').insert({admin_role_id:role,admin_permission_id:read.id});
    await trx('admin_user').insert([actor,unauthorized].map(id=>({id,email:`${id}@qa.invalid`,display_name:'QA selection preview',password_hash:'not-a-login',status:'active'})));await trx('admin_user_role').insert([{admin_user_id:actor,admin_role_id:superRole.id},{admin_user_id:unauthorized,admin_role_id:role}]);
    await trx('product_group').insert({id:group,name:'QA preview product',slug:`qa-preview-${group}`,category_id:category,status:'active',review_status:'approved',publish_status:'published'});
    await trx('product_variant').insert({id:variant,product_group_id:group,model_code:'00MiXeD-preview',sku:`PRIVATE-${variant}`,variant_name:'Preview model',status:'active',review_status:'approved',publish_status:'published'});
    await trx('variant_attribute').insert({id:randomUUID(),product_variant_id:variant,attribute_name:'Công suất',attribute_value:'12 W',display_order:0});
    const snapshot=await new TechnicalSpecRepository({db:trx}as unknown as KnexService).snapshot(variant,trx),fact=buildTechnicalFacts(snapshot.binding,snapshot.sources,snapshot.rules,snapshot.reviews)[0];
    await trx('technical_spec_review').insert({id:randomUUID(),request_key:randomUUID(),product_variant_id:variant,source_kind:fact.source.kind,source_id:fact.source.id,source_fingerprint:fact.source_fingerprint,parsed_snapshot:JSON.stringify(fact.parsed),decision:'verified',reviewer_id:actor});
    const profile=(title:string)=>({schema_version:1,mode:'guided',title,description:'Preview requires current verified sources.',questions:[{key:'power',attribute_key:'active_power',label:'Công suất',unit:'W',operator:'eq',required:true,severity:'hard'}]});
    const config=new SelectionConfigService({db:trx}as unknown as KnexService);
    async function publish(title:string){const viewed=await config.read(category,actor),saved=await config.submit(category,actor,{request_key:randomUUID(),expected_epoch:viewed.epoch,expected_effective_fingerprint:viewed.effective_fingerprint,profile:profile(title)});await config.decide(category,saved.revision.id,actor,{decision:'publish',expected_epoch:viewed.epoch});return saved.revision;}
    const first=await publish('Version A'),second=await publish('Version B');
    async function isolated(name:string,body:(scope:typeof trx,c:SelectionConfigService,s:ProductSelectionService)=>Promise<void>){await suite.test(name,async()=>assert.rejects(trx.transaction(async scope=>{const c=new SelectionConfigService({db:scope}as unknown as KnexService);await body(scope,c,new ProductSelectionService({db:scope}as unknown as KnexService,c));throw new Rollback();}),Rollback));}
    const preview=(service:ProductSelectionService,categoryId:string,actorId:string,input:unknown)=>service.preview(categoryId,actorId,input);
    const restore=(service:SelectionConfigService,revisionId:string,actorId:string,input:unknown)=>service.restore(category,revisionId,actorId,input);
    await isolated('unsaved and historical previews use the same exact-model evaluator without storing reviews, proposals or facts',async(scope,c,s)=>{
      const current=await c.read(category,actor),before=await scope('selection_config_revision').count('* as total').first(),audit=await scope('audit_log').count('* as total').first();
      const unsaved=profile('Unsaved questions');unsaved.questions[0].operator='max';
      assert.equal((await s.match({category_id:category,profile_token:current.effective_fingerprint,answers:[{question_key:'power',value:15}]})).items[0].status,'fail');
      for(const selected of [{profile:unsaved,answers:[{question_key:'power',value:15}]},{revision_id:first.id,answers:[{question_key:'power',value:12}]}]){const result=await preview(s,category,actor,{...selected,expected_effective_fingerprint:current.effective_fingerprint});assert.equal(result.preview,true);assert.equal(result.items[0].product_variant_id,variant);assert.equal(result.items[0].model_code,'00MiXeD-preview');assert.equal(result.items[0].status,'pass');assert.equal('sku'in result.items[0],false);assert.match(result.notice,/Xem thử/);}
      assert.deepEqual(await scope('selection_config_revision').count('* as total').first(),before);assert.deepEqual(await scope('audit_log').count('* as total').first(),audit);assert.equal((await c.publicProfile(category,scope)).revision_id,second.id);
    });
    await isolated('preview enforces current read rights, closed fields, source category and the screen fingerprint',async(_scope,c,s)=>{
      const current=await c.read(category,actor),input={profile:profile('Draft'),expected_effective_fingerprint:current.effective_fingerprint,answers:[]};
      await assert.rejects(preview(s,category,unauthorized,input),{code:'AUTH_FORBIDDEN'});
      await assert.rejects(preview(s,category,actor,{...input,publish:true}),{code:'VALIDATION_ERROR'});
      await assert.rejects(preview(s,category,actor,{...input,revision_id:first.id}),{code:'VALIDATION_ERROR'});
      await assert.rejects(preview(s,other,actor,{revision_id:first.id,expected_effective_fingerprint:(await c.read(other,actor)).effective_fingerprint,answers:[]}),{code:'NOT_FOUND'});
      await assert.rejects(preview(s,category,actor,{...input,expected_effective_fingerprint:'0'.repeat(64)}),{code:'SELECTION_CONFIG_STALE'});
      await assert.rejects(s.match({category_id:category,profile_token:current.effective_fingerprint,answers:[],preview:true}),{code:'VALIDATION_ERROR'});
    });
    await isolated('restoration is a new immutable pending proposal with provenance, an exact retry and ordinary publication checks',async(scope,c)=>{
      const viewed=await c.read(category,actor),input={request_key:randomUUID(),expected_epoch:viewed.epoch,expected_effective_fingerprint:viewed.effective_fingerprint,reason:'Return to the earlier wording'};
      const saved=await restore(c,first.id,actor,input);assert.equal(saved.revision.status,'pending_review');assert.equal(saved.revision.restored_from_revision_id,first.id);assert.equal(saved.revision.restore_reason,input.reason);assert.equal(saved.revision.profile.title,'Version A');assert.equal((await c.publicProfile(category,scope)).revision_id,second.id);assert.equal((await restore(c,first.id,actor,input)).replayed,true);
      await assert.rejects(restore(c,second.id,actor,input),{code:'SELECTION_REQUEST_KEY_REUSED'});
      await assert.rejects(scope.transaction(t=>t('selection_config_revision').where({id:saved.revision.id}).update({restored_from_revision_id:second.id})),/immutable/);
      await c.decide(category,saved.revision.id,actor,{decision:'publish',expected_epoch:viewed.epoch});assert.equal((await c.publicProfile(category,scope)).profile.title,'Version A');assert.equal((await c.publicProfile(category,scope)).revision_id,saved.revision.id);
    });
    await isolated('restoration rejects unauthorized, unreviewed, forged and stale commands without replacing public data',async(scope,c)=>{
      const viewed=await c.read(category,actor),input={request_key:randomUUID(),expected_epoch:viewed.epoch,expected_effective_fingerprint:viewed.effective_fingerprint,reason:'Review this restoration'};
      await assert.rejects(restore(c,first.id,unauthorized,input),{code:'AUTH_FORBIDDEN'});
      await assert.rejects(restore(c,first.id,actor,{...input,profile:profile('Forged')}),{code:'VALIDATION_ERROR'});
      await assert.rejects(restore(c,first.id,actor,{...input,reason:' '}),{code:'VALIDATION_ERROR'});
      await assert.rejects(restore(c,first.id,actor,{...input,expected_epoch:'0'}),{code:'SELECTION_CONFIG_STALE'});
      const pending=await c.submit(category,actor,{request_key:randomUUID(),expected_epoch:viewed.epoch,expected_effective_fingerprint:viewed.effective_fingerprint,profile:profile('Not approved')});await assert.rejects(restore(c,pending.revision.id,actor,input),{code:'SELECTION_RESTORE_NOT_PUBLISHED'});assert.equal((await c.publicProfile(category,scope)).revision_id,second.id);
    });
    await isolated('restoration audit failure rolls the proposal and version reservation back together',async(scope,c)=>{
      const viewed=await c.read(category,actor),input={request_key:randomUUID(),expected_epoch:viewed.epoch,expected_effective_fingerprint:viewed.effective_fingerprint,reason:'Retry after audit recovery'},trigger=`qa_restore_${randomUUID().replaceAll('-','')}`;
      await scope.raw(`CREATE FUNCTION ${trigger}() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.new_value->>'operation'='selection_restore' THEN RAISE EXCEPTION 'QA restore audit'; END IF; RETURN NEW; END $$; CREATE TRIGGER ${trigger} BEFORE INSERT ON audit_log FOR EACH ROW EXECUTE FUNCTION ${trigger}()`);
      await assert.rejects(restore(c,first.id,actor,input),/QA restore audit/);assert.equal(await scope('selection_config_revision').where({request_key:input.request_key}).first(),undefined);assert.equal((await scope('selection_category_config').where({category_id:category}).first()).next_revision,3);
      await scope.raw(`DROP TRIGGER ${trigger} ON audit_log; DROP FUNCTION ${trigger}()`);assert.equal((await restore(c,first.id,actor,input)).revision.revision_no,3);
    });
    throw new Rollback();
  }),Rollback);}finally{await db.destroy();}
});
