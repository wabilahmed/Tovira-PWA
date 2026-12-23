import { describe, it, expect, vi } from 'vitest';
import { render, screen, waitFor, within, fireEvent } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { AddSource, type AddSourceProps } from './AddSource.js';
import type { AddResult, CallPreview, EmailPreview, PreviewResult, SourceMeta, SourcesApi } from './sourcesClient.js';

/**
 * [P101 · owner, Prompt 96, 22 Dec] "Add a chat, an email or a call": one way in, two inputs (paste it, or upload a
 * file). Tovira never guesses who the client or the rep is, never guesses a date, and never joins a person to an
 * existing client by name alone: each is a question. The count is shown, in messages, before anything is read.
 * Every person here is invented.
 */
const EMAIL: EmailPreview = {
  ok: true, kind: 'email', questions: [{ kind: 'client' }],
  participants: [
    { key: 'layla@haddad.example', name: 'Layla Haddad', email: 'layla@haddad.example', wrote: true, copiedOnly: false, isYou: false },
    { key: 'sam@karimi.example', name: 'Sam Karimi', email: 'sam@karimi.example', wrote: true, copiedOnly: false, isYou: true },
    { key: 'omar@aziz.example', name: 'Omar Aziz', email: 'omar@aziz.example', wrote: false, copiedOnly: true, isYou: false },
  ],
  emails: [
    { index: 0, from: 'Layla Haddad', sentAt: '2026-12-01T09:15', subject: 'Revised quote', forwarded: false },
    { index: 1, from: 'Sam Karimi', sentAt: '2026-12-01T11:40', subject: 'Re: Revised quote', forwarded: false },
    { index: 2, from: 'Layla Haddad', sentAt: '2026-12-02T08:05', subject: 'Re: Revised quote', forwarded: false },
  ],
  attachments: ['quote-v2.pdf'], messages: 3, messagesLeft: 10_000, line: 'This will use about 3 messages. You have 10,000 left.',
};
const CALL: CallPreview = {
  ok: true, kind: 'call_transcript', questions: [{ kind: 'speakers', labels: ['Speaker 1', 'Speaker 2'] }, { kind: 'client' }, { kind: 'rep' }, { kind: 'date' }],
  speakers: [{ label: 'Speaker 1', generic: true, turns: 3 }, { label: 'Speaker 2', generic: true, turns: 2 }],
  callDate: null, callStartTime: null, messages: 5, messagesLeft: 4200, line: 'This will use about 5 messages. You have 4,200 left.',
};
const ADDED: AddResult = { ok: true, clientId: 'c7', clientName: 'Layla Haddad', messages: 3, waiting: false };

function setup(over: { preview?: PreviewResult | PreviewResult[]; add?: AddResult | AddResult[]; props?: Partial<AddSourceProps> } = {}) {
  const previews = Array.isArray(over.preview) ? [...over.preview] : null;
  const adds = Array.isArray(over.add) ? [...over.add] : null;
  const api = {
    preview: vi.fn(async (_c: Uint8Array, _m: SourceMeta) => (previews ? previews.shift()! : (over.preview as PreviewResult | undefined) ?? EMAIL)),
    add: vi.fn(async (_c: Uint8Array, _m: SourceMeta) => (adds ? adds.shift()! : (over.add as AddResult | undefined) ?? ADDED)),
  } satisfies SourcesApi;
  const onAdded = vi.fn();
  const onChat = vi.fn();
  const onCancel = vi.fn();
  render(<AddSource api={api} onAdded={onAdded} onChat={onChat} onCancel={onCancel} {...over.props} />);
  return { api, onAdded, onChat, onCancel, user: userEvent.setup() };
}
const text = (bytes: Uint8Array): string => new TextDecoder().decode(bytes);
const step = (): string => screen.getByTestId('add-source').getAttribute('data-step') ?? '';
async function paste(user: ReturnType<typeof userEvent.setup>, value = 'From: Layla Haddad\n\nCould you send the revised quote?'): Promise<void> {
  await user.click(screen.getByLabelText('Paste it here'));
  await user.paste(value);
  await user.click(screen.getByRole('button', { name: 'Continue' }));
}
const pick = (user: ReturnType<typeof userEvent.setup>, name: RegExp) => user.click(screen.getByRole('radio', { name }));
const next = (user: ReturnType<typeof userEvent.setup>) => user.click(screen.getByRole('button', { name: 'Continue' }));
/** the call flow up to the confirm step: name both speakers, pick the client, pick yourself, give the date */
async function throughCall(user: ReturnType<typeof userEvent.setup>): Promise<void> {
  await paste(user, 'Speaker 1: Thanks for making time.\nSpeaker 2: We need delivery before March.');
  await user.type(await screen.findByLabelText('Speaker 1 is…'), 'Sam Karimi');
  await user.type(screen.getByLabelText('Speaker 2 is…'), 'Layla Haddad');
  await next(user);
  await pick(user, /^Layla Haddad/);
  await next(user);
  await pick(user, /^Sam Karimi/);
  await next(user);
  fireEvent.change(screen.getByLabelText('Date of the call'), { target: { value: '2026-12-03' } });
  await next(user);
}

