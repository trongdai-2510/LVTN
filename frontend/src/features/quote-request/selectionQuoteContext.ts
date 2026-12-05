export interface SelectionQuoteContext{title:string;version:number;requirements:Array<{label:string;value:string}>;}
export function selectionRequirementValue(question:{operator:string;unit:string;qualifiers?:{voltage_v:number;current_type:string}},answer?:{value:number|string|boolean|string[]|{min:number;max:number};unit?:string}){
  const context=question.qualifiers?` · tại ${question.qualifiers.voltage_v} V ${question.qualifiers.current_type}`:'';
  if(!answer)return'Chưa xác định — cần tư vấn thêm'+context;
  const value=Array.isArray(answer.value)?answer.value.join('; '):typeof answer.value==='boolean'?answer.value?'Có':'Không':typeof answer.value==='object'?`${answer.value.min}–${answer.value.max}`:String(answer.value),unit=answer.unit??question.unit;
  return(question.operator==='min'?'Tối thiểu ':question.operator==='max'?'Tối đa ':question.operator==='in'?'Một trong: ':question.operator==='containsEnum'?'Có đủ: ':'')+value+(unit&&unit!=='1'?` ${unit}`:'')+context;
}
interface ScopedItem{key:string;product_name?:string;variant_name?:string;selection_context?:SelectionQuoteContext|null;confirmed:boolean;}
function object(value:unknown,keys:string[]):value is Record<string,unknown>{return Boolean(value&&typeof value==='object'&&!Array.isArray(value)&&Object.keys(value).every(key=>keys.includes(key)));}
export function parseSelectionQuoteContext(value:unknown):SelectionQuoteContext|undefined{
  if(!object(value,['title','version','requirements'])||typeof value.title!=='string'||!value.title.trim()||value.title.length>200||typeof value.version!=='number'||!Number.isSafeInteger(value.version)||value.version<0||!Array.isArray(value.requirements)||value.requirements.length>20)return;
  const requirements:Array<{label:string;value:string}>=[];
  for(const row of value.requirements){if(!object(row,['label','value'])||typeof row.label!=='string'||!row.label.trim()||row.label.length>160||typeof row.value!=='string'||!row.value.trim()||row.value.length>500)return;requirements.push({label:row.label,value:row.value});}
  return{title:value.title,version:value.version,requirements};
}
/** Existing quote fields carry customer-authored requirements. No client
 * verdict is transmitted as a technical certification. Item notes retain
 * their scope even if the quote items are reordered by an admin later. */
export function buildSelectionQuoteFields(items:ScopedItem[]){
  const requirements:Array<{label:string;value:string}>=[],contextLines:string[]=[],notes:Record<string,string>={};
  items.forEach((item,index)=>{
    if(!item.selection_context)return;
    const context=parseSelectionQuoteContext(item.selection_context);if(!context)throw new Error('Nhu cầu đã chọn không hợp lệ. Hãy sửa hoặc bỏ trước khi gửi.');
    if(!item.confirmed)throw new Error('Vui lòng xác nhận hoặc bỏ nhu cầu đã chọn của từng mặt hàng trước khi gửi.');
    const name=[item.product_name,item.variant_name].filter(Boolean).join(' / '),prefix=`Mặt hàng ${index+1}`;
    contextLines.push(`${prefix}: ${name}\n${context.title} · phiên bản ${context.version}`);
    for(const row of context.requirements){const label=`${prefix} · ${row.label}`;if(label.length>80)throw new Error('Rút gọn tên tiêu chí để tổng nhãn không quá 80 ký tự.');requirements.push({label,value:row.value});}
    const note=`Nhu cầu do khách xác nhận — ${context.title} (phiên bản ${context.version})\n${context.requirements.map(row=>`${row.label}: ${row.value}`).join('\n')}\nCần xác nhận lại điều kiện công trình; không phải chứng nhận phù hợp kỹ thuật.`;
    if(note.length>2000)throw new Error('Nhu cầu của một mặt hàng vượt 2.000 ký tự. Hãy rút gọn hoặc bỏ bớt tiêu chí.');notes[item.key]=note;
  });
  if(requirements.length>20)throw new Error('Một yêu cầu báo giá chứa tối đa 20 tiêu chí. Hãy bỏ bớt hoặc tách yêu cầu.');
  const project_context=contextLines.length?`Nhu cầu đã xem và xác nhận theo từng mặt hàng:\n${contextLines.join('\n\n')}\nĐiều kiện chưa nêu cần trao đổi với kỹ thuật.`:undefined;
  if(project_context&&project_context.length>5000)throw new Error('Nội dung nhu cầu vượt 5.000 ký tự. Hãy tách yêu cầu.');
  return{project_requirements:requirements.length?requirements:undefined,project_context,notes};
}
