import { aiError, aiInteger } from './ai.config';

export interface NiaPlan {
  objective: string;
  steps: { id: string; title: string; tool: string | null; depends_on: string[]; status: 'pending' | 'completed' | 'blocked' }[];
  hypotheses: { question: string; status: 'unverified' | 'supported' | 'rejected'; source_ids: string[] }[];
}
const record = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
const text = (value: unknown, max: number): value is string => typeof value === 'string' && !!value.trim() && value.length <= max;
const keys = (value: Record<string, unknown>, allowed: string[]) => Object.keys(value).every(key => allowed.includes(key));
export function parsePlan(raw: unknown, allowedToolNames: string[]): NiaPlan {
  const fail = () => { throw aiError('NIA_PLAN_INVALID', 'Kế hoạch chưa hợp lệ hoặc dùng công cụ ngoài phạm vi.', 400); };
  if (!record(raw) || !keys(raw, ['objective','steps','hypotheses']) || !text(raw.objective, 1000) || !Array.isArray(raw.steps) || !raw.steps.length || raw.steps.length > 12 || !Array.isArray(raw.hypotheses) || raw.hypotheses.length > 12) return fail();
  const ids = new Set<string>();
  for (const step of raw.steps) {
    if (!record(step) || !keys(step, ['id','title','tool','depends_on','status']) || !text(step.id, 40) || ids.has(step.id) || !text(step.title, 240) || (step.tool !== null && !allowedToolNames.includes(String(step.tool))) || !['pending','completed','blocked'].includes(String(step.status)) || !Array.isArray(step.depends_on) || step.depends_on.length > 12 || step.depends_on.some(id => typeof id !== 'string' || !ids.has(id))) return fail();
    ids.add(step.id);
  }
  for (const hypothesis of raw.hypotheses) {
    if (!record(hypothesis) || !keys(hypothesis, ['question','status','source_ids']) || !text(hypothesis.question, 500) || !['unverified','supported','rejected'].includes(String(hypothesis.status)) || !Array.isArray(hypothesis.source_ids) || hypothesis.source_ids.length > 24 || hypothesis.source_ids.some(id => typeof id !== 'string') || (hypothesis.status !== 'unverified' && !hypothesis.source_ids.length)) return fail();
  }
  return raw as unknown as NiaPlan;
}

const string = (maxLength: number) => ({ type: 'string', minLength: 1, maxLength });
export const planTool = {
  name: 'task_plan', description: 'Lưu hoặc điều chỉnh kế hoạch ngắn cho nhiệm vụ nhiều bước, giả thuyết và điểm cần kiểm chứng. Chỉ là dữ liệu tiến độ, không thực thi các bước. Nhiệm vụ ngắn không cần kế hoạch.',
  parameters: { type: 'object', additionalProperties: false, properties: {
    objective: string(1000), steps: { type: 'array', minItems: 1, maxItems: 12, items: { type: 'object', additionalProperties: false, properties: {
      id: string(40), title: string(240), tool: { type: ['string', 'null'] }, depends_on: { type: 'array', items: { type: 'string' } }, status: { type: 'string', enum: ['pending','completed','blocked'] }
    }, required: ['id','title','tool','depends_on','status'] } },
    hypotheses: { type: 'array', maxItems: 12, items: { type: 'object', additionalProperties: false, properties: {
      question: string(500), status: { type: 'string', enum: ['unverified','supported','rejected'] }, source_ids: { type: 'array', items: { type: 'string' } }
    }, required: ['question','status','source_ids'] } }
  }, required: ['objective','steps','hypotheses'] }
};

export const toolDomains = ['products','import','media','crm','content','operations'] as const;
export type ToolDomain = typeof toolDomains[number];
export const discoverTool = { name: 'tools_discover', description: 'Mở nhóm công cụ nghiệp vụ được phép theo mục tiêu thực tế; có thể chuyển nhóm khi cần, không phụ thuộc từ khóa.',
  parameters: { type: 'object', additionalProperties: false, properties: { domains: { type: 'array', minItems: 1, maxItems: 6, items: { type: 'string', enum: [...toolDomains] } } }, required: ['domains'] } };
export function domainForTool(name: string): ToolDomain {
  if (/^(product|variant)_/.test(name)) return 'products';
  if (name.startsWith('import_')) return 'import';
  if (/^(media|file)_/.test(name)) return 'media';
  if (/^(customer|contact|quote)_/.test(name)) return 'crm';
  if (/^(content|knowledge|project|service|memory)_/.test(name)) return 'content';
  return 'operations';
}
export function taskLimits(profile: 'quick' | 'extended', env = process.env) {
  const extended = profile === 'extended';
  const prefix = extended ? 'NIA_TASK' : 'NIA_TURN';
  return {
    rounds: aiInteger(env, `${prefix}_MAX_ROUNDS`, extended ? 16 : 6, 1, 24),
    tools: aiInteger(env, `${prefix}_MAX_TOOLS`, extended ? 48 : 12, 1, 80),
    tokens: aiInteger(env, `${prefix}_MAX_TOKENS`, extended ? 250000 : 100000, 1000, 1000000),
    durationMs: aiInteger(env, `${prefix}_TIMEOUT_MS`, extended ? 600000 : 120000, 1000, extended?900000:300000)
  };
}
