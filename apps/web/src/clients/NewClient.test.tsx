import { describe, it, expect, vi } from 'vitest';
import { render, screen, waitFor, within, fireEvent } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { NewClient, type NewClientApi } from './NewClient.js';

// [P57 · owner] Clients → "+ New client": Type it, Record a voice note, Import a WhatsApp chat. The voice flow shows a
// confirm step and creates nothing before the tap; a duplicate name or phone is a question, never a merge.
const client = (id: string, name: string) => ({ id, name, phone: null, createdAt: 1 });
function setup(over: Partial<NewClientApi> = {}, draft: Awaited<ReturnType<NewClientApi['voiceDraft']>> = { ok: true, transcript: "Just met Sara Khan from Emaar, she wants a 3-bed, I said I'd send options by Thursday.", suggestion: { name: 'Sara Khan', company: 'Emaar', phone: null } }, extra: Partial<Parameters<typeof NewClient>[0]> = {}) {
  const api: NewClientApi = {
    createNew: vi.fn(async (i) => ({ ok: true as const, client: client('new1', i.name) })),
    createPasteNote: vi.fn(async () => ({})),
    voiceDraft: vi.fn(async () => draft),
    ...over,
  };
  const blob = new Blob(['audio']);
  const startRecorder = vi.fn(async () => ({ ok: true as const, stop: async () => blob }));
  const onSaveRecording = vi.fn(async () => undefined);
  const onDone = vi.fn();
  const onImportChat = vi.fn();
  render(<NewClient open onClose={vi.fn()} api={api} startRecorder={startRecorder} onSaveRecording={onSaveRecording} onDone={onDone} onImportChat={onImportChat} onImportSeveral={vi.fn()} {...extra} />);
  return { api, blob, onSaveRecording, onDone, onImportChat, user: userEvent.setup() };
}

