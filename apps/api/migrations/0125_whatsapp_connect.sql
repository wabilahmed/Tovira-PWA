-- 0125_whatsapp_connect.sql — [P100 · owner, Prompt 94, 12 Dec] Connect WhatsApp (Meta's official route for WhatsApp
-- Business app users), beside the chat export. Built behind WA_CONNECT_ENABLED and an allowlist. Tovira only receives.
--   wa_connections      one connected WhatsApp Business number per rep: Meta's ids and the access token, ENCRYPTED
--                       (AES-256-GCM, key in the secret store, never in this database). Looked up by Meta's number id
--                       by the signature-checked webhook before any tenant is known, so not tenant-RLS (RLS_EXEMPT).
--   wa_connect_windows  a hashed one-time token for the sign-up page (30 minutes); read by that page before any
--                       session exists (RLS_EXEMPT, like password_resets).
--   wa_contacts         the rep's WhatsApp contacts (name and number, no message), and which ones Tovira follows.
--   wa_feed_messages    messages of FOLLOWED contacts only, held until they are read into a note; then the text is
--                       cleared and only the Meta message id and the note id remain (repeat deliveries, real deletion).
--                       A message from a contact the rep has not picked is never written here or anywhere.
-- Everything is deleted with the user.
CREATE TABLE IF NOT EXISTS wa_connections (
  user_id               uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  waba_id               text NOT NULL,
  phone_number_id       text NOT NULL UNIQUE,
  display_number        text,
  token_enc             text,
  status                text NOT NULL DEFAULT 'connected' CHECK (status IN ('connected', 'disconnected')),
  disconnected_by       text CHECK (disconnected_by IN ('you', 'whatsapp')),
  connected_at          timestamptz NOT NULL DEFAULT now(),
  contacts_requested_at timestamptz,
  contacts_seen_at      timestamptz,
  history_requested_at  timestamptz,
  history_state         text NOT NULL DEFAULT 'none' CHECK (history_state IN ('none', 'waiting', 'ready', 'reading', 'done', 'declined', 'unavailable')),
  history_progress      integer,
  history_last_chunk_at timestamptz,
  history_counts        jsonb
);
CREATE INDEX IF NOT EXISTS wa_connections_waba ON wa_connections (waba_id);

CREATE TABLE IF NOT EXISTS wa_connect_windows (
  token_hash  text PRIMARY KEY,
  user_id     uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at  timestamptz NOT NULL,
  used_at     timestamptz
);
CREATE INDEX IF NOT EXISTS wa_connect_windows_user ON wa_connect_windows (user_id);

CREATE TABLE IF NOT EXISTS wa_contacts (
  user_id        uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  contact_key    text NOT NULL,
  phone          text,
  wa_user_id     text,
  name           text NOT NULL,
  followed       boolean NOT NULL DEFAULT false,
  client_id      uuid REFERENCES clients(id) ON DELETE SET NULL,
  created_client boolean NOT NULL DEFAULT false,
  followed_at    timestamptz,
  PRIMARY KEY (user_id, contact_key)
);
CREATE INDEX IF NOT EXISTS wa_contacts_client ON wa_contacts (client_id);
ALTER TABLE wa_contacts ENABLE ROW LEVEL SECURITY;
ALTER TABLE wa_contacts FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS wa_contacts_tenant_isolation ON wa_contacts;
CREATE POLICY wa_contacts_tenant_isolation ON wa_contacts
  USING (user_id = current_setting('app.user_id', true)::uuid) WITH CHECK (user_id = current_setting('app.user_id', true)::uuid);

CREATE TABLE IF NOT EXISTS wa_feed_messages (
  user_id      uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  message_id   text NOT NULL,
  contact_key  text NOT NULL,
  sent_at      timestamptz NOT NULL,
  from_rep     boolean NOT NULL,
  kind         text NOT NULL CHECK (kind IN ('text', 'voice', 'media')),
  body         text,
  media_id     text,
  origin       text NOT NULL CHECK (origin IN ('live', 'history')),
  state        text NOT NULL CHECK (state IN ('held', 'pending', 'reading', 'read')),
  claimed_at   timestamptz,
  note_id      uuid,
  received_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, message_id)
);
CREATE INDEX IF NOT EXISTS wa_feed_messages_state ON wa_feed_messages (user_id, state, contact_key);
ALTER TABLE wa_feed_messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE wa_feed_messages FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS wa_feed_messages_tenant_isolation ON wa_feed_messages;
CREATE POLICY wa_feed_messages_tenant_isolation ON wa_feed_messages
  USING (user_id = current_setting('app.user_id', true)::uuid) WITH CHECK (user_id = current_setting('app.user_id', true)::uuid);

GRANT SELECT, INSERT, UPDATE, DELETE ON wa_connections, wa_connect_windows, wa_contacts, wa_feed_messages TO tovira_app;
