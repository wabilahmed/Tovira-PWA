import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { CHARS_PER_MESSAGE, NOTE_MAX_CHARS, NOTE_TOO_LONG, NoteTooLong, UsesLine, messagesForChars, noteTooLong, usesLine } from './noteLimit.js';

/**
 * [P101 · owner, Prompt 96, 22 Dec] The counting rule. An email, a call, a typed note and a voice note count 1 message
 * per 140 characters of the text Tovira reads, rounded up, minimum 2 [P104 · owner, 23 Dec; it said 1]. One item can use at most 3,000 messages (420,000
 * characters). Over the cap nothing is lost: the text stays in the box and the rep is told, kindly, to split it.
 */
describe('[P101] the typed note limit', () => {
  // [P101 · owner, Prompt 96, 22 Dec] pin moved: it said "is 5,000 characters: 5,000 fits, 5,001 does not". One item
  // can now use at most 3,000 messages, which is 420,000 characters.
  it('is 420,000 characters (3,000 messages): 420,000 fits, 420,001 does not', () => {
    expect(NOTE_MAX_CHARS).toBe(420_000);
    expect(NOTE_MAX_CHARS).toBe(3000 * CHARS_PER_MESSAGE);
    expect(noteTooLong('x'.repeat(420_000))).toBe(false);
    expect(noteTooLong('x'.repeat(420_001))).toBe(true);
    expect(noteTooLong('x'.repeat(5001))).toBe(false);
  });
  // [P101 · owner, Prompt 96, 22 Dec] pin moved: it said 'This looks like a whole chat. A note holds up to 5,000
  // characters, and your text is still here. Import the chat instead and Tovira reads every message.' The owner's new
  // sentence says it is long, says the text is still there, and offers to split it.
  it('the line: kind, says the text is still there, offers to split it, no money and no scolding', () => {
    expect(NOTE_TOO_LONG).toBe('This is longer than Tovira can read in one go. Your text is still here. Split it into two or more parts and add each one.');
    expect(NOTE_TOO_LONG).not.toMatch(/AED|USD|\$|cost|too long|error|cannot|can't|!|—/i);
  });
  // [P101 · owner, Prompt 96, 22 Dec] pin moved: it said "with one button that opens the import". That button existed
  // only because a note counted as 1 message; it is gone.
  it('shows the line as a calm status, with no button to import a chat', () => {
    render(<NoteTooLong />);
    expect(screen.getByRole('status')).toHaveTextContent(NOTE_TOO_LONG);
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.queryByRole('button')).toBeNull();
  });
});

// [P104 · owner, 23 Dec] Pin moved: "every email thread, call transcript, typed note and voice note uses at least 2 messages. Chats unchanged."
describe('[P101] 1 message per 140 characters, rounded up, minimum 2', () => {
  // [P104 · owner, 23 Dec] Pin moved: "every email thread, call transcript, typed note and voice note uses at least 2 messages. Chats unchanged."
  it('counts', () => {
    expect(CHARS_PER_MESSAGE).toBe(140);
    expect(messagesForChars(1)).toBe(2);
    expect(messagesForChars(140)).toBe(2);
    expect(messagesForChars(141)).toBe(2);
    expect(messagesForChars(280)).toBe(2);
    expect(messagesForChars(281)).toBe(3);
    expect(messagesForChars(13_440)).toBe(96);
    expect(messagesForChars(420_000)).toBe(3000);
  });
  // [P104 · owner, 23 Dec] Pin moved: "every email thread, call transcript, typed note and voice note uses at least 2 messages. Chats unchanged."
  it('NEGATIVE: never 0 or 1, even for nothing at all', () => {
    expect(messagesForChars(0)).toBe(2);
    expect(messagesForChars(-5)).toBe(2);
  });
  it('the line before reading, in messages only', () => {
    expect(usesLine(96, 4200)).toBe('This will use about 96 messages. You have 4,200 left.');
    expect(usesLine(1, 10_000)).toBe('This will use about 1 message. You have 10,000 left.');
    expect(usesLine(3000, 0)).toBe('This will use about 3,000 messages. You have 0 left.');
    expect(usesLine(96, 4200)).not.toMatch(/AED|USD|\$|cost|—/i);
  });
  it('NEGATIVE: messages left not known yet: only what it will use, never a made-up number', () => {
    expect(usesLine(5)).toBe('This will use about 5 messages.');
    expect(usesLine(5, null)).toBe('This will use about 5 messages.');
    expect(usesLine(1, undefined)).toBe('This will use about 1 message.');
  });
  it('under a text box: nothing until the rep has typed, then the line', () => {
    const { rerender } = render(<UsesLine text="" messagesLeft={4200} />);
    expect(screen.queryByTestId('uses-line')).toBeNull();
    rerender(<UsesLine text="   " messagesLeft={4200} />);
    expect(screen.queryByTestId('uses-line')).toBeNull();
    rerender(<UsesLine text={'x'.repeat(300)} messagesLeft={4200} />);
    expect(screen.getByTestId('uses-line')).toHaveTextContent('This will use about 3 messages. You have 4,200 left.');
    // [P104 · owner, 23 Dec] Pin moved: "every email thread, call transcript, typed note and voice note uses at least 2 messages. Chats unchanged."
    rerender(<UsesLine text="Called Layla." />);
    expect(screen.getByTestId('uses-line').textContent).toBe('This will use about 2 messages.');
  });
});
