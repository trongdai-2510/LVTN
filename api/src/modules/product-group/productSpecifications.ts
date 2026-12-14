import {randomUUID} from 'node:crypto';
import type {Knex} from 'knex';
import {AppError} from '../../common/errors/app-error';

export interface ProductSpecification {id:string;spec_name:string;spec_value:string;}
export interface ProductSpecificationGroup {id:string;group_name:string;items:ProductSpecification[];}
type Database=Knex|Knex.Transaction;
const invalid=()=>new AppError({code:'VALIDATION_ERROR',message:'Thông số cần có tên và giá trị; mỗi dòng phải thuộc đúng sản phẩm.',statusCode:400});
const object=(value:unknown):Record<string,unknown>=>value&&typeof value==='object'&&!Array.isArray(value)?value as Record<string,unknown>:{};
const text=(value:unknown,max:number)=>{if(typeof value!=='string'||!value.trim()||value.trim().length>max)throw invalid();return value.trim();};
const id=(value:unknown)=>{if(value==null)return randomUUID();if(typeof value!=='string'||!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value))throw invalid();return value.toLowerCase();};

export function normalizeProductSpecifications(value:unknown):ProductSpecificationGroup[]{
  if(!Array.isArray(value)||value.length>50)throw invalid();
  const ids=new Set<string>(),names=new Set<string>();let count=0;
  const unique=(value:string,set:Set<string>)=>{if(set.has(value))throw invalid();set.add(value);return value;};
  return value.map(raw=>{const group=object(raw);if(Object.keys(group).some(key=>!['id','group_name','items'].includes(key))||!Array.isArray(group.items))throw invalid();
    const groupId=unique(id(group.id),ids),groupName=unique(text(group.group_name,128),names),specNames=new Set<string>();
    return{id:groupId,group_name:groupName,items:group.items.map(rawItem=>{const item=object(rawItem);if(++count>500||Object.keys(item).some(key=>!['id','spec_name','spec_value'].includes(key)))throw invalid();return{id:unique(id(item.id),ids),spec_name:unique(text(item.spec_name,128),specNames),spec_value:text(item.spec_value,4000)};})};
  });
}

export async function readProductSpecifications(db:Database,productId:string):Promise<ProductSpecificationGroup[]>{
  const groups=await db('spec_group').where({product_group_id:productId}).whereNull('deleted_at').select('id','group_name').orderBy('sort_order').orderBy('created_at').orderBy('id');
  const items=groups.length?await db('product_spec').whereIn('spec_group_id',groups.map(group=>group.id)).whereNull('deleted_at').select('id','spec_group_id','spec_name','spec_value').orderBy('sort_order').orderBy('created_at').orderBy('id'):[];
  return groups.map(group=>({...group,items:items.filter(item=>item.spec_group_id===group.id).map(({id,spec_name,spec_value})=>({id,spec_name,spec_value}))}));
}

export function productSpecificationsSql(db:Database,groupId:string){
  const parent=db.ref(groupId).toQuery();
  return `coalesce((select jsonb_agg(jsonb_build_object('id',sg.id,'group_name',sg.group_name,'items',coalesce((select jsonb_agg(jsonb_build_object('id',ps.id,'spec_name',ps.spec_name,'spec_value',ps.spec_value) order by ps.sort_order,ps.created_at,ps.id) from product_spec ps where ps.spec_group_id=sg.id and ps.deleted_at is null),'[]'::jsonb)) order by sg.sort_order,sg.created_at,sg.id) from spec_group sg where sg.product_group_id=${parent} and sg.deleted_at is null),'[]'::jsonb)`;
}

/** The caller locks the product first; unchanged source IDs and values stay intact. */
export async function replaceProductSpecifications(trx:Knex.Transaction,productId:string,groups:ProductSpecificationGroup[]){
  const currentGroups=await trx('spec_group').where({product_group_id:productId}).whereNull('deleted_at').orderBy('id').forUpdate().select('*');
  const currentItems=currentGroups.length?await trx('product_spec').whereIn('spec_group_id',currentGroups.map(group=>group.id)).whereNull('deleted_at').orderBy('id').forUpdate().select('*'):[];
  const groupIds=groups.map(group=>group.id),itemIds=groups.flatMap(group=>group.items.map(item=>item.id));
  const [referencedGroups,referencedItems]=await Promise.all([groupIds.length?trx('spec_group').whereIn('id',groupIds).select('id','product_group_id','deleted_at'):[],itemIds.length?trx('product_spec as p').join('spec_group as g','g.id','p.spec_group_id').whereIn('p.id',itemIds).select('p.id','g.product_group_id','p.deleted_at','g.deleted_at as group_deleted_at'):[]]);
  if([...referencedGroups,...referencedItems].some(row=>row.product_group_id!==productId||row.deleted_at||('group_deleted_at'in row&&row.group_deleted_at)))throw invalid();
  const removedItems=currentItems.filter(item=>!itemIds.includes(item.id)).map(item=>item.id),removedGroups=currentGroups.filter(group=>!groupIds.includes(group.id)).map(group=>group.id);
  if(removedItems.length)await trx('product_spec').whereIn('id',removedItems).update({deleted_at:trx.fn.now()});
  if(removedGroups.length)await trx('spec_group').whereIn('id',removedGroups).update({deleted_at:trx.fn.now()});
  for(const [index,group]of groups.entries()){
    const previous=currentGroups.find(row=>row.id===group.id),values={group_name:group.group_name,sort_order:index};
    if(!previous)await trx('spec_group').insert({id:group.id,product_group_id:productId,...values});
    else if(previous.group_name!==values.group_name||previous.sort_order!==index)await trx('spec_group').where({id:group.id,product_group_id:productId}).update(values);
    for(const [position,item]of group.items.entries()){
      const old=currentItems.find(row=>row.id===item.id),next={spec_group_id:group.id,spec_name:item.spec_name,spec_value:item.spec_value,sort_order:position};
      if(!old)await trx('product_spec').insert({id:item.id,...next});
      else if(Object.entries(next).some(([key,value])=>old[key]!==value))await trx('product_spec').where({id:item.id}).update(next);
    }
  }
}
