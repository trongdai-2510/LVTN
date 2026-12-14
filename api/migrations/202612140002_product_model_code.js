exports.up = async function up(knex) {
  await knex.schema.alterTable('product_group', table => {
    table.string('model_code', 128).nullable();
  });
};

exports.down = async function down(knex) {
  await knex.schema.alterTable('product_group', table => table.dropColumn('model_code'));
};
