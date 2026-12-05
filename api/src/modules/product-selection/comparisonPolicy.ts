import {canonicalSpecCatalog,normalizeSpecLabel,type SpecQuantity} from '../technical-specs/canonicalSpecs';
import {factFingerprint,type TechnicalFact} from '../technical-specs/technicalFacts';

export type ComparisonEvidence=Pick<TechnicalFact,'parsed'|'status'|'public_eligible'>&{source:{id:string;kind:string;variant_id:string|null;group_id:string;label:string;value:string}};
export interface ComparisonColumn {group_id:string;variant_id:string|null;facts:readonly ComparisonEvidence[]}
interface SourceValue {id:string;kind:string;label:string;value:string;status:string}
interface Cell {text:string;conflict:boolean;sources:SourceValue[]}
export interface ComparisonRow {key:string;label:string;section:string;cells:Cell[];different:boolean}
const catalog=new Map(canonicalSpecCatalog().map(item=>[item.key,item]));
const optical=new Set(['cct','luminous_flux']);
function quantity(value:SpecQuantity):string {
  let number:string;
  if(value.relation==='range')number=`${value.min}–${value.max}`;
  else if(['gte','gt'].includes(value.relation))number=`${value.relation==='gte'?'≥':'>'} ${value.min}`;
  else if(['lte','lt'].includes(value.relation))number=`${value.relation==='lte'?'≤':'<'} ${value.max}`;
  else number=String(value.min);
  return value.unit==='1'?number:`${number}${value.unit?' '+value.unit:''}`;
}
/** Union of managed evidence. Blank cells remain blank; this is not a selection verdict. */
export function comparisonRows(columns:readonly ComparisonColumn[]):ComparisonRow[] {
  if(columns.length>3||columns.some(column=>column.facts.length>500))throw new Error('COMPARISON_LIMIT');
  const rows=new Map<string,{row:ComparisonRow;values:Array<Map<string,string>>}>();
  columns.forEach((column,index)=>{
    for(const fact of column.facts){
      const source=fact.source,parsed=fact.parsed;
      if(!fact.public_eligible||source.group_id!==column.group_id||source.variant_id!==null&&source.variant_id!==column.variant_id)throw new Error('COMPARISON_SOURCE_SCOPE');
      if(fact.status==='rejected'||!source.label.trim()||!source.value.trim())continue;
      const recognized=parsed.key!==null&&parsed.status==='candidate';
      const key=recognized?`meaning:${parsed.key}:${factFingerprint(parsed.qualifiers)}`:`raw:${normalizeSpecLabel(source.label)}:${parsed.quantity?.unit??''}`;
      const definition=parsed.key?catalog.get(parsed.key):null;
      const context=parsed.qualifiers.voltage_v!==undefined?` (${parsed.qualifiers.voltage_v} V${parsed.qualifiers.current_type?' '+parsed.qualifiers.current_type:''})`:'';
      const label=recognized?(definition?.label??parsed.display_label??source.label.trim())+context:source.label.trim();
      let entry=rows.get(key);
      if(!entry){entry={row:{key,label,section:recognized&&definition?optical.has(parsed.key!)?'Quang học':'Điện và cấu hình':'Thông số bổ sung',cells:columns.map(()=>({text:'',conflict:false,sources:[]})),different:false},values:columns.map(()=>new Map())};rows.set(key,entry);}
      const cell=entry.row.cells[index];
      const verified=fact.status==='verified';
      const typed=parsed.typed_value;
      const text=verified&&parsed.quantity?quantity(parsed.quantity):verified&&typeof typed==='boolean'?typed?'Có':'Không':verified&&Array.isArray(typed)?typed.join('; '):verified&&parsed.text?parsed.text:source.value.trim();
      const identity=recognized?factFingerprint({quantity:parsed.quantity,text:parsed.text,typed_value:typed}):factFingerprint({raw:source.value.trim()});
      if(!entry.values[index].has(identity)||verified)entry.values[index].set(identity,text);
      if(!cell.sources.some(item=>item.id===source.id&&item.kind===source.kind))cell.sources.push({id:source.id,kind:source.kind,label:source.label,value:source.value,status:fact.status});
      cell.conflict ||= fact.status==='conflict';
    }
  });
  const output=[...rows.values()].map(({row,values})=>{
    row.cells.forEach((cell,index)=>{cell.text=[...values[index].values()].join(' / ');cell.conflict ||= values[index].size>1;});
    row.different=row.cells.some(cell=>cell.text==='')||new Set(values.map(value=>[...value.keys()].sort().join('|'))).size>1;
    return row;
  });
  return ['Điện và cấu hình','Quang học','Thông số bổ sung'].flatMap(section=>output.filter(row=>row.section===section));
}
