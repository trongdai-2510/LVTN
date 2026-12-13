import 'reflect-metadata';
import {strict as assert} from 'node:assert';
import {test} from 'node:test';
import {writeFileSync} from 'node:fs';
import {resolve} from 'node:path';
import knex from 'knex';
import {createDatabaseConfig} from '../../src/config/database';
import type {KnexService} from '../../src/db/knex.service';
import {PublicRepository} from '../../src/modules/public/public.repository';
import {SelectionConfigService} from '../../src/modules/product-selection/selectionConfig.service';
import {ProductSelectionService} from '../../src/modules/product-selection/productSelection.service';

test('C22 every active leaf with public products has a working published/basic profile and complete result pagination',async()=>{
  assert.match(process.env.DATABASE_NAME??'',/_qa_nia_\d{13}$/);assert.equal(process.env.AI_PROVIDER,'openai');assert.equal(process.env.AI_LIVE_REQUESTS_ENABLED,'true');
  const db=knex(createDatabaseConfig()),report:Array<{category_id:string;name:string;tier:'A'|'B';profile_version:number;models_or_shared_groups:number;pages_checked:number;incomplete_sources:number;elapsed_ms:number}>=[];
  try{await db.transaction(async trx=>{
    const categories=await trx('product_category as c').leftJoin('product_category as p','p.id','c.parent_id').where('c.status','active').whereNull('c.deleted_at').where(scope=>scope.whereNull('c.parent_id').orWhere(parent=>parent.where('p.status','active').whereNull('p.deleted_at'))).whereNotExists(trx('product_category as child').select(trx.raw('1')).whereRaw('child.parent_id=c.id').where('child.status','active').whereNull('child.deleted_at')).select('c.id','c.name').orderBy('c.id');
    const connection={db:trx}as unknown as KnexService,repository=new PublicRepository(connection),config=new SelectionConfigService(connection),service=new ProductSelectionService(connection,config);
    for(const category of categories){
      const count=await repository.selectionCandidates({category_id:category.id,q:null,brand_id:null,limit:1,offset:0});if(!count.total)continue;
      const started=Date.now(),profile=await service.profile(category.id),seen=new Set<string>();let incomplete=0,pages=0;
      for(let page=1;page<=Math.ceil(count.total/20);page++){
        const result=await service.match({category_id:category.id,profile_token:profile.profile_token,answers:[],page});assert.equal(result.pagination.total,count.total);assert.equal(result.counts.pass,0);assert.equal(result.counts.fail,0);assert.equal(result.items.length,Math.min(20,count.total-(page-1)*20));
        for(const item of result.items){assert.equal(item.status,'unknown');const key=item.product_variant_id??`group:${item.product_group_id}`;assert.ok(!seen.has(key),'A model must not be repeated across result pages');seen.add(key);if(!item.source_complete)incomplete++;assert.ok(!Object.prototype.hasOwnProperty.call(item,'sku'));}pages++;
      }
      assert.equal(seen.size,count.total);report.push({category_id:category.id,name:category.name,tier:profile.profile.mode==='guided'?'B':'A',profile_version:profile.version,models_or_shared_groups:seen.size,pages_checked:pages,incomplete_sources:incomplete,elapsed_ms:Date.now()-started});
    }
    assert.ok(report.length>0);assert.ok(report.reduce((total,row)=>total+row.models_or_shared_groups,0)>0);
  },{isolationLevel:'repeatable read',readOnly:true});
  writeFileSync(resolve('../tmp/nia-qa/selection-category-coverage.json'),JSON.stringify({database:process.env.DATABASE_NAME,read_only:true,captured_at:new Date().toISOString(),scope:'All active leaf categories with public products in the isolated QA snapshot, all result pages; no-answer lookup does not establish technical fit',categories_checked:report.length,pages_checked:report.reduce((sum,row)=>sum+row.pages_checked,0),models_or_shared_groups:report.reduce((sum,row)=>sum+row.models_or_shared_groups,0),live_verified:false,rows:report},null,2));
  }finally{await db.destroy();}
});
