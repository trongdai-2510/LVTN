import 'reflect-metadata';
import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { PublicService } from '../../src/modules/public/public.service';
import type { CreatePublicQuoteRequestDto } from '../../src/modules/public/public.dto';

test('a public quote without selected products rejects before querying or writing customer/request data', async () => {
  let accesses = 0;
  const service = Object.create(PublicService.prototype) as PublicService;
  Object.assign(service, { publicRepository: new Proxy({}, { get() { accesses++; throw new Error('Empty quotes must not touch persistence'); } }) });
  for (const items of [undefined, null, []]) {
    await assert.rejects(service.createPublicQuoteRequest({ full_name: 'QA', phone: '0901234567', items } as CreatePublicQuoteRequestDto, { ip_address: null, user_agent: null }), { code: 'VALIDATION_ERROR' });
  }
  assert.equal(accesses, 0);
});