describe('[P101] Add a chat, an email or a call: one way in, two inputs', () => {
  it('a box to paste into and a file to upload; Continue waits for one of them', () => {
    setup();
    expect(screen.getByRole('heading', { name: 'Add a chat, an email or a call' })).toBeInTheDocument();
    expect(screen.getByLabelText('Paste it here')).toBeInTheDocument();
    expect(screen.getByLabelText('Upload a file')).toHaveAttribute('accept', '.txt,.eml,.msg,.pdf,.vtt,.srt,.docx,.zip');
    expect(screen.getByRole('button', { name: 'Continue' })).toBeDisabled();
    expect(step()).toBe('input');
  });
  it('the pasted text goes as it is, with the client it was opened from', async () => {
    const { api, user } = setup({ props: { clientId: 'c1', clientName: 'Layla Haddad' } });
    await paste(user, 'From: Layla Haddad\n\nHello Sam');
    await waitFor(() => expect(api.preview).toHaveBeenCalledTimes(1));
    expect(text(api.preview.mock.calls[0]![0])).toBe('From: Layla Haddad\n\nHello Sam');
    expect(api.preview.mock.calls[0]![1]).toEqual({ clientId: 'c1' });
    // the rep still says who the client is in the thread
    expect(await screen.findByRole('heading', { name: 'Who is the client?' })).toBeInTheDocument();
  });
  it('an uploaded file goes as its own bytes, with its name', async () => {
    const { api, user } = setup();
    await user.upload(screen.getByLabelText('Upload a file'), new File(['From: Layla Haddad\n\nHello'], 'thread.eml', { type: 'message/rfc822' }));
    await next(user);
    await waitFor(() => expect(api.preview).toHaveBeenCalledTimes(1));
    expect(text(api.preview.mock.calls[0]![0])).toBe('From: Layla Haddad\n\nHello');
    expect(api.preview.mock.calls[0]![1]).toEqual({ fileName: 'thread.eml' });
  });
  it('a .zip is a chat export: handed straight to the chat import, never previewed', async () => {
    const { api, onChat, user } = setup();
    const zip = new File([new Uint8Array([80, 75, 3, 4])], 'WhatsApp Chat - Layla Haddad.zip', { type: 'application/zip' });
    await user.upload(screen.getByLabelText('Upload a file'), zip);
    await next(user);
    await waitFor(() => expect(onChat).toHaveBeenCalledWith({ file: zip }));
    expect(api.preview).not.toHaveBeenCalled();
  });
  it('text that is a WhatsApp chat is handed to the chat import with the same text', async () => {
    const { api, onChat, user } = setup({ preview: { ok: true, kind: 'chat', message: 'This looks like a WhatsApp chat.' } });
    await paste(user, '[01/12/2026, 09:15] Layla Haddad: Hello');
    await waitFor(() => expect(onChat).toHaveBeenCalledWith({ text: '[01/12/2026, 09:15] Layla Haddad: Hello' }));
    expect(api.add).not.toHaveBeenCalled();
  });
  it('NEGATIVE: Tovira could not tell what it is: one question, never a guess; the answer goes back with the same text', async () => {
    const { api, user } = setup({ preview: [{ ok: true, kind: 'unsure', message: 'Tovira could not tell what this is. Is it an email or a call?' }, CALL] });
    await paste(user, 'some lines');
    expect(await screen.findByRole('heading', { name: 'Is this an email or a call?' })).toBeInTheDocument();
    expect(step()).toBe('what');
    expect(screen.getAllByRole('button').map((b) => b.textContent)).toEqual(expect.arrayContaining(['An email', 'A call']));
    await user.click(screen.getByRole('button', { name: 'A call' }));
    await waitFor(() => expect(api.preview).toHaveBeenCalledTimes(2));
    expect(api.preview.mock.calls[1]![1]).toEqual({ kind: 'call_transcript' });
    expect(text(api.preview.mock.calls[1]![0])).toBe('some lines');
    expect(await screen.findByRole('heading', { name: 'Who is speaking?' })).toBeInTheDocument();
  });
});