describe('[P57] + New client', () => {
  it('offers Type it, Record a voice note, and Import a WhatsApp chat (the existing flow)', async () => {
    const { user, onImportChat } = setup();
    expect(screen.getByRole('heading', { name: 'New client' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^Type it/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^Record a voice note/ })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /^Import a WhatsApp chat/ }));
    expect(onImportChat).toHaveBeenCalled();
  });

  it('Type it with only a name: the client is created and no note is sent', async () => {
    const { user, api, onDone } = setup();
    await user.click(screen.getByRole('button', { name: /^Type it/ }));
    expect(screen.getByLabelText('Notes')).toHaveAttribute('placeholder', 'What do you know? Needs, budget, dates, what you promised.');
    await user.type(screen.getByLabelText('Name'), 'Sara Khan');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(onDone).toHaveBeenCalledWith('new1', expect.objectContaining({ name: 'Sara Khan' })));
    expect(api.createNew).toHaveBeenCalledWith(expect.objectContaining({ name: 'Sara Khan', confirmDuplicate: false }));
    expect(api.createPasteNote).not.toHaveBeenCalled();
  });

  it('Type it with fields and a note: the note goes through the pasted-note path for the new client', async () => {
    const { user, api } = setup();
    await user.click(screen.getByRole('button', { name: /^Type it/ }));
    await user.type(screen.getByLabelText('Name'), 'Sara Khan');
    await user.type(screen.getByLabelText('Company'), 'Emaar');
    await user.type(screen.getByLabelText('Role'), 'Head of leasing');
    await user.type(screen.getByLabelText('Notes'), "Wants a 3-bed. I said I'd send options by Thursday.");
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(api.createPasteNote).toHaveBeenCalledWith('new1', "Wants a 3-bed. I said I'd send options by Thursday."));
    expect(api.createNew).toHaveBeenCalledWith(expect.objectContaining({ company: 'Emaar', title: 'Head of leasing' }));
  });

  // [P101 · owner, Prompt 96, 22 Dec] pin moved: it said "notes over 5,000 characters ... and the import is offered"
  // ('This looks like a whole chat. A note holds up to 5,000 characters, and your text is still here.', with an "Import
  // a WhatsApp chat" button). A note now counts 1 message per 140 characters and one item can use at most 3,000
  // messages (420,000 characters); over that the rep is asked, kindly, to split it. Still nothing created, sent or lost.
  it('NEGATIVE: notes over 420,000 characters: nothing is created or sent, the text stays in the box, and the rep is asked to split it', async () => {
    const { user, api, onImportChat } = setup();
    await user.click(screen.getByRole('button', { name: /^Type it/ }));
    await user.type(screen.getByLabelText('Name'), 'Sara Khan');
    const long = 'x'.repeat(420_001);
    fireEvent.change(screen.getByLabelText('Notes'), { target: { value: long } });
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByTestId('note-too-long')).toHaveTextContent('This is longer than Tovira can read in one go. Your text is still here. Split it into two or more parts and add each one.');
    expect(api.createNew).not.toHaveBeenCalled();
    expect(api.createPasteNote).not.toHaveBeenCalled();
    expect(screen.getByLabelText('Notes')).toHaveValue(long);
    expect(screen.getByLabelText('Name')).toHaveValue('Sara Khan');
    expect(within(screen.getByTestId('note-too-long')).queryByRole('button')).toBeNull();
    expect(onImportChat).not.toHaveBeenCalled();
  });
  // [P101 · owner, Prompt 96, 22 Dec] what was over the old limit now goes through as an ordinary note
  it('a note of 5,001 characters is saved as a note (the 5,000 limit is gone)', async () => {
    const { user, api } = setup();
    await user.click(screen.getByRole('button', { name: /^Type it/ }));
    await user.type(screen.getByLabelText('Name'), 'Layla Haddad');
    const long = 'x'.repeat(5001);
    fireEvent.change(screen.getByLabelText('Notes'), { target: { value: long } });
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(api.createPasteNote).toHaveBeenCalledWith('new1', long));
    expect(screen.queryByTestId('note-too-long')).toBeNull();
  });
  // [P101 · owner, Prompt 96, 22 Dec] the count before reading: 1 message per 140 characters, with the messages left
  it('under Notes, once something is typed: "This will use about N messages. You have N left."', async () => {
    const { user } = setup({}, undefined, { messagesLeft: 4200 });
    await user.click(screen.getByRole('button', { name: /^Type it/ }));
    expect(screen.queryByTestId('uses-line')).toBeNull();
    fireEvent.change(screen.getByLabelText('Notes'), { target: { value: 'x'.repeat(13_440) } });
    expect(screen.getByTestId('uses-line')).toHaveTextContent('This will use about 96 messages. You have 4,200 left.');
    fireEvent.change(screen.getByLabelText('Notes'), { target: { value: 'Wants delivery in March.' } });
    // [P104 · owner, 23 Dec] Pin moved: "every email thread, call transcript, typed note and voice note uses at least 2 messages. Chats unchanged."
    expect(screen.getByTestId('uses-line')).toHaveTextContent('This will use about 2 messages. You have 4,200 left.');
  });
  it('NEGATIVE: messages left not known yet: only what it will use', async () => {
    const { user } = setup();
    await user.click(screen.getByRole('button', { name: /^Type it/ }));
    fireEvent.change(screen.getByLabelText('Notes'), { target: { value: 'Wants delivery in March.' } });
    // [P104 · owner, 23 Dec] Pin moved: "every email thread, call transcript, typed note and voice note uses at least 2 messages. Chats unchanged."
    expect(screen.getByTestId('uses-line').textContent).toBe('This will use about 2 messages.');
  });

  it('NEGATIVE: a duplicate is a question; "Add to Sara Khan" adds the note to her client and creates nothing; "Create new" makes a separate one', async () => {
    const createNew = vi.fn(async (i: { name: string; confirmDuplicate?: boolean }) => i.confirmDuplicate
      ? { ok: true as const, client: client('new2', i.name) }
      : { ok: false as const, duplicate: { id: 'c1', name: 'Sara Khan' }, message: 'You already have Sara Khan. Add this to Sara Khan instead?' });
    const { user, api, onDone } = setup({ createNew });
    await user.click(screen.getByRole('button', { name: /^Type it/ }));
    await user.type(screen.getByLabelText('Name'), 'sara khan');
    await user.type(screen.getByLabelText('Notes'), 'Budget 3M.');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('You already have Sara Khan. Add this to Sara Khan instead?')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Create new' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Add to Sara Khan' }));
    await waitFor(() => expect(onDone).toHaveBeenCalledWith('c1', null));
    expect(api.createPasteNote).toHaveBeenCalledWith('c1', 'Budget 3M.');
    expect(createNew).toHaveBeenCalledTimes(1);
  });

  it('"Create new" after the duplicate question creates a separate client', async () => {
    const createNew = vi.fn(async (i: { name: string; confirmDuplicate?: boolean }) => i.confirmDuplicate
      ? { ok: true as const, client: client('new2', i.name) }
      : { ok: false as const, duplicate: { id: 'c1', name: 'Sara Khan' }, message: 'You already have Sara Khan. Add this to Sara Khan instead?' });
    const { user, onDone } = setup({ createNew });
    await user.click(screen.getByRole('button', { name: /^Type it/ }));
    await user.type(screen.getByLabelText('Name'), 'Sara Khan');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await user.click(await screen.findByRole('button', { name: 'Create new' }));
    await waitFor(() => expect(onDone).toHaveBeenCalledWith('new2', expect.anything()));
    expect(createNew).toHaveBeenLastCalledWith(expect.objectContaining({ confirmDuplicate: true }));
  });

  it('a voice note with a clear name: the confirm step shows what was said and the name; nothing is created before the tap', async () => {
    const { user, api, blob, onSaveRecording, onDone } = setup();
    await user.click(screen.getByRole('button', { name: /^Record a voice note/ }));
    await user.click(await screen.findByRole('button', { name: '■ Stop' }));
    expect(await screen.findByRole('heading', { name: 'Check the client' })).toBeInTheDocument();
    expect(screen.getByTestId('voice-transcript')).toHaveTextContent('Just met Sara Khan from Emaar');
    expect(screen.getByLabelText('Name')).toHaveValue('Sara Khan');
    expect(screen.getByLabelText('Company')).toHaveValue('Emaar');
    expect(api.createNew).not.toHaveBeenCalled();
    expect(onSaveRecording).not.toHaveBeenCalled();
    await user.clear(screen.getByLabelText('Name'));
    await user.type(screen.getByLabelText('Name'), 'Sara Khan Al Marri');
    await user.click(screen.getByRole('button', { name: 'Create client' }));
    await waitFor(() => expect(onDone).toHaveBeenCalledWith('new1', expect.anything()));
    expect(api.createNew).toHaveBeenCalledWith(expect.objectContaining({ name: 'Sara Khan Al Marri', company: 'Emaar' }));
    expect(onSaveRecording).toHaveBeenCalledWith('new1', blob, expect.any(Number));
  });

  it('a voice note with no name heard asks "Who is this client?" and waits for one', async () => {
    const { user, api } = setup({}, { ok: true, transcript: 'They want the revised quote by Friday.', suggestion: { name: null, company: null, phone: null } });
    await user.click(screen.getByRole('button', { name: /^Record a voice note/ }));
    await user.click(await screen.findByRole('button', { name: '■ Stop' }));
    const name = await screen.findByLabelText('Who is this client?');
    expect(name).toHaveValue('');
    expect(screen.getByRole('button', { name: 'Create client' })).toBeDisabled();
    await user.type(name, 'Omar Haddad');
    expect(screen.getByRole('button', { name: 'Create client' })).toBeEnabled();
    expect(api.createNew).not.toHaveBeenCalled();
  });

  it('NEGATIVE: a transcription failure keeps the recording here and offers Try again; nothing is created', async () => {
    const voiceDraft = vi.fn()
      .mockResolvedValueOnce({ ok: false, kind: 'unavailable', message: "Couldn't transcribe that just now. Your recording is kept on this phone. Try again." })
      .mockResolvedValueOnce({ ok: true, transcript: 'Met Omar.', suggestion: { name: 'Omar', company: null, phone: null } });
    const { user, api } = setup({ voiceDraft });
    await user.click(screen.getByRole('button', { name: /^Record a voice note/ }));
    await user.click(await screen.findByRole('button', { name: '■ Stop' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Your recording is kept on this phone');
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByLabelText('Name')).toHaveValue('Omar');
    expect(api.createNew).not.toHaveBeenCalled();
  });
});

