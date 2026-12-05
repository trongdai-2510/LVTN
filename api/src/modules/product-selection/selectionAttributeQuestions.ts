import {AttributeError,selectionAttributeNumber,type SelectionAttribute} from './selectionAttributes';
export type SelectionOperator='eq'|'min'|'max'|'range'|'in'|'containsEnum';
type Value=number|string|boolean|string[]|{min:number;max:number};
const bad=(message:string):never=>{throw new AttributeError(message);};
export function customQuestion(definition:SelectionAttribute,row:Record<string,unknown>):{operator:SelectionOperator;unit:string;options?:string[]}{
  const numeric=definition.type==='number'||definition.type==='range',allowed=numeric?['eq','min','max','range']:definition.type==='enum'?definition.multiple?['containsEnum']:['eq','in']:['eq'];
  if(definition.range_semantics==='covers'&&row.operator!=='range')return bad('Khoảng bao phủ nhu cầu cần nhập hai giới hạn; chọn điều kiện Khoảng.');
  if(typeof row.operator!=='string'||!allowed.includes(row.operator)||typeof row.unit!=='string'||row.qualifiers!==undefined)return bad('Điều kiện, đơn vị hoặc ngữ cảnh không phù hợp loại thuộc tính.');
  if(numeric){if(!definition.allowed_units?.includes(row.unit)||row.options!==undefined)return bad('Chọn đơn vị cùng đại lượng; câu hỏi số không dùng enum.');return{operator:row.operator as SelectionOperator,unit:row.unit};}
  if(row.unit!=='')return bad('Câu hỏi rời rạc không dùng đơn vị.');
  if(definition.type==='enum'){const options=row.options??definition.values;if(!Array.isArray(options)||!options.length||options.length>50||options.some(value=>typeof value!=='string'||!definition.values?.includes(value))||new Set(options).size!==options.length)return bad('Lựa chọn phải thuộc enum đã được cấu hình, không trùng.');return{operator:row.operator as SelectionOperator,unit:'',options:[...options]};}
  if(row.options!==undefined)return bad('Boolean/văn bản không dùng danh sách enum.');return{operator:'eq',unit:''};
}
export function customAnswer(definition:SelectionAttribute,question:{operator:SelectionOperator;unit:string;options?:string[]},value:unknown,unit:string):Value{
  if(definition.type==='boolean'){if(unit!==''||typeof value!=='boolean')return bad('Chọn Có hoặc Không; không ép chuỗi thành boolean.');return value;}
  if(definition.type==='text'){if(unit!==''||typeof value!=='string'||!value.trim()||value.length>200||/[\u0000-\u001f]/.test(value))return bad('Nhập văn bản nguyên nghĩa, tối đa 200 ký tự.');return value.trim();}
  if(definition.type==='enum'){
    if(unit!=='')return bad('Enum không dùng đơn vị.');
    if(question.operator==='eq'){if(typeof value!=='string'||!question.options?.includes(value))return bad('Chọn một giá trị đã cấu hình.');return value;}
    if(!Array.isArray(value)||!value.length||value.length>50||value.some(item=>typeof item!=='string'||!question.options?.includes(item))||new Set(value).size!==value.length)return bad('Chọn các giá trị đã cấu hình, không trùng.');return [...value];
  }
  const number=(value:unknown)=>{if(typeof value!=='number')return bad('Câu trả lời phải là số hữu hạn.');selectionAttributeNumber(definition,value,unit);return value;};
  if(question.operator==='range'){if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).some(key=>!['min','max'].includes(key)))return bad('Khoảng trả lời cần hai giới hạn rõ ràng.');const row=value as Record<string,unknown>,min=number(row.min),max=number(row.max);if(min>max)return bad('Giới hạn dưới không được lớn hơn giới hạn trên.');return{min,max};}
  return number(value);
}
