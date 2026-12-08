-- [P99 · owner, Prompt 92, 8 Dec] Daily limits that guard against misuse (they are not sales limits): follow-up drafts
-- (50 a day per rep) and brief opens (200 a day per rep). One row per rep, per day (the rep's own day, YYYY-MM-DD), per
-- kind. A new day is a new row, so the count resets by itself. Nothing here is chat content.
CREATE TABLE IF NOT EXISTS daily_limits (
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  day     text NOT NULL,
  kind    text NOT NULL,
  count   integer NOT NULL DEFAULT 0 CHECK (count >= 0),
  PRIMARY KEY (user_id, day, kind)
);

ALTER TABLE daily_limits ENABLE ROW LEVEL SECURITY;
ALTER TABLE daily_limits FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS daily_limits_tenant_isolation ON daily_limits;
CREATE POLICY daily_limits_tenant_isolation ON daily_limits
  USING (user_id = current_setting('app.user_id', true)::uuid)
  WITH CHECK (user_id = current_setting('app.user_id', true)::uuid);
GRANT SELECT, INSERT, UPDATE, DELETE ON daily_limits TO tovira_app;
