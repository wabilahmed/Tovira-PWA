import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { Conversations, conversationTitle, conversationsSummary } from './Conversations.js';
import type { NoteSummary } from '../clientsClient.js';
import type { ConversationEntry } from './clientPageClient.js';

/**
 * [P101 · owner, Prompt 96, 22 Dec] Two new sources on a client's page, an email thread and a call, each labelled by
 * its kind; and every conversation says how many messages it used, when the server sends it.
 */
const AT = Date.parse('2026-12-01T10:00:00Z');
const note = (o: Partial<NoteSummary> = {}): NoteSummary => ({ id: 'n1', source: 'email', rawText: 'hello', status: 'extracted', createdAt: AT, ...o });
const entry = (o: Partial<ConversationEntry> = {}): ConversationEntry => ({ noteId: 'n1', kind: 'email', messageCount: 3, lastAt: '2026-12-01T10:00', createdAt: AT, ...o });

describe('[P101] an email and a call on the client page', () => {
  it('each is labelled by kind: "Email" and "Call"', () => {
    expect(conversationTitle(note(), entry())).toBe('Email · 1 Dec 2026 · 3 emails');
    expect(conversationTitle(note({ source: 'call_transcript' }), entry({ kind: 'call', messageCount: 5 }))).toBe('Call · 1 Dec 2026 · 5 turns');
  });
  it('without the overview, the note\'s own source gives the label; never the stored word', () => {
    expect(conversationTitle(note({ source: 'email' }))).toMatch(/^Email · /);
    expect(conversationTitle(note({ source: 'call_transcript' }))).toMatch(/^Call · /);
    expect(conversationTitle(note({ source: 'call_transcript' }))).not.toMatch(/call_transcript|transcript/);
  });
  it('the messages an item used are in its title: "· used 12 messages" (singular for 1)', () => {
    expect(conversationTitle(note(), entry({ messagesUsed: 12 }))).toBe('Email · 1 Dec 2026 · 3 emails · used 12 messages');
    expect(conversationTitle(note({ source: 'call_transcript' }), entry({ kind: 'call', messageCount: null, messagesUsed: 1 }))).toBe('Call · 1 Dec 2026 · used 1 message');
    expect(conversationTitle(note({ source: 'voice' }), entry({ kind: 'voice', messageCount: null, messagesUsed: 1240 }))).toBe('Voice note · 1 Dec 2026 · used 1,240 messages');
  });
  it('NEGATIVE: nothing sent by the server: no "used" at all, never a guess', () => {
    expect(conversationTitle(note(), entry())).not.toMatch(/used/);
    expect(conversationTitle(note())).not.toMatch(/used/);
  });
  it('the section summary counts them by kind', () => {
    expect(conversationsSummary([entry({ noteId: 'a' }), entry({ noteId: 'b', kind: 'call', messageCount: 5 })])).toBe('1 Email · 1 Call · added 1 Dec 2026');
  });
  it('the list shows both, each under its own label', () => {
    render(<Conversations notes={[note({ id: 'a' }), note({ id: 'b', source: 'call_transcript' })]} entries={[entry({ noteId: 'a', messagesUsed: 12 }), entry({ noteId: 'b', kind: 'call', messageCount: 5, messagesUsed: 4 })]} ceilingNoteIds={new Set()} />);
    expect(screen.getByRole('button', { name: /^Email · 1 Dec 2026 · 3 emails · used 12 messages/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^Call · 1 Dec 2026 · 5 turns · used 4 messages/ })).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/WhatsApp|call_transcript/);
  });
});