// [P58-P1 · owner] An unconfirmed voice recording stays on the device until Create client or Discard: it is saved to the
// phone's storage the moment the rep taps Stop (before transcription), survives closing the sheet or the app, and is
// offered again ("Finish your voice note") the next time + New client opens.
function memoryDrafts(initial: Array<{ id: string; clientId: string; blob: Blob; createdAt: number; attempts: number }> = []) {
  const rows = new Map(initial.map((r) => [r.id, r]));
  return {
    rows,
    put: vi.fn(async (r: { id: string; clientId: string; blob: Blob | Uint8Array; createdAt: number; attempts: number }) => { rows.set(r.id, r as never); }),
    list: vi.fn(async () => [...rows.values()]),
    delete: vi.fn(async (id: string) => { rows.delete(id); }),
  };
}
function setupDrafts(drafts: ReturnType<typeof memoryDrafts>, draft: Awaited<ReturnType<NewClientApi['voiceDraft']>> = { ok: true, transcript: 'Met Sara Khan from Emaar.', suggestion: { name: 'Sara Khan', company: 'Emaar', phone: null } }) {
  const api: NewClientApi = {
    createNew: vi.fn(async (i) => ({ ok: true as const, client: client('new1', i.name) })),
    createPasteNote: vi.fn(async () => ({})),
    voiceDraft: vi.fn(async () => draft),
  };
  const blob = new Blob(['audio']);
  const onSaveRecording = vi.fn(async () => undefined);
  const onDone = vi.fn();
  const onClose = vi.fn();
  render(<NewClient open onClose={onClose} api={api} drafts={drafts} startRecorder={async () => ({ ok: true as const, stop: async () => blob })} onSaveRecording={onSaveRecording} onDone={onDone} onImportChat={vi.fn()} onImportSeveral={vi.fn()} />);
  return { api, blob, onSaveRecording, onDone, onClose, user: userEvent.setup() };
}

