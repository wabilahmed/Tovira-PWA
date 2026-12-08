/**
 * [P99 follow-up · owner, 8 Dec] A typed note holds up to 5,000 characters (it was 100,000). A note counts as 1
 * message, so a whole chat must not go in as one note. Over the limit nothing is lost: the text stays in the box, and
 * the rep is told, in the coach voice, that this looks like a whole chat, with the import path offered. The server
 * holds the same limit (notes-routes.ts MAX_PASTE_CHARS). Voice notes are not affected (10 minutes).
 */
export const NOTE_MAX_CHARS = 5000;
export const NOTE_TOO_LONG = 'This looks like a whole chat. A note holds up to 5,000 characters, and your text is still here. Import the chat instead and Tovira reads every message.';
export const noteTooLong = (text: string): boolean => text.length > NOTE_MAX_CHARS;

export function NoteTooLong({ onImport }: { onImport: () => void }): JSX.Element {
  return (
    <div role="status" data-testid="note-too-long" className="ui-stack ui-gap-2">
      <p className="ui-secondary" style={{ margin: 0 }}>{NOTE_TOO_LONG}</p>
      <div><button type="button" onClick={onImport}>Import a WhatsApp chat</button></div>
    </div>
  );
}
