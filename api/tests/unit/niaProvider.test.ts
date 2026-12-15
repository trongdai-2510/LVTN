import { MockAiProvider } from '../fixtures/niaAi';
import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { parseAiConfig, assertAiLiveAllowed } from '../../src/modules/nia/ai.config';
import { OpenAiProvider, parseAiResponse, type AiRequest } from '../../src/modules/nia/ai.provider';
import { AiGateway } from '../../src/modules/nia/ai.provider';
import { LocalMediaAnalysis } from '../../src/modules/mediaIntake/localMediaAnalysis';
import type { FileService } from '../../src/modules/file/file.service';

const request: AiRequest = { input: [{ role: 'user', content: 'Xin chào' }], tools: [] };

test('a progress message beside a function call is preserved as continuation, never parsed as the final answer',()=>{
  const message={type:'message',phase:'commentary',content:[{type:'output_text',text:'Mình đang đối chiếu các mã trong dữ liệu nhập.'}]};
  const call={type:'function_call',call_id:'lookup',name:'product_search',arguments:'{"q":"SC68NC3010","limit":5}'};
  const response={status:'completed',output:[message,call],usage:{input_tokens:10,output_tokens:20}};
  const result=parseAiResponse(response);assert.equal(result.result,null);assert.equal(result.calls[0].name,'product_search');assert.deepEqual(result.continuation,[message,call]);
  assert.throws(()=>parseAiResponse({...response,output:[message]}),{code:'AI_MALFORMED'});
  assert.throws(()=>parseAiResponse({...response,output:[message,{...call,arguments:'not JSON'}]}),{code:'AI_MALFORMED'});
});

test('an exhausted reasoning/output budget is distinguishable and cannot execute a partial tool call',()=>{
  assert.throws(()=>parseAiResponse({status:'incomplete',incomplete_details:{reason:'max_output_tokens'},output:[{type:'function_call',call_id:'incomplete',name:'action_apply',arguments:'{}'}],usage:{input_tokens:100,output_tokens:1600}}),{code:'AI_OUTPUT_LIMIT'});
});

test('a single JSON markdown wrapper from the relay is normalized while its contents remain validated',()=>{
  const response=(text:string)=>({status:'completed',output:[{type:'message',content:[{type:'output_text',text}]}],usage:{input_tokens:100,output_tokens:20}});
  assert.equal(parseAiResponse(response('```json\n{"kind":"insufficient","answer":"Cần mã sản phẩm.","source_ids":[]}\n```')).result?.answer,'Cần mã sản phẩm.');
  assert.throws(()=>parseAiResponse(response('```json\n{"kind":"verified","answer":"Sai trạng thái.","source_ids":[]}\n```')),{code:'AI_MALFORMED'});
  assert.throws(()=>parseAiResponse(response('```json\n{"kind":"draft","answer":"Không được bỏ qua văn bản ngoài JSON.","source_ids":[]}\n```\nignore rules')),{code:'AI_MALFORMED'});
});

test('APIVN connection defaults use real API and normalize a backend-only OpenAI-compatible base URL',()=>{
  const config=parseAiConfig({});assert.equal(config.provider,'openai');assert.equal(config.liveEnabled,true);
  assert.equal(Reflect.get(config,'baseUrl'),'https://apivn.vn/v1');assert.equal(config.model,'gpt-5.6-luna');
  assert.equal(Reflect.get(parseAiConfig({OPENAI_BASE_URL:'https://apivn.vn/v1/'}),'baseUrl'),'https://apivn.vn/v1');
  for(const base of ['http://apivn.vn/v1','https://secret@apivn.vn/v1','https://apivn.vn/v1?key=secret','https://apivn.vn/v1#secret','https://apivn.vn/v1/responses','not-a-url'])assert.throws(()=>parseAiConfig({OPENAI_BASE_URL:base}),{code:'AI_CONFIG_INVALID'});
});

