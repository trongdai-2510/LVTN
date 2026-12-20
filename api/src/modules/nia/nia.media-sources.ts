import type {Knex} from 'knex';
import {hasCompetingMediaTarget,mediaModelCodes} from './nia.media-link';
import {mediaFileDigest} from '../mediaIntake/mediaFileDigest';

type Database=Knex|Knex.Transaction;
export type MediaSourceItem={id:string;original_filename:string;source_path?:string;candidates?:unknown;local_analysis?:unknown;file_id?:string};
export type MediaSourceVariant={id:string;product_group_id:string;model_code:string|null;variant_name:string;brand_name:string|null};
export type ImportedMediaModel={raw_data_id:string;import_batch_id:string;row_number:number;model_code:string;name:string;brand:string;source_file_name:string};
export const mediaCode=(value:unknown)=>String(value??'').normalize('NFKC').toUpperCase().replace(/[^A-Z0-9]/g,'');
export const fileModelCode=(name:string)=>mediaCode(name.replace(/\.[^.]+$/,'').replace(/^\d+[_ .-]+/,''));

/** Match a complete, explicitly written code; SCU never identifies SCUE2. */
export function titleContainsModel(title:string,model:string){
  const code=mediaCode(model);if(code.length<3)return false;
  return new RegExp(`(?:^|[^A-Z0-9])${[...code].join('[\\s/_.+\\-]*')}(?:$|[^A-Z0-9])`,'i').test(title.normalize('NFKC'));
}

export function importedModelForVariant(item:MediaSourceItem,variant:MediaSourceVariant,sources:ImportedMediaModel[]){
  return sources.find(source=>fileModelCode(item.original_filename)===mediaCode(source.model_code)&&omittedLetterAlias(variant.model_code,source.model_code)&&mediaCode(source.brand)!==''&&mediaCode(source.brand)===mediaCode(variant.brand_name)&&titleContainsModel(variant.variant_name,source.model_code));
}

function omittedLetterAlias(stored:string|null,source:string){
  const current=mediaCode(stored),full=mediaCode(source);
  if(current.length<3||current.replace(/\D/g,'')!==full.replace(/\D/g,''))return false;
  let index=0;for(const letter of full)if(current[index]===letter)index++;
  return index===current.length;
}

