import 'reflect-metadata';
import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { randomUUID } from 'node:crypto';
import knex, { type Knex } from 'knex';
import { createDatabaseConfig } from '../../src/config/database';
import type { KnexService } from '../../src/db/knex.service';
import type { CurrentUser } from '../../src/common/auth/auth.types';
import { ProductGroupRepository } from '../../src/modules/product-group/product-group.repository';
import { ProductGroupService } from '../../src/modules/product-group/product-group.service';
import { ProductVariantRepository } from '../../src/modules/product-variant/product-variant.repository';
import { ProductVariantService } from '../../src/modules/product-variant/product-variant.service';
import { ProductComparisonService } from '../../src/modules/product-selection/productComparison.service';
import {ProductRevisionService} from '../../src/modules/product-group/productRevision.service';
import {revisionBlockedSql} from '../../src/modules/product-group/productRevisionSql';
test('B5 published child edits retain the approved model and raw data while awaiting review', async (suite) => {
    assert.match(process.env.DATABASE_NAME ?? '', /_qa_nia_\d{13}$/);
    assert.equal(process.env.AI_PROVIDER, 'openai');
    assert.equal(process.env.AI_LIVE_REQUESTS_ENABLED, 'true');
    const db = knex(createDatabaseConfig());
    class Rollback extends Error {
    }
    try {
        await assert.rejects(db.transaction(async (trx) => {
            const category = await trx('product_category as c').join('product_category as p', 'p.id', 'c.parent_id').where({ 'c.status': 'active', 'p.status': 'active' }).whereNull('c.deleted_at').whereNull('p.deleted_at').whereNull('p.parent_id').first('c.id');
            assert.ok(category);
            const groupId = randomUUID(), variantId = randomUUID(), attributeId = randomUUID(), authorId = randomUUID(), roleId = randomUUID(),reviewerId=randomUUID();
            const permissionCodes = ['product_group.read', 'product_group.update', 'product_variant.read', 'product_variant.update'];
            await trx('admin_role').insert({ id: roleId, code: `qa_child_${roleId.slice(0, 8)}`, name: 'QA child editor', status: 'active' });
            const permissions = await trx('admin_permission').whereIn('code', permissionCodes).select('id');
            assert.equal(permissions.length, permissionCodes.length);
            await trx('admin_role_permission').insert(permissions.map(row => ({ admin_role_id: roleId, admin_permission_id: row.id })));
            await trx('admin_user').insert({ id: authorId, email: `${authorId}@qa.invalid`, display_name: 'QA child editor', password_hash: 'not-a-login-hash', status: 'active' });
            await trx('admin_user_role').insert({ admin_user_id: authorId, admin_role_id: roleId });
            const superRole=await trx('admin_role').where({code:'super_admin'}).first('id');assert.ok(superRole);
            await trx('admin_user').insert({id:reviewerId,email:`${reviewerId}@qa.invalid`,display_name:'QA child reviewer',password_hash:'not-a-login-hash',status:'active'});
            await trx('admin_user_role').insert({admin_user_id:reviewerId,admin_role_id:superRole.id});
            const actor: CurrentUser = { id: authorId, email: '', display_name: 'QA', status: 'active', roles: [`qa_child_${roleId.slice(0, 8)}`], permissions: permissionCodes };
            await trx('product_group').insert({ id: groupId, name: 'QA published children', slug: `qa-child-${groupId}`, category_id: category.id, status: 'active', review_status: 'approved', publish_status: 'published' });
            await trx('product_variant').insert({ id: variantId, product_group_id: groupId, sku: `PRIVATE-${variantId}`, model_code: `Maker-${variantId}`, variant_name: 'QA approved model', detailed_description: 'Approved description', status: 'active', review_status: 'approved', publish_status: 'published' });
            await trx('variant_attribute').insert({ id: attributeId, product_variant_id: variantId, attribute_name: 'Công suất', attribute_value: '100 W', display_order: 0 });
            function services(transaction: Knex.Transaction) { const bound = { db: transaction } as unknown as KnexService, group = new ProductGroupService(new ProductGroupRepository(bound)); return { groups: group, variants: new ProductVariantService(new ProductVariantRepository(bound), group), compare: new ProductComparisonService(bound),revisions:new ProductRevisionService(bound) }; }
            async function check(name: string, edit: (service: ReturnType<typeof services>, transaction: Knex.Transaction, fingerprint:string) => Promise<unknown>,review?:(service:ReturnType<typeof services>,transaction:Knex.Transaction,revisionId:string)=>Promise<void>) {
                await suite.test(name, async () => assert.rejects(trx.transaction(async (transaction) => {
                    const service = services(transaction), beforeVariant = await transaction('product_variant').where({ id: variantId }).first(), beforeAttributes = await transaction('variant_attribute').where({ product_variant_id: variantId }).orderBy('id');
                    const context=await service.variants.listVariantAttributes(variantId);
                    const response = await edit(service, transaction,context.edit_fingerprint) as {
                        revision?: {
                            id: string;
                        };
                    };
                    assert.ok(response.revision?.id, 'Published child edits must return a pending revision');
                    assert.ok(!JSON.stringify(response.revision).includes('PRIVATE-'));
                    const revision = await transaction('product_group_revision').where({ id: response.revision.id }).first();
                    assert.equal(revision.status, 'pending_review');
                    assert.equal(revision.product_group_id, groupId);
                    assert.deepEqual(await transaction('product_variant').where({ id: variantId }).first(), beforeVariant);
                    assert.deepEqual(await transaction('variant_attribute').where({ product_variant_id: variantId }).orderBy('id'), beforeAttributes);
                    const publicResult = await service.compare.resolve({ items: [{ scope: 'variant', id: variantId }] });
                    assert.equal(publicResult.items.length, 1);
                    assert.ok(publicResult.rows.some(row => row.cells[0].text === '100 W'));
                    assert.ok(!JSON.stringify(publicResult).includes('PRIVATE-'));
                    if(review)await review(service,transaction,response.revision.id);
                    throw new Rollback();
                }), Rollback));
            }
            await check('editing one raw attribute waits for a different reviewer, publishes atomically and replays once', (service,_transaction,fingerprint) => service.variants.updateVariantAttribute(variantId, attributeId, { attribute_value: '150 W',expected_fingerprint:fingerprint }, actor),async(service,transaction,revisionId)=>{
                assert.equal((await service.revisions.list(groupId,reviewerId)).items.find(row=>row.id===revisionId)?.is_stale,false);
                await assert.rejects(service.revisions.decide(groupId,revisionId,authorId,'publish'),{code:'AUTH_FORBIDDEN'});
                await service.revisions.decide(groupId,revisionId,reviewerId,'publish');
                assert.equal((await transaction('variant_attribute').where({id:attributeId}).first()).attribute_value,'150 W');
                assert.ok((await service.compare.resolve({items:[{scope:'variant',id:variantId}]})).rows.some(row=>row.cells[0].text==='150 W'));
                assert.equal((await service.revisions.decide(groupId,revisionId,reviewerId,'publish')).replayed,true);
                assert.equal(Number((await transaction('business_event').where({source_record_id:revisionId,type:'review_decided'}).count('* as count').first())?.count),1);
            });
            await check('creating an attribute stays pending and publication inserts one real row', (service,_transaction,fingerprint) => service.variants.createVariantAttribute(variantId, { attribute_name: 'IP', attribute_value: 'IP65',expected_fingerprint:fingerprint }, actor),async(service,transaction,revisionId)=>{
                await service.revisions.decide(groupId,revisionId,reviewerId,'publish');
                const rows=await transaction('variant_attribute').where({product_variant_id:variantId,attribute_name:'IP'}).whereNull('deleted_at');assert.equal(rows.length,1);assert.equal(rows[0].attribute_value,'IP65');
                await service.revisions.decide(groupId,revisionId,reviewerId,'publish');assert.equal(Number((await transaction('variant_attribute').where({product_variant_id:variantId,attribute_name:'IP'}).count('* as count').first())?.count),1);
            });
            await check('archiving an attribute can be rejected and later published while keeping its raw history', (service,_transaction,fingerprint) => service.variants.archiveVariantAttribute(variantId, attributeId, actor,{expected_fingerprint:fingerprint}),async(service,transaction,revisionId)=>{
                await service.revisions.decide(groupId,revisionId,reviewerId,'reject','Giữ thông số công bố');assert.equal((await transaction('variant_attribute').where({id:attributeId}).first()).deleted_at,null);
                const context=await service.variants.listVariantAttributes(variantId),next=await service.variants.archiveVariantAttribute(variantId,attributeId,actor,{expected_fingerprint:context.edit_fingerprint});assert.ok('revision'in next);
                await service.revisions.decide(groupId,next.revision.id,reviewerId,'publish');const raw=await transaction('variant_attribute').where({id:attributeId}).first();assert.ok(raw.deleted_at);assert.equal(raw.attribute_value,'100 W');
            });
            await check('competing attribute publications reject a stale proposal', (service,_transaction,fingerprint)=>service.variants.updateVariantAttribute(variantId,attributeId,{attribute_value:'150 W',expected_fingerprint:fingerprint},actor),async(service,transaction,revisionId)=>{
                const context=await service.variants.listVariantAttributes(variantId),next=await service.variants.updateVariantAttribute(variantId,attributeId,{attribute_value:'200 W',expected_fingerprint:context.edit_fingerprint},actor);assert.ok('revision'in next);
                await service.revisions.decide(groupId,revisionId,reviewerId,'publish');await assert.rejects(service.revisions.decide(groupId,next.revision.id,reviewerId,'publish'),{code:'PRODUCT_REVISION_STALE'});assert.equal((await transaction('variant_attribute').where({id:attributeId}).first()).attribute_value,'150 W');
            });
            await check('revoking the author update grant blocks publication but permits a reviewer rejection', (service,_transaction,fingerprint)=>service.variants.updateVariantAttribute(variantId,attributeId,{attribute_value:'150 W',expected_fingerprint:fingerprint},actor),async(service,transaction,revisionId)=>{
                const permission=await transaction('admin_permission').where({code:'product_variant.update'}).first('id');await transaction('admin_role_permission').where({admin_role_id:roleId,admin_permission_id:permission.id}).delete();
                await assert.rejects(service.revisions.decide(groupId,revisionId,reviewerId,'publish'),{code:'AUTH_FORBIDDEN'});assert.equal((await transaction('variant_attribute').where({id:attributeId}).first()).attribute_value,'100 W');await service.revisions.decide(groupId,revisionId,reviewerId,'reject','Tác giả không còn quyền');
            });
            await check('revision readers lose child payloads when variant read is revoked', (service,_transaction,fingerprint)=>service.variants.updateVariantAttribute(variantId,attributeId,{attribute_value:'150 W',expected_fingerprint:fingerprint},actor),async(service,transaction,revisionId)=>{
                assert.ok((await service.revisions.list(groupId,authorId)).items.some(row=>row.id===revisionId));const permission=await transaction('admin_permission').where({code:'product_variant.read'}).first('id');await transaction('admin_role_permission').where({admin_role_id:roleId,admin_permission_id:permission.id}).delete();assert.equal((await service.revisions.list(groupId,authorId)).items.length,0);
            });
            await check('decided child snapshots are protected on replay after a reviewer role is replaced', (service,_transaction,fingerprint)=>service.variants.updateVariantAttribute(variantId,attributeId,{attribute_value:'150 W',expected_fingerprint:fingerprint},actor),async(service,transaction,revisionId)=>{
                await service.revisions.decide(groupId,revisionId,reviewerId,'publish');
                const permission=await transaction('admin_permission').where({code:'product_variant.read'}).first('id');
                await transaction('admin_user_role').where({admin_user_id:reviewerId}).update({admin_role_id:roleId});
                await transaction('admin_role_permission').where({admin_role_id:roleId,admin_permission_id:permission.id}).delete();
                await assert.rejects(service.revisions.decide(groupId,revisionId,reviewerId,'publish'),{code:'AUTH_FORBIDDEN'});
                assert.ok(!(await service.revisions.list(groupId,reviewerId)).items.some(row=>row.id===revisionId));
            });
            await check('a review audit failure rolls back raw changes, publication and the decision event together', (service,_transaction,fingerprint)=>service.variants.updateVariantAttribute(variantId,attributeId,{attribute_value:'150 W',expected_fingerprint:fingerprint},actor),async(service,transaction,revisionId)=>{
                const trigger=`qa_child_publish_${randomUUID().replaceAll('-','')}`;
                await transaction.raw(`CREATE FUNCTION ${trigger}() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.actor_id='${reviewerId}' AND NEW.action='update' THEN RAISE EXCEPTION 'qa child publication audit failure'; END IF; RETURN NEW; END $$; CREATE TRIGGER ${trigger} BEFORE INSERT ON audit_log FOR EACH ROW EXECUTE FUNCTION ${trigger}()`);
                await assert.rejects(service.revisions.decide(groupId,revisionId,reviewerId,'publish'),/qa child publication audit failure/);
                assert.equal((await transaction('variant_attribute').where({id:attributeId}).first()).attribute_value,'100 W');assert.equal((await transaction('product_group_revision').where({id:revisionId}).first()).status,'pending_review');
                assert.equal(Number((await transaction('business_event').where({source_record_id:revisionId,type:'review_decided'}).count('* as count').first())?.count),0);
            });
            await check('variant description edits preserve approved/published identity until review', async (service) => {
                const context = await service.variants.getProductVariantDetail(variantId);
                assert.ok(context.edit_fingerprint);
                return service.variants.updateProductVariant(variantId, { detailed_description: 'Proposed description', expected_fingerprint:context.edit_fingerprint,expected_updated_at: String(context.product_variant.updated_at) }, actor);
            },async(service,transaction,revisionId)=>{
                await service.revisions.decide(groupId,revisionId,reviewerId,'publish');
                const raw=await transaction('product_variant').where({id:variantId}).first();assert.equal(raw.detailed_description,'Proposed description');assert.equal(raw.model_code,`Maker-${variantId}`);assert.equal(raw.sku,`PRIVATE-${variantId}`);assert.equal(raw.publish_status,'published');assert.equal(raw.review_status,'approved');
                assert.equal((await service.revisions.decide(groupId,revisionId,reviewerId,'publish')).replayed,true);
            });
            await check('a current Super Admin also proposes content rather than bypassing source review',async service=>{
                const context=await service.variants.getProductVariantDetail(variantId);assert.ok(context.edit_fingerprint);
                return service.variants.updateProductVariant(variantId,{detailed_description:'Super proposal',expected_fingerprint:context.edit_fingerprint},{...actor,id:reviewerId,roles:['obsolete_role'],permissions:[]});
            });
            await check('model case and public price publish together while raw internal identity remains intact',async service=>{
                const context=await service.variants.getProductVariantDetail(variantId);assert.ok(context.edit_fingerprint);
                return service.variants.updateProductVariant(variantId,{model_code:`Maker-AbC-001-${variantId}`,public_price_mode:'public_price',public_price_amount:123456,expected_fingerprint:context.edit_fingerprint},actor);
            },async(service,transaction,revisionId)=>{
                await service.revisions.decide(groupId,revisionId,reviewerId,'publish');const raw=await transaction('product_variant').where({id:variantId}).first();assert.equal(raw.model_code,`Maker-AbC-001-${variantId}`);assert.equal(raw.sku,`PRIVATE-${variantId}`);assert.equal(raw.public_price_amount,123456);
                const publicResult=await service.compare.resolve({items:[{scope:'variant',id:variantId}]});assert.equal(publicResult.items[0].model_code,raw.model_code);
            });
            await check('an attribute source change invalidates a pending metadata proposal',async service=>{
                const context=await service.variants.getProductVariantDetail(variantId);assert.ok(context.edit_fingerprint);
                return service.variants.updateProductVariant(variantId,{detailed_description:'Pending source',expected_fingerprint:context.edit_fingerprint},actor);
            },async(service,transaction,revisionId)=>{
                await transaction('variant_attribute').where({id:attributeId}).update({attribute_value:'110 W'});
                await assert.rejects(service.revisions.decide(groupId,revisionId,reviewerId,'publish'),{code:'PRODUCT_REVISION_STALE'});assert.equal((await transaction('product_variant').where({id:variantId}).first()).detailed_description,'Approved description');
            });
            await check('variant image changes are staged and publication preserves managed file usage',async(service,transaction)=>{
                const context=await service.variants.getProductVariantDetail(variantId);assert.ok(context.edit_fingerprint);
                const file=await transaction('file_metadata').whereNull('deleted_at').where('mime_type','like','image/%').first('id');assert.ok(file);
                return service.variants.updateProductVariant(variantId,{image_file_id:file.id,expected_fingerprint:context.edit_fingerprint},actor);
            },async(service,transaction,revisionId)=>{
                assert.equal(Number((await transaction('product_image').where({product_variant_id:variantId}).count('* as total').first())!.total),0);
                await service.revisions.decide(groupId,revisionId,reviewerId,'publish');
                const image=await transaction('product_image').where({product_variant_id:variantId}).whereNull('deleted_at').first();assert.ok(image);
                const usage=await transaction('file_usage').where({entity_type:'product_image',entity_id:image.id,field_name:'file_id',file_id:image.file_id}).whereNull('deleted_at').first();assert.ok(usage);
                assert.equal((await transaction('file_metadata').where({id:image.file_id}).first()).is_orphan,false);
            });
            await check('metadata publication rolls back its live row when review auditing fails',async service=>{
                const context=await service.variants.getProductVariantDetail(variantId);assert.ok(context.edit_fingerprint);
                return service.variants.updateProductVariant(variantId,{detailed_description:'Must roll back',expected_fingerprint:context.edit_fingerprint},actor);
            },async(service,transaction,revisionId)=>{
                const trigger=`qa_metadata_audit_${randomUUID().replaceAll('-','')}`;
                await transaction.raw(`CREATE FUNCTION ${trigger}() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.actor_id='${reviewerId}' AND NEW.action='update' THEN RAISE EXCEPTION 'qa metadata audit failure'; END IF; RETURN NEW; END $$; CREATE TRIGGER ${trigger} BEFORE INSERT ON audit_log FOR EACH ROW EXECUTE FUNCTION ${trigger}()`);
                await assert.rejects(service.revisions.decide(groupId,revisionId,reviewerId,'publish'),/qa metadata audit failure/);
                assert.equal((await transaction('product_variant').where({id:variantId}).first()).detailed_description,'Approved description');assert.equal((await transaction('product_group_revision').where({id:revisionId}).first()).status,'pending_review');
            });
            await check('removing a primary variant image retains the remaining image and its file link',async(service,transaction)=>{
                const files=await transaction('file_metadata').whereNull('deleted_at').where('mime_type','like','image/%').orderBy('id').limit(2).select('id');assert.equal(files.length,2);
                await new ProductGroupRepository({db:transaction} as unknown as KnexService).replaceProductImages(groupId,files.map((file,index)=>({file_id:file.id,product_variant_id:variantId,alt_text:`QA image ${index}`})));
                for(const [index,file]of files.entries())await transaction('product_image').where({product_variant_id:variantId,file_id:file.id}).update({sort_order:0,created_at:new Date(index?'2026-11-09T00:00:00Z':'2026-11-07T00:00:00Z')});
                const context=await service.variants.getProductVariantDetail(variantId);assert.ok(context.edit_fingerprint);assert.equal(context.product_variant.image_file_id,files[0].id);
                return service.variants.updateProductVariant(variantId,{image_file_id:null,expected_fingerprint:context.edit_fingerprint},actor);
            },async(service,transaction,revisionId)=>{
                const images=await transaction('product_image').where({product_variant_id:variantId}).whereNull('deleted_at').orderBy('sort_order').orderBy('created_at');assert.equal(images.length,2);
                await service.revisions.decide(groupId,revisionId,reviewerId,'publish');
                const current=await service.variants.getProductVariantDetail(variantId);assert.equal(current.product_variant.image_file_id,images[1].file_id);
                assert.ok((await transaction('product_image').where({id:images[0].id}).first()).deleted_at);
                assert.ok(await transaction('file_usage').where({entity_type:'product_image',entity_id:images[1].id,file_id:images[1].file_id}).whereNull('deleted_at').first());
            });
            await suite.test('missing preview and mixed content/status changes are refused before mutating live data',async()=>{
                await assert.rejects(trx.transaction(async transaction=>{
                    const service=services(transaction),context=await service.variants.getProductVariantDetail(variantId);assert.ok(context.edit_fingerprint);
                    await assert.rejects(service.variants.updateProductVariant(variantId,{detailed_description:'Missing preview'},actor),{code:'PRODUCT_REVISION_STALE'});
                    await assert.rejects(service.variants.updateProductVariant(variantId,{detailed_description:'Mixed',publish_status:'unpublished',expected_fingerprint:context.edit_fingerprint},actor),{code:'PRODUCT_CHILD_REVISION_INVALID'});
                    await assert.rejects(service.variants.updateProductVariant(variantId,{publish_status:'unpublished',review_status:'rejected'},{...actor,roles:['super_admin']}),{code:'AUTH_FORBIDDEN'});
                    assert.equal((await transaction('product_variant').where({id:variantId}).first()).publish_status,'published');throw new Rollback();
                }),Rollback);
            });
            await suite.test('an editor or reviewer can deliberately deactivate a published model without changing content or identity',async()=>{
                for(const actorId of [authorId,reviewerId])await assert.rejects(trx.transaction(async transaction=>{
                    const service=services(transaction),context=await service.variants.getProductVariantDetail(variantId);assert.ok(context.edit_fingerprint);
                    const saved=await service.variants.updateProductVariant(variantId,{status:'inactive',expected_fingerprint:context.edit_fingerprint},{...actor,id:actorId});assert.ok(!('revision'in saved));
                    const row=await transaction('product_variant').where({id:variantId}).first();assert.equal(row.status,'inactive');assert.equal(row.publish_status,'unpublished');assert.equal(row.model_code,`Maker-${variantId}`);assert.equal(row.sku,`PRIVATE-${variantId}`);assert.equal(row.detailed_description,'Approved description');
                    assert.equal(Number((await transaction('product_group_revision').where({product_group_id:groupId}).count('* as total').first())!.total),0);throw new Rollback();
                }),Rollback);
            });
            await check('manual highlights remain pending and publish once without hiding the approved product', async service => {
                const context=await service.groups.listProductHighlightSpecs(groupId,{});
                return service.groups.createProductHighlightSpec(groupId,{source_type:'manual',display_label:'Vật liệu',display_value:'Steel',expected_fingerprint:context.edit_fingerprint},actor);
            },async(service,transaction,revisionId)=>{
                assert.equal(Number((await transaction('product_highlight_spec').where({product_group_id:groupId}).count('* as total').first())!.total),0);
                await service.revisions.decide(groupId,revisionId,reviewerId,'publish');
                await service.revisions.decide(groupId,revisionId,reviewerId,'publish');
                const rows=await transaction('product_highlight_spec').where({product_group_id:groupId}).whereNull('deleted_at');assert.equal(rows.length,1);assert.equal(rows[0].display_value,'Steel');
                const group=await transaction('product_group').where({id:groupId}).first();assert.equal(group.review_status,'approved');assert.equal(group.publish_status,'published');
            });
            for(const target of [null,variantId])for(const kind of ['update','archive','reorder']as const){
                await suite.test(`${target?'model':'shared'} highlight ${kind} uses a coherent revision, source CAS and original rows`,async()=>{
                    await assert.rejects(trx.transaction(async transaction=>{
                        const service=services(transaction),ids=[randomUUID(),randomUUID()];
                        await transaction('product_highlight_spec').insert(ids.map((id,index)=>({id,product_group_id:groupId,product_variant_id:target,source_type:'manual',display_label:`Vật liệu ${index}`,display_value:index?'Aluminium':'Steel',sort_order:index})));
                        const before=await transaction('product_highlight_spec').where({product_group_id:groupId}).orderBy('id');
                        const context=await service.groups.listProductHighlightSpecs(groupId,target?{variant_id:target}:{});
                        const version={expected_fingerprint:context.edit_fingerprint};
                        const response=kind==='update'?await service.groups.updateProductHighlightSpec(groupId,ids[0],{display_value:'Brass',...version},actor):kind==='archive'?await service.groups.archiveProductHighlightSpec(groupId,ids[0],actor,version):await service.groups.reorderProductHighlightSpecs(groupId,{items:[{id:ids[0],sort_order:1},{id:ids[1],sort_order:0}],...version},actor);
                        assert.ok('revision'in response);const revisionId=(response as {revision:{id:string}}).revision.id;
                        assert.deepEqual(await transaction('product_highlight_spec').where({product_group_id:groupId}).orderBy('id'),before);
                        assert.equal((await service.revisions.list(groupId,reviewerId)).items.find(row=>row.id===revisionId)?.is_stale,false);
                        await service.revisions.decide(groupId,revisionId,reviewerId,'publish');
                        const row=await transaction('product_highlight_spec').where({id:ids[0]}).first();
                        assert.equal(row.source_type,'manual');assert.equal(row.product_variant_id,target);
                        if(kind==='update')assert.equal(row.display_value,'Brass');
                        else if(kind==='archive'){assert.ok(row.deleted_at);assert.equal(row.display_value,'Steel');}
                        else{assert.equal(row.sort_order,1);assert.equal((await transaction('product_highlight_spec').where({id:ids[1]}).first()).sort_order,0);}
                        await assert.rejects(service.groups.updateProductHighlightSpec(groupId,ids[1],{display_value:'Stale',...version},actor),{code:'PRODUCT_REVISION_STALE'});
                        const group=await transaction('product_group').where({id:groupId}).first();assert.equal(group.publish_status,'published');assert.equal(group.review_status,'approved');
                        throw new Rollback();
                    }),Rollback);
                });
            }
            for(const sourceType of ['product_spec','variant_spec','variant_attribute']as const){
                await suite.test(`${sourceType} highlights bind raw source and container versions at preview, submission, review and Work counts`,async()=>{
                    await assert.rejects(trx.transaction(async transaction=>{
                        const service=services(transaction),sourceId=sourceType==='variant_attribute'?attributeId:randomUUID(),container=randomUUID();
                        if(sourceType==='product_spec'){
                            await transaction('spec_group').insert({id:container,product_group_id:groupId,group_name:'QA shared'});
                            await transaction('product_spec').insert({id:sourceId,spec_group_id:container,spec_name:'Điện áp',spec_value:'220 V'});
                        }else if(sourceType==='variant_spec'){
                            await transaction('variant_spec_group').insert({id:container,product_variant_id:variantId,group_name:'QA model'});
                            await transaction('variant_spec').insert({id:sourceId,variant_spec_group_id:container,spec_name:'Điện áp',spec_value:'220 V'});
                        }
                        const suggestions=await service.groups.listProductHighlightSpecSuggestions(groupId,{variant_id:variantId},authorId),candidate=suggestions.items.find(item=>item.source_type===sourceType&&item.source_id===sourceId);assert.ok(candidate);assert.match(candidate.source_fingerprint,/^[a-f0-9]{64}$/);
                        const originalTimeZone=(await transaction.raw('SHOW TimeZone')).rows[0].TimeZone;
                        await transaction.raw("SET LOCAL TIME ZONE 'Asia/Ho_Chi_Minh'");
                        const same=await service.groups.listProductHighlightSpecSuggestions(groupId,{variant_id:variantId},authorId);assert.equal(same.items.find(item=>item.source_id===sourceId)?.source_fingerprint,candidate.source_fingerprint);
                        await transaction.raw("select set_config('TimeZone',?,true)",[originalTimeZone]);
                        const input={product_variant_id:variantId,source_type:sourceType,source_id:sourceId,source_fingerprint:candidate.source_fingerprint,expected_fingerprint:suggestions.edit_fingerprint};
                        const response=await service.groups.createProductHighlightSpec(groupId,input,actor);assert.ok('revision'in response);const revisionId=response.revision.id;
                        const blocked=async()=>(await transaction('product_group_revision as s').join('product_group as g','g.id','s.product_group_id').where('s.id',revisionId).select({blocked:revisionBlockedSql(transaction,'s','g')}).first()).blocked;
                        assert.equal(await blocked(),false);assert.equal((await service.revisions.list(groupId,reviewerId)).items.find(row=>row.id===revisionId)?.is_stale,false);
                        await assert.rejects(transaction.transaction(async save=>{
                            const table=sourceType==='variant_attribute'?'variant_attribute':sourceType;
                            await save(table).where({id:sourceId}).update(sourceType==='variant_attribute'?{attribute_value:'101 W'}:{spec_value:'230 V'});
                            const changed=services(save);
                            await assert.rejects(changed.groups.createProductHighlightSpec(groupId,input,actor),{code:'PRODUCT_REVISION_STALE'});
                            assert.equal((await changed.revisions.list(groupId,reviewerId)).items.find(row=>row.id===revisionId)?.is_stale,true);
                            assert.equal((await save('product_group_revision as s').join('product_group as g','g.id','s.product_group_id').where('s.id',revisionId).select({blocked:revisionBlockedSql(save,'s','g')}).first()).blocked,true);
                            await assert.rejects(changed.revisions.decide(groupId,revisionId,reviewerId,'publish'),{code:'PRODUCT_REVISION_STALE'});throw new Rollback();
                        }),Rollback);
                        if(sourceType!=='variant_attribute')await assert.rejects(transaction.transaction(async save=>{
                            await save(sourceType==='product_spec'?'spec_group':'variant_spec_group').where({id:container}).update({group_name:'Changed source container'});
                            await assert.rejects(services(save).revisions.decide(groupId,revisionId,reviewerId,'publish'),{code:'PRODUCT_REVISION_STALE'});throw new Rollback();
                        }),Rollback);
                        await service.revisions.decide(groupId,revisionId,reviewerId,'publish');await service.revisions.decide(groupId,revisionId,reviewerId,'publish');
                        const rows=await transaction('product_highlight_spec').where({product_group_id:groupId,source_type:sourceType,source_id:sourceId});assert.equal(rows.length,1);assert.equal(rows[0].display_value,candidate.source_value);assert.equal(rows[0].product_variant_id,variantId);
                        throw new Rollback();
                    }),Rollback);
                });
            }
            await suite.test('full highlight scopes reject new proposals before inserting an unpublishable revision',async()=>{
                await assert.rejects(trx.transaction(async transaction=>{
                    await transaction('product_highlight_spec').insert(Array.from({length:500},(_,index)=>({id:randomUUID(),product_group_id:groupId,source_type:'manual',display_label:`QA ${index}`,display_value:'Value',sort_order:index})));
                    const service=services(transaction),context=await service.groups.listProductHighlightSpecs(groupId,{});
                    await assert.rejects(service.groups.createProductHighlightSpec(groupId,{source_type:'manual',display_label:'Overflow',display_value:'Value',expected_fingerprint:context.edit_fingerprint},actor),{code:'PRODUCT_CHILD_REVISION_LIMIT'});
                    assert.equal(Number((await transaction('product_group_revision').where({product_group_id:groupId}).count('* as total').first())!.total),0);throw new Rollback();
                }),Rollback);
            });
            await suite.test('near-byte-limit highlight scopes reject growing edits before staging or committing draft data',async()=>{
                await assert.rejects(trx.transaction(async transaction=>{
                    const ids=Array.from({length:300},()=>randomUUID());
                    await transaction('product_highlight_spec').insert(ids.map((id,index)=>({id,product_group_id:groupId,source_type:'manual',display_label:`QA ${index}`,display_value:index?'x'.repeat(2000):'x',sort_order:index})));
                    const {loadProductChildSource}=await import('../../src/modules/product-group/productChildRevision');
                    const size=async()=>Buffer.byteLength(JSON.stringify(await loadProductChildSource(transaction,groupId,'highlights',undefined,'share')),'utf8');
                    let needed=1048576-1200-await size();
                    for(const id of ids.slice(1)){if(needed<=0)break;const add=Math.min(2000,needed);await transaction('product_highlight_spec').where({id}).update({display_value:'x'.repeat(2000+add)});needed-=add;}
                    assert.ok(await size()<1048576);assert.ok(await size()>1048576-2000);
                    const service=services(transaction),context=await service.groups.listProductHighlightSpecs(groupId,{});
                    await assert.rejects(service.groups.updateProductHighlightSpec(groupId,ids[0],{display_value:'x'.repeat(4000),expected_fingerprint:context.edit_fingerprint},actor),{code:'PRODUCT_CHILD_REVISION_LIMIT'});
                    assert.equal(Number((await transaction('product_group_revision').where({product_group_id:groupId}).count('* as total').first())!.total),0);
                    await transaction('product_group').where({id:groupId}).update({review_status:'draft',publish_status:'unpublished'});
                    await assert.rejects(service.groups.updateProductHighlightSpec(groupId,ids[0],{display_value:'x'.repeat(4000)},actor),{code:'PRODUCT_CHILD_REVISION_LIMIT'});
                    assert.equal((await transaction('product_highlight_spec').where({id:ids[0]}).first()).display_value,'x');throw new Rollback();
                }),Rollback);
            });
            throw new Rollback();
        }), Rollback);
    }
    finally {
        await db.destroy();
    }
});
