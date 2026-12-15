import {canonicalSpecKeys,canonicalSpecNumber,unitMatchesSpec,type SpecKey,type SpecQuantity} from '../technical-specs/canonicalSpecs';
import {factFingerprint,type TechnicalFact} from '../technical-specs/technicalFacts';
import {normalizeSelectionAttributes,selectionAttributeNumber,type SelectionAttribute} from './selectionAttributes';
import {customQuestion,customAnswer} from './selectionAttributeQuestions';
export interface SelectionCriterion {
  key:SpecKey;operator:'eq'|'in'|'min'|'max'|'range'|'containsEnum';value:number|string|boolean|Array<number|string>|{min:number;max:number};unit:string;
  severity:'hard'|'preference'|'informational';required:boolean;qualifiers?:{voltage_v?:number;current_type?:'AC'|'DC'};
  attribute?:SelectionAttribute;
}
interface Profile {mode:'basic'|'guided';published:boolean;version:number;required_keys:readonly string[]}
type State='pass'|'unknown'|'fail';
interface CriterionResult {key:string;state:State;reason:string;source_ids:string[];severity:SelectionCriterion['severity']}
function validCriterion(rule:SelectionCriterion) {
  if(rule?.attribute){if(!rule.key.startsWith('x_')||!['hard','preference','informational'].includes(rule.severity)||typeof rule.required!=='boolean')throw new Error('SELECTION_CRITERION_INVALID');const attribute=normalizeSelectionAttributes([rule.attribute])[0],question=customQuestion(attribute,{operator:rule.operator,unit:rule.unit});customAnswer(attribute,question,rule.value,rule.unit);return;}
  if(!rule||!canonicalSpecKeys.includes(rule.key)||!['eq','in','min','max','range','containsEnum'].includes(rule.operator)||!['hard','preference','informational'].includes(rule.severity)||typeof rule.required!=='boolean')throw new Error('SELECTION_CRITERION_INVALID');
  if(!['ip','poles'].includes(rule.key)&&!unitMatchesSpec(rule.key,rule.unit))throw new Error('SELECTION_CRITERION_UNIT');
  const finite=(value:unknown)=>typeof value==='number'&&Number.isFinite(value)&&Math.abs(value)<=1e15;
  if(rule.operator==='min'||rule.operator==='max'){if(!finite(rule.value))throw new Error('SELECTION_CRITERION_NUMBER');}
  if(rule.operator==='range'){
    const range=rule.value as {min:number;max:number};if(!range||!finite(range.min)||!finite(range.max)||range.min>range.max)throw new Error('SELECTION_CRITERION_RANGE');
  }
  if(rule.operator==='in'&&(!Array.isArray(rule.value)||!rule.value.length||rule.value.length>50))throw new Error('SELECTION_CRITERION_OPTIONS');
  if(typeof rule.value==='string'&&(rule.value.length>200||!rule.value.trim())||typeof rule.value==='number'&&!finite(rule.value))throw new Error('SELECTION_CRITERION_VALUE');
}
function numeric(actual:SpecQuantity,rule:SelectionCriterion):State {
  const normalize=(value:number)=>rule.attribute?selectionAttributeNumber(rule.attribute,value,rule.unit):canonicalSpecNumber(rule.key,value,rule.unit);
  const convert=(value:number)=>normalize(value).value;
  const sourceValue=rule.value;
  const desired=typeof sourceValue==='number'?convert(sourceValue):Array.isArray(sourceValue)?sourceValue.map(value=>typeof value==='number'?convert(value):value):sourceValue&&typeof sourceValue==='object'?{min:convert(sourceValue.min),max:convert(sourceValue.max)}:sourceValue;
  const canonicalUnit=normalize(typeof sourceValue==='number'?sourceValue:sourceValue&&typeof sourceValue==='object'&&!Array.isArray(sourceValue)?sourceValue.min:0).unit;
  if(actual.unit!==canonicalUnit)return'unknown';
  const low=actual.min??-Infinity,high=actual.max??Infinity,lowInclusive=actual.relation!=='gt',highInclusive=actual.relation!=='lt';
  const possible=(value:number)=>(value>low||value===low&&lowInclusive)&&(value<high||value===high&&highInclusive);
  const exact=actual.relation==='eq'&&low===high;
  if(rule.operator==='eq'&&typeof desired==='number')return exact?(low===desired?'pass':'fail'):possible(desired)?'unknown':'fail';
  if(rule.operator==='in'&&Array.isArray(desired)&&desired.every(value=>typeof value==='number'))return exact?(desired.includes(low)?'pass':'fail'):desired.some(value=>possible(Number(value)))?'unknown':'fail';
  if(rule.operator==='min'&&typeof desired==='number')return low>=desired?'pass':high<desired||high===desired&&!highInclusive?'fail':'unknown';
  if(rule.operator==='max'&&typeof desired==='number')return high<=desired?'pass':low>desired||low===desired&&!lowInclusive?'fail':'unknown';
  if(rule.operator==='range'&&desired&&typeof desired==='object'&&!Array.isArray(desired)){
    if(rule.attribute?.type==='range'&&rule.attribute.range_semantics==='covers')return low<=desired.min&&high>=desired.max&&(low!==desired.min||lowInclusive)&&(high!==desired.max||highInclusive)?'pass':'fail';
    return low>=desired.min&&high<=desired.max?'pass':high<desired.min||low>desired.max||high===desired.min&&!highInclusive||low===desired.max&&!lowInclusive?'fail':'unknown';
  }
  return'unknown';
}
function matches(fact:TechnicalFact,rule:SelectionCriterion):State {
  if(fact.parsed.quantity)return numeric(fact.parsed.quantity,rule);
  if(typeof fact.parsed.typed_value==='boolean')return rule.operator==='eq'&&typeof rule.value==='boolean'?(fact.parsed.typed_value===rule.value?'pass':'fail'):'unknown';
  const typedValues=fact.parsed.typed_value;
  if(Array.isArray(typedValues))return rule.operator==='containsEnum'&&Array.isArray(rule.value)&&rule.value.every(value=>typeof value==='string')?(rule.value.every(value=>typedValues.includes(String(value)))?'pass':'fail'):'unknown';
  const actual=fact.parsed.text;if(actual===null)return'unknown';
  if(rule.operator==='eq'&&typeof rule.value==='string')return actual===rule.value?'pass':'fail';
  if(rule.operator==='in'&&Array.isArray(rule.value))return rule.value.includes(actual)?'pass':'fail';
  // A scalar label is not proof of membership in a structured enum collection.
  return'unknown';
}
/** Strictly one published variant and current verified sources; no technical fit score. */
export function evaluateVariant(groupId:string,variantId:string,facts:readonly TechnicalFact[],criteria:readonly SelectionCriterion[],profile:Profile) {
  if(criteria.length>30||facts.length>500)throw new Error('SELECTION_LIMIT');
  if(facts.some(fact=>!fact.public_eligible||fact.source.group_id!==groupId||fact.source.variant_id!==null&&fact.source.variant_id!==variantId))throw new Error('SELECTION_SOURCE_SCOPE');
  criteria.forEach(validCriterion);
  const results:CriterionResult[]=criteria.map(rule=>{
    const unknown=(reason:string,source_ids:string[]=[]):CriterionResult=>({key:rule.key,state:'unknown',reason,source_ids,severity:rule.severity});
    if(['icu','ics','icn'].includes(rule.key)&&(!rule.qualifiers?.voltage_v||!rule.qualifiers.current_type))return unknown('VOLTAGE_CONTEXT_REQUIRED');
    const relevant=facts.filter(fact=>fact.parsed.key===rule.key&&fact.status!=='rejected'&&Object.entries(rule.qualifiers??{}).every(([key,value])=>fact.parsed.qualifiers[key as keyof typeof fact.parsed.qualifiers]===value));
    if(!relevant.length)return unknown('MISSING_VERIFIED_DATA');
    const verified=relevant.filter(fact=>fact.status==='verified');
    if(!verified.length||relevant.some(fact=>['conflict','stale'].includes(fact.status)))return unknown('UNVERIFIED_OR_CHANGED_DATA',relevant.map(fact=>fact.source.id));
    const identities=new Set(relevant.map(fact=>factFingerprint({quantity:fact.parsed.quantity,text:fact.parsed.text,typed_value:fact.parsed.typed_value,qualifiers:fact.parsed.qualifiers})));
    if(identities.size>1)return unknown('CONFLICTING_SOURCES',relevant.map(fact=>fact.source.id));
    const result=matches(verified[0],rule);
    return{key:rule.key,state:result,reason:result==='pass'?'VERIFIED_CONDITION_PASSED':result==='fail'?'VERIFIED_CONDITION_FAILED':'INSUFFICIENT_TYPED_CONTEXT',source_ids:verified.map(fact=>fact.source.id),severity:rule.severity};
  });
  const missingAnswers=profile.required_keys.filter(key=>!criteria.some(rule=>rule.key===key));
  for(const key of missingAnswers)results.push({key,state:'unknown',reason:'REQUIRED_ANSWER_MISSING',source_ids:[],severity:'hard'});
  const hard=results.filter(result=>result.severity==='hard');
  let status:State=hard.some(result=>result.state==='fail')?'fail':!hard.length||hard.some(result=>result.state==='unknown')?'unknown':'pass';
  if(profile.mode!=='guided'||!profile.published)status='unknown';
  return{group_id:groupId,variant_id:variantId,status,mode:profile.mode,ruleset_version:profile.version,criteria:results,missing_answers:missingAnswers,verified_conditions:results.filter(result=>result.state==='pass').length,notice:profile.mode==='basic'||!profile.published?'Tra cứu theo dữ liệu hiện có; chưa có bộ quy tắc hướng dẫn đã công bố.':'Kết quả chỉ áp dụng cho các tiêu chí đã kiểm tra; cần xác nhận điều kiện công trình còn thiếu.'};
}
