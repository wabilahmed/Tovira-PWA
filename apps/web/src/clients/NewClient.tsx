import { useEffect, useRef, useState } from 'react';
import { NoteTooLong, UsesLine, noteTooLong } from '../notes/noteLimit.js';
import { AddSource } from '../sources/AddSource.js';
import type { AddedSource, SourcesApi } from '../sources/sourcesClient.js';
import { Sheet, Button, ActionRow, TextInput, TextArea, Select } from '../ui/index.js';
import { RecordingTimer } from './page/RecordingTimer.js';
import { MAX_RECORDING_MS } from '../capture/recorder.js';
import { registerUnsavedSource } from '../pwa/unsavedWork.js';
import { INDUSTRY_OPTIONS } from '../access/RequestAccess.js';
import type { ClientSummary, CreateNewResult, NewClientInput, VoiceDraftResult } from './clientsClient.js';
import type { RecordingStore, PendingRecording } from '../capture/outbox.js';
import { useWhatsAppConnect } from '../whatsapp-connect/useWhatsAppConnect.js';

/**
 * [P57 · owner] Clients → "+ New client": three ways in, none needing a chat export.
 *  1. Type it: a name (required), phone, company, industry (the sign-up form's list), role, and one Notes box. Save
 *     creates the client, and the note goes through the ordinary pasted-note path.
 *  2. Record a voice note: the rep speaks freely; Tovira transcribes it and shows a confirm step (what they said, the
 *     suggested name, company and phone). Nothing is created until the rep taps Create client; the recording then goes
 *     through the ordinary voice-note path. No name heard: "Who is this client?".
 *  3. Import a WhatsApp chat: the existing flow (and "Import several chats" beside it).
 * When Connect WhatsApp exists for the rep, the sheet opens on two equal choices, "Connect WhatsApp" and "Send or
 * upload a chat" (the existing import, whose own row it replaces).
 * The same name or phone is a question, never a merge: "You already have Sara Khan. Add this to Sara Khan instead?".
 */
export interface NewClientApi {
  createNew(input: NewClientInput): Promise<CreateNewResult>;
  createPasteNote(clientId: string, text: string): Promise<unknown>;
  voiceDraft(blob: Blob): Promise<VoiceDraftResult>;
}
export type StartRecorder = () => Promise<{ ok: true; stop: () => Promise<Blob> } | { ok: false; message: string }>;

type Step = 'menu' | 'source' | 'type' | 'recording' | 'transcribing' | 'confirm' | 'duplicate';
type Fields = { name: string; phone: string; company: string; industry: string; title: string };
const EMPTY: Fields = { name: '', phone: '', company: '', industry: '', title: '' };
const TITLES: Record<Step, string> = { menu: 'New client', source: 'New client', type: 'Type it', recording: 'Record a voice note', transcribing: 'Record a voice note', confirm: 'Check the client', duplicate: 'Already a client' };
const NOTES_PROMPT = 'What do you know? Needs, budget, dates, what you promised.';
const INDUSTRIES = [{ value: '', label: 'Not set' }, ...INDUSTRY_OPTIONS.map((o) => ({ value: o.value as string, label: o.label }))];