describe('[P101] an email thread', () => {
  it('who is the client: each person with their address; then what was found, the attachments, the count, and the tick', async () => {
    const { api, onAdded, user } = setup();
    await paste(user);
    expect(await screen.findByRole('heading', { name: 'Who is the client?' })).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: /^Layla Haddad/ })).toHaveTextContent('layla@haddad.example');
    await pick(user, /^Layla Haddad/);
    await next(user);
    // the rep's own address was recognised, so "Which one is you?" is not asked
    expect(screen.queryByRole('heading', { name: 'Which one is you?' })).toBeNull();
    expect(step()).toBe('confirm');
    expect(screen.getByTestId('source-found')).toHaveTextContent('3 emails from Layla Haddad and Sam Karimi');
    expect(screen.getByTestId('source-attachments')).toHaveTextContent('quote-v2.pdf');
    expect(screen.getByTestId('source-attachments')).toHaveTextContent('Attachments are not read.');
    expect(screen.getByTestId('source-uses')).toHaveTextContent('This will use about 3 messages. You have 10,000 left.');
    const add = screen.getByRole('button', { name: 'Add' });
    expect(add).toBeDisabled();
    await user.click(screen.getByLabelText("I may add these emails or this call to Tovira. They hold other people's words."));
    await user.click(add);
    await waitFor(() => expect(onAdded).toHaveBeenCalledWith({ clientId: 'c7', clientName: 'Layla Haddad', messages: 3, waiting: false, kind: 'email' }));
    expect(api.add.mock.calls[0]![1]).toEqual({ consent: true, clientKey: 'layla@haddad.example' });
    expect(text(api.add.mock.calls[0]![0])).toBe('From: Layla Haddad\n\nCould you send the revised quote?');
    expect(document.body.textContent).not.toMatch(/AED|USD|\$|\bcosts?\b|—/i);
  });
  // [P104 · owner, 23 Dec] "'Who is the client?': when the other person's email address matches exactly one existing
  // client, pre-select them. The rep still confirms."
  it('[P104] the person whose address is already a client is preselected, with a line saying why; the rep still continues', async () => {
    const { api, user } = setup({ preview: { ...EMAIL, suggestedClient: { key: 'layla@haddad.example', clientName: 'L. Haddad' } } });
    await paste(user);
    expect(await screen.findByRole('heading', { name: 'Who is the client?' })).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: /^Layla Haddad/ })).toBeChecked();
    expect(screen.getByTestId('client-suggested')).toHaveTextContent('This address is already your client L. Haddad. Check it is right, then continue.');
    expect(api.add).not.toHaveBeenCalled(); // nothing is added until the rep goes on
    await next(user);
    expect(step()).toBe('confirm');
  });
  it('[P104] NEGATIVE: with no suggestion nobody is preselected and there is no such line', async () => {
    const { user } = setup();
    await paste(user);
    expect(await screen.findByRole('heading', { name: 'Who is the client?' })).toBeInTheDocument();
    for (const r of screen.getAllByRole('radio')) expect(r).not.toBeChecked();
    expect(screen.queryByTestId('client-suggested')).toBeNull();
  });
  it('[P104] NEGATIVE: a suggestion that names someone who cannot be chosen is ignored', async () => {
    const { user } = setup({ preview: { ...EMAIL, suggestedClient: { key: 'omar@aziz.example', clientName: 'Omar Aziz' } } });
    await paste(user);
    expect(await screen.findByRole('heading', { name: 'Who is the client?' })).toBeInTheDocument();
    for (const r of screen.getAllByRole('radio')) expect(r).not.toBeChecked();
    expect(screen.queryByTestId('client-suggested')).toBeNull();
  });
  it('NEGATIVE: someone only copied in is shown as "Copied in" and cannot be chosen; the rep cannot be the client; nothing is chosen for the rep', async () => {
    const { user } = setup();
    await paste(user);
    await screen.findByRole('heading', { name: 'Who is the client?' });
    expect(screen.getAllByRole('radio').filter((r) => r.getAttribute('aria-checked') === 'true')).toEqual([]);
    const copied = screen.getByRole('radio', { name: /^Omar Aziz/ });
    expect(copied).toHaveTextContent('Copied in');
    expect(copied).toBeDisabled();
    expect(screen.getByRole('radio', { name: /^Sam Karimi/ })).toBeDisabled();
    await next(user); // nothing chosen
    expect(screen.getByRole('alert')).toHaveTextContent('Choose who the client is.');
    expect(step()).toBe('client');
  });
  it('the rep is not recognised: "Which one is you?", the same list without the chosen client', async () => {
    const unknown: EmailPreview = { ...EMAIL, questions: [{ kind: 'client' }, { kind: 'rep' }], participants: EMAIL.participants.map((p) => ({ ...p, isYou: false })) };
    const { api, user } = setup({ preview: unknown });
    await paste(user);
    await pick(user, /^Layla Haddad/);
    await next(user);
    expect(screen.getByRole('heading', { name: 'Which one is you?' })).toBeInTheDocument();
    expect(screen.queryByRole('radio', { name: /^Layla Haddad/ })).toBeNull();
    await next(user);
    expect(screen.getByRole('alert')).toHaveTextContent('Choose which one is you.');
    await pick(user, /^Sam Karimi/);
    await next(user);
    await user.click(screen.getByRole('checkbox'));
    await user.click(screen.getByRole('button', { name: 'Add' }));
    await waitFor(() => expect(api.add).toHaveBeenCalled());
    expect(api.add.mock.calls[0]![1]).toEqual({ consent: true, clientKey: 'layla@haddad.example', repKey: 'sam@karimi.example' });
  });
  it('NEGATIVE: an email with no date: the rep is asked, naming its sender; Tovira never guesses a date', async () => {
    const undated: EmailPreview = { ...EMAIL, questions: [{ kind: 'client' }, { kind: 'date', emailIndex: 2 }], emails: EMAIL.emails.map((e) => (e.index === 2 ? { ...e, sentAt: null } : e)) };
    const { api, user } = setup({ preview: undated });
    await paste(user);
    await pick(user, /^Layla Haddad/);
    await next(user);
    expect(screen.getByRole('heading', { name: 'When was this email sent?' })).toBeInTheDocument();
    expect(screen.getByTestId('add-source')).toHaveTextContent('Tovira never guesses a date.');
    const date = screen.getByLabelText('The email from Layla Haddad');
    expect(date).toHaveValue('');
    await next(user);
    expect(screen.getByRole('alert')).toHaveTextContent('Say when this happened. Tovira never guesses a date.');
    expect(step()).toBe('date');
    fireEvent.change(date, { target: { value: '2026-12-02' } });
    await next(user);
    await user.click(screen.getByRole('checkbox'));
    await user.click(screen.getByRole('button', { name: 'Add' }));
    await waitFor(() => expect(api.add).toHaveBeenCalled());
    expect(api.add.mock.calls[0]![1]).toEqual({ consent: true, clientKey: 'layla@haddad.example', dates: { 2: '2026-12-02' } });
  });
  it('one email, no attachments: singular, and no attachments line', async () => {
    const one: EmailPreview = { ...EMAIL, emails: [EMAIL.emails[0]!], participants: [{ ...EMAIL.participants[0]! }, { ...EMAIL.participants[1]!, wrote: false }], attachments: [], messages: 1, line: 'This will use about 1 message. You have 10,000 left.' };
    const { user } = setup({ preview: one });
    await paste(user);
    await pick(user, /^Layla Haddad/);
    await next(user);
    expect(screen.getByTestId('source-found')).toHaveTextContent('1 email from Layla Haddad');
    expect(screen.queryByTestId('source-attachments')).toBeNull();
    expect(screen.getByTestId('source-uses')).toHaveTextContent('This will use about 1 message. You have 10,000 left.');
  });
});