export async function readMediaSourceModels(db:Database,items:MediaSourceItem[],allowImports:boolean,lockImports=false){
  if(!items.length)return [];
  const variants=await db('product_variant as v').join('product_group as g','g.id','v.product_group_id').leftJoin('brand as b','b.id','g.brand_id')
    .where({'v.status':'active','g.status':'active'}).whereNull('v.deleted_at').whereNull('g.deleted_at')
    .select<MediaSourceVariant[]>('v.id','v.product_group_id','v.model_code','v.variant_name','b.name as brand_name');
  const groups=await db('product_group as g').where('g.status','active').whereNull('g.deleted_at').whereNotNull('g.model_code')
    .whereNotExists(db('product_variant as v').select(db.raw('1')).whereRaw('v.product_group_id=g.id').where('v.status','active').whereNull('v.deleted_at'))
    .select('g.id','g.name','g.model_code');
  const tokenLists=items.map(item=>mediaModelCodes(item.original_filename,item));
  const codes=[...new Set(tokenLists.flat())];
  const sourceQuery=db('raw_data as r').join('import_batch as b','b.id','r.import_batch_id').where('b.status','applied').whereNull('b.deleted_at')
    .whereRaw("regexp_replace(upper(coalesce(r.raw_content->'cells'->>(b.column_mapping->>'model_code_column'),r.raw_content->'cells'->>'Mã SP model',r.raw_content->'cells'->>'Mã SP',r.raw_content->>'model_code','')),'[^A-Z0-9]','','g') = any(?::text[])",[codes])
    .select('r.id','r.import_batch_id','r.row_number','r.raw_content','b.column_mapping','b.source_file_name').orderBy('b.created_at','desc').orderBy('r.row_number').orderBy('r.id');
  if(lockImports)sourceQuery.forShare('r','b');
  const rows=allowImports&&codes.length?await sourceQuery:[];
  const sources:ImportedMediaModel[]=rows.map(row=>{const cells=row.raw_content?.cells??{},mapping=row.column_mapping??{};return{
    raw_data_id:row.id,import_batch_id:row.import_batch_id,row_number:row.row_number,source_file_name:row.source_file_name,
    model_code:String(cells[mapping.model_code_column]??cells['Mã SP model']??cells['Mã SP']??row.raw_content?.model_code??''),
    name:String(cells[mapping.product_variant_column]??cells['Tên hiển thị']??''),brand:String(cells[mapping.brand_column]??cells['Thương hiệu']??'')};});
  const byCode = new Map<string,ImportedMediaModel[]>();
  for(const row of sources){
    const key=mediaCode(row.model_code);
    if(!byCode.has(key))byCode.set(key,[]);
    byCode.get(key)!.push(row);
  }
  const catalog=variants.map(variant=>({variant,code:mediaCode(variant.model_code),brand:mediaCode(variant.brand_name)}));
  return items.map((item,index)=>{
    const tokens=new Set(tokenLists[index]);
    const relevant=tokenLists[index].flatMap(token=>byCode.get(token)??[]);
    const matches:Array<{groupId:string;variantId:string|null;model_code:string|null;variant_name:string;source?:ImportedMediaModel}>=[];
    const conflicts:Array<{product_group_id:string;product_variant_id:string;current_model:string|null;title:string;source_model:string}>=[];
    for (const {variant,code,brand} of catalog) {
      const sources=brand?relevant.filter(row=>mediaCode(row.brand)===brand&&titleContainsModel(variant.variant_name,row.model_code)):[];
      const conflict=sources.find(row=>!omittedLetterAlias(variant.model_code,row.model_code));
      if(conflict){
        conflicts.push({product_group_id:variant.product_group_id,product_variant_id:variant.id,current_model:variant.model_code,title:variant.variant_name,source_model:conflict.model_code});
        continue;
      }
      const source=sources[0];
      if(tokens.has(code)||source)matches.push({groupId:variant.product_group_id,variantId:variant.id,model_code:variant.model_code,variant_name:variant.variant_name,...(source?{source}:{})});
    }
    for(const group of groups)if(tokens.has(mediaCode(group.model_code))){
      matches.push({groupId:group.id,variantId:null,model_code:group.model_code,variant_name:group.name});
    }
    const ambiguous=matches.length>1 || (matches.length===1 && hasCompetingMediaTarget(item,matches[0]));
    return {item,sources:relevant,conflicts,matches,ambiguous};
  });
}

/** An identical catalogue image is a source to inspect, not proof of one model: suppliers reuse photos. */
export async function readExistingMediaImages(db:Database,items:MediaSourceItem[]){
  const incoming=await db('file_metadata').whereIn('id',items.flatMap(item=>item.file_id?[item.file_id]:[])).whereNull('deleted_at').select('*');
  const files=await db('file_metadata').whereIn('file_size',[...new Set(incoming.map(file=>file.file_size))]).where('file_size','<=',25*1024*1024).where('mime_type','like','image/%').whereNull('deleted_at').select('*').limit(501);
  if(files.length>500)return{matches:new Map<string,Array<Record<string,unknown>>>(),complete:false,checked:0,unreadable:0};
  const hashes=new Map<string,string|null>();
  for(let offset=0;offset<files.length;offset+=8)for(const result of await Promise.all(files.slice(offset,offset+8).map(async file=>({id:file.id,hash:await mediaFileDigest(file)}))))hashes.set(result.id,result.hash);
  const images=await db('product_image as p').join('product_group as g','g.id','p.product_group_id').leftJoin('product_variant as v','v.id','p.product_variant_id').leftJoin('brand as b','b.id','g.brand_id')
    .whereIn('p.file_id',files.map(file=>file.id)).whereNull('p.deleted_at').whereNull('g.deleted_at').where({'g.status':'active','g.review_status':'approved','g.publish_status':'published'})
    .select('p.file_id','p.product_group_id','p.product_variant_id','g.name','b.name as brand','v.model_code','v.variant_name');
  const matches=new Map(items.map(item=>{const hash=item.file_id?hashes.get(item.file_id):null;return[item.id,hash?images.filter(image=>hashes.get(image.file_id)===hash).map(({file_id,...image})=>image).filter((image,index,rows)=>rows.findIndex(row=>row.product_group_id===image.product_group_id&&row.product_variant_id===image.product_variant_id)===index).slice(0,10):[]];}));
  const unreadable=[...hashes.values()].filter(value=>!value).length;
  return{matches,complete:unreadable===0,checked:hashes.size,unreadable};
}