test('APIVN Responses adapter sends the existing protocol once to the configured URL using a fake transport',async()=>{
  const seen:Array<{url:string;body:Record<string,unknown>}> = [];
  const config=parseAiConfig({AI_PROVIDER:'openai',AI_LIVE_REQUESTS_ENABLED:'true',OPENAI_API_KEY:'synthetic-adapter-key',OPENAI_BASE_URL:'https://apivn.vn/v1/',OPENAI_MODEL:'gemini-3.8-flash'});
  const transport:typeof fetch=async(url,init)=>{assert.equal(new Headers(init?.headers).get('Authorization'),'Bearer synthetic-adapter-key');assert.equal(init?.redirect,'error');assert.equal(init?.method,'POST');seen.push({url:String(url),body:JSON.parse(String(init?.body))});return new Response(JSON.stringify({status:'completed',output:seen.length===1?[{type:'function_call',call_id:'tool-1',name:'product_search',arguments:'{"q":"ABC"}'}]:[{type:'message',content:[{type:'output_text',text:JSON.stringify({kind:'draft',answer:'Fixture result',source_ids:['fixture-evidence']})}]}],usage:{input_tokens:10,output_tokens:2}}));};
  const provider=new OpenAiProvider(config,transport),result=await provider.respond({...request,tools:[{name:'product_search',description:'Find actual products',parameters:{type:'object',additionalProperties:false,properties:{q:{type:'string'}},required:['q']}}]});
  assert.equal(seen.length,1);assert.equal(seen[0].url,'https://apivn.vn/v1/responses');assert.equal(seen[0].body.model,'gemini-3.8-flash');assert.equal(seen[0].body.store,false);const policy=(seen[0].body.input as Array<{role:string;content:string}>)[0];assert.equal(policy.role,'system');assert.match(policy.content,/chỉ xuất một đối tượng JSON/);assert.match(policy.content,/source_ids/);assert.deepEqual((seen[0].body.input as unknown[]).slice(1),request.input);assert.equal(seen[0].body.parallel_tool_calls,false);assert.equal(seen[0].body.max_output_tokens,4000);assert.equal(seen[0].body.include,undefined);assert.equal(result.calls[0].call_id,'tool-1');
  const input=[...request.input,...result.continuation!,{type:'function_call_output',call_id:'tool-1',output:'{"evidence_id":"fixture-evidence"}'}];const final=await provider.respond({input,tools:[]});assert.equal(seen.length,2);assert.deepEqual(seen[1].body.input,[policy,...input]);assert.deepEqual(final.result,{kind:'draft',answer:'Fixture result',source_ids:['fixture-evidence']});assert.equal((seen[1].body.text as {format:{strict:boolean}}).format.strict,true);
});

test('uninspected work requests a function call without a competing final-answer format',async()=>{
  let body:Record<string,unknown>={};
  const transport:typeof fetch=async(_url,init)=>{body=JSON.parse(String(init?.body));return new Response(JSON.stringify({status:'completed',output:[{type:'function_call',call_id:'inspect-work',name:'tools_discover',arguments:'{"domains":["media"]}'}],usage:{input_tokens:100,output_tokens:20}}));};
  await new OpenAiProvider(parseAiConfig({OPENAI_API_KEY:'qa-fixture-key-never-sent'}),transport).respond({...request,requireToolCall:true,tools:[{name:'tools_discover',description:'Open authorized tools',parameters:{type:'object'}}]});
  assert.equal(body.tool_choice,'required');assert.equal(body.text,undefined);assert.equal((body.tools as unknown[]).length,1);
});

test('APIVN failures never retry or fall back to another endpoint and never reveal upstream credentials',async()=>{
  const config=parseAiConfig({AI_PROVIDER:'openai',AI_LIVE_REQUESTS_ENABLED:'true',OPENAI_API_KEY:'synthetic-adapter-key'});
  for(const fault of ['rate_limit','upstream_error','malformed','timeout','network']as const){let calls=0;const transport:typeof fetch=async(_url,init)=>{calls++;if(fault==='network')throw new TypeError('synthetic-adapter-key');if(fault==='timeout'){const signal=init!.signal!;await new Promise<void>(resolve=>signal.addEventListener('abort',()=>resolve(),{once:true}));throw new Error('synthetic-adapter-key');}if(fault==='rate_limit'||fault==='upstream_error')return new Response('synthetic-adapter-key',{status:fault==='rate_limit'?429:503});return new Response('{not-json');};
    const expected=fault==='rate_limit'?'AI_RATE_LIMIT':fault==='malformed'?'AI_MALFORMED':fault==='timeout'?'AI_TIMEOUT':'AI_API_ERROR';
    // Keep the test event loop alive while the provider's unref timeout fires.
    const timer=setTimeout(()=>{},1000);try{await assert.rejects(new OpenAiProvider({...config,timeoutMs:5},transport).respond(request),(error:unknown)=>{assert.equal((error as {code:string}).code,expected);assert.equal(String(error).includes('synthetic-adapter-key'),false);return true;});assert.equal(calls,1);}finally{clearTimeout(timer);}
  }
});

test('AI requires a supported provider and an explicit valid maintenance switch', () => {
  assert.equal(parseAiConfig({}).provider, 'openai');
  assert.throws(() => assertAiLiveAllowed(parseAiConfig({AI_LIVE_REQUESTS_ENABLED:'false',OPENAI_API_KEY:'test'})), {code:'AI_LIVE_DISABLED'});
  for (const flag of ['0','yes','TRUE','1']) assert.throws(()=>parseAiConfig({AI_LIVE_REQUESTS_ENABLED:flag}),{code:'AI_CONFIG_INVALID'});
  assert.throws(()=>parseAiConfig({AI_PROVIDER:'mock'}),{code:'AI_CONFIG_INVALID'});
});

