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
import {PublicRepository} from '../../src/modules/public/public.repository';
import {NiaPolicy} from '../../src/modules/nia/nia.policy';
import {revisionHash,revisionSnapshot} from '../../src/modules/product-group/productRevisionPolicy';
import {normalizeProductSpecifications} from '../../src/modules/product-group/productSpecifications';

test('single products own their model and shared specifications without creating a variant',async suite=>{
  assert.match(process.env.DATABASE_NAME??'',/_qa_nia_\d{13}$/);const db=knex(createDatabaseConfig());class Rollback extends Error{}
  try{await assert.rejects(db.transaction(async trx=>{
    const owner=await trx('admin_user as u').join('admin_user_role as ur','u.id','ur.admin_user_id').join('admin_role as r','r.id','ur.admin_role_id').where({'r.code':'super_admin','u.status':'active'}).whereNull('u.deleted_at').first('u.id');assert.ok(owner);
    const actor=await new NiaPolicy({db:trx}as unknown as KnexService).actor(owner.id),source=await trx('product_group').where({publish_status:'published',status:'active'}).whereNull('deleted_at').first();assert.ok(source);
    const services=(scope:Knex.Transaction)=>{const c={db:scope}as unknown as KnexService;return{groups:new ProductGroupService(new ProductGroupRepository(c)),revisions:new ProductRevisionService(c),publicSite:new PublicRepository(c)};};
    const create=async(scope:Knex.Transaction)=>{const {groups}=services(scope);return(await groups.createProductGroup({name:`QA single ${randomUUID()}`,category_id:source.category_id,brand_id:source.brand_id,thumbnail_file_id:source.thumbnail_file_id,model_code:'SINGLE-100W',spec_groups:[{group_name:'Thông số kỹ thuật',items:[{spec_name:'Công suất',spec_value:'100 W'},{spec_name:'Điện áp',spec_value:'220 V'}]}]})).product_group;};
    const version=(value:Date|string)=>new Date(value).toISOString();
    const isolated=async(name:string,body:(scope:Knex.Transaction)=>Promise<void>)=>suite.test(name,async()=>assert.rejects(trx.transaction(async scope=>{await body(scope);throw new Rollback();}),Rollback));
    await isolated('code and shared specifications save and publish with zero variants, and the code is searchable',async scope=>{
      const {groups,publicSite}=services(scope),product=await create(scope);
      assert.equal((await groups.getProductGroupDetail(product.id)).dependency_counts.active_variants,0);assert.equal(product.spec_groups[0].items[0].spec_value,'100 W');
      const saved=await groups.updateProductGroup(product.id,{review_status:'approved',publish_status:'published',expected_updated_at:version(product.updated_at)},actor);
      assert.equal(saved.product_group.publish_status,'published');assert.equal((await publicSite.findPublicProductGroupBySlug(product.slug))!.model_code,'SINGLE-100W');
      const shared=await publicSite.listSharedSpecGroups(product.id),items=await publicSite.listSharedSpecItems(shared.map(group=>group.id));assert.equal(items.length,2);assert.ok(items.some(item=>item.spec_name==='Công suất'&&item.spec_value==='100 W'));
      assert.ok((await groups.listProductGroups({q:'SINGLE-100W'})).items.some(item=>item.id===product.id));
    });
    await isolated('a legacy product exposes its only existing model while keeping parent and variant identities separate',async scope=>{
      const {groups}=services(scope),product=await create(scope);await scope('product_group').where({id:product.id}).update({model_code:null});
      await scope('product_variant').insert({product_group_id:product.id,sku:`QA-${randomUUID()}`,model_code:`QA-LCP-${product.id}`,variant_name:'Phiên bản hiện có',status:'active'});
      const detail=(await groups.getProductGroupDetail(product.id)).product_group;assert.equal(detail.model_code,`QA-LCP-${product.id}`);assert.equal(detail.model_code_origin,'variant');assert.equal((await scope('product_group').where({id:product.id}).first()).model_code,null);
    });
    await isolated('editing one specification retains source IDs and unchanged rows; stale saves cannot overwrite it',async scope=>{
      const {groups}=services(scope),product=await create(scope),before=await scope('product_spec').whereIn('id',product.spec_groups[0].items.map(item=>item.id)).orderBy('id');
      const specifications=structuredClone(product.spec_groups);specifications[0].items[0].spec_value='150 W';
      const saved=await groups.updateProductGroup(product.id,{spec_groups:specifications,expected_updated_at:version(product.updated_at)},actor);
      assert.deepEqual(saved.product_group.spec_groups[0].items.map(item=>item.id),product.spec_groups[0].items.map(item=>item.id));
      const untouched=before.find(item=>item.spec_name==='Điện áp');assert.deepEqual(await scope('product_spec').where({id:untouched.id}).first(),untouched);
      await assert.rejects(groups.updateProductGroup(product.id,{model_code:'WRONG',expected_updated_at:'2000-01-01T00:00:00.000Z'},actor),{code:'PRODUCT_GROUP_VERSION_CONFLICT'});
      assert.equal((await groups.getProductGroupDetail(product.id)).product_group.model_code,'SINGLE-100W');
    });
    await isolated('published code and specifications wait for one native revision, then commit together on review',async scope=>{
      const {groups,revisions,publicSite}=services(scope),product=await create(scope);
      await groups.updateProductGroup(product.id,{review_status:'approved',publish_status:'published',expected_updated_at:version(product.updated_at)},actor);
      const current=(await groups.getProductGroupDetail(product.id)).product_group,specifications=structuredClone(current.spec_groups);specifications[0].items[0].spec_value='150 W';
      const proposed=await groups.updateProductGroup(product.id,{model_code:'SINGLE-150W',spec_groups:specifications,expected_updated_at:version(current.updated_at)},actor);assert.ok('revision'in proposed);
      assert.equal((await publicSite.findPublicProductGroupBySlug(product.slug))!.model_code,'SINGLE-100W');assert.equal((await groups.getProductGroupDetail(product.id)).product_group.spec_groups[0].items[0].spec_value,'100 W');
      assert.equal((await revisions.list(product.id,actor.id)).items.find(item=>item.id===proposed.revision.id)!.is_stale,false);
      assert.equal((await revisions.pending(actor.id,{q:product.name})).items.find(item=>item.id===proposed.revision.id)!.is_stale,false);
      await revisions.decide(product.id,proposed.revision.id,actor.id,'publish');
      const committed=(await groups.getProductGroupDetail(product.id)).product_group;assert.equal(committed.model_code,'SINGLE-150W');assert.equal(committed.spec_groups[0].items[0].spec_value,'150 W');
      assert.equal((await scope('product_variant').where({product_group_id:product.id}).count('* as count').first())!.count,'0');
    });
    await isolated('a specification changed after submission blocks publication without overwriting either source',async scope=>{
      const {groups,revisions}=services(scope),product=await create(scope);await groups.updateProductGroup(product.id,{review_status:'approved',publish_status:'published',expected_updated_at:version(product.updated_at)},actor);
      const current=(await groups.getProductGroupDetail(product.id)).product_group,specifications=structuredClone(current.spec_groups);specifications[0].items[0].spec_value='150 W';
      const proposed=await groups.updateProductGroup(product.id,{spec_groups:specifications,expected_updated_at:version(current.updated_at)},actor);assert.ok('revision'in proposed);
      await scope('product_spec').where({id:specifications[0].items[0].id}).update({spec_value:'200 W'});
      assert.equal((await revisions.pending(actor.id,{q:product.name})).items[0].is_stale,true);
      await assert.rejects(revisions.decide(product.id,proposed.revision.id,actor.id,'publish'),{code:'PRODUCT_REVISION_STALE'});
      assert.equal((await groups.getProductGroupDetail(product.id)).product_group.spec_groups[0].items[0].spec_value,'200 W');
    });
    await isolated('foreign specification IDs are rejected and leave both products intact',async scope=>{
      const {groups}=services(scope),first=await create(scope),second=await create(scope);
      await assert.rejects(groups.updateProductGroup(first.id,{model_code:'WRONG',spec_groups:second.spec_groups,expected_updated_at:version(first.updated_at)},actor),{code:'VALIDATION_ERROR'});
      assert.equal((await groups.getProductGroupDetail(first.id)).product_group.model_code,'SINGLE-100W');assert.deepEqual((await groups.getProductGroupDetail(second.id)).product_group.spec_groups,second.spec_groups);
    });
    await isolated('legacy metadata revisions remain valid when they never included shared specifications',async scope=>{
      const {groups,revisions}=services(scope),product=await create(scope);await groups.updateProductGroup(product.id,{review_status:'approved',publish_status:'published',expected_updated_at:version(product.updated_at)},actor);
      const row=await scope('product_group').where({id:product.id}).first(),base=revisionSnapshot(row),patch={name:'Legacy metadata edit'},revision=randomUUID();
      await scope('product_group_revision').insert({id:revision,product_group_id:product.id,author_id:actor.id,base_snapshot:base,base_fingerprint:revisionHash(base),patch,patch_fingerprint:revisionHash(patch),status:'pending_review'});
      assert.equal((await revisions.pending(actor.id,{q:product.name})).items[0].is_stale,false);await revisions.decide(product.id,revision,actor.id,'publish');assert.equal((await groups.getProductGroupDetail(product.id)).product_group.spec_groups[0].items.length,2);
    });
    await isolated('removing the only specifications cannot publish an otherwise empty product',async scope=>{
      const {groups}=services(scope),product=await create(scope);
      await assert.rejects(groups.updateProductGroup(product.id,{spec_groups:[],review_status:'approved',publish_status:'published',expected_updated_at:version(product.updated_at)},actor),{code:'PRODUCT_GROUP_PUBLISH_REQUIRES_SPEC'});
      assert.equal((await groups.getProductGroupDetail(product.id)).product_group.spec_groups[0].items.length,2);
    });
    assert.throws(()=>normalizeProductSpecifications([{group_name:'Thông số',items:[{spec_name:'Công suất',spec_value:''}]}]),{code:'VALIDATION_ERROR'});
    throw new Rollback();
  }),Rollback);}finally{await db.destroy();}
});
