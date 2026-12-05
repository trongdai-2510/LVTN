import {normalizeSpecLabel,parseCanonicalSpec} from '../technical-specs/canonicalSpecs';

export type AttributeType='number'|'range'|'enum'|'text'|'boolean';
export type SourceKind='variant_attribute'|'variant_spec'|'product_spec';
const unitGroups={
  scalar:{base:'1',units:{'1':{factor:1,offset:0},'%':{factor:0.01,offset:0}}},
  length:{base:'m',units:{m:{factor:1,offset:0},cm:{factor:0.01,offset:0},mm:{factor:0.001,offset:0}}},
  area:{base:'m²',units:{'m²':{factor:1,offset:0},'cm²':{factor:0.0001,offset:0},'mm²':{factor:0.000001,offset:0}}},
  volume:{base:'m³',units:{'m³':{factor:1,offset:0},L:{factor:0.001,offset:0},mL:{factor:0.000001,offset:0}}},
  mass:{base:'kg',units:{kg:{factor:1,offset:0},g:{factor:0.001,offset:0},mg:{factor:0.000001,offset:0}}},
  duration:{base:'s',units:{s:{factor:1,offset:0},ms:{factor:0.001,offset:0},min:{factor:60,offset:0},h:{factor:3600,offset:0}}},
  temperature:{base:'K',units:{K:{factor:1,offset:0},'°C':{factor:1,offset:273.15}}}
}as const;
export type AttributeDimension=keyof typeof unitGroups;
export interface SelectionAttribute{key:string;label:string;type:AttributeType;aliases:Array<{label:string;source_kind:SourceKind}>;dimension?:AttributeDimension;allowed_units?:string[];range_semantics?:'within'|'covers';values?:string[];multiple?:boolean;separator?:';'|'|';true_values?:string[];false_values?:string[];}
export class AttributeError extends Error{readonly code='SELECTION_ATTRIBUTE_INVALID';}
const invalid=(message:string):never=>{throw new AttributeError(message);};
function object(input:unknown,keys:string[]):Record<string,unknown>{if(!input||typeof input!=='object'||Array.isArray(input)||Object.keys(input).some(key=>!keys.includes(key)))return invalid('Thuộc tính có trường không được hỗ trợ.');return input as Record<string,unknown>;}
function text(input:unknown,max:number){if(typeof input!=='string'||!input.trim()||input.length>max||/[\u0000-\u001f]/.test(input))return invalid('Nhãn hoặc giá trị thuộc tính chưa hợp lệ.');return input.trim();}
function values(input:unknown,max=50){if(!Array.isArray(input)||!input.length||input.length>max)return invalid('Khai báo từ 1 đến 50 giá trị rõ ràng.');const rows=input.map(value=>text(value,160));if(new Set(rows).size!==rows.length)return invalid('Không lặp giá trị trong một thuộc tính.');return rows;}
function privateLabel(label:string){const value=normalizeSpecLabel(label);return /(?:^| )sku(?: |$)/.test(value)||['ma noi bo','ma hang noi bo','internal code','internal item code'].includes(value);}
export function attributeUnits(dimension:AttributeDimension){if(!Object.prototype.hasOwnProperty.call(unitGroups,dimension))return invalid('Chiều vật lý chưa được hỗ trợ.');const group=unitGroups[dimension];return{base:group.base,units:Object.keys(group.units)};}
export function selectionAttributeDimensions(){const labels:Record<AttributeDimension,string>={scalar:'Không chiều / tỷ lệ',length:'Chiều dài',area:'Diện tích',volume:'Thể tích',mass:'Khối lượng',duration:'Thời gian',temperature:'Nhiệt độ'};return(Object.keys(unitGroups)as AttributeDimension[]).map(key=>({key,label:labels[key],...attributeUnits(key)}));}
export function normalizeSelectionAttributes(input:unknown):SelectionAttribute[]{
  if(!Array.isArray(input)||input.length>30)return invalid('Cấu hình tối đa 30 thuộc tính bổ sung.');
  const aliases=new Set<string>();
  const result=input.map(item=>{
    const row=object(item,['key','label','type','aliases','dimension','allowed_units','range_semantics','values','multiple','separator','true_values','false_values']);
    if(typeof row.key!=='string'||!/^x_[a-z0-9_]{1,45}$/.test(row.key)||typeof row.type!=='string'||!['number','range','enum','text','boolean'].includes(row.type))return invalid('Mã ổn định phải bắt đầu bằng x_; chọn đúng loại giá trị.');
    if(!Array.isArray(row.aliases)||!row.aliases.length||row.aliases.length>20)return invalid('Khai báo 1–20 nhãn nguồn có phạm vi.');
    const mapped=row.aliases.map(input=>{const alias=object(input,['label','source_kind']),label=text(alias.label,128);if(privateLabel(label))return invalid('Không dùng mã nội bộ làm tiêu chí công khai.');if(typeof alias.source_kind!=='string'||!['variant_attribute','variant_spec','product_spec'].includes(alias.source_kind))return invalid('Nhãn nguồn cần chỉ rõ loại bảng nguồn.');const key=alias.source_kind+':'+normalizeSpecLabel(label);if(!normalizeSpecLabel(label)||aliases.has(key))return invalid('Một nhãn nguồn trong cùng phạm vi chỉ mang một ý nghĩa.');aliases.add(key);if(parseCanonicalSpec({label,value:'1'}).key!==null)return invalid('Nhãn chuẩn đã có ý nghĩa; không ánh xạ sang thuộc tính bổ sung.');return{label,source_kind:alias.source_kind as SourceKind};});
    const definition:SelectionAttribute={key:row.key,label:text(row.label,160),type:row.type as AttributeType,aliases:mapped};
    if(row.range_semantics!==undefined){if(row.type!=='range'||typeof row.range_semantics!=='string'||!['within','covers'].includes(row.range_semantics))return invalid('Ý nghĩa khoảng cần là nằm trong giới hạn hoặc bao phủ nhu cầu.');definition.range_semantics=row.range_semantics as 'within'|'covers';}
    if(['number','range'].includes(row.type)){
      if(typeof row.dimension!=='string'||!Object.prototype.hasOwnProperty.call(unitGroups,row.dimension))return invalid('Chọn chiều vật lý có phép đổi đơn vị đã được lập trình.');const dimension=row.dimension as AttributeDimension,units=values(row.allowed_units,10);if(units.some(unit=>!attributeUnits(dimension).units.includes(unit)))return invalid('Đơn vị không cùng chiều vật lý đã chọn.');definition.dimension=dimension;definition.allowed_units=units;
      if(['values','multiple','separator','true_values','false_values'].some(key=>row[key]!==undefined))return invalid('Thuộc tính số không dùng cấu hình lựa chọn.');
    }else{
      if(row.dimension!==undefined||row.allowed_units!==undefined)return invalid('Thuộc tính rời rạc không có phép đổi đơn vị.');
      if(row.type==='enum'){definition.values=values(row.values);if(row.multiple!==undefined&&typeof row.multiple!=='boolean')return invalid('Chế độ nhiều giá trị phải là boolean.');definition.multiple=row.multiple??false;if(definition.multiple){if(row.separator!==';'&&row.separator!=='|')return invalid('Chọn dấu tách nguồn rõ ràng: ; hoặc |.');definition.separator=row.separator;}else if(row.separator!==undefined)return invalid('Giá trị đơn không dùng dấu tách.');if(row.true_values!==undefined||row.false_values!==undefined)return invalid('Enum không dùng nhãn đúng/sai.');}
      else if(row.type==='boolean'){definition.true_values=values(row.true_values,20);definition.false_values=values(row.false_values,20);if(new Set([...definition.true_values,...definition.false_values].map(value=>normalizeSpecLabel(value))).size!==definition.true_values.length+definition.false_values.length)return invalid('Nhãn đúng và sai phải khác nhau rõ ràng.');if(['values','multiple','separator'].some(key=>row[key]!==undefined))return invalid('Boolean không dùng danh sách enum.');}
      else if(['values','multiple','separator','true_values','false_values'].some(key=>row[key]!==undefined))return invalid('Văn bản chỉ đối chiếu giá trị nguyên văn.');
    }
    return definition;
  });
  if(new Set(result.map(item=>item.key)).size!==result.length)return invalid('Mã thuộc tính phải duy nhất trong hồ sơ.');
  return result;
}
export function selectionAttributeNumber(definition:SelectionAttribute,value:number,unit:string){
  if(!definition.dimension||!definition.allowed_units?.includes(unit)||typeof value!=='number'||!Number.isFinite(value)||Math.abs(value)>1e15||!['scalar','temperature'].includes(definition.dimension)&&value<0)return invalid('Giá trị hoặc đơn vị không hợp lệ.');
  const group=unitGroups[definition.dimension],conversion=(group.units as Record<string,{factor:number;offset:number}>)[unit];if(!conversion)return invalid('Đơn vị chưa được hỗ trợ.');const converted=Number((value*conversion.factor+conversion.offset).toPrecision(15));
  if(!Number.isFinite(converted)||Math.abs(converted)>1e15||value!==0&&conversion.offset===0&&converted===0||definition.dimension==='temperature'&&converted<0)return invalid('Giá trị ngoài miền hoặc mất độ chính xác.');return{value:converted,unit:group.base};
}
export interface TypedAttributeValue{kind:AttributeType;value:string|string[]|boolean|{min:number;max:number;unit:string;relation:'eq'|'range'};}
export function parseSelectionAttributeValue(definition:SelectionAttribute,input:unknown):TypedAttributeValue{
  const raw=text(input,4000);
  if(definition.type==='text')return{kind:'text',value:raw};
  if(definition.type==='boolean'){const key=normalizeSpecLabel(raw),truth=definition.true_values?.some(value=>normalizeSpecLabel(value)===key),falsehood=definition.false_values?.some(value=>normalizeSpecLabel(value)===key);if(Boolean(truth)===Boolean(falsehood))return invalid('Giá trị đúng/sai không thuộc các nhãn được cấu hình.');return{kind:'boolean',value:Boolean(truth)};}
  if(definition.type==='enum'){
    const selected=definition.multiple?raw.split(definition.separator! ).map(value=>value.trim()):[raw];if(selected.length>50||new Set(selected).size!==selected.length||selected.some(value=>!definition.values?.includes(value)))return invalid('Nguồn có giá trị enum lạ, lặp hoặc không đúng dấu tách.');return{kind:'enum',value:definition.multiple?[...selected].sort():selected[0]};
  }
  const match=raw.match(/^([+-]?\d+(?:[.,]\d+)?)(?:\s*[-–—]\s*([+-]?\d+(?:[.,]\d+)?))?\s*(\S+)?$/);if(!match||definition.type==='number'&&match[2])return invalid('Nguồn số cần giá trị và đơn vị rõ ràng; khoảng số dùng dấu -, – hoặc —.');
  const parse=(value:string)=>{if(/^[+-]?[1-9]\d*[.,]\d{3}$/.test(value)||value.replace(/[^\d]/g,'').replace(/^0+/,'').length>15)return invalid('Số nguồn mơ hồ về dấu phân cách hoặc độ chính xác.');return Number(value.replace(',','.'));};
  const unit=match[3]??(definition.dimension==='scalar'?'1':'');const low=selectionAttributeNumber(definition,parse(match[1]),unit),high=selectionAttributeNumber(definition,parse(match[2]??match[1]),unit);if(low.value>high.value)return invalid('Khoảng nguồn đảo ngược.');return{kind:definition.type,value:{min:low.value,max:high.value,unit:low.unit,relation:match[2]?'range':'eq'}};
}
