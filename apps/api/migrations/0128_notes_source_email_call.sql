-- [P101 · owner, Prompt 96, 22 Dec] Two more sources a rep can give Tovira: an email thread ('email') and a call
-- transcript ('call_transcript'). Both are stored like a chat: notes.messages holds one entry per email or per
-- speaker turn (sender, time, words), so receipts, the screen, redaction and erasure work exactly as for a chat.
-- Widen the constraint; existing rows are unaffected (every stored source is already in the new list).
ALTER TABLE notes DROP CONSTRAINT IF EXISTS notes_source_check;
ALTER TABLE notes ADD CONSTRAINT notes_source_check
  CHECK (source IN ('voice', 'paste', 'whatsapp_export', 'ask_conversation', 'email', 'call_transcript'));

-- Rollback (manual; only once no email / call_transcript rows remain):
--   ALTER TABLE notes DROP CONSTRAINT IF EXISTS notes_source_check;
--   ALTER TABLE notes ADD CONSTRAINT notes_source_check CHECK (source IN ('voice', 'paste', 'whatsapp_export', 'ask_conversation'));
