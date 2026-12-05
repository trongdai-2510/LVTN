export type ComparisonReference={scope:'variant'|'group';id:string};
export const COMPARISON_STORAGE_KEY='song-thanh:compare-items';
export function comparisonKey(item:ComparisonReference){return `${item.scope}:${item.id}`;}
function reference(value:unknown):ComparisonReference|null{
  if(!value||typeof value!=='object'||Array.isArray(value))return null;
  const row=value as Record<string,unknown>;
  if(Object.keys(row).some(key=>!['scope','id'].includes(key))||!['variant','group'].includes(String(row.scope))||typeof row.id!=='string'||!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(row.id))return null;
  return{scope:row.scope as ComparisonReference['scope'],id:row.id.toLowerCase()};
}
export function parseComparisonState(raw:string|null):{items:ComparisonReference[];rejected:number}{
  if(!raw)return{items:[],rejected:0};
  try{
    const data:unknown=JSON.parse(raw);if(!Array.isArray(data)||data.length>100)return{items:[],rejected:1};
    const items:ComparisonReference[]=[];let rejected=0;
    for(const candidate of data){const item=reference(candidate);if(!item||items.length>=3||items.some(previous=>comparisonKey(previous)===comparisonKey(item))){rejected++;continue;}items.push(item);}
    return{items,rejected};
  }catch{return{items:[],rejected:1};}
}
export function changeComparisonReference(previous:readonly ComparisonReference[],candidate:ComparisonReference,replaceKey?:string):{items:ComparisonReference[];added:boolean;reason?:'duplicate'|'limit'|'target_changed'|'invalid'}{
  const item=reference(candidate);if(!item)return{items:[...previous],added:false,reason:'invalid'};
  const duplicate=previous.findIndex(value=>comparisonKey(value)===comparisonKey(item));
  if(duplicate>=0)return{items:[...previous],added:false,reason:'duplicate'};
  if(replaceKey){const position=previous.findIndex(value=>comparisonKey(value)===replaceKey);if(position<0)return{items:[...previous],added:false,reason:'target_changed'};return{items:previous.map((value,i)=>i===position?item:value),added:true};}
  if(previous.length>=3)return{items:[...previous],added:false,reason:'limit'};
  return{items:[...previous,item],added:true};
}
