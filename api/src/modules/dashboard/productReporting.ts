import type {KnexService} from '../../db/knex.service';
import {authorizeEffectiveActor} from '../../common/permissions/effective-access';
import {AppError} from '../../common/errors/app-error';
import {requestReportFilter} from './requestReportPolicy';

type Dimension='group'|'model'|'brand'|'category';
const invalid=()=>new AppError({code:'VALIDATION_ERROR',message:'Chọn kỳ, cách nhóm và bộ lọc sản phẩm hợp lệ.',statusCode:400});
export function productReportFilter(input:unknown){
  const allowed=['from','to','product_group_id','product_variant_id','brand_id','category_id','page','dimension','category_level','sort'];
  if(!input||typeof input!=='object'||Array.isArray(input)||Object.keys(input).some(key=>!allowed.includes(key))||Object.values(input).some(value=>typeof value!=='string'))throw invalid();
  const row=input as Record<string,string>;
  if(row.dimension&&!['group','model','brand','category'].includes(row.dimension)||row.category_level&&!['root','leaf'].includes(row.category_level)||row.sort&&!['views','quotes','name'].includes(row.sort))throw invalid();
  const base=requestReportFilter(Object.fromEntries(Object.entries(row).filter(([key])=>!['dimension','category_level','sort'].includes(key))));
  return{...base,dimension:(row.dimension||'group')as Dimension,category_level:(row.category_level||'root')as 'root'|'leaf',sort:(row.sort||(row.dimension==='model'?'name':'views'))as 'views'|'quotes'|'name'};
}
const definitions={
  views:'Lượt xem nhóm sản phẩm đã ghi nhận trong kỳ theo giờ Việt Nam; đây là lượt ghi nhận, không phải khách duy nhất. Chưa đo lượt xem riêng từng model, vì vậy để trống, không chia lượt xem nhóm cho model.',
  quotes:'Số ID báo giá khác nhau có ít nhất một dòng sản phẩm phù hợp trong kỳ ngày tạo; không đếm số dòng hay số lượng đặt. Tính mọi trạng thái yêu cầu chưa lưu trữ. Đây không phải doanh thu hay conversion người dùng.',
  non_additive:'Một báo giá có thể có nhiều nhóm/model/danh mục. Không cộng số báo giá từng hàng thành tổng. Tổng đếm lại mỗi báo giá một lần trên toàn phạm vi; danh mục cha và con được xem riêng, không cộng hai cấp.',
  scope:'Phân loại, tên và quan hệ model là dữ liệu hiện tại, không phải bản lưu phân loại tại lúc gửi. Loại sản phẩm, model, yêu cầu và dòng báo giá đã lưu trữ. Không trả khách hàng, nội dung yêu cầu hay SKU nội bộ.',
  missing_models:'Số báo giá có ít nhất một dòng chưa đối chiếu được model hiện hành trong phạm vi. Có thể cùng có dòng model hợp lệ; không cộng chỉ số này vào tổng. Với cách nhóm model, tổng báo giá chỉ tính các dòng đối chiếu được model.',
  interpretation:'Lượt xem cao và ít báo giá chỉ là tín hiệu để kiểm tra nguồn và nội dung; không tự kết luận chất lượng, hiệu suất nhân sự hay đặt ngưỡng cảnh báo.'
};

