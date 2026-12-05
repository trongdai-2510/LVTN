import {AppError} from '../../common/errors/app-error';
import {canonicalSpecKeys,canonicalSpecNumber,parseCanonicalSpec,unitMatchesSpec,type SpecKey} from '../technical-specs/canonicalSpecs';
import type {SelectionCriterion} from './selectionPolicy';
import {normalizeSelectionAttributes,type SelectionAttribute} from './selectionAttributes';
import {customQuestion,customAnswer,type SelectionOperator} from './selectionAttributeQuestions';
import {selectionAttributeKey} from './selectionDictionary';
import {normalizeSelectionFlow,activeSelectionQuestions,type SelectionUseCase,type SelectionCondition} from './selectionFlow';

export interface SelectionQuestion{
  key:string;attribute_key:SpecKey;label:string;help:string;operator:SelectionOperator;unit:string;
  required:boolean;severity:'hard'|'preference'|'informational';options?:string[];qualifiers?:{voltage_v:number;current_type:'AC'|'DC'};
  when?:SelectionCondition;use_cases?:string[];
}
export interface SelectionProfile{schema_version:1;mode:'basic'|'guided';title:string;description:string;questions:SelectionQuestion[];attributes?:SelectionAttribute[];use_cases?:SelectionUseCase[];}
function fail(code:'SELECTION_CONFIG_INVALID'|'SELECTION_ANSWER_INVALID',message:string):never{throw new AppError({code,message,statusCode:400});}
function object(value:unknown,code:'SELECTION_CONFIG_INVALID'|'SELECTION_ANSWER_INVALID',allowed:readonly string[]):Record<string,unknown>{if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).some(key=>!allowed.includes(key)))fail(code,'Nội dung cấu hình hoặc câu trả lời có trường không hợp lệ.');return value as Record<string,unknown>;}
function text(value:unknown,max:number,empty=false){if(typeof value!=='string'||value.length>max||!empty&&!value.trim())fail('SELECTION_CONFIG_INVALID','Nhãn hoặc nội dung cấu hình trống hay vượt giới hạn.');return value.trim();}
const configCode='SELECTION_CONFIG_INVALID',answerCode='SELECTION_ANSWER_INVALID';
const finite=(value:unknown):value is number=>typeof value==='number'&&Number.isFinite(value)&&value>=0&&value<=1e15;

/** Configuration controls technical meaning. A caller can provide answers,
 * never replace an attribute/operator/severity or assert source verification. */
