// Explicit acceptance command only; never imported by a launcher or automated test suite.
const {createRequire}=require('node:module');
const {resolve,join}=require('node:path');
const {existsSync,readFileSync,mkdirSync,writeFileSync}=require('node:fs');
const root=resolve(__dirname,'../..');
const requireApi=createRequire(join(root,'api/package.json'));
process.env.TS_NODE_PROJECT=join(root,'api/tsconfig.json');
requireApi('ts-node/register');requireApi('reflect-metadata');
const previousReport=join(root,'tmp/nia-qa/live-acceptance.json');
if(existsSync(previousReport) && JSON.parse(readFileSync(previousReport)).calls>=3)throw new Error('Three live acceptance calls already recorded. No automatic paid repeat is allowed.');
const local=requireApi('dotenv').parse(readFileSync(join(root,'api/.env')));
const {parseAiConfig,assertAiLiveAllowed}=require(join(root,'api/src/modules/nia/ai.config.ts'));
const {OpenAiProvider,parseAiResponse}=require(join(root,'api/src/modules/nia/ai.provider.ts'));
const config=parseAiConfig({...process.env,...local});
assertAiLiveAllowed(config);
let calls=0,charged=0;const results=[];
const realFetch=global.fetch;
async function transport(url,init) {
  const reserved=Buffer.byteLength(String(init.body),'utf8')+512;
  const body=JSON.parse(String(init.body));
  const bound=reserved+Number(body.max_output_tokens);
  if(calls>=3 || charged+bound>10000)throw Object.assign(new Error('Live acceptance budget exhausted before HTTP'),{code:'LIVE_BUDGET_STOP'});
  calls++;charged+=bound;const start=Date.now();
  const response=await realFetch(url,init);
  const text=await response.text();
  let usage=null;try{usage=JSON.parse(text).usage}catch{}
  const actual=usage&&Number.isSafeInteger(usage.input_tokens)&&usage.input_tokens>=0&&Number.isSafeInteger(usage.output_tokens)&&usage.output_tokens>=0?usage.input_tokens+usage.output_tokens:null;
  if(actual!==null)charged=charged-bound+actual;
  results.push({call:calls,status:response.status,duration_ms:Date.now()-start,input_tokens:actual===null?null:usage.input_tokens,output_tokens:actual===null?null:usage.output_tokens,unknown_usage_reservation:actual===null?bound:0});
  return new Response(text,{status:response.status,headers:response.headers});
}
const resultSchema={type:'object',additionalProperties:false,properties:{kind:{type:'string',enum:['draft','insufficient']},answer:{type:'string'},source_ids:{type:'array',items:{type:'string'}}},required:['kind','answer','source_ids']};
async function protocol(input,tools,required=false) {
  const response=await transport(`${config.baseUrl}/responses`,{method:'POST',redirect:'error',signal:AbortSignal.timeout(config.timeoutMs),headers:{Authorization:`Bearer ${config.apiKey}`,'Content-Type':'application/json'},body:JSON.stringify({model:config.model,store:false,input,tools,parallel_tool_calls:false,...(required?{tool_choice:'required'}:{}),max_output_tokens:256,text:{format:{type:'json_schema',name:'nia_result',strict:true,schema:resultSchema}}})});
  if(!response.ok)throw Object.assign(new Error('APIVN protocol check failed'),{code:response.status===429?'AI_RATE_LIMIT':'AI_API_ERROR'});
  return parseAiResponse(await response.json());
}
(async()=>{
  const report={checked_at:new Date().toISOString(),model:config.model,endpoint:`${config.baseUrl}/responses`,max_calls:3,max_tokens:10000,synthetic_data_only:true,greeting:false,function_calling:false,structured_output:false,tool_continuation:false,results};
  try {
    const greeting=await new OpenAiProvider({...config,maxOutputTokens:256},transport).respond({input:[{role:'user',content:'Chỉ chào bằng tiếng Việt trong một câu ngắn. Không đọc hoặc sửa dữ liệu.'}],tools:[]});
    report.greeting=!!greeting.result;report.structured_output=!!greeting.result;
    const input=[{role:'system',content:'Kiểm thử giao thức bằng dữ liệu QA. Hãy gọi công cụ qa_read rồi xuất JSON kind=draft, answer là dữ liệu QA, source_ids từ evidence_id. Không thực hiện hành động ghi.'},{role:'user',content:'Đọc bản ghi QA có tên thiết bị QA-100.'}];
    const tools=[{type:'function',name:'qa_read',description:'Đọc dữ liệu QA cố định, không có dữ liệu thật.',strict:true,parameters:{type:'object',additionalProperties:false,properties:{name:{type:'string',enum:['QA-100']}},required:['name']}}];
    const step=await protocol(input,tools,true);
    if(step.calls.length!==1||step.calls[0].name!=='qa_read'||step.calls[0].arguments.name!=='QA-100')throw Object.assign(new Error('Unexpected QA tool contract'),{code:'AI_TOOL_CONTRACT_FAILED'});
    report.function_calling=true;
    const next=await protocol([...input,...step.continuation,{type:'function_call_output',call_id:step.calls[0].call_id,output:JSON.stringify({evidence_id:'qa-evidence',name:'QA-100',status:'synthetic'})}],tools);
    report.tool_continuation=!!next.result&&next.result.source_ids.includes('qa-evidence');
    if(!report.tool_continuation)throw Object.assign(new Error('QA continuation did not cite its fixture'),{code:'AI_TOOL_CONTRACT_FAILED'});
  } catch(error) {report.error_code=typeof error.code==='string'?error.code:'LIVE_CHECK_FAILED';process.exitCode=1;}
  finally {report.calls=calls;report.actual_or_reserved_tokens=charged;const out=join(root,'tmp/nia-qa');mkdirSync(out,{recursive:true});writeFileSync(join(out,'live-acceptance.json'),JSON.stringify(report,null,2));console.log(JSON.stringify(report,null,2));}
})();
