const code='import_creator_failures';
exports.up=async function(knex){
  await knex('operations_notification_rule').insert({code,name:'Lô nhập của bạn chưa áp dụng được',source_module:'import',event_types:JSON.stringify(['apply_failed']),strategy:'creator',priority:'action_required',active:true}).onConflict('code').ignore();
};
exports.down=async function(knex){
  const rule=await knex('operations_notification_rule').where({code}).first('id');if(!rule)return;
  await knex('operations_notification').where({rule_id:rule.id}).delete();await knex('operations_notification_rule').where({id:rule.id}).delete();
};