describe('[P101] a call transcript', () => {
  it('"Speaker 1 / Speaker 2": name the speakers, the client, yourself, the date; then confirm', async () => {
    const { api, onAdded, user } = setup({ preview: CALL, add: { ok: true, clientId: 'c7', clientName: 'Layla Haddad', messages: 5, waiting: false } });
    await paste(user, 'Speaker 1: Thanks for making time.\nSpeaker 2: We need delivery before March.');
    expect(await screen.findByRole('heading', { name: 'Who is speaking?' })).toBeInTheDocument();
    await user.type(screen.getByLabelText('Speaker 1 is…'), 'Sam Karimi');
    await user.type(screen.getByLabelText('Speaker 2 is…'), 'Layla Haddad');
    await next(user);
    expect(screen.getByRole('heading', { name: 'Who is the client?' })).toBeInTheDocument();
    expect(screen.getAllByRole('radio').map((r) => r.textContent)).toEqual(['Sam Karimi', 'Layla Haddad']); // by the names just given
    await pick(user, /^Layla Haddad/);
    await next(user);
    expect(screen.getByRole('heading', { name: 'Which one is you?' })).toBeInTheDocument();
    expect(screen.getAllByRole('radio').map((r) => r.textContent)).toEqual(['Sam Karimi']);
    await pick(user, /^Sam Karimi/);
    await next(user);
    expect(screen.getByRole('heading', { name: 'When was the call?' })).toBeInTheDocument();
    expect(screen.getByTestId('add-source')).toHaveTextContent('Tovira never guesses a date.');
    fireEvent.change(screen.getByLabelText('Date of the call'), { target: { value: '2026-12-03' } });
    fireEvent.change(screen.getByLabelText('Start time (optional)'), { target: { value: '14:00' } });
    await next(user);
    expect(screen.getByTestId('source-found')).toHaveTextContent('5 turns, 2 speakers');
    expect(screen.getByTestId('source-uses')).toHaveTextContent('This will use about 5 messages. You have 4,200 left.');
    await user.click(screen.getByRole('checkbox'));
    await user.click(screen.getByRole('button', { name: 'Add' }));
    await waitFor(() => expect(onAdded).toHaveBeenCalledWith({ clientId: 'c7', clientName: 'Layla Haddad', messages: 5, waiting: false, kind: 'call' }));
    expect(api.add.mock.calls[0]![1]).toEqual({
      consent: true, speakerNames: { 'Speaker 1': 'Sam Karimi', 'Speaker 2': 'Layla Haddad' }, clientSpeaker: 'Speaker 2', repSpeaker: 'Speaker 1', callDate: '2026-12-03', callStartTime: '14:00',
    });
  });
  it('NEGATIVE: a placeholder such as "Speaker 1" is not accepted as a name, and neither is an empty box', async () => {
    const { user } = setup({ preview: CALL });
    await paste(user, 'Speaker 1: Hello');
    await user.type(await screen.findByLabelText('Speaker 1 is…'), 'speaker 1');
    await user.type(screen.getByLabelText('Speaker 2 is…'), 'Layla Haddad');
    await next(user);
    expect(screen.getByRole('alert')).toHaveTextContent('Give each speaker their real name. A placeholder such as "Speaker 1" is not a name.');
    expect(step()).toBe('speakers');
    await user.clear(screen.getByLabelText('Speaker 1 is…'));
    await next(user);
    expect(step()).toBe('speakers');
    await user.type(screen.getByLabelText('Speaker 1 is…'), 'Speaker 2');
    await next(user);
    expect(step()).toBe('speakers');
  });
  it('NEGATIVE: no date in the file: nothing is filled in for the rep, and the call cannot go on without one; the time is optional', async () => {
    const { api, user } = setup({ preview: CALL });
    await paste(user, 'Speaker 1: Hello');
    await user.type(await screen.findByLabelText('Speaker 1 is…'), 'Sam Karimi');
    await user.type(screen.getByLabelText('Speaker 2 is…'), 'Layla Haddad');
    await next(user);
    await pick(user, /^Layla Haddad/);
    await next(user);
    await pick(user, /^Sam Karimi/);
    await next(user);
    expect(screen.getByLabelText('Date of the call')).toHaveValue('');
    await next(user);
    expect(screen.getByRole('alert')).toHaveTextContent('Say when this happened. Tovira never guesses a date.');
    fireEvent.change(screen.getByLabelText('Date of the call'), { target: { value: '2026-12-03' } });
    await next(user);
    await user.click(screen.getByRole('checkbox'));
    await user.click(screen.getByRole('button', { name: 'Add' }));
    await waitFor(() => expect(api.add).toHaveBeenCalled());
    expect(api.add.mock.calls[0]![1]).not.toHaveProperty('callStartTime');
  });
  it('speakers the file already names are not asked for again', async () => {
    const named: CallPreview = { ...CALL, questions: [{ kind: 'client' }, { kind: 'rep' }], speakers: [{ label: 'Sam Karimi', generic: false, turns: 3 }, { label: 'Layla Haddad', generic: false, turns: 1 }], callDate: '2026-12-03', callStartTime: '14:00' };
    const { api, user } = setup({ preview: named });
    await paste(user, 'Sam Karimi: Hello');
    expect(await screen.findByRole('heading', { name: 'Who is the client?' })).toBeInTheDocument();
    await pick(user, /^Layla Haddad/);
    await next(user);
    await pick(user, /^Sam Karimi/);
    await next(user);
    expect(screen.getByTestId('source-found')).toHaveTextContent('4 turns, 2 speakers');
    await user.click(screen.getByRole('checkbox'));
    await user.click(screen.getByRole('button', { name: 'Add' }));
    await waitFor(() => expect(api.add).toHaveBeenCalled());
    // the date the file itself carries is the server's to use; the rep was not asked, so nothing is sent for it
    expect(api.add.mock.calls[0]![1]).toEqual({ consent: true, clientSpeaker: 'Layla Haddad', repSpeaker: 'Sam Karimi' });
  });
});