export function NewClient({ open, onClose, api, startRecorder, onSaveRecording, onDone, onSent, onImportChat, onImportSeveral, onConnectWhatsApp, drafts, sources, messagesLeft, onSourceAdded, initialSource }: {
  open: boolean;
  onClose: () => void;
  api: NewClientApi;
  startRecorder: StartRecorder;
  /** The recording, into the outbox for this client: the ordinary voice-note upload. */
  onSaveRecording: (clientId: string, blob: Blob, recordedAt: number) => Promise<void>;
  /** Open the client: the new one, or the existing one the rep added this to. */
  onDone: (clientId: string, created: ClientSummary | null) => void;
  /** [P65] a voice note or a typed note was sent with it, so the app can say it is reading it */
  onSent?: (client: { id: string; name: string }, kind: 'voice' | 'typed') => void;
  /** [P104] With a seed: the chat the rep already pasted or chose in "Add a chat, an email or a call". */
  onImportChat: (seed?: { text?: string; file?: File }) => void;
  onImportSeveral: () => void;
  /** Connect WhatsApp, the second way to bring chats in (only offered when the feature exists for the rep). */
  onConnectWhatsApp?: () => void;
  /** [P58-P1] Where an unconfirmed recording waits on the device (its own IndexedDB store, never the upload outbox). */
  drafts?: RecordingStore;
  /** [P101 · owner, Prompt 96, 22 Dec] "Add an email or a call": the email and call service. Absent: the sheet as it was. */
  sources?: SourcesApi;
  /** [P101] the rep's messages left, for "This will use about N messages. You have N left." (null: not known yet) */
  messagesLeft?: number | null;
  /** [P101] an email or a call was added: open that client (the rep said who it is) */
  onSourceAdded?: (added: AddedSource) => void;
  /** [P101] a file the rep sent to Tovira's WhatsApp number (the link /app?source=<id>): the sheet opens on the flow
   *  with its text. `notice`: it is no longer waiting, said above an empty box. */
  initialSource?: { text: string; fileName?: string; stagedId?: string; notice?: string } | null;
}): JSX.Element {
  // Connect WhatsApp exists for this rep: two equal ways to bring chats in, at the top. Switched off: the sheet as it was.
  const connect = useWhatsAppConnect();
  const ways = !!connect.status && !!onConnectWhatsApp;
  const [step, setStep] = useState<Step>(initialSource && sources ? 'source' : 'menu');
  useEffect(() => { if (open && initialSource && sources) setStep('source'); }, [open, initialSource, sources]);
  const [source, setSource] = useState<'type' | 'voice'>('type');
  const [fields, setFields] = useState<Fields>(EMPTY);
  const [notes, setNotes] = useState('');
  const [transcript, setTranscript] = useState('');
  const [nameHeard, setNameHeard] = useState(false);
  const [duplicate, setDuplicate] = useState<{ id: string; name: string; message: string } | null>(null);
  const [created, setCreated] = useState<ClientSummary | null>(null); // the client exists; only the note is left to save
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [recStartedAt, setRecStartedAt] = useState<number | null>(null);
  const stopRef = useRef<(() => Promise<Blob>) | null>(null);
  const recording = useRef<{ blob: Blob; at: number; draftId?: string } | null>(null);
  const [kept, setKept] = useState<PendingRecording | null>(null); // [P58-P1] a recording left from last time

  // [P58-P1] Offer a recording kept from last time (closed without Create or Discard).
  useEffect(() => {
    if (!open || !drafts) return;
    let live = true;
    void drafts.list().then((rows) => { if (live) setKept(rows.sort((a, b) => b.createdAt - a.createdAt)[0] ?? null); }).catch(() => undefined);
    return () => { live = false; };
  }, [open, drafts]);
  async function dropDraft(): Promise<void> {
    const id = recording.current?.draftId;
    if (id && drafts) await drafts.delete(id).catch(() => undefined);
    if (kept && kept.id === id) setKept(null);
  }

  // A recording not yet given to a client lives only in this sheet: an app update must ask, never reload over it.
  const unsaved = useRef(false);
  unsaved.current = step === 'recording' || step === 'transcribing' || ((step === 'confirm' || step === 'duplicate') && source === 'voice');
  useEffect(() => registerUnsavedSource(() => unsaved.current), []);

  const [notesTooLong, setNotesTooLong] = useState(false);
  function reset(): void {
    setStep('menu'); setFields(EMPTY); setNotes(''); setTranscript(''); setNameHeard(false); setDuplicate(null); setCreated(null); setError(null); setBusy(false); setNotesTooLong(false);
    setRecStartedAt(null); stopRef.current = null; recording.current = null;
  }
  function close(): void { reset(); onClose(); }
  const set = (k: keyof Fields) => (v: string) => setFields((f) => ({ ...f, [k]: v }));

  /** [P65] what attach() sends: a voice note, a typed note, or nothing */
  const sentKind = (): 'voice' | 'typed' | null => (source === 'voice' && recording.current ? 'voice' : source === 'type' && notes.trim() ? 'typed' : null);
  async function attach(clientId: string): Promise<boolean> {
    try {
      if (source === 'voice' && recording.current) {
        await onSaveRecording(clientId, recording.current.blob, recording.current.at);
        await dropDraft(); // [P58-P1] the outbox holds it now
      }
      if (source === 'type' && notes.trim()) await api.createPasteNote(clientId, notes);
      return true;
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save the note.');
      return false;
    }
  }
  async function finish(client: ClientSummary): Promise<void> {
    setCreated(client);
    const kind = sentKind();
    if (await attach(client.id)) { reset(); onDone(client.id, client); if (kind) onSent?.(client, kind); }
  }
  async function save(confirmDuplicate = false): Promise<void> {
    setError(null);
    // [P101 · owner, Prompt 96, 22 Dec] over 420,000 characters (3,000 messages): nothing is created or sent; the text stays in the box
    if (source === 'type' && noteTooLong(notes)) { setNotesTooLong(true); return; }
    setBusy(true);
    try {
      if (created) { const kind = sentKind(); if (await attach(created.id)) { const c = created; reset(); onDone(c.id, c); if (kind) onSent?.(c, kind); } return; }
      const r = await api.createNew({ ...fields, name: fields.name.trim(), confirmDuplicate });
      if (r.ok) { await finish(r.client); return; }
      if (r.duplicate) { setDuplicate({ ...r.duplicate, message: r.message }); setStep('duplicate'); return; }
      setError(r.message);
    } finally {
      setBusy(false);
    }
  }
  async function addToExisting(): Promise<void> {
    if (!duplicate) return;
    setBusy(true);
    const d = duplicate;
    const kind = sentKind();
    if (await attach(d.id)) { reset(); onDone(d.id, null); if (kind) onSent?.(d, kind); } else setBusy(false);
  }

  async function startVoice(): Promise<void> {
    setSource('voice');
    setError(null);
    setStep('recording');
    const r = await startRecorder();
    if (!r.ok) { setError(r.message); return; }
    stopRef.current = r.stop;
    setRecStartedAt(Date.now());
  }
  async function stopVoice(): Promise<void> {
    if (!stopRef.current) return;
    const blob = await stopRef.current();
    stopRef.current = null;
    setRecStartedAt(null);
    recording.current = { blob, at: Date.now() };
    // [P58-P1] on the device before anything else: until Create client or Discard, it is never only in memory
    if (drafts) {
      const id = `draft-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      await drafts.put({ id, clientId: '', blob, createdAt: recording.current.at, attempts: 0 }).then(() => { recording.current!.draftId = id; }).catch(() => undefined);
    }
    await transcribe();
  }
  async function transcribe(): Promise<void> {
    if (!recording.current) return;
    setError(null);
    setStep('transcribing');
    const d = await api.voiceDraft(recording.current.blob);
    if (!d.ok) { setError(d.message); return; }
    setTranscript(d.transcript);
    setNameHeard(!!d.suggestion.name);
    setFields({ ...EMPTY, name: d.suggestion.name ?? '', company: d.suggestion.company ?? '', phone: d.suggestion.phone ?? '' });
    setStep('confirm');
  }

  const contactFields = (
    <>
      <TextInput label="Phone (with country code)" value={fields.phone} onChange={(e) => set('phone')(e.target.value)} inputMode="tel" autoComplete="off" />
      <TextInput label="Company" value={fields.company} onChange={(e) => set('company')(e.target.value)} autoComplete="off" />
      <Select label="Industry" value={fields.industry} options={INDUSTRIES} onChange={set('industry')} />
      <TextInput label="Role" value={fields.title} onChange={(e) => set('title')(e.target.value)} autoComplete="off" />
    </>
  );
  const errorLine = error && <p className="ui-secondary ui-danger" role="alert">{error}</p>;

  return (
    <Sheet open={open} onClose={close} title={TITLES[step]}>
      <div data-testid={`new-client-${step}`}>
        {step === 'menu' && (
          <div className="ui-stack ui-gap-1">
            {kept && (
              <button type="button" className="ui-sheet__option" onClick={() => { setSource('voice'); recording.current = { blob: kept.blob as Blob, at: kept.createdAt, draftId: kept.id }; void transcribe(); }}>
                <span>Finish your voice note</span><span className="ui-sheet__hint">Recorded {new Date(kept.createdAt).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}. Check the client and create it, or discard it.</span>
              </button>
            )}
            {ways && (
              <div className="ui-choices" data-testid="new-client-ways">
                <button type="button" className="ui-choice" onClick={() => { close(); onConnectWhatsApp?.(); }}>
                  <span className="ui-choice__title">{connect.status?.state === 'connected' ? 'WhatsApp is connected' : 'Connect WhatsApp'}</span>
                  <span className="ui-sheet__hint">{connect.status?.state === 'connected' ? 'Choose who Tovira follows' : 'Connect once, then pick the clients Tovira follows.'}</span>
                </button>
                <button type="button" className="ui-choice" onClick={() => { close(); onImportChat(); }}>
                  <span className="ui-choice__title">Send or upload a chat</span>
                  <span className="ui-sheet__hint">Export a chat from WhatsApp. You confirm who it's with first.</span>
                </button>
              </div>
            )}
            <button type="button" className="ui-sheet__option" onClick={() => { setSource('type'); setStep('type'); }}>
              <span>Type it</span><span className="ui-sheet__hint">Name, contact and what you know.</span>
            </button>
            <button type="button" className="ui-sheet__option" onClick={() => void startVoice()}>
              <span>Record a voice note</span><span className="ui-sheet__hint">Say who you met and what they want. You check it before anything is saved.</span>
            </button>
            {!ways && (
              <button type="button" className="ui-sheet__option" onClick={() => { close(); onImportChat(); }}>
                <span>Import a WhatsApp chat</span><span className="ui-sheet__hint">Choose a WhatsApp chat export. You confirm who it's with first.</span>
              </button>
            )}
            {sources && (
              <button type="button" className="ui-sheet__option" onClick={() => setStep('source')}>
                <span>Add an email or a call</span><span className="ui-sheet__hint">Paste it or upload a file. You say who the client is.</span>
              </button>
            )}
            <button type="button" className="ui-sheet__option" onClick={() => { close(); onImportSeveral(); }}>
              <span>Import several chats</span><span className="ui-sheet__hint">Add several clients at once from their chat exports.</span>
            </button>
          </div>
        )}

        {step === 'source' && sources && (
          <div className="ui-stack ui-gap-3">
            {initialSource?.notice && <p role="status" className="ui-secondary">{initialSource.notice}</p>}
            <AddSource
              api={sources}
              messagesLeft={messagesLeft}
              initialText={initialSource?.text || undefined}
              initialFileName={initialSource?.fileName || undefined}
              stagedId={initialSource?.stagedId}
              onAdded={(added) => { reset(); onSourceAdded?.(added); }}
              onChat={(input) => { close(); onImportChat(input); }}
              onCancel={() => (initialSource ? close() : setStep('menu'))}
            />
          </div>
        )}

        {step === 'type' && (
          <form className="ui-stack" onSubmit={(e) => { e.preventDefault(); void save(); }}>
            <TextInput label="Name" value={fields.name} onChange={(e) => set('name')(e.target.value)} maxLength={80} required autoFocus autoComplete="off" disabled={!!created} />
            {contactFields}
            <TextArea label="Notes" value={notes} onChange={(e) => { setNotes(e.target.value); if (!noteTooLong(e.target.value)) setNotesTooLong(false); }} rows={4} dir="auto" placeholder={NOTES_PROMPT} />
            <UsesLine text={notes} messagesLeft={messagesLeft} />
            {notesTooLong && <NoteTooLong />}
            {errorLine}
            <ActionRow>
              <Button type="submit" variant="primary" loading={busy} disabled={!fields.name.trim()}>{created ? 'Try saving the note again' : 'Save'}</Button>
              <Button variant="text" onClick={close}>Cancel</Button>
            </ActionRow>
          </form>
        )}

        {(step === 'recording' || step === 'transcribing') && (
          <div className="ui-stack">
            {step === 'recording' && !error && <p className="ui-secondary">Say who you met, their company, and what they want.</p>}
            {recStartedAt !== null && <RecordingTimer startedAt={recStartedAt} maxMs={MAX_RECORDING_MS} />}
            {step === 'transcribing' && !error && <p className="ui-secondary" role="status">Transcribing…</p>}
            {errorLine}
            <ActionRow>
              {step === 'recording' && recStartedAt !== null && <Button variant="primary" onClick={() => void stopVoice()}>■ Stop</Button>}
              {step === 'transcribing' && error && recording.current && <Button variant="primary" onClick={() => void transcribe()}>Try again</Button>}
              <Button variant="text" onClick={() => void (recording.current ? dropDraft() : Promise.resolve()).then(close)}>{recording.current ? 'Discard' : 'Cancel'}</Button>
            </ActionRow>
          </div>
        )}

        {step === 'confirm' && (
          <form className="ui-stack" onSubmit={(e) => { e.preventDefault(); void save(); }}>
            <div className="ui-stack ui-gap-1">
              <span className="ui-field__label">What you said</span>
              <p className="ui-secondary" dir="auto" data-testid="voice-transcript">{transcript || 'Nothing was heard in this recording.'}</p>
            </div>
            <TextInput label={nameHeard ? 'Name' : 'Who is this client?'} value={fields.name} onChange={(e) => set('name')(e.target.value)} maxLength={80} required autoComplete="off" disabled={!!created} />
            {contactFields}
            <p className="ui-secondary">Tovira analyses your voice note for needs, dates and promises once the client is created.</p>
            {errorLine}
            <ActionRow>
              <Button type="submit" variant="primary" loading={busy} disabled={!fields.name.trim()}>{created ? 'Try saving the recording again' : 'Create client'}</Button>
              <Button variant="text" onClick={() => void dropDraft().then(close)}>Discard</Button>
            </ActionRow>
          </form>
        )}

        {step === 'duplicate' && duplicate && (
          <div className="ui-stack">
            <p>{duplicate.message}</p>
            {errorLine}
            <ActionRow>
              <Button variant="primary" loading={busy} onClick={() => void addToExisting()}>Add to {duplicate.name}</Button>
              <Button onClick={() => void save(true)} disabled={busy}>Create new</Button>
            </ActionRow>
          </div>
        )}
      </div>
    </Sheet>
  );
}
