// Each actual child edit touches its parent. NOW() is transaction-start time,
// so it cannot represent two edits inside one transaction or lock-wait ordering.
exports.up=async function(knex){
  await knex.raw(`CREATE FUNCTION st_set_editorial_updated_at() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN NEW.updated_at=greatest(clock_timestamp(),OLD.updated_at+interval '1 microsecond'); RETURN NEW; END $$;`);
  for(const source of ['project','service'])await knex.raw(`DROP TRIGGER trg_${source}_updated_at ON ${source}; CREATE TRIGGER trg_${source}_updated_at BEFORE UPDATE ON ${source} FOR EACH ROW EXECUTE FUNCTION st_set_editorial_updated_at();`);
};
exports.down=async function(knex){
  for(const source of ['project','service'])await knex.raw(`DROP TRIGGER trg_${source}_updated_at ON ${source}; CREATE TRIGGER trg_${source}_updated_at BEFORE UPDATE ON ${source} FOR EACH ROW EXECUTE FUNCTION st_set_updated_at();`);
  await knex.raw('DROP FUNCTION st_set_editorial_updated_at();');
};
