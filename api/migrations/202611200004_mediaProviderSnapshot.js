exports.up = async function (knex) {
  await knex.schema.alterTable('media_ai_job', (t) => {
    t.string('provider_snapshot', 16).notNullable().defaultTo('mock');
    t.string('model_snapshot', 120).notNullable().defaultTo('mock-deterministic');
  });
};
exports.down = async function (knex) {
  await knex.schema.alterTable('media_ai_job', (t) => { t.dropColumn('provider_snapshot'); t.dropColumn('model_snapshot'); });
};