describe('[P101] what the server can answer', () => {
  it('NEGATIVE: longer than one item can be: the kind words, and the text is still in the box', async () => {
    const msg = 'This is longer than Tovira can read in one go. Your text is still here. Split it into two or more parts and add each one.';
    const { api, user } = setup({ preview: { ok: false, error: 'item_too_long', message: msg } });
    await paste(user, 'a very long call');
    expect(await screen.findByTestId('source-problem')).toHaveTextContent(msg);
    expect(screen.getByLabelText('Paste it here')).toHaveValue('a very long call');
    expect(step()).toBe('input');
    expect(api.add).not.toHaveBeenCalled();
  });
  it('NEGATIVE: a file Tovira cannot read, or one that is too large: the server\'s words', async () => {
    const { user } = setup({ preview: [{ ok: false, error: 'unreadable', message: 'That file is a recording. Tovira reads the transcript, not the audio.' }, { ok: false, error: 'too_large', message: 'That file is too large for Tovira to read. Try a smaller file, or paste the text.' }] });
    await paste(user, 'x');
    expect(await screen.findByTestId('source-problem')).toHaveTextContent('That file is a recording. Tovira reads the transcript, not the audio.');
    await next(user);
    await waitFor(() => expect(screen.getByTestId('source-problem')).toHaveTextContent('That file is too large for Tovira to read.'));
  });
  it('not enough messages left: it will wait, nothing is lost, and it can still be added', async () => {
    const { onAdded, user } = setup({ preview: { ...EMAIL, messagesLeft: 1, line: 'This will use about 3 messages. You have 1 left.', notEnough: true }, add: { ok: true, clientId: 'c7', clientName: 'Layla Haddad', messages: 3, waiting: true } });
    await paste(user);
    await pick(user, /^Layla Haddad/);
    await next(user);
    expect(screen.getByTestId('source-uses')).toHaveTextContent('This will use about 3 messages. You have 1 left.');
    expect(screen.getByTestId('source-will-wait')).toHaveTextContent('You do not have enough messages left, so this will wait. Nothing is lost.');
    await user.click(screen.getByRole('checkbox'));
    await user.click(screen.getByRole('button', { name: 'Add' }));
    await waitFor(() => expect(onAdded).toHaveBeenCalledWith({ clientId: 'c7', clientName: 'Layla Haddad', messages: 3, waiting: true, kind: 'email' }));
  });
  it('the server sent no line (messages left not known): the count alone, from what the app knows', async () => {
    const bare: EmailPreview = { ...EMAIL, messagesLeft: undefined, line: undefined };
    const { user } = setup({ preview: bare });
    await paste(user);
    await pick(user, /^Layla Haddad/);
    await next(user);
    expect(screen.getByTestId('source-uses').textContent).toBe('This will use about 3 messages.');
  });
  it('NEGATIVE: the same name as an existing client is a question, never a join: "No, a new client" is preselected', async () => {
    const same: AddResult = { ok: false, error: 'same_person', message: 'Is this the same person?', candidates: [{ id: 'c1', name: 'Layla Haddad', company: 'Haddad Trading' }], defaultAnswer: 'new' };
    const { api, onAdded, user } = setup({ add: [same, ADDED] });
    await paste(user);
    await pick(user, /^Layla Haddad/);
    await next(user);
    await user.click(screen.getByRole('checkbox'));
    await user.click(screen.getByRole('button', { name: 'Add' }));
    expect(await screen.findByRole('heading', { name: 'Is this the same person?' })).toBeInTheDocument();
    expect(onAdded).not.toHaveBeenCalled();
    expect(screen.getByRole('radio', { name: 'No, a new client' })).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByRole('radio', { name: /^Yes, Layla Haddad/ })).toHaveTextContent('Haddad Trading');
    expect(screen.getByRole('radio', { name: /^Yes, Layla Haddad/ })).toHaveAttribute('aria-checked', 'false');
    await next(user);
    await waitFor(() => expect(onAdded).toHaveBeenCalled());
    expect(api.add.mock.calls[1]![1]).toEqual({ consent: true, clientKey: 'layla@haddad.example', samePerson: 'new' });
  });
  it('"Yes" sends that client, and only because the rep said so', async () => {
    const same: AddResult = { ok: false, error: 'same_person', message: 'Is this the same person?', candidates: [{ id: 'c1', name: 'Layla Haddad', company: null }], defaultAnswer: 'new' };
    const { api, user } = setup({ add: [same, ADDED] });
    await paste(user);
    await pick(user, /^Layla Haddad/);
    await next(user);
    await user.click(screen.getByRole('checkbox'));
    await user.click(screen.getByRole('button', { name: 'Add' }));
    await pick(user, /^Yes, Layla Haddad/);
    await next(user);
    await waitFor(() => expect(api.add).toHaveBeenCalledTimes(2));
    expect(api.add.mock.calls[1]![1]).toMatchObject({ samePerson: 'c1' });
  });
  it('an answer is still needed: back to that question, with the server\'s words', async () => {
    const { user } = setup({ add: [{ ok: false, error: 'answer_needed', question: 'client_needed', message: 'That person was only copied in. Choose someone who wrote or received the emails.' }] });
    await paste(user);
    await pick(user, /^Layla Haddad/);
    await next(user);
    await user.click(screen.getByRole('checkbox'));
    await user.click(screen.getByRole('button', { name: 'Add' }));
    await waitFor(() => expect(step()).toBe('client'));
    expect(screen.getByRole('alert')).toHaveTextContent('That person was only copied in. Choose someone who wrote or received the emails.');
  });
  it('a date is still needed for one email: back to the date question for that email', async () => {
    const { api, user } = setup({ add: [{ ok: false, error: 'answer_needed', question: 'date_needed', message: 'Say when this happened. Tovira never guesses a date.', emailIndex: 1 }, ADDED] });
    await paste(user);
    await pick(user, /^Layla Haddad/);
    await next(user);
    await user.click(screen.getByRole('checkbox'));
    await user.click(screen.getByRole('button', { name: 'Add' }));
    await waitFor(() => expect(step()).toBe('date'));
    fireEvent.change(screen.getByLabelText('The email from Sam Karimi'), { target: { value: '2026-12-01' } });
    await next(user);
    await user.click(screen.getByRole('button', { name: 'Add' }));
    await waitFor(() => expect(api.add).toHaveBeenCalledTimes(2));
    expect(api.add.mock.calls[1]![1]).toMatchObject({ dates: { 1: '2026-12-01' } });
  });
  it('the thread gives the client only as an address: "What is the client called?", and the name goes back', async () => {
    const { api, onAdded, user } = setup({ add: [{ ok: false, error: 'answer_needed', question: 'client_name_needed', message: 'What is the client called?' }, ADDED] });
    await paste(user);
    await pick(user, /^Layla Haddad/);
    await next(user);
    await user.click(screen.getByRole('checkbox'));
    await user.click(screen.getByRole('button', { name: 'Add' }));
    expect(await screen.findByRole('heading', { name: 'What is the client called?' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Continue' })).toBeDisabled();
    await user.type(screen.getByLabelText('Client name'), 'Layla Haddad');
    await next(user);
    await waitFor(() => expect(onAdded).toHaveBeenCalled());
    expect(api.add.mock.calls[1]![1]).toMatchObject({ clientName: 'Layla Haddad', consent: true });
  });
  it('the first thing a rep ever adds: the notice as the server words it; agreeing sends it again with the acknowledgement', async () => {
    const notice = 'Only upload chats you have the right to share.';
    const { api, onAdded, user } = setup({ add: [{ ok: false, error: 'acknowledgement_required', notice }, ADDED] });
    await paste(user);
    await pick(user, /^Layla Haddad/);
    await next(user);
    await user.click(screen.getByRole('checkbox'));
    await user.click(screen.getByRole('button', { name: 'Add' }));
    const box = await screen.findByTestId('source-first-ack');
    expect(box).toHaveTextContent(notice);
    expect(onAdded).not.toHaveBeenCalled();
    await user.click(within(box).getByRole('button', { name: 'I have the right to upload this. Continue' }));
    await waitFor(() => expect(onAdded).toHaveBeenCalled());
    expect(api.add.mock.calls[1]![1]).toEqual({ consent: true, firstImportAck: true, clientKey: 'layla@haddad.example' });
  });
  it('NEGATIVE: "Not now" on the notice sends nothing more', async () => {
    const { api, user } = setup({ add: [{ ok: false, error: 'acknowledgement_required', notice: 'Only upload chats you have the right to share.' }] });
    await paste(user);
    await pick(user, /^Layla Haddad/);
    await next(user);
    await user.click(screen.getByRole('checkbox'));
    await user.click(screen.getByRole('button', { name: 'Add' }));
    await user.click(await screen.findByRole('button', { name: 'Not now' }));
    expect(screen.queryByTestId('source-first-ack')).toBeNull();
    expect(api.add).toHaveBeenCalledTimes(1);
  });
  it('NEGATIVE: the server asks for the tick: its words are shown and nothing is added', async () => {
    const { onAdded, user } = setup({ add: { ok: false, error: 'consent_required', message: "Emails and calls hold other people's words. Confirm you may add them before Tovira reads them." } });
    await paste(user);
    await pick(user, /^Layla Haddad/);
    await next(user);
    await user.click(screen.getByRole('checkbox'));
    await user.click(screen.getByRole('button', { name: 'Add' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Confirm you may add them before Tovira reads them.');
    expect(onAdded).not.toHaveBeenCalled();
  });
  it('already here: "This is already here. Nothing was added or counted again."', async () => {
    const { onAdded, user } = setup({ add: { ok: true, duplicate: true, clientId: 'c7', message: 'This is already here. Nothing was added or counted again.' } });
    await paste(user);
    await pick(user, /^Layla Haddad/);
    await next(user);
    await user.click(screen.getByRole('checkbox'));
    await user.click(screen.getByRole('button', { name: 'Add' }));
    expect(await screen.findByTestId('source-duplicate')).toHaveTextContent('This is already here. Nothing was added or counted again.');
    expect(onAdded).not.toHaveBeenCalled();
  });
  it('Back returns to the question before, and Cancel leaves', async () => {
    const { onCancel, user } = setup({ preview: CALL });
    await throughCall(user);
    expect(step()).toBe('confirm');
    await user.click(screen.getByRole('button', { name: 'Back' }));
    expect(step()).toBe('date');
    expect(screen.getByLabelText('Date of the call')).toHaveValue('2026-12-03'); // the answer is kept
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onCancel).toHaveBeenCalled();
  });
});

describe('[P101] a file the rep sent to Tovira\'s WhatsApp number (the link /app?source=<id>)', () => {
  it('the text is in the box and is looked at straight away; its name and its id go with both requests', async () => {
    const { api, onAdded, user } = setup({ props: { initialText: 'From: Layla Haddad\n\nHello Sam', initialFileName: 'thread.eml', stagedId: 'src-1234' } });
    expect(await screen.findByRole('heading', { name: 'Who is the client?' })).toBeInTheDocument();
    expect(api.preview).toHaveBeenCalledTimes(1);
    expect(text(api.preview.mock.calls[0]![0])).toBe('From: Layla Haddad\n\nHello Sam');
    expect(api.preview.mock.calls[0]![1]).toEqual({ fileName: 'thread.eml', stagedId: 'src-1234' });
    await pick(user, /^Layla Haddad/);
    await next(user);
    await user.click(screen.getByRole('checkbox'));
    await user.click(screen.getByRole('button', { name: 'Add' }));
    await waitFor(() => expect(onAdded).toHaveBeenCalled());
    expect(api.add.mock.calls[0]![1]).toEqual({ fileName: 'thread.eml', stagedId: 'src-1234', consent: true, clientKey: 'layla@haddad.example' });
  });
  it('NEGATIVE: it cannot be read: the box still holds the text, with the server\'s words', async () => {
    setup({ preview: { ok: false, error: 'unreadable', message: 'There is nothing here for Tovira to read.' }, props: { initialText: 'hello', stagedId: 'src-1234' } });
    expect(await screen.findByTestId('source-problem')).toHaveTextContent('There is nothing here for Tovira to read.');
    expect(screen.getByLabelText('Paste it here')).toHaveValue('hello');
  });
  it('NEGATIVE: without a text to start from, nothing is sent until the rep continues', () => {
    const { api } = setup();
    expect(api.preview).not.toHaveBeenCalled();
  });
});
