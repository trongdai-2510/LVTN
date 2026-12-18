exports.up = async (db) => db.raw(`
  CREATE TABLE operations_mail_settings (
    id smallint PRIMARY KEY CHECK(id=1),
    version integer NOT NULL DEFAULT 0,
    sender text, display_name text, sealed_password text,
    enabled boolean NOT NULL DEFAULT false,
    customer_enabled boolean NOT NULL DEFAULT false,
    reply_website boolean NOT NULL DEFAULT true,
    updated_by uuid, updated_at timestamptz
  );
  INSERT INTO operations_mail_settings(id) VALUES(1);
  CREATE TABLE customer_mail_delivery (
    delivery_key text PRIMARY KEY, sent_by uuid NOT NULL,
    sent_at timestamptz NOT NULL DEFAULT now()
  );
`);
exports.down = async (db) => db.raw('DROP TABLE customer_mail_delivery, operations_mail_settings');
