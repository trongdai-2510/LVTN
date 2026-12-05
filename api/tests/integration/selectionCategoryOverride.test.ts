import 'reflect-metadata';
import {test} from 'node:test';
import {strict as assert} from 'node:assert';
import {randomUUID} from 'node:crypto';
import knex from 'knex';
import {createDatabaseConfig} from '../../src/config/database';
import type {KnexService} from '../../src/db/knex.service';
import {SelectionConfigService} from '../../src/modules/product-selection/selectionConfig.service';
import {ProductSelectionService} from '../../src/modules/product-selection/productSelection.service';
import {TechnicalSpecRepository} from '../../src/modules/technical-specs/technicalSpec.repository';
import {buildTechnicalFacts} from '../../src/modules/technical-specs/technicalFacts';
test('a child basic override cannot be bypassed by selecting the guided parent',async()=>{
  assert.match(process.env.DATABASE_NAME??'',/_qa_nia_\d{13}$/);const db=knex(createDatabaseConfig());class Rollback extends Error{}
  try{await assert.rejects(db.transaction(async trx=>{
    const root=randomUUID(),leaf=randomUUID(),group=randomUUID(),variant=randomUUID(),actor=randomUUID(),role=await trx('admin_role').where({code:'super_admin'}).first('id');
    await trx('admin_user').insert({id:actor,email:`${actor}@qa.invalid`,display_name:'QA category override',password_hash:'not-a-login',status:'active'});await trx('admin_user_role').insert({admin_user_id:actor,admin_role_id:role.id});await trx('product_category').insert([{id:root,name:'QA parent',slug:`qa-parent-${root}`,status:'active'},{id:leaf,parent_id:root,name:'QA child override',slug:`qa-child-${leaf}`,status:'active'}]);await trx('product_group').insert({id:group,name:'QA override model',slug:`qa-override-${group}`,category_id:leaf,status:'active',review_status:'approved',publish_status:'published'});await trx('product_variant').insert({id:variant,product_group_id:group,sku:`PRIVATE-${variant}`,model_code:'Override-12W',variant_name:'QA override',status:'active',review_status:'approved',publish_status:'published'});await trx('variant_attribute').insert({id:randomUUID(),product_variant_id:variant,attribute_name:'Công suất',attribute_value:'12 W',display_order:0});
    const connection={db:trx}as unknown as KnexService,technical=new TechnicalSpecRepository(connection),snapshot=await technical.snapshot(variant,trx);for(const fact of buildTechnicalFacts(snapshot.binding,snapshot.sources,snapshot.rules,snapshot.reviews))await trx('technical_spec_review').insert({id:randomUUID(),request_key:randomUUID(),product_variant_id:variant,source_kind:fact.source.kind,source_id:fact.source.id,source_fingerprint:fact.source_fingerprint,parsed_snapshot:JSON.stringify(fact.parsed),decision:'verified',reviewer_id:actor});
    const config=new SelectionConfigService(connection),selection=new ProductSelectionService(connection,config);
    async function publish(category:string,profile:unknown){const current=await config.read(category,actor),draft=await config.submit(category,actor,{request_key:randomUUID(),expected_epoch:current.epoch,expected_effective_fingerprint:current.effective_fingerprint,profile});await config.decide(category,draft.revision.id,actor,{decision:'publish',expected_epoch:current.epoch});}
    await publish(root,{schema_version:1,mode:'guided',title:'Parent power',description:'Parent guidance',questions:[{key:'power',attribute_key:'active_power',label:'Power',operator:'eq',unit:'W',required:true,severity:'hard'}]});
    const profile=await selection.profile(root),request={category_id:root,profile_token:profile.profile_token,answers:[{question_key:'power',value:12}]};assert.equal((await selection.match(request)).items[0].status,'pass');
    const viewed=await config.read(leaf,actor),draft=await config.submit(leaf,actor,{request_key:randomUUID(),expected_epoch:viewed.epoch,expected_effective_fingerprint:viewed.effective_fingerprint,profile:{schema_version:1,mode:'basic',title:'Manual child review',description:'Do not guide this category.',questions:[]}});assert.equal((await selection.match(request)).items[0].status,'pass');
    await config.decide(leaf,draft.revision.id,actor,{decision:'publish',expected_epoch:viewed.epoch});const result=await selection.match(request);assert.equal(result.items[0].product_variant_id,variant);assert.equal(result.items[0].status,'unknown');assert.equal(result.items[0].criteria[0].reason,'CATEGORY_PROFILE_OVERRIDE');assert.equal(result.items[0].category_profile_override,true);
    const basic=await selection.profile(leaf);assert.equal((await selection.match({category_id:leaf,profile_token:basic.profile_token,answers:[]})).items[0].status,'unknown');
    await publish(leaf,{schema_version:1,mode:'guided',title:'Specific child conditions',description:'Only the child questions apply here.',questions:[{key:'maximum_power',attribute_key:'active_power',label:'Maximum power',operator:'max',unit:'W',required:true,severity:'hard'}]});assert.equal((await selection.match(request)).items[0].status,'unknown');
    const child=await selection.profile(leaf),specific=await selection.match({category_id:leaf,profile_token:child.profile_token,answers:[{question_key:'maximum_power',value:20}]});assert.equal(specific.items[0].status,'pass');assert.equal(specific.items[0].category_profile_override,false);throw new Rollback();
  }),Rollback);}finally{await db.destroy();}
});
