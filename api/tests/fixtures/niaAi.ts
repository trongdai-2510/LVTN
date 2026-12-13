import { domainForTool } from '../../src/modules/nia/nia.runtime';
import { aiError } from '../../src/modules/nia/ai.config';
import type { AiProvider, AiRequest, AiResponse } from '../../src/modules/nia/ai.provider';
type MockFault = 'api_error' | 'timeout' | 'rate_limit' | 'malformed';
function isRecord(value: unknown): value is Record<string, unknown> { return !!value && typeof value === 'object' && !Array.isArray(value); }
/** No networking, timers, API credentials or external models in the fake adapter. */
export class MockAiProvider implements AiProvider {
  private step = 0;
  constructor(private readonly script?: readonly (AiResponse | MockFault)[]) {}

  async respond(request: AiRequest): Promise<AiResponse> {
    request.signal?.throwIfAborted();
    const next = this.script?.[this.step];
    if (next && typeof next !== 'string' && next.calls.some(call=>!request.tools.some(tool=>tool.name===call.name)) && request.tools.some(tool=>tool.name==='tools_discover') && next.calls.every(call=>!['execute_sql','shell','fetch_url'].includes(call.name))) return {calls:[{call_id:`fixture-discover-${this.step}`,name:'tools_discover',arguments:{domains:[...new Set(next.calls.map(call=>domainForTool(call.name)))]}}],result:null,usage:{input_tokens:0,output_tokens:0}};
    const fixture = this.script?.[this.step++];
    if (typeof fixture === 'string') throw aiError(`AI_${fixture.toUpperCase()}`, `Mock AI: ${fixture}`, fixture === 'rate_limit' ? 429 : 503);
    if (fixture) return structuredClone(fixture);
    const input = request.input.filter(isRecord);
    const outputs = input.filter((item) => item.type === 'function_call_output');
    if (outputs.length) {
      const sources = outputs.map((item) => { try { const source=JSON.parse(String(item.output)); return ['tools_discover','task_plan'].includes(source.tool_name)?null:source.evidence_id; } catch { return null; } }).filter((id): id is string => typeof id === 'string');
      return { calls: [], result: { kind: sources.length ? 'draft' : 'insufficient',
        answer: sources.length ? 'Mock NIA đã đọc dữ liệu qua công cụ được cấp quyền. Xem các nguồn và kết quả bên dưới; đây là phản hồi kiểm thử, chưa kiểm chứng với mô hình thật.' : 'Chưa đủ nguồn dữ liệu được cấp quyền để trả lời.', source_ids: sources }, usage: { input_tokens: 0, output_tokens: 0 } };
    }
    const question = String([...input].reverse().find((item) => item.role === 'user')?.content ?? '');
    const normalized = question.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd').toLowerCase();
    const statistics=/thong ke|bao cao|statistics|report/.test(normalized);
    const priority=!statistics&&/cong viec|viec.*(?:uu tien|can xu ly|can chu y)|tom tat.*viec/.test(normalized);
    const name = priority?'operations_overview':statistics&&/cong viec|van hanh|operations|work/.test(normalized)?'operations_metrics':statistics&&/bao gia|quote/.test(normalized)?'quote_request_metrics':statistics&&/lien he|contact/.test(normalized)?'contact_request_metrics':statistics&&/san pham|product|model/.test(normalized)?'product_metrics':/bao gia|quote/.test(normalized) ? 'quote_search' : /khach hang|customer/.test(normalized) ? 'customer_search'
      : /lien he|contact/.test(normalized) ? 'contact_search' : /san pham|product|model/.test(normalized) ? 'product_search'
      : /nhap|import/.test(normalized) ? 'import_list' : /thong ke|dashboard/.test(normalized) ? 'dashboard_metrics' : 'navigation_find';
    if (request.tools.some((tool) => tool.name === name)) {
      return { calls: [{ call_id: 'mock-call', name, arguments: name==='operations_overview'?{}:name==='product_metrics'?{from:null,to:null,product_group_id:null}:name==='operations_metrics'?{source:null,deleted_scope:'active'}:name.endsWith('_request_metrics')?{from:null,to:null}:{ q: name === 'navigation_find' ? '' : question.replace(/^.*?(?:tìm|tìm kiếm|tra cứu)\s+(?:sản phẩm\s+)?/i, '').slice(0, 120), id: null, limit: 5 } }], result: null, usage: { input_tokens: 0, output_tokens: 0 } };
    }
    return { calls: [], result: { kind: 'insufficient', answer: 'Mock NIA: chưa đủ quyền hoặc thông tin. Chọn một công cụ phù hợp để đọc dữ liệu thật.', source_ids: [] }, usage: { input_tokens: 0, output_tokens: 0 } };
  }
}
