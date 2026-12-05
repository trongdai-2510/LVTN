/** Pure deterministic interpretation. A parsed candidate is NEVER a verified fact.
 * SI prefixes: https://www.bipm.org/en/measurement-units/si-prefixes
 * Icu/Ics voltage context: https://www.se.com/ae/en/faqs/FA282284/
 * Approval, source fingerprints and publication eligibility belong to the service boundary.
 */
import type {SelectionAttribute} from '../product-selection/selectionAttributes';
export type SpecKey = 'active_power' | 'apparent_power' | 'power_factor' | 'rated_current' | 'residual_current' | 'voltage' | 'frequency' | 'cct' | 'luminous_flux' | 'icu' | 'ics' | 'icn' | 'ip' | 'poles' | `x_${string}`;
type Dimension = 'power' | 'apparent_power' | 'ratio' | 'current' | 'voltage' | 'frequency' | 'temperature' | 'flux' | 'discrete';
export interface SpecScope { brand_id?: string; category_id?: string; source_kind?: string }
export interface SpecAliasRule {
  id: string; version: number; status: 'draft' | 'approved' | 'rejected'; alias: string;
  key: SpecKey; unit?: string; scope: SpecScope; activation_epoch?: number | string;
  selection_attribute?:SelectionAttribute;
}
export interface SpecQuantity {
  min: number | null; max: number | null; unit: string;
  relation: 'eq' | 'range' | 'gte' | 'lte' | 'gt' | 'lt';
}
export interface ParsedSpec {
  raw: { label: string; value: string }; key: SpecKey | null;
  status: 'candidate' | 'unknown' | 'invalid' | 'ambiguous'; reasons: string[];
  quantity: SpecQuantity | null; text: string | null;
  qualifiers: { voltage_v?: number; current_type?: 'AC' | 'DC' };
  parser_version: number; rule_id: string | null; rule_version: number | null; rule_epoch: string | null;
  typed_value?:string|string[]|boolean;display_label?:string;
}
interface Definition { aliases: readonly string[]; dimension: Dimension; unit: string }
const definitions: Record<SpecKey, Definition> = {
  active_power: { aliases: ['cong suat', 'cong suat dinh muc', 'active power', 'rated power', 'power', 'wattage'], dimension: 'power', unit: 'W' },
  apparent_power: { aliases: ['cong suat bieu kien', 'apparent power'], dimension: 'apparent_power', unit: 'VA' },
  power_factor: { aliases: ['pf', 'power factor', 'he so cong suat', 'he so cong suat pf', 'cos phi', 'cosphi'], dimension: 'ratio', unit: '1' },
  rated_current: { aliases: ['in', 'rated current', 'dong dinh muc', 'dong dien dinh muc'], dimension: 'current', unit: 'A' },
  residual_current: { aliases: ['idn', 'i delta n', 'residual current', 'rated residual current', 'dong ro', 'dong ro dinh muc'], dimension: 'current', unit: 'A' },
  voltage: { aliases: ['ue', 'dien ap', 'dien ap dinh muc', 'dien ap vao', 'voltage', 'rated voltage', 'operational voltage'], dimension: 'voltage', unit: 'V' },
  frequency: { aliases: ['frequency', 'tan so'], dimension: 'frequency', unit: 'Hz' },
  cct: { aliases: ['cct', 'nhiet do mau', 'nhiet do mau cct', 'color temperature', 'colour temperature'], dimension: 'temperature', unit: 'K' },
  luminous_flux: { aliases: ['quang thong', 'luminous flux'], dimension: 'flux', unit: 'lm' },
  icu: { aliases: ['icu', 'rated ultimate short circuit breaking capacity'], dimension: 'current', unit: 'A' },
  ics: { aliases: ['ics', 'rated service short circuit breaking capacity'], dimension: 'current', unit: 'A' },
  icn: { aliases: ['icn', 'rated short circuit capacity'], dimension: 'current', unit: 'A' },
  ip: { aliases: ['ip', 'ip rating', 'cap bao ve ip', 'cap bao ve', 'tieu chuan chong bui nuoc ip'], dimension: 'discrete', unit: '' },
  poles: { aliases: ['poles', 'so cuc', 'number of poles'], dimension: 'discrete', unit: '' }
};
const units: Record<string, { dimension: Dimension; factor: number }> = {
  W: { dimension: 'power', factor: 1 }, kW: { dimension: 'power', factor: 1000 }, MW: { dimension: 'power', factor: 1_000_000 }, mW: { dimension: 'power', factor: 0.001 },
  VA: { dimension: 'apparent_power', factor: 1 }, kVA: { dimension: 'apparent_power', factor: 1000 },
  A: { dimension: 'current', factor: 1 }, mA: { dimension: 'current', factor: 0.001 }, kA: { dimension: 'current', factor: 1000 },
  V: { dimension: 'voltage', factor: 1 }, kV: { dimension: 'voltage', factor: 1000 },
  Hz: { dimension: 'frequency', factor: 1 }, kHz: { dimension: 'frequency', factor: 1000 },
  K: { dimension: 'temperature', factor: 1 }, lm: { dimension: 'flux', factor: 1 }, klm: { dimension: 'flux', factor: 1000 },
  '1': { dimension: 'ratio', factor: 1 }, '%': { dimension: 'ratio', factor: 0.01 }
};
export const canonicalSpecKeys = Object.freeze(Object.keys(definitions) as SpecKey[]);
export const canonicalSpecUnits = Object.freeze(Object.keys(units));
export function unitMatchesSpec(key: SpecKey, unit: string) { return !!definitions[key] && !!units[unit] && definitions[key].dimension === units[unit].dimension; }
/** Uses the same SI scale and precision as raw interpretation; never crosses dimensions. */
export function canonicalSpecNumber(key: SpecKey, value: number, unit: string) {
  if (!unitMatchesSpec(key, unit) || !Number.isFinite(value)) throw new Error('SPEC_QUANTITY_INVALID');
  const normalized = Number((value * units[unit].factor).toPrecision(15));
  if (!Number.isFinite(normalized) || Math.abs(normalized) > Number.MAX_SAFE_INTEGER || (value !== 0 && normalized === 0)) throw new Error('SPEC_QUANTITY_OUT_OF_RANGE');
  return { value: normalized, unit: definitions[key].unit };
}
export function canonicalSpecCatalog() {
  const labels: Record<SpecKey, string> = { active_power: 'Công suất tác dụng', apparent_power: 'Công suất biểu kiến', power_factor: 'Hệ số công suất', rated_current: 'Dòng định mức', residual_current: 'Dòng rò định mức', voltage: 'Điện áp', frequency: 'Tần số', cct: 'Nhiệt độ màu', luminous_flux: 'Quang thông', icu: 'Khả năng cắt Icu', ics: 'Khả năng cắt Ics', icn: 'Khả năng cắt Icn', ip: 'Cấp bảo vệ IP', poles: 'Cấu hình cực' };
  return canonicalSpecKeys.map((key) => ({ key, label: labels[key], unit: definitions[key].unit, allowed_units: canonicalSpecUnits.filter((unit) => unitMatchesSpec(key, unit)), voltage_context_required: ['icu', 'ics', 'icn'].includes(key) }));
}
export function normalizeSpecLabel(value: string) {
  return value.replace(/[φϕ]/g, ' phi ').replace(/Δ|δ/g, ' delta ').replace(/[đĐ]/g, 'd').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}