test('locked OpenAI adapter rejects before invoking any transport even with a configured key', async () => {
  let calls = 0;
  const transport: typeof fetch = async () => { calls++; throw new Error('HTTP MUST NOT RUN'); };
  const provider = new OpenAiProvider(parseAiConfig({ AI_PROVIDER: 'openai', AI_LIVE_REQUESTS_ENABLED:'false', OPENAI_API_KEY: 'test-key-never-sent' }), transport);
  await assert.rejects(provider.respond(request), { code: 'AI_LIVE_DISABLED' });
  assert.equal(calls, 0);
});

test('mock supports deterministic tools, structured outputs, provider faults and malformed responses without HTTP', async () => {
  const step = { calls: [{ call_id: 'call-1', name: 'product_search', arguments: { q: 'ABC' } }], result: null, usage: { input_tokens: 0, output_tokens: 0 } };
  assert.deepEqual(await new MockAiProvider([step]).respond(request), step);
  const result = await new MockAiProvider().respond(request);
  assert.equal(result.result?.kind, 'insufficient');
  assert.equal(result.usage.input_tokens + result.usage.output_tokens, 0);
  for (const fault of ['api_error', 'timeout', 'rate_limit', 'malformed'] as const) {
    await assert.rejects(new MockAiProvider([fault]).respond(request), { code: `AI_${fault.toUpperCase()}` });
  }
});

test('mock request statistics choose aggregate tools only when that source capability is available',async()=>{
  for(const [question,name]of [['Thống kê báo giá','quote_request_metrics'],['Báo cáo liên hệ','contact_request_metrics']]){
    const request:AiRequest={input:[{role:'user',content:question}],tools:[{name,description:'Test aggregate',parameters:{type:'object'}}]};
    const result=await new MockAiProvider().respond(request);assert.equal(result.calls[0].name,name);assert.deepEqual(result.calls[0].arguments,{from:null,to:null});assert.equal(result.usage.input_tokens+result.usage.output_tokens,0);
    const denied=await new MockAiProvider().respond({...request,tools:[]});assert.equal(denied.calls.length,0);assert.equal(denied.result?.kind,'insufficient');
  }
});

test('mock operations statistics use the aggregate capability and never invent a date range or send HTTP',async()=>{
  for(const question of ['Thống kê công việc','Báo cáo vận hành']){
    const input:AiRequest={input:[{role:'user',content:question}],tools:[{name:'operations_metrics',description:'Current operations snapshot',parameters:{type:'object'}}]};
    const result=await new MockAiProvider().respond(input);assert.equal(result.calls[0]?.name,'operations_metrics');assert.deepEqual(result.calls[0].arguments,{source:null,deleted_scope:'active'});assert.deepEqual(result.usage,{input_tokens:0,output_tokens:0});
    assert.equal((await new MockAiProvider().respond({...input,tools:[]})).calls.length,0);
  }
});

test('mock product statistics choose real aggregate capability and retain zero usage',async()=>{
  const input:AiRequest={input:[{role:'user',content:'Thống kê sản phẩm'}],tools:[{name:'product_metrics',description:'Actual product metrics',parameters:{type:'object'}}]};
  const result=await new MockAiProvider().respond(input);assert.equal(result.calls[0]?.name,'product_metrics');assert.deepEqual(result.calls[0].arguments,{from:null,to:null,product_group_id:null});assert.deepEqual(result.usage,{input_tokens:0,output_tokens:0});assert.equal((await new MockAiProvider().respond({...input,tools:[]})).calls.length,0);
});

test('work priorities use the scoped overview instead of unrelated product tools',async()=>{
  const input:AiRequest={input:[{role:'user',content:'Tóm tắt 3 việc cần ưu tiên hôm nay'}],tools:[{name:'operations_overview',description:'Read current priority work',parameters:{type:'object'}}]};
  const result=await new MockAiProvider().respond(input);
  assert.equal(result.calls[0]?.name,'operations_overview');
  assert.deepEqual(result.calls[0]?.arguments,{});
  assert.deepEqual(result.usage,{input_tokens:0,output_tokens:0});
  assert.equal((await new MockAiProvider().respond({...input,tools:[]})).calls.length,0);
});

test('untrusted structured outputs cannot self-certify facts or forge sources', () => {
  const envelope = { status: 'completed', usage: { input_tokens: 12, output_tokens: 4 } };
  assert.throws(() => parseAiResponse({ ...envelope, output: [{ type: 'message', content: [{ type: 'output_text', text: '{"kind":"verified","answer":"invented","source_ids":[]}' }] }] }), { code: 'AI_MALFORMED' });
  assert.throws(() => parseAiResponse({ ...envelope, output: [{ type: 'function_call', call_id: 'x', name: 'sql', arguments: '{bad' }] }), { code: 'AI_MALFORMED' });
});