export async function productReport(connection:KnexService,actorId:string,input:unknown){
  const filter=productReportFilter(input);
  return connection.db.transaction(async trx=>{
    const required=['product_group.read'];
    if(filter.dimension==='model'||filter.product_variant_id)required.push('product_variant.read');
    if(filter.dimension==='brand'||filter.brand_id)required.push('brand.read');
    if(filter.dimension==='category'||filter.category_id)required.push('product_category.read');
    if(filter.sort==='quotes')required.push('quote.read');
    const actor=await authorizeEffectiveActor(trx,actorId,required);
    const capabilities={quotes:actor.permissions.includes('quote.read'),models:actor.permissions.includes('product_variant.read'),brands:actor.permissions.includes('brand.read'),categories:actor.permissions.includes('product_category.read')};
    const groups=()=>trx('product_group as g').leftJoin('brand as b','b.id','g.brand_id').leftJoin('product_category as c','c.id','g.category_id').leftJoin('product_category as p','p.id','c.parent_id').whereNull('g.deleted_at').modify(query=>{
      if(filter.product_group_id)query.where('g.id',filter.product_group_id);
      if(filter.brand_id)query.where('g.brand_id',filter.brand_id);
      if(filter.category_id)query.whereIn('g.category_id',trx('product_category').where('id',filter.category_id).orWhere('parent_id',filter.category_id).select('id'));
      if(filter.product_variant_id)query.whereExists(trx('product_variant as chosen').whereRaw('chosen.product_group_id=g.id').where('chosen.id',filter.product_variant_id).whereNull('chosen.deleted_at'));
    });
    const key=filter.dimension==='model'?'v.id':filter.dimension==='brand'?'b.id':filter.dimension==='category'?(filter.category_level==='root'?'coalesce(p.id,c.id)':'c.id'):'g.id';
    const name=filter.dimension==='model'?"coalesce(nullif(v.model_code,''),v.variant_name)":filter.dimension==='brand'?"coalesce(b.name,'Chưa gắn thương hiệu')":filter.dimension==='category'?(filter.category_level==='root'?"coalesce(p.name,c.name,'Chưa phân loại')":"coalesce(c.name,'Chưa phân loại')"):'g.name';
    // Only expressions from the closed dimension enum are used as raw SQL.
    const dimension=()=>groups().modify(query=>{if(filter.dimension==='model')query.join('product_variant as v','v.product_group_id','g.id').whereNull('v.deleted_at').modify(q=>{if(filter.product_variant_id)q.where('v.id',filter.product_variant_id);});});
    const dimensions=()=>dimension().distinct(trx.raw(`${key} as id`),trx.raw(`${name} as label`),trx.raw(filter.dimension==='model'?'v.model_code as model_code':'null::text as model_code'));
    const quoteRows=()=>groups().modify(q=>{if(!actor.roles.includes('super_admin'))q.where('r.assigned_to',actor.logic_user_id);}).join('quote_item as i','i.product_group_id','g.id').join('quote_request as r','r.id','i.quote_request_id').leftJoin('product_variant as v',function(){this.on('v.id','=','i.product_variant_id').andOn('v.product_group_id','=','g.id').andOnNull('v.deleted_at');}).whereNull('i.deleted_at').whereNull('r.deleted_at').where('r.created_at','>=',filter.start).where('r.created_at','<',filter.end).modify(query=>{if(filter.product_variant_id)query.where('i.product_variant_id',filter.product_variant_id);});
    const quotes=()=>quoteRows().modify(query=>{if(filter.dimension==='model')query.whereNotNull('v.id');});
    const measureViews=filter.dimension!=='model'&&!filter.product_variant_id;
    const views=()=>groups().join('product_group_daily_view as d','d.product_group_id','g.id').where('d.view_date','>=',filter.from).where('d.view_date','<=',filter.to);
    const totalRows=await trx.from(dimensions().as('dimensions')).count('* as total').first();
    const totalViews=measureViews?await views().sum('d.view_count as total').first():undefined;
    const totalQuotes=capabilities.quotes?await quotes().countDistinct('r.id as total').first():undefined;
    const missingModels=capabilities.quotes?await quoteRows().whereNull('v.id').countDistinct('r.id as total').first():undefined;
    const rows=trx.from(dimensions().as('x')).select('x.id','x.label','x.model_code');
    if(measureViews)rows.leftJoin(views().select(trx.raw(`${key} as dimension_id`)).groupByRaw(key).sum('d.view_count as view_count').as('views'),function(){this.on(trx.raw('views.dimension_id is not distinct from x.id'));}).select(trx.raw('coalesce(views.view_count,0) as view_count'));else rows.select(trx.raw('null::bigint as view_count'));
    if(capabilities.quotes)rows.leftJoin(quotes().select(trx.raw(`${key} as dimension_id`)).groupByRaw(key).countDistinct('r.id as quote_count').as('quotes'),function(){this.on(trx.raw('quotes.dimension_id is not distinct from x.id'));}).select(trx.raw('coalesce(quotes.quote_count,0) as quote_count'));else rows.select(trx.raw('null::bigint as quote_count'));
    if(filter.sort!=='name')rows.orderBy(filter.sort==='views'?'view_count':'quote_count','desc','last');
    const items=await rows.orderBy('x.label').orderBy('x.id').limit(20).offset((filter.page-1)*20);
    const now=(await trx.raw('select transaction_timestamp() as instant')).rows[0].instant as Date;
    return{range:{from:filter.from,to:filter.to,timezone:'Asia/Ho_Chi_Minh'},filters:filter,as_of:now.toISOString(),capabilities,totals:{view_count:measureViews?Number(totalViews?.total??0):null,quote_count:capabilities.quotes?Number(totalQuotes?.total??0):null,quotes_without_model:capabilities.quotes?Number(missingModels?.total??0):null},items:items.map(row=>({id:row.id??null,label:String(row.label),model_code:row.model_code??null,view_count:row.view_count==null?null:Number(row.view_count),quote_count:row.quote_count==null?null:Number(row.quote_count)})),pagination:{page:filter.page,page_size:20,total:Number(totalRows?.total??0)},definitions};
  },{isolationLevel:'repeatable read'});
}