function labelUnitToken(value: string): string | undefined {
  const suffix = value.match(/\(([^()]+)\)\s*$/);
  const token = suffix?.[1].trim().split(/\s+/)[0];
  return token && Object.prototype.hasOwnProperty.call(units, token) ? token : undefined;
}
function aliasLabel(value: string) { return normalizeSpecLabel(labelUnitToken(value) ? value.replace(/\([^()]+\)\s*$/, '') : value); }
const genericPowerLabels = ['cong suat', 'power', 'rated power', 'cong suat dinh muc'];
export function isGenericPowerLabel(value: string) { return !labelUnitToken(value) && genericPowerLabels.includes(aliasLabel(value)); }
function parseNumber(value: string): number | null {
  // A decimal comma is supported, but a non-zero 1,000 / 1.000 could also be grouping.
  // A source-specific decimal convention must be established before interpreting it.
  if (/^[1-9]\d*[.,]\d{3}$/.test(value)) return null;
  const significant = value.replace(/[ .,\u00a0]/g, '').replace(/^0+/, '');
  if (significant.length > 15) return null;
  const result = Number(value.replace(/[ \u00a0]/g, '').replace(',', '.'));
  if (result === 0 && /[1-9]/.test(significant)) return null;
  return Number.isFinite(result) && result >= 0 && result <= Number.MAX_SAFE_INTEGER ? result : null;
}
const numberPattern = '(?:\\d+(?:[ \\u00a0]\\d{3})*(?:[.,]\\d+)?|\\.\\d+)';
const quantityPattern = new RegExp(`^\\s*(>=|<=|≥|≤|>|<|=)?\\s*(${numberPattern})(?:\\s*[-–—]\\s*(${numberPattern}))?\\s*([A-Za-z%]+)?\\s*$`);
const voltagePattern = new RegExp(`\\s*(?:@|at|tại|ở)\\s*(${numberPattern})\\s*(kV|V)\\s*(AC|DC)?\\s*$`, 'i');

