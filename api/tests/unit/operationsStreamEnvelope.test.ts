import 'reflect-metadata';
import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { of, firstValueFrom } from 'rxjs';
import { Sse, type ExecutionContext, type CallHandler } from '@nestjs/common';
import { ApiResponseInterceptor } from '../../src/common/response/response.interceptor';

test('SSE preserves MessageEvent format while JSON endpoints keep their envelope',async()=>{
  class Controller { @Sse('stream') stream(){} regular(){} }
  const interceptor=new ApiResponseInterceptor();
  const event={type:'inbox',id:'opaque-revision',data:{unread_count:2}};
  const context=(handler:()=>void)=>({getHandler:()=>handler}) as unknown as ExecutionContext;
  const next={handle:()=>of(event)} as CallHandler;
  assert.deepEqual(await firstValueFrom(interceptor.intercept(context(Controller.prototype.stream),next)),event);
  assert.deepEqual(await firstValueFrom(interceptor.intercept(context(Controller.prototype.regular),{handle:()=>of({count:2})})),{ok:true,data:{count:2},meta:{}});
});
