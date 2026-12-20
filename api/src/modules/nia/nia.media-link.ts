const object=(value:unknown):Record<string,unknown>=>value&&typeof value==='object'&&!Array.isArray(value)?value as Record<string,unknown>:{};
const code=(value:string)=>value.normalize('NFKC').toUpperCase().replace(/[^A-Z0-9]/g,'');

const modelParts = (stem:string) => stem.split(/[\s_]+/).filter(part => /[a-z]/i.test(part) && /\d/.test(part));

export function hasCompetingMediaTarget(item:{original_filename:string;candidates?:unknown}, match:{groupId:string;variantId:string|null}) {
  const stem=item.original_filename.replace(/\.[a-z0-9]+$/i,'').replace(/^\d+[_ .-]+/,'');
  if(new Set(modelParts(stem).map(code)).size>1)return true;
  return Array.isArray(item.candidates) && item.candidates.some(candidate=>
    candidate?.groupId!==match.groupId || (candidate?.variantId??null)!==match.variantId);
}

export function mediaModelCodes(filename:unknown,item:Record<string,unknown>) {
  const observed=object(item.local_analysis).observed_codes;
  const codes=Array.isArray(observed)?observed.filter((value):value is string=>typeof value==='string'):[];
  for (const name of [filename,item.source_path]) {
    if(typeof name!=='string')continue;
    const parts=name.replace(/\.[a-z0-9]+$/i,'').split(/[\\/]/);
    const stem=parts.pop()!.replace(/^\d+[_ .-]+/,'');
    const models = modelParts(stem);
    // A suffix such as "_2" can be part of the model. Never infer the shorter prefix alone.
    codes.push(...parts, stem, ...(models.length > 1 ? models : []));
  }
  return [...new Set(codes.map(code).filter(Boolean))];
}

/** Automatic linking needs a complete model match; SCU must never match SCUE2. */
export function mediaLinkMatchesModel(preview:unknown) {
  const before=object(object(preview).before),file=object(before.file),item=object(before.item);
  const target=before.variant==null?object(before.group):object(before.variant);
  if(typeof target.model_code!=='string'||!code(target.model_code))return false;
  const codes=mediaModelCodes(file.original_filename,item);
  if(codes.includes(code(target.model_code)))return true;
  const source=object(before.verified_model_source);
  return source.kind==='applied_import'&&source.variant_id===target.id&&typeof source.raw_data_id==='string'&&typeof source.model_code==='string'&&codes.includes(code(source.model_code));
}