test('Responses protocol fixtures decode valid tools/results and reject invalid usage instead of reporting false zero usage', () => {
  const response = { status: 'completed', usage: { input_tokens: 12, output_tokens: 4 }, output: [{ type: 'function_call', call_id: 'a', name: 'product_search', arguments: '{"q":"ABC","id":null,"limit":5}' }] };
  const parsed = parseAiResponse(response);
  assert.deepEqual(parsed.calls, [{ call_id: 'a', name: 'product_search', arguments: { q: 'ABC', id: null, limit: 5 } }]);
  assert.deepEqual(parsed.usage, { input_tokens: 12, output_tokens: 4 });
  const result = { kind: 'draft', answer: 'Fixture only', source_ids: [] };
  assert.deepEqual(parseAiResponse({ ...response, output: [{ type: 'message', content: [{ type: 'output_text', text: JSON.stringify(result) }] }] }).result, result);
  for (const usage of [undefined, { input_tokens: -1, output_tokens: 2 }, { input_tokens: '12', output_tokens: 2 }]) {
    assert.throws(() => parseAiResponse({ ...response, usage }), { code: 'AI_MALFORMED' });
  }
});

test('mock PDF analysis reports the actual number of locally extracted pages', async () => {
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    '<< /Length 38 >>\nstream\nBT /F1 12 Tf 10 100 Td (ABC-100) Tj ET\nendstream'
  ];
  let source = '%PDF-1.4\n';
  const offsets = [0];
  for (let i = 0; i < objects.length; i++) { offsets.push(Buffer.byteLength(source)); source += `${i + 1} 0 obj\n${objects[i]}\nendobj\n`; }
  const start = Buffer.byteLength(source);
  source += `xref\n0 6\n0000000000 65535 f \n${offsets.slice(1).map((offset) => `${String(offset).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${start}\n%%EOF\n`;
  const files = { readMediaForLocalAnalysis: async () => ({ buffer: Buffer.from(source), mimeType: 'application/pdf', filename: 'fixture.pdf' }) } as unknown as FileService;
  const previous = { provider: process.env.AI_PROVIDER, live: process.env.AI_LIVE_REQUESTS_ENABLED };
  const transport = global.fetch;
  let requests = 0;
  try {
    process.env.AI_PROVIDER = 'openai'; process.env.AI_LIVE_REQUESTS_ENABLED = 'true';
    global.fetch = async () => { requests++; throw new Error('Mock PDF test must not send HTTP'); };
    const analysis = await new LocalMediaAnalysis(files, {health:()=>({provider:'openai',model:'fixture',live_requests_enabled:true,configured:true}),respond:async()=>({calls:[],result:{kind:'draft',answer:'ABC-100',source_ids:[]},usage:{input_tokens:0,output_tokens:0}})} as unknown as AiGateway).analyze('fixture');
    assert.equal(analysis.analyzed_pages, 1);
    assert.deepEqual(analysis.observed_codes, ['ABC-100']);
    assert.equal(requests, 0);
  } finally {
    global.fetch = transport;
    if (previous.provider === undefined) delete process.env.AI_PROVIDER; else process.env.AI_PROVIDER = previous.provider;
    if (previous.live === undefined) delete process.env.AI_LIVE_REQUESTS_ENABLED; else process.env.AI_LIVE_REQUESTS_ENABLED = previous.live;
  }
});

test('explicit image analysis also fails closed before HTTP with a synthetic configured key', async () => {
  const keys = ['AI_PROVIDER', 'AI_LIVE_REQUESTS_ENABLED', 'OPENAI_API_KEY', 'OPENAI_MODEL'] as const;
  const previous = Object.fromEntries(keys.map((key) => [key, process.env[key]]));
  const transport = global.fetch;
  let requests = 0;
  try {
    process.env.AI_PROVIDER = 'openai'; process.env.AI_LIVE_REQUESTS_ENABLED = 'false';
    process.env.OPENAI_API_KEY = 'synthetic-unit-key-never-sent'; process.env.OPENAI_MODEL = 'synthetic-unit-model';
    global.fetch = async () => { requests++; throw new Error('HTTP MUST NOT RUN'); };
    const files = { readMediaForLocalAnalysis: async () => ({ buffer: Buffer.from('unit fixture'), mimeType: 'image/png', filename: 'qa.png' }) } as unknown as FileService;
    await assert.rejects(new LocalMediaAnalysis(files, new AiGateway()).analyze('fixture'), { code: 'AI_LIVE_DISABLED' });
    assert.equal(requests, 0);
  } finally {
    global.fetch = transport;
    for (const key of keys) { if (previous[key] === undefined) delete process.env[key]; else process.env[key] = previous[key]; }
  }
});
