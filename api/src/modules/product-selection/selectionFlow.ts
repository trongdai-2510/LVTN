import {AppError} from '../../common/errors/app-error';
export interface SelectionUseCase{key:string;label:string;help:string;}
export interface SelectionCondition{question_key:string;operator:'eq'|'contains';value:string|boolean;}
export interface FlowQuestion{key:string;attribute_key:string;operator:string;options?:string[];required:boolean;severity:string;when?:SelectionCondition;use_cases?:string[];}
function invalid(message:string):never{throw new AppError({code:'SELECTION_CONFIG_INVALID',message,statusCode:400});}
function closed(value:unknown,keys:string[]){if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).some(key=>!keys.includes(key)))return invalid('Điều kiện hoặc mục đích chứa trường không hợp lệ.');return value as Record<string,unknown>;}
export function normalizeSelectionFlow<T extends FlowQuestion>(rawCases:unknown,rawQuestions:unknown[],questions:T[],attributes:Array<{key:string;type:string}>):{use_cases?:SelectionUseCase[];questions:T[]}{
  let cases:SelectionUseCase[]|undefined;
  if(rawCases!==undefined){if(!Array.isArray(rawCases)||rawCases.length>20)return invalid('Cấu hình tối đa 20 mục đích sử dụng.');cases=rawCases.map(input=>{const row=closed(input,['key','label','help']);if(typeof row.key!=='string'||!/^[a-z][a-z0-9_]{0,47}$/.test(row.key)||typeof row.label!=='string'||!row.label.trim()||row.label.length>160||row.help!==undefined&&(typeof row.help!=='string'||row.help.length>1000))return invalid('Mã, tên hoặc mô tả mục đích chưa hợp lệ.');return{key:row.key,label:row.label.trim(),help:typeof row.help==='string'?row.help.trim():''};});if(new Set(cases.map(row=>row.key)).size!==cases.length||cases.length&&questions.length>19)return invalid('Không lặp mục đích; tối đa 19 câu hỏi khi có mục đích để giữ đủ nhu cầu báo giá.');}
  const result=questions.map((question,index)=>{
    const raw=rawQuestions[index] as Record<string,unknown>,next={...question};
    if(raw.use_cases!==undefined){if(!Array.isArray(raw.use_cases)||!raw.use_cases.length||raw.use_cases.some(key=>typeof key!=='string'||!cases?.some(row=>row.key===key))||new Set(raw.use_cases).size!==raw.use_cases.length)return invalid('Phạm vi câu hỏi phải dùng mục đích được khai báo, không lặp.');next.use_cases=[...raw.use_cases] as string[];}
    if(raw.when!==undefined){const condition=closed(raw.when,['question_key','operator','value']),parent=questions.slice(0,index).find(row=>row.key===condition.question_key),type=attributes.find(row=>row.key===parent?.attribute_key)?.type;
      if(!parent||!parent.required||typeof condition.operator!=='string'||!['eq','contains'].includes(condition.operator))return invalid('Điều kiện chỉ tham chiếu câu hỏi rời rạc bắt buộc đứng trước; không tạo vòng phụ thuộc.');
      const parentScope=(rawQuestions[questions.indexOf(parent)] as Record<string,unknown>).use_cases;
      if(Array.isArray(parentScope)&&(!next.use_cases||next.use_cases.some(key=>!parentScope.includes(key))))return invalid('Phạm vi mục đích của câu phụ thuộc phải nằm trong phạm vi câu điều kiện.');
      const boolean=type==='boolean',collection=['in','containsEnum'].includes(parent.operator);
      if(boolean?condition.operator!=='eq'||typeof condition.value!=='boolean':condition.operator!==(collection?'contains':'eq')||typeof condition.value!=='string'||!parent.options?.includes(condition.value))return invalid('Giá trị điều kiện phải cùng kiểu và thuộc lựa chọn của câu hỏi trước.');
      next.when={question_key:parent.key,operator:condition.operator as 'eq'|'contains',value:condition.value as string|boolean};
    }
    return next;
  });
  if(result.length)for(const purpose of cases?.length?cases.map(row=>row.key):[null])if(!result.some(row=>row.required&&row.severity==='hard'&&!row.when&&(!row.use_cases||purpose!==null&&row.use_cases.includes(purpose))))return invalid('Mỗi mục đích cần ít nhất một điều kiện bắt buộc luôn được hỏi; không để nhánh rỗng tự đạt.');
  return{questions:result,...(cases?{use_cases:cases}:{})};
}
/** The same finite flow is used by form rendering. Backend answers are typed
 * and validated before this function; hidden answers are rejected afterwards. */
export function activeSelectionQuestions<T extends Pick<FlowQuestion,'key'|'when'|'use_cases'>>(questions:T[],answers:Array<{question_key:string;value:unknown}>,purpose?:string):T[]{
  const values=new Map(answers.map(row=>[row.question_key,row.value])),active=new Set<string>();
  return questions.filter(question=>{if(question.use_cases&&!question.use_cases.includes(purpose??''))return false;const condition=question.when;if(condition){if(!active.has(condition.question_key))return false;const value=values.get(condition.question_key);if(condition.operator==='eq'?value!==condition.value:!Array.isArray(value)||!value.includes(condition.value))return false;}active.add(question.key);return true;});
}
