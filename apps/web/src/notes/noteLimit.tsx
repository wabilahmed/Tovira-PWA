/**
 * [P101 · owner, Prompt 96, 22 Dec] The counting rule. A WhatsApp chat is unchanged (one chat message counts as 1). An
 * email, a call, a typed note and a voice note count 1 message per 140 characters of the text Tovira reads, rounded up,
 * minimum 2 [P104 · owner, 23 Dec: every item that is not a chat uses at least 2 messages]. One item can use at most 3,000 messages (420,000 characters). This replaces "a note counts as 1 message"
 * and the 5,000-character typed-note limit ([P99 follow-up], 8 Dec). Over the cap nothing is lost: the text stays in
 * the box and the rep is told, in the coach voice, to split it. The server holds the same rule and the same words.
 */
export const CHARS_PER_MESSAGE = 140;
export const ITEM_MAX_MESSAGES = 3000;
export const ITEM_MIN_MESSAGES = 2;
export const NOTE_MAX_CHARS = ITEM_MAX_MESSAGES * CHARS_PER_MESSAGE; // 420,000
export const NOTE_TOO_LONG = 'This is longer than Tovira can read in one go. Your text is still here. Split it into two or more parts and add each one.';
export const noteTooLong = (text: string): boolean => text.length > NOTE_MAX_CHARS;

/** The messages a text of this many characters uses: 1 per 140, rounded up, never less than 2. */
export const messagesForChars = (chars: number): number => Math.max(ITEM_MIN_MESSAGES, Math.ceil(chars / CHARS_PER_MESSAGE));

const group = (n: number): string => n.toLocaleString('en-US');
/** "This will use about 96 messages. You have 4,200 left." Without the messages left (not known yet): the first sentence only. */
export function usesLine(messages: number, left?: number | null): string {
  const uses = `This will use about ${group(messages)} ${messages === 1 ? 'message' : 'messages'}.`;
  return typeof left === 'number' ? `${uses} You have ${group(Math.max(0, left))} left.` : uses;
}

/** Under a text box, once the rep has typed something: what it will use, before anything is read. */
export function UsesLine({ text, messagesLeft }: { text: string; messagesLeft?: number | null }): JSX.Element | null {
  const chars = text.trim().length;
  if (chars === 0) return null;
  return <p className="ui-secondary" data-testid="uses-line" style={{ margin: 0 }}>{usesLine(messagesForChars(chars), messagesLeft)}</p>;
}

export function NoteTooLong(): JSX.Element {
  return (
    <div role="status" data-testid="note-too-long">
      <p className="ui-secondary" style={{ margin: 0 }}>{NOTE_TOO_LONG}</p>
    </div>
  );
}