describe('[P58-P1] an unconfirmed voice recording stays on the device', () => {
  it('saved on Stop, before transcription; kept when transcription fails', async () => {
    const drafts = memoryDrafts();
    const { user, blob } = setupDrafts(drafts, { ok: false, kind: 'unavailable', message: "Couldn't transcribe that just now. Your recording is kept on this phone. Try again." });
    await user.click(screen.getByRole('button', { name: /^Record a voice note/ }));
    await user.click(await screen.findByRole('button', { name: '■ Stop' }));
    await screen.findByRole('alert');
    expect(drafts.put).toHaveBeenCalledWith(expect.objectContaining({ blob }));
    expect(drafts.rows.size).toBe(1);
  });
  it('Create client hands it to the client\'s outbox, then removes the draft', async () => {
    const drafts = memoryDrafts();
    const { user, onSaveRecording, onDone } = setupDrafts(drafts);
    await user.click(screen.getByRole('button', { name: /^Record a voice note/ }));
    await user.click(await screen.findByRole('button', { name: '■ Stop' }));
    await user.click(await screen.findByRole('button', { name: 'Create client' }));
    await waitFor(() => expect(onDone).toHaveBeenCalled());
    expect(onSaveRecording).toHaveBeenCalled();
    expect(drafts.rows.size).toBe(0);
  });
  it('Discard removes it', async () => {
    const drafts = memoryDrafts();
    const { user } = setupDrafts(drafts);
    await user.click(screen.getByRole('button', { name: /^Record a voice note/ }));
    await user.click(await screen.findByRole('button', { name: '■ Stop' }));
    await user.click(await screen.findByRole('button', { name: 'Discard' }));
    await waitFor(() => expect(drafts.rows.size).toBe(0));
  });
  it('NEGATIVE: closing the sheet without Create or Discard keeps it', async () => {
    const drafts = memoryDrafts();
    const { user, onClose } = setupDrafts(drafts);
    await user.click(screen.getByRole('button', { name: /^Record a voice note/ }));
    await user.click(await screen.findByRole('button', { name: '■ Stop' }));
    await screen.findByRole('button', { name: 'Create client' });
    await user.keyboard('{Escape}');
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(drafts.rows.size).toBe(1);
  });
  it('a kept recording is offered next time: "Finish your voice note" transcribes it and shows the confirm step', async () => {
    const kept = new Blob(['kept audio']);
    const drafts = memoryDrafts([{ id: 'd1', clientId: '', blob: kept, createdAt: Date.parse('2026-10-29T09:00:00Z'), attempts: 0 }]);
    const { user, api } = setupDrafts(drafts);
    await user.click(await screen.findByRole('button', { name: /^Finish your voice note/ }));
    expect(await screen.findByRole('heading', { name: 'Check the client' })).toBeInTheDocument();
    expect(api.voiceDraft).toHaveBeenCalledWith(kept);
    expect(screen.getByLabelText('Name')).toHaveValue('Sara Khan');
  });
});

