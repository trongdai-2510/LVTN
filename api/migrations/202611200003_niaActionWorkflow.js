exports.up = async function (knex) {
  await knex.schema.alterTable('nia_tool_execution', (t) => {
    t.uuid('proposal_id').nullable().references('id').inTable('nia_action_proposal').onDelete('SET NULL');
    t.index('proposal_id');
  });
};
exports.down = async function (knex) {
  await knex.schema.alterTable('nia_tool_execution', (t) => { t.dropColumn('proposal_id'); });
};
