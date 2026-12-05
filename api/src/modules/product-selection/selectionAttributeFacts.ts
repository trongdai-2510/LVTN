import {normalizeSpecLabel,parseCanonicalSpec,type ParsedSpec,type SpecAliasRule,type SpecScope} from '../technical-specs/canonicalSpecs';
import {parseSelectionAttributeValue} from './selectionAttributes';

/** A dictionary interprets existing sources. It never supplies approval. */
export function interpretSelectionSource(raw:{label:string;value:string},scope:SpecScope,rules:readonly SpecAliasRule[]):ParsedSpec{
  const core=parseCanonicalSpec(raw,scope,rules.filter(rule=>!rule.selection_attribute));
  const selected=rules.filter(rule=>rule.selection_attribute&&rule.status==='approved'&&normalizeSpecLabel(rule.alias)===normalizeSpecLabel(raw.label)&&Object.entries(rule.scope).every(([key,value])=>value===undefined||scope[key as keyof SpecScope]===value));
  if(!selected.length||core.key!==null)return core;
  const result:ParsedSpec={...core,reasons:[]};
  if(selected.length>600||new Set(selected.map(rule=>JSON.stringify({key:rule.key,definition:rule.selection_attribute}))).size!==1)return{...result,status:'ambiguous',reasons:['CONFLICTING_CUSTOM_ATTRIBUTE_ALIASES']};
  const rule=selected[0],definition=rule.selection_attribute!;result.key=rule.key;result.rule_id=rule.id;result.rule_version=rule.version;result.rule_epoch=String(rule.activation_epoch??0);result.display_label=definition.label;
  try{
    const labelUnit=raw.label.match(/\(([^()]+)\)\s*$/)?.[1].trim();
    const sourceValue=labelUnit&&definition.allowed_units?.includes(labelUnit)&&/^[+\-\d.,\s–—]+$/.test(raw.value)?`${raw.value} ${labelUnit}`:raw.value;
    const parsed=parseSelectionAttributeValue(definition,sourceValue);
    result.status='candidate';
    if(typeof parsed.value==='object'&&!Array.isArray(parsed.value))result.quantity={...parsed.value};
    else{result.typed_value=parsed.value;result.text=typeof parsed.value==='string'?parsed.value:JSON.stringify(parsed.value);}
    return result;
  }catch{return{...result,status:'invalid',reasons:['CUSTOM_ATTRIBUTE_VALUE_UNRESOLVED'],quantity:null,text:null};}
}