export function parseCanonicalSpec(raw: { label: string; value: string }, scope: SpecScope = {}, rules: readonly SpecAliasRule[] = []): ParsedSpec {
  const result: ParsedSpec = { raw: { label: raw.label, value: raw.value }, key: null, status: 'unknown', reasons: [], quantity: null, text: null, qualifiers: {}, parser_version: 1, rule_id: null, rule_version: null, rule_epoch: null };
  const unresolved = (status: ParsedSpec['status'], reason: string) => { result.status = status; result.reasons.push(reason); return result; };
  if (!raw.label.trim() || !raw.value.trim() || raw.label.length > 512 || raw.value.length > 4000) return unresolved('invalid', 'SOURCE_SIZE_OR_EMPTY');
  let label = raw.label.trim(); let labelUnit: string | undefined;
  const labelSuffix = label.match(/\(([^()]+)\)\s*$/);
  if (labelSuffix) {
    const parts = labelSuffix[1].trim().split(/\s+/);
    if (Object.prototype.hasOwnProperty.call(units, parts[0])) {
      labelUnit = parts[0]; label = label.slice(0, labelSuffix.index).trim();
      if (parts.length > 2 || (parts[1] && !['AC', 'DC'].includes(parts[1]))) return unresolved('ambiguous', 'UNKNOWN_LABEL_QUALIFIER');
      if (parts[1]) result.qualifiers.current_type = parts[1] as 'AC' | 'DC';
    }
  }
  const normalized = normalizeSpecLabel(label);
  const applicable = rules.filter((rule) => rule.status === 'approved' && rule.version > 0 && aliasLabel(rule.alias) === normalized && Object.keys(rule.scope).length > 0 && Object.entries(rule.scope).every(([field, value]) => value != null && value === scope[field as keyof SpecScope]));
  const specificity = Math.max(0, ...applicable.map((rule) => Object.keys(rule.scope).length));
  const chosen = applicable.filter((rule) => Object.keys(rule.scope).length === specificity);
  if (new Set(chosen.map((rule) => `${rule.key}:${rule.unit ?? ''}`)).size > 1) return unresolved('ambiguous', 'CONFLICTING_ALIAS_RULES');
  const rule = chosen[0];
  const builtinKey = (Object.keys(definitions) as SpecKey[]).find((key) => definitions[key].aliases.includes(normalized));
  if (rule && builtinKey && rule.key !== builtinKey && !(isGenericPowerLabel(raw.label) && ['active_power', 'apparent_power'].includes(rule.key))) return unresolved('invalid', 'STANDARD_LABEL_CANNOT_CHANGE_DIMENSION');
  result.key = rule?.key ?? builtinKey ?? null;
  if (!result.key || !canonicalSpecKeys.includes(result.key)) return unresolved('unknown', 'UNRESOLVED_LABEL');
  if (rule) { result.rule_id = rule.id; result.rule_version = rule.version; result.rule_epoch = String(rule.activation_epoch ?? 0); }
  let definition = definitions[result.key];
  let value = raw.value.trim();
  if (result.key === 'ip') {
    result.text = value.toUpperCase();
    if (/^IP[0-6][0-9]$/.test(result.text)) { result.status = 'candidate'; return result; }
    return unresolved(result.text.includes('X') ? 'ambiguous' : 'invalid', 'UNRESOLVED_IP_CODE');
  }
  if (result.key === 'poles') {
    result.text = value.toUpperCase().replace(/\s+/g, '');
    if (/^[1-4]$/.test(result.text)) result.text += 'P';
    if (/^[1-4]P(?:\+N)?$/.test(result.text)) { result.status = 'candidate'; return result; }
    return unresolved('ambiguous', 'UNRESOLVED_POLE_CONFIGURATION');
  }
  const voltage = value.match(voltagePattern);
  if (voltage) {
    const amount = parseNumber(voltage[1]); const unit = units[voltage[2]];
    if (amount == null || !unit || unit.dimension !== 'voltage') return unresolved('ambiguous', 'UNRESOLVED_VOLTAGE_CONTEXT');
    result.qualifiers.voltage_v = amount * unit.factor;
    if (voltage[3]) {
      const currentType = voltage[3].toUpperCase() as 'AC' | 'DC';
      if (result.qualifiers.current_type && result.qualifiers.current_type !== currentType) return unresolved('invalid', 'CONFLICTING_CURRENT_TYPE');
      result.qualifiers.current_type = currentType;
    }
    value = value.slice(0, voltage.index).trim();
  }
  const currentType = value.match(/\s*(AC|DC)$/i);
  if (currentType) {
    const type = currentType[1].toUpperCase() as 'AC' | 'DC';
    if (result.qualifiers.current_type && result.qualifiers.current_type !== type) return unresolved('invalid', 'CONFLICTING_CURRENT_TYPE');
    result.qualifiers.current_type = type; value = value.slice(0, currentType.index).trim();
  }
  const parsed = value.match(quantityPattern);
  if (!parsed) return unresolved('ambiguous', 'UNSUPPORTED_VALUE_FORMAT');
  const lower = parseNumber(parsed[2]); const upper = parsed[3] ? parseNumber(parsed[3]) : lower;
  if (lower == null || upper == null) return unresolved('ambiguous', 'AMBIGUOUS_NUMBER_FORMAT');
  const unitName = parsed[4] || labelUnit || rule?.unit || (definition.dimension === 'ratio' ? '1' : '');
  const unit = units[unitName];
  if (!canonicalSpecUnits.includes(unitName)) return unresolved('unknown', unitName ? 'UNKNOWN_UNIT' : 'MISSING_UNIT');
  if (!rule && genericPowerLabels.includes(normalized) && unit.dimension === 'apparent_power') { result.key = 'apparent_power'; definition = definitions.apparent_power; }
  if (labelUnit && units[labelUnit].dimension !== definition.dimension) return unresolved('invalid', 'LABEL_UNIT_DIMENSION_MISMATCH');
  if (unit.dimension !== definition.dimension) return unresolved('invalid', 'UNIT_DIMENSION_MISMATCH');
  if (upper < lower || (parsed[1] && parsed[3])) return unresolved('invalid', 'INVALID_BOUNDS');
  // Round conversion noise, not the original source or the source precision.
  const convert = (amount: number) => Number((amount * unit.factor).toPrecision(15));
  const min = convert(lower); const max = convert(upper);
  if (!Number.isFinite(min) || !Number.isFinite(max) || (min === 0 && lower !== 0) || (max === 0 && upper !== 0) || max > Number.MAX_SAFE_INTEGER || (result.key === 'power_factor' && max > 1) || (result.key === 'cct' && min <= 0)) return unresolved('invalid', 'QUANTITY_OUT_OF_DOMAIN');
  const relations: Record<string, SpecQuantity['relation']> = { '>=': 'gte', '≥': 'gte', '<=': 'lte', '≤': 'lte', '>': 'gt', '<': 'lt', '=': 'eq' };
  const relation = parsed[3] ? 'range' : relations[parsed[1] ?? ''] ?? 'eq';
  result.quantity = { min: ['lte', 'lt'].includes(relation) ? null : min, max: ['gte', 'gt'].includes(relation) ? null : max, unit: definition.unit, relation };
  if (['icu', 'ics', 'icn'].includes(result.key) && result.qualifiers.voltage_v == null) return unresolved('ambiguous', 'BREAKING_CAPACITY_VOLTAGE_REQUIRED');
  result.status = 'candidate'; return result;
}
