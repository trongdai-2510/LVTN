exports.up = async function (knex) {
  await knex.schema.alterTable('media_analysis_revision', (t) => {
    t.uuid('job_id').nullable().references('id').inTable('media_ai_job').onDelete('SET NULL');
    t.uuid('actor_id').nullable().references('id').inTable('admin_user').onDelete('RESTRICT');
    t.index('job_id');
  });
};
exports.down = async function (knex) {
  await knex.schema.alterTable('media_analysis_revision', (t) => { t.dropColumn('job_id'); t.dropColumn('actor_id'); });
};