// [P101 · owner, Prompt 96, 22 Dec] One more way in: an email thread or a call transcript, pasted or uploaded. Every
// option the sheet had stays. Invented people only.
describe('[P101] + New client: Add an email or a call', () => {
  const EMAIL = {
    ok: true as const, kind: 'email' as const, questions: [{ kind: 'client' as const }],
    participants: [
      { key: 'layla@haddad.example', name: 'Layla Haddad', email: 'layla@haddad.example', wrote: true, copiedOnly: false, isYou: false },
      { key: 'sam@karimi.example', name: 'Sam Karimi', email: 'sam@karimi.example', wrote: true, copiedOnly: false, isYou: true },
    ],
    emails: [{ index: 0, from: 'Layla Haddad', sentAt: '2026-12-01T09:15', subject: 'Quote', forwarded: false }],
    attachments: [], messages: 1, messagesLeft: 4200, line: 'This will use about 1 message. You have 4,200 left.',
  };
  const sources = () => ({ preview: vi.fn(async () => EMAIL), add: vi.fn(async () => ({ ok: true as const, clientId: 'c7', clientName: 'Layla Haddad', messages: 1, waiting: false })) });

  it('the sheet keeps every option and adds "Add an email or a call", with its hint', () => {
    setup({}, undefined, { sources: sources() });
    const names = screen.getAllByRole('button').map((b) => b.querySelector('span')?.textContent).filter(Boolean);
    expect(names).toEqual(['Type it', 'Record a voice note', 'Import a WhatsApp chat', 'Add an email or a call', 'Import several chats']);
    expect(screen.getByRole('button', { name: /^Add an email or a call/ })).toHaveTextContent('Paste it or upload a file. You say who the client is.');
  });
  it('it opens the one flow; the rep says who the client is; adding it opens that client', async () => {
    const api = sources();
    const onSourceAdded = vi.fn();
    const { user, onDone } = setup({}, undefined, { sources: api, onSourceAdded });
    await user.click(screen.getByRole('button', { name: /^Add an email or a call/ }));
    expect(screen.getByRole('heading', { name: 'Add a chat, an email or a call' })).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Paste it here'), { target: { value: 'From: Layla Haddad\n\nHello Sam' } });
    await user.click(screen.getByRole('button', { name: 'Continue' }));
    await user.click(await screen.findByRole('radio', { name: /^Layla Haddad/ }));
    await user.click(screen.getByRole('button', { name: 'Continue' }));
    await user.click(screen.getByRole('checkbox'));
    await user.click(screen.getByRole('button', { name: 'Add' }));
    await waitFor(() => expect(onSourceAdded).toHaveBeenCalledWith({ clientId: 'c7', clientName: 'Layla Haddad', messages: 1, waiting: false, kind: 'email' }));
    // no client id went with it: the rep's answer, not a guess, says who it is
    expect((api.add.mock.calls[0] as unknown[])[1]).toEqual({ consent: true, clientKey: 'layla@haddad.example' });
    expect(onDone).not.toHaveBeenCalled();
  });
  it('a WhatsApp chat pasted there goes to the existing chat import', async () => {
    const api = { ...sources(), preview: vi.fn(async () => ({ ok: true as const, kind: 'chat' as const, message: '' })) };
    const { user, onImportChat } = setup({}, undefined, { sources: api });
    await user.click(screen.getByRole('button', { name: /^Add an email or a call/ }));
    fireEvent.change(screen.getByLabelText('Paste it here'), { target: { value: '[01/12/2026, 09:15] Layla Haddad: Hello' } });
    await user.click(screen.getByRole('button', { name: 'Continue' }));
    await waitFor(() => expect(onImportChat).toHaveBeenCalled());
  });
  // [P104 · owner, 23 Dec] "A chat pasted into the new Add screen carries its text into the chat import."
  it('[P104] the pasted chat is carried into the chat import: the rep does not paste it twice', async () => {
    const api = { ...sources(), preview: vi.fn(async () => ({ ok: true as const, kind: 'chat' as const, message: '' })) };
    const { user, onImportChat } = setup({}, undefined, { sources: api });
    await user.click(screen.getByRole('button', { name: /^Add an email or a call/ }));
    fireEvent.change(screen.getByLabelText('Paste it here'), { target: { value: '[01/12/2026, 09:15] Layla Haddad: Hello\n[01/12/2026, 09:16] Sam Karimi: Hi Layla' } });
    await user.click(screen.getByRole('button', { name: 'Continue' }));
    await waitFor(() => expect(onImportChat).toHaveBeenCalledWith({ text: '[01/12/2026, 09:15] Layla Haddad: Hello\n[01/12/2026, 09:16] Sam Karimi: Hi Layla' }));
  });
  it('[P104] NEGATIVE: "Import a WhatsApp chat" chosen from the menu carries nothing', async () => {
    const { user, onImportChat } = setup({}, undefined, { sources: sources() });
    await user.click(screen.getAllByRole('button', { name: /WhatsApp chat/i })[0]!);
    expect(onImportChat).toHaveBeenCalledTimes(1);
    expect(onImportChat.mock.calls[0]).toEqual([]);
  });
  it('a file sent to Tovira\'s WhatsApp number opens straight on the flow, with its text', async () => {
    const api = sources();
    setup({}, undefined, { sources: api, initialSource: { text: 'From: Layla Haddad\n\nHello Sam', fileName: 'thread.eml', stagedId: 'src-1234' } });
    expect(await screen.findByRole('heading', { name: 'Who is the client?' })).toBeInTheDocument();
    expect((api.preview.mock.calls[0] as unknown[])[1]).toEqual({ fileName: 'thread.eml', stagedId: 'src-1234' });
  });
  it('NEGATIVE: the file is no longer waiting: said kindly, and the box is there to add it', async () => {
    const api = sources();
    setup({}, undefined, { sources: api, initialSource: { text: '', notice: 'That file is no longer waiting. Send it again or add it here.' } });
    expect(await screen.findByRole('status')).toHaveTextContent('That file is no longer waiting. Send it again or add it here.');
    expect(screen.getByLabelText('Paste it here')).toHaveValue('');
    expect(api.preview).not.toHaveBeenCalled();
  });
  it('NEGATIVE: without the sources service the sheet is as it was', () => {
    setup();
    expect(screen.queryByRole('button', { name: /^Add an email or a call/ })).toBeNull();
  });
});