export function normalizeSelectionProfile(input:unknown):SelectionProfile{
  const raw=object(input,configCode,['schema_version','mode','title','description','questions','attributes','use_cases']);
  let attributes:SelectionAttribute[]|undefined;if(raw.attributes!==undefined){try{attributes=normalizeSelectionAttributes(raw.attributes);}catch(cause){fail(configCode,cause instanceof Error?cause.message:'Thuộc tính bổ sung chưa hợp lệ.');}}
  if(raw.schema_version!==1||typeof raw.mode!=='string'||!['basic','guided'].includes(raw.mode)||!Array.isArray(raw.questions)||raw.questions.length>20)fail(configCode,'Chọn chế độ hợp lệ và tối đa 20 câu hỏi.');
  const questions:SelectionQuestion[]=raw.questions.map(input=>{
    const row=object(input,configCode,['key','attribute_key','label','help','operator','unit','required','severity','options','qualifiers','when','use_cases']);
    const custom=attributes?.find(attribute=>attribute.key===row.attribute_key);
    if(typeof row.key!=='string'||!(/^[a-z][a-z0-9_]{0,47}$/).test(row.key)||!custom&&!canonicalSpecKeys.includes(row.attribute_key as SpecKey)||typeof row.operator!=='string'||!['eq','min','max','range','in','containsEnum'].includes(row.operator)||typeof row.required!=='boolean'||typeof row.severity!=='string'||!['hard','preference','informational'].includes(row.severity)||typeof row.unit!=='string')fail(configCode,'Mã câu hỏi, đại lượng, điều kiện hoặc đơn vị không hợp lệ.');
    if(custom){try{const typed=customQuestion(custom,row);return{key:row.key as string,attribute_key:custom.key as SpecKey,label:text(row.label,160),help:text(row.help??'',1000,true),required:row.required,severity:row.severity as SelectionQuestion['severity'],...typed};}catch(cause){fail(configCode,cause instanceof Error?cause.message:'Câu hỏi thuộc tính bổ sung chưa hợp lệ.');}}
    const key=row.attribute_key as SpecKey,discrete=key==='ip'||key==='poles';let options:string[]|undefined;
    if(discrete){
      if(!['eq','in'].includes(row.operator)||row.unit!==''||!Array.isArray(row.options)||!row.options.length||row.options.length>50)fail(configCode,'Cấu hình IP/số cực cần lựa chọn rời rạc rõ ràng.');
      options=row.options.map(value=>{const option=text(value,32),parsed=parseCanonicalSpec({label:key==='poles'?'Số cực':'IP',value:option});if(parsed.status!=='candidate'||parsed.key!==key||parsed.text!==option)fail(configCode,'Giá trị lựa chọn chưa có định dạng kỹ thuật rõ ràng.');return option;});
      if(new Set(options).size!==options.length)fail(configCode,'Không lặp lựa chọn trong cùng câu hỏi.');
    }else if(!unitMatchesSpec(key,row.unit)||row.options!==undefined||!['eq','min','max','range'].includes(row.operator))fail(configCode,'Đơn vị phải cùng đại lượng; câu hỏi số không dùng danh sách enum.');
    let qualifiers:SelectionQuestion['qualifiers'];
    if(row.qualifiers!==undefined){const q=object(row.qualifiers,configCode,['voltage_v','current_type']);if(!finite(q.voltage_v)||q.voltage_v<=0||q.voltage_v>1e6||typeof q.current_type!=='string'||!['AC','DC'].includes(q.current_type))fail(configCode,'Cần điện áp và loại dòng điện rõ ràng.');qualifiers={voltage_v:q.voltage_v,current_type:q.current_type as 'AC'|'DC'};}
    if(['icu','ics','icn'].includes(key)&&!qualifiers)fail(configCode,'Khả năng cắt cần điện áp thử nghiệm và AC/DC; không được tự suy đoán.');
    return{key:row.key,attribute_key:key,label:text(row.label,160),help:text(row.help??'',1000,true),operator:row.operator as SelectionQuestion['operator'],unit:row.unit,required:row.required,severity:row.severity as SelectionQuestion['severity'],...(options?{options}:{}),...(qualifiers?{qualifiers}:{})};
  });
  if(new Set(questions.map(question=>question.key)).size!==questions.length||new Set(questions.map(question=>question.attribute_key)).size!==questions.length)fail(configCode,'Mỗi câu hỏi và đại lượng chỉ được cấu hình một lần trong một hồ sơ.');
  if(raw.mode==='basic'&&questions.length||raw.mode==='guided'&&!questions.some(question=>question.required&&question.severity==='hard'))fail(configCode,'Chế độ cơ bản không có quy tắc hướng dẫn; chế độ hướng dẫn cần ít nhất một điều kiện bắt buộc.');
  const flow=normalizeSelectionFlow(raw.use_cases,raw.questions,questions,attributes??[]);
  if(raw.mode==='basic'&&flow.use_cases?.length)fail(configCode,'Mục đích sử dụng cần chế độ hướng dẫn đã duyệt.');
  const result:SelectionProfile={schema_version:1,mode:raw.mode as SelectionProfile['mode'],title:text(raw.title,200),description:text(raw.description??'',4000,true),...flow,...(attributes?{attributes}:{})};
  if(Buffer.byteLength(JSON.stringify(result))>65536)fail(configCode,'Cấu hình vượt 64 KiB; cần chia nhỏ nội dung.');return result;
}
export function selectionCriteria(profile:SelectionProfile,input:unknown,categoryId?:string):{criteria:SelectionCriterion[];required_keys:SpecKey[];question_keys:Record<string,string>}{
  const raw=object(input,answerCode,['answers','use_case_key']);if(!Array.isArray(raw.answers)||raw.answers.length>20)fail(answerCode,'Cần danh sách tối đa 20 câu trả lời.');
  if(raw.use_case_key!==undefined&&(typeof raw.use_case_key!=='string'||!profile.use_cases?.some(row=>row.key===raw.use_case_key)))fail(answerCode,'Mục đích không thuộc cấu hình đang công bố.');
  const compiledKey=(question:SelectionQuestion):SpecKey=>{if(!profile.attributes?.some(attribute=>attribute.key===question.attribute_key))return question.attribute_key;if(!categoryId)fail(answerCode,'Thiếu danh mục xác định phạm vi thuộc tính.');return selectionAttributeKey(categoryId,question.attribute_key);};
  const seen=new Set<string>(),criteria:SelectionCriterion[]=[];
  for(const input of raw.answers){
    const answer=object(input,answerCode,['question_key','value','unit']);if(typeof answer.question_key!=='string'||seen.has(answer.question_key))fail(answerCode,'Câu hỏi không tồn tại hoặc bị lặp.');seen.add(answer.question_key);
    const question=profile.questions.find(question=>question.key===answer.question_key);if(!question)fail(answerCode,'Câu trả lời không thuộc cấu hình đang công bố.');
    const unit=answer.unit??question.unit;if(typeof unit!=='string')fail(answerCode,'Đơn vị câu trả lời không hợp lệ.');let value:SelectionCriterion['value'];
    const custom=profile.attributes?.find(attribute=>attribute.key===question.attribute_key);
    if(custom){try{value=customAnswer(custom,question,answer.value,unit);}catch(cause){fail(answerCode,cause instanceof Error?cause.message:'Câu trả lời thuộc tính bổ sung chưa hợp lệ.');}}
    else if(question.options){if(unit!=='')fail(answerCode,'Lựa chọn không dùng đơn vị.');if(question.operator==='in'){if(!Array.isArray(answer.value)||!answer.value.length||answer.value.length>50||new Set(answer.value).size!==answer.value.length||answer.value.some(value=>typeof value!=='string'||!question.options!.includes(value)))fail(answerCode,'Chọn các giá trị đã cấu hình, không trùng.');value=[...answer.value];}else{if(typeof answer.value!=='string'||!question.options.includes(answer.value))fail(answerCode,'Chọn đúng một giá trị được cấu hình.');value=answer.value;}}
    else{
      if(!unitMatchesSpec(question.attribute_key,unit))fail(answerCode,'Đơn vị không cùng đại lượng với câu hỏi.');
      const number=(value:unknown)=>{if(!finite(value))fail(answerCode,'Giá trị phải là số không âm, hữu hạn trong giới hạn cho phép.');try{canonicalSpecNumber(question.attribute_key,value,unit);}catch{fail(answerCode,'Giá trị không thể đổi đơn vị một cách chính xác.');}return value;};
      if(question.operator==='range'){const range=object(answer.value,answerCode,['min','max']),min=number(range.min),max=number(range.max);if(min>max)fail(answerCode,'Giới hạn dưới không được lớn hơn giới hạn trên.');value={min,max};}else value=number(answer.value);
    }
    criteria.push({key:compiledKey(question),operator:question.operator,value,unit,required:question.required,severity:question.severity,...(custom?{attribute:custom}:{}),...(question.qualifiers?{qualifiers:question.qualifiers}:{})});
  }
  const active=activeSelectionQuestions(profile.questions,criteria.map(rule=>({question_key:profile.questions.find(question=>compiledKey(question)===rule.key)!.key,value:rule.value})),raw.use_case_key as string|undefined);
  if([...seen].some(key=>!active.some(question=>question.key===key)))fail(answerCode,'Câu trả lời thuộc câu hỏi đang ẩn. Chọn lại mục đích và các câu trả lời điều kiện.');
  const purposeMissing=Boolean(profile.use_cases?.length&&raw.use_case_key===undefined);
  return{criteria,required_keys:[...active.filter(question=>question.required).map(compiledKey),...(purposeMissing?['x_selection_use_case' as SpecKey]:[])],question_keys:{...Object.fromEntries(active.map(question=>[compiledKey(question),question.key])),...(purposeMissing?{x_selection_use_case:'use_case'}:{})}};
}
