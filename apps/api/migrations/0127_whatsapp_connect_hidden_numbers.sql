-- 0127_whatsapp_connect_hidden_numbers.sql: [P100 · owner, Prompt 94 small fixes, 12 Dec] Connect WhatsApp.
-- The rep can hide a number under "Not followed yet". The row stays, marked hidden, so the number stays hidden when it
-- writes again. Still the number only: no name, no message, no time. Cleared when the rep disconnects.
ALTER TABLE wa_unsaved_numbers ADD COLUMN IF NOT EXISTS hidden boolean NOT NULL DEFAULT false;
