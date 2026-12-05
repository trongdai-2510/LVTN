/** Form conversion shared by the public selector and Admin simulation.
 * Backend configuration, permissions and typed-value validation remain final. */
import type {SelectionCondition,SelectionUseCase} from './selectionFlow';
export type SelectionDrafts=Record<string,string|string[]>;
export type SelectionFormAnswer={question_key:string;value:number|string|boolean|string[]|{min:number;max:number};unit:string};
export interface SelectionFormQuestion{key:string;attribute_key:string;label:string;operator:string;unit:string;options?:string[];when?:SelectionCondition;use_cases?:string[];}
export interface SelectionFormProfile{questions:SelectionFormQuestion[];attributes?:Array<{key:string;type:string}>;use_cases?:SelectionUseCase[];}
export function selectionDraftText(drafts:SelectionDrafts,key:string){const value=drafts[key];return typeof value==='string'?value:'';}
export function activeSelectionQuestions<T extends Pick<SelectionFormQuestion,'key'|'when'|'use_cases'>>(questions:T[],answers:Array<{question_key:string;value:unknown}>,purpose?:string):T[]{
  const values=new Map(answers.map(row=>[row.question_key,row.value])),active=new Set<string>();
  return questions.filter(question=>{if(question.use_cases&&!question.use_cases.includes(purpose??''))return false;const condition=question.when;if(condition){if(!active.has(condition.question_key))return false;const value=values.get(condition.question_key);if(condition.operator==='eq'?value!==condition.value:!Array.isArray(value)||!value.includes(condition.value))return false;}active.add(question.key);return true;});
}
export function selectionActiveQuestions<T extends SelectionFormQuestion>(profile:{questions:T[];attributes?:Array<{key:string;type:string}>},drafts:SelectionDrafts,purpose?:string):T[]{
  const values=profile.questions.map(question=>{const value=drafts[question.key],boolean=profile.attributes?.find(attribute=>attribute.key===question.attribute_key)?.type==='boolean';return{question_key:question.key,value:boolean?value==='true'?true:value==='false'?false:undefined:value};});
  return activeSelectionQuestions(profile.questions,values,purpose);
}
export function selectionAnswers(profile:SelectionFormProfile,drafts:SelectionDrafts,purpose?:string):SelectionFormAnswer[]{
  return selectionActiveQuestions(profile,drafts,purpose).flatMap<SelectionFormAnswer>(question=>{
    const first=selectionDraftText(drafts,question.key).trim(),last=selectionDraftText(drafts,question.key+':max').trim(),declared=profile.attributes?.find(attribute=>attribute.key===question.attribute_key),unit=selectionDraftText(drafts,question.key+':unit')||question.unit;
    if(question.operator==='in'||question.operator==='containsEnum'){
      const selected=drafts[question.key];if(selected===undefined||selected===''||Array.isArray(selected)&&!selected.length)return[];
      if(!Array.isArray(selected)||selected.length>50||selected.some(value=>typeof value!=='string'||!value.trim())||new Set(selected).size!==selected.length)throw new Error(`Chọn các giá trị rõ ràng, không trùng cho “${question.label}”.`);
      return[{question_key:question.key,value:[...selected],unit}];
    }
    if(!first&&!last)return[];
    if(declared?.type==='boolean'){if(first!=='true'&&first!=='false')throw new Error(`Chọn Có hoặc Không cho “${question.label}”.`);return[{question_key:question.key,value:first==='true',unit}];}
    if(declared?.type==='text'||question.options){if(first.length>200)throw new Error(`Nội dung “${question.label}” vượt 200 ký tự.`);return[{question_key:question.key,value:first,unit}];}
    const number=(input:string)=>{const value=input.replace(',','.');if(!(declared?/^-?\d+(?:\.\d+)?$/:/^\d+(?:\.\d+)?$/).test(value)||!Number.isFinite(Number(value)))throw new Error(`Nhập số hợp lệ cho “${question.label}”; dùng dấu chấm hoặc dấu phẩy cho phần thập phân.`);return Number(value);};
    if(question.operator==='range'){if(!first||!last)throw new Error(`Nhập đủ hai giới hạn cho “${question.label}”, hoặc để trống cả hai nếu chưa biết.`);const min=number(first),max=number(last);if(min>max)throw new Error(`Giới hạn dưới của “${question.label}” không được lớn hơn giới hạn trên.`);return[{question_key:question.key,value:{min,max},unit}];}
    return[{question_key:question.key,value:number(first),unit}];
  });
}
