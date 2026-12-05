const codes=['selection_profile.read','selection_profile.update','selection_profile.review','selection_profile.publish'];
exports.up=async function(knex){
  await knex('admin_permission').insert([
    {code:codes[0],description:'Xem cấu hình hỗ trợ lựa chọn và lịch sử; cần xem danh mục.'},
    {code:codes[1],description:'Soạn và gửi cấu hình lựa chọn chờ duyệt; không sửa danh mục hoặc tự cấp quyền công bố.'},
    {code:codes[2],description:'Rà soát và từ chối cấu hình lựa chọn; công bố cần thêm quyền xuất bản.'},
    {code:codes[3],description:'Duyệt và công bố cấu hình lựa chọn; cần quyền rà soát và xem cấu hình.'}
  ].map(row=>({id:knex.raw('gen_random_uuid()'),...row}))).onConflict('code').ignore();
  // Preserve existing read/proposal access. Publication remains an explicit
  // capability; no ordinary category editor receives review or publish.
  const permissions=await knex('admin_permission').whereIn('code',[...codes,'product_category.read','product_category.update']).select('id','code');
  const id=code=>permissions.find(row=>row.code===code).id;
  const readers=await knex('admin_role_permission').where({admin_permission_id:id('product_category.read')}).select('admin_role_id');
  const writers=new Set((await knex('admin_role_permission').where({admin_permission_id:id('product_category.update')}).select('admin_role_id')).map(row=>row.admin_role_id));
  const grants=readers.flatMap(row=>[{admin_role_id:row.admin_role_id,admin_permission_id:id(codes[0])},...(writers.has(row.admin_role_id)?[{admin_role_id:row.admin_role_id,admin_permission_id:id(codes[1])}]:[])]);
  if(grants.length)await knex('admin_role_permission').insert(grants).onConflict(['admin_role_id','admin_permission_id']).ignore();
};
exports.down=async function(knex){
  const ids=knex('admin_permission').whereIn('code',codes).select('id');
  await knex('admin_role_permission').whereIn('admin_permission_id',ids).delete();
  await knex('admin_permission').whereIn('code',codes).delete();
};
