// Test-only injection at the HTTP boundary. Production never imports this file.
if (process.env.NODE_ENV !== 'test' || process.env.OPENAI_API_KEY !== 'qa-fixture-key-never-sent') throw new Error('NIA fixture transport requires isolated test configuration');
// The controlled QA transport accepts image payload fixtures; no vision claim about the live model.
process.env.AI_VISION_ENABLED='true';
const Module = require('node:module');
const path = require('node:path');
require(path.resolve(__dirname,'../../node_modules/ts-node/register'));
const load = Module._load;
// This contract suite supplies its own fake fetch and must exercise the real gateway budget.
const adapterContractTest = process.argv.some(arg => /(?:^|[\\/])niaAgentRuntime\.test\.ts$/.test(arg));
Module._load = function(id,parent,isMain) {
  const result = load.apply(this,arguments);
  if (!adapterContractTest && result && Object.prototype.hasOwnProperty.call(result,'AiGateway') && Object.prototype.hasOwnProperty.call(result,'OpenAiProvider') && result.AiGateway && result.OpenAiProvider && !result.AiGateway.prototype.__fixture) {
    result.AiGateway.prototype.__fixture = true;
    result.AiGateway.prototype.respond = async function(request) {
      const {MockAiProvider} = require('./niaAi.ts');
      const {parseAiConfig} = require('../../src/modules/nia/ai.config.ts');
      const transport = async (_url,init) => {
        const body=JSON.parse(String(init.body));
        let parsed = await new MockAiProvider().respond({input:body.input,tools:body.tools || [],signal:init.signal});
        // Runtime discovers schemas before requesting a test fixture's domain.
        if (parsed.calls.length===0 && !body.input.some(i=>i.type==='function_call_output') && body.tools.some(t=>t.name==='tools_discover')) parsed={calls:[{name:'tools_discover',call_id:'fixture-discover',arguments:{domains:['products','crm','import','media','content','operations']}}],result:null,usage:{input_tokens:0,output_tokens:0}};
        const onlyDiscovery = body.input.filter(i=>i.type==='function_call_output').every(i=>JSON.parse(String(i.output)).tool_name==='tools_discover');
        if (onlyDiscovery && body.input.some(i=>i.type==='function_call_output')) parsed = await new MockAiProvider().respond({input:body.input.filter(i=>i.type!=='function_call_output'),tools:body.tools || [],signal:init.signal});
        const output=parsed.calls.length?parsed.calls.map(c=>({type:'function_call',call_id:c.call_id,name:c.name,arguments:JSON.stringify(c.arguments)})):[{type:'message',role:'assistant',content:[{type:'output_text',text:JSON.stringify(parsed.result)}]}];
        return new Response(JSON.stringify({status:'completed',output,usage:parsed.usage}));
      };
      return new result.OpenAiProvider(parseAiConfig(process.env),transport).respond(request);
    };
  }
  return result;
};
