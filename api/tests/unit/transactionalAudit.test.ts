import 'reflect-metadata';
import {strict as assert} from 'node:assert';
import {test} from 'node:test';
import {firstValueFrom,of} from 'rxjs';
import type {ExecutionContext} from '@nestjs/common';
import type {KnexService} from '../../src/db/knex.service';
import {AuditTrailInterceptor} from '../../src/common/audit/audit-trail.interceptor';
import {TransactionalAudit} from '../../src/common/audit/transactional-audit.decorator';

test('transactional audit ownership avoids a second audit write; other controllers keep their ordinary audit',async()=>{
  let writes=0;
  const db=()=>({where(){return this;},first:async()=>({id:'customer',full_name:'Old'}),insert:async()=>{writes++;}});
  const interceptor=new AuditTrailInterceptor({db}as unknown as KnexService);
  class AtomicController{}class OrdinaryController{}
  TransactionalAudit()(AtomicController);
  const request={method:'PUT',originalUrl:'/song-thanh/customers/customer',user:{id:'actor'},params:{id:'customer'},body:{full_name:'New'},ip:'127.0.0.1',get:()=>''};
  const handler=()=>undefined;
  const context=(controller:typeof AtomicController)=>({getClass:()=>controller,getHandler:()=>handler,switchToHttp:()=>({getRequest:()=>request})})as unknown as ExecutionContext;
  const next={handle:()=>of({customer:{id:'customer',full_name:'New'}})};
  await firstValueFrom(interceptor.intercept(context(AtomicController),next));assert.equal(writes,0);
  await firstValueFrom(interceptor.intercept(context(OrdinaryController),next));assert.equal(writes,1);
});
