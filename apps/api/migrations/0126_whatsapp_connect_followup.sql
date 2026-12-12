-- 0126_whatsapp_connect_followup.sql: [P100 · owner, Prompt 94 follow-up, 12 Dec] Connect WhatsApp.
--   wa_connections.pick_reminded_at  when the rep was reminded to pick their clients before Meta's 24 hours for chat
--                                    history run out (one reminder).
--   wa_unsaved_numbers               a number that wrote to the rep, is not a saved contact and is not followed. THE
--                                    NUMBER ONLY: no name, no message, no time. Shown under "Not followed yet" so the rep
--                                    can add it. Cleared when the rep disconnects.
--   wa_blocked_numbers               a person whose erasure is complete: a keyed fingerprint (HMAC, key in the secret
--                                    store) of their number, so later messages from it are dropped on arrival and the
--                                    contact cannot be followed again. Never the number itself, never a name.
-- Everything is deleted with the user.
ALTER TABLE wa_connections ADD COLUMN IF NOT EXISTS pick_reminded_at timestamptz;

CREATE TABLE IF NOT EXISTS wa_unsaved_numbers (
  user_id  uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  phone    text NOT NULL,
  PRIMARY KEY (user_id, phone)
);
ALTER TABLE wa_unsaved_numbers ENABLE ROW LEVEL SECURITY;
ALTER TABLE wa_unsaved_numbers FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS wa_unsaved_numbers_tenant_isolation ON wa_unsaved_numbers;
CREATE POLICY wa_unsaved_numbers_tenant_isolation ON wa_unsaved_numbers
  USING (user_id = current_setting('app.user_id', true)::uuid) WITH CHECK (user_id = current_setting('app.user_id', true)::uuid);

CREATE TABLE IF NOT EXISTS wa_blocked_numbers (
  user_id      uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  fingerprint  text NOT NULL,
  PRIMARY KEY (user_id, fingerprint)
);
ALTER TABLE wa_blocked_numbers ENABLE ROW LEVEL SECURITY;
ALTER TABLE wa_blocked_numbers FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS wa_blocked_numbers_tenant_isolation ON wa_blocked_numbers;
CREATE POLICY wa_blocked_numbers_tenant_isolation ON wa_blocked_numbers
  USING (user_id = current_setting('app.user_id', true)::uuid) WITH CHECK (user_id = current_setting('app.user_id', true)::uuid);

GRANT SELECT, INSERT, UPDATE, DELETE ON wa_unsaved_numbers, wa_blocked_numbers TO tovira_app;
