import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { NOTE_MAX_CHARS, NOTE_TOO_LONG, NoteTooLong, noteTooLong } from './noteLimit.js';

/**
 * [P99 follow-up · owner, 8 Dec] A typed note holds up to 5,000 characters (it was 100,000). Over the limit nothing is
 * lost: the text stays in the box, and the rep is told, in the coach voice, that this looks like a whole chat, with
 * the import path offered.
 */
describe('[P99-B2] the typed note limit', () => {
  it('is 5,000 characters: 5,000 fits, 5,001 does not', () => {
    expect(NOTE_MAX_CHARS).toBe(5000);
    expect(noteTooLong('x'.repeat(5000))).toBe(false);
    expect(noteTooLong('x'.repeat(5001))).toBe(true);
  });
  it('the line: kind, says the text is still there, offers the import, no money and no scolding', () => {
    expect(NOTE_TOO_LONG).toBe('This looks like a whole chat. A note holds up to 5,000 characters, and your text is still here. Import the chat instead and Tovira reads every message.');
    expect(NOTE_TOO_LONG).not.toMatch(/AED|USD|\$|cost|too long|error|cannot|can't|!|\u2014/i);
  });
  it('shows the line as a calm status, with one button that opens the import', async () => {
    const onImport = vi.fn();
    render(<NoteTooLong onImport={onImport} />);
    expect(screen.getByRole('status')).toHaveTextContent(NOTE_TOO_LONG);
    expect(screen.queryByRole('alert')).toBeNull();
    await userEvent.setup().click(screen.getByRole('button', { name: 'Import a WhatsApp chat' }));
    expect(onImport).toHaveBeenCalledTimes(1);
  });
});
