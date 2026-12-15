const object=(value:unknown):Record<string,unknown>=>value&&typeof value==='object'&&!Array.isArray(value)?value as Record<string,unknown>:{};
const code=(value:string)=>value.normalize('NFKC').toUpperCase().replace(/[^A-Z0-9]/g,'');

/** Automatic linking needs a complete model match; SCU must never match SCUE2. */
export function mediaLinkMatchesModel(preview:unknown) {
  const before=object(object(preview).before),file=object(before.file),item=object(before.item);
  const target=before.variant==null?object(before.group):object(before.variant);
  if(typeof target.model_code!=='string'||!code(target.model_code))return false;
  const analysis=object(item.local_analysis);
  const observed=Array.isArray(analysis.observed_codes)?analysis.observed_codes.filter((value):value is string=>typeof value==='string'):[];
  const names=[file.original_filename,item.source_path].filter((value):value is string=>typeof value==='string');
  const codes=[...observed,...names.flatMap(name=>name.replace(/\.[a-z0-9]+$/i,'').split(/[\\/\s_.]+/))].map(code);
  if(codes.includes(code(target.model_code)))return true;
  const source=object(before.verified_model_source);
  return source.kind==='applied_import'&&source.variant_id===target.id&&typeof source.raw_data_id==='string'&&typeof source.model_code==='string'&&codes.includes(code(source.model_code));
}
