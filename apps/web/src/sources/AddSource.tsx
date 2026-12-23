import { useEffect, useRef, useState } from 'react';
import { ActionRow, Button, FileButton, TextArea, TextInput } from '../ui/index.js';
import { usesLine } from '../notes/noteLimit.js';
import type { AddedSource, AddResult, CallPreview, EmailPreview, PreviewResult, SourceKind, SourceMeta, SourcesApi } from './sourcesClient.js';

/**
 * [P101 · owner, Prompt 96, 22 Dec] "Add a chat, an email or a call": ONE way in with two inputs, a box to paste into
 * and a file to upload. A WhatsApp chat (always a .zip; text when the server says it is one) is handed to the existing
 * chat import, which stays as it is. An email thread or a call transcript is looked at first (nothing is stored), and
 * then the rep answers, one step at a time, only what Tovira could not know:
 *   who is speaking (a call with "Speaker 1 / Speaker 2"), who the client is, which one is the rep, and the date.
 * Tovira never guesses who the client or the rep is, never guesses a date, and never joins a person to an existing
 * client by name alone ("Is this the same person?" defaults to a new client). Before the rep adds it: what was found,
 * the attachments by name (they are not read), and what it will use, in messages. A read the rep cannot cover waits.
 */
export interface AddSourceProps {
  api: SourcesApi;
  /** opened from a client's page: sent with both requests (the rep still says who the client is in the thread) */
  clientId?: string;
  clientName?: string;
  messagesLeft?: number | null;
  /** a file the rep sent to Tovira's WhatsApp number: its text is in the box and is looked at straight away */
  initialText?: string;
  initialFileName?: string;
  stagedId?: string;
  onAdded(result: AddedSource): void;
  /** it is a WhatsApp chat: the existing chat import takes over, with the same text or file */
  onChat(input: { text?: string; file?: File }): void;
  onCancel(): void;
}

export const ACCEPT = '.txt,.eml,.msg,.pdf,.vtt,.srt,.docx,.zip';
export const CONSENT_LABEL = "I may add these emails or this call to Tovira. They hold other people's words.";
export const NEVER_A_DATE = 'Tovira never guesses a date.';
const ASK = {
  client: 'Choose who the client is.',
  rep: 'Choose which one is you.',
  date: 'Say when this happened. Tovira never guesses a date.',
  speakers: 'Give each speaker their real name. A placeholder such as "Speaker 1" is not a name.',
};
type Question = 'speakers' | 'client' | 'rep' | 'date';
type Step = 'input' | 'what' | Question | 'confirm' | 'clientName' | 'samePerson' | 'duplicate';
const ORDER: Array<Question | 'confirm'> = ['speakers', 'client', 'rep', 'date', 'confirm'];
const TITLE: Record<Step, string> = {
  input: 'Add a chat, an email or a call', what: 'Is this an email or a call?', speakers: 'Who is speaking?', client: 'Who is the client?', rep: 'Which one is you?',
  date: 'When was this?', confirm: 'Check and add', clientName: 'What is the client called?', samePerson: 'Is this the same person?', duplicate: 'Already here',
};
const NEEDED: Record<string, Question> = { client_needed: 'client', rep_needed: 'rep', date_needed: 'date', speakers_needed: 'speakers' };

const plural = (n: number, one: string, many = `${one}s`): string => `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`;
const listOf = (names: string[]): string => (names.length <= 1 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]!}`);
const isPlaceholder = (name: string, labels: string[]): boolean => {
  const n = name.trim().toLowerCase().replace(/\s+/g, ' ');
  return n === '' || /^(speaker|person|participant|caller|voice|unknown|user)\s*#?\d*$/.test(n) || labels.some((l) => l.trim().toLowerCase() === n);
};
function readBytes(file: File): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => (reader.result instanceof ArrayBuffer ? resolve(new Uint8Array(reader.result)) : reject(new Error('unreadable')));
    reader.onerror = () => reject(new Error('unreadable'));
    reader.readAsArrayBuffer(file); // bytes, never text: a .msg, a .pdf or a .docx must reach the server intact
  });
}

/** "3 emails from Layla Haddad and Sam Karimi" · "5 turns, 2 speakers" */
export function foundLine(p: EmailPreview | CallPreview): string {
  if (p.kind === 'call_transcript') return `${plural(p.speakers.reduce((n, s) => n + s.turns, 0), 'turn')}, ${plural(p.speakers.length, 'speaker')}`;
  const writers = p.participants.filter((x) => x.wrote).map((x) => x.name ?? x.email ?? '').filter(Boolean);
  return writers.length > 0 ? `${plural(p.emails.length, 'email')} from ${listOf(writers)}` : plural(p.emails.length, 'email');
}

interface Option { key: string; label: string; hint?: string; tag?: string; disabled?: boolean }

function Choices({ label, options, value, onChange }: { label: string; options: Option[]; value: string | null; onChange: (key: string) => void }): JSX.Element {
  return (
    <div role="radiogroup" aria-label={label} className="ui-stack ui-gap-1">
      {options.map((o) => (
        <button key={o.key} type="button" role="radio" aria-checked={value === o.key} disabled={o.disabled} className="ui-sheet__option" onClick={() => onChange(o.key)}>
          <span>{o.label}{value === o.key && <span aria-hidden="true"> ✓</span>}</span>
          {o.hint && <span className="ui-sheet__hint">{o.hint}</span>}
          {o.tag && <span className="ui-sheet__hint">{o.tag}</span>}
        </button>
      ))}
    </div>
  );
}

export function AddSource({ api, clientId, clientName, messagesLeft, initialText, initialFileName, stagedId, onAdded, onChat, onCancel }: AddSourceProps): JSX.Element {
  const [text, setText] = useState(initialText ?? '');
  const [file, setFile] = useState<File | null>(null);
  const [kind, setKind] = useState<SourceKind | null>(null); // the rep's answer to "Is this an email or a call?"
  const [preview, setPreview] = useState<EmailPreview | CallPreview | null>(null);
  const [flow, setFlow] = useState<Array<Question | 'confirm'>>(['confirm']);
  const [pos, setPos] = useState(0);
  const [aside, setAside] = useState<'what' | 'clientName' | 'samePerson' | 'duplicate' | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null); // on the first screen: the text is kept
  const [error, setError] = useState<string | null>(null); // on a question
  // the rep's answers
  const [names, setNames] = useState<Record<string, string>>({});
  const [client, setClient] = useState<string | null>(null);
  const [rep, setRep] = useState<string | null>(null);
  const [suggested, setSuggested] = useState<{ key: string; clientName: string } | null>(null);
  const [dates, setDates] = useState<Record<number, string>>({});
  const [askedDates, setAskedDates] = useState<number[]>([]);
  const [callDate, setCallDate] = useState('');
  const [callTime, setCallTime] = useState('');
  const [consent, setConsent] = useState(false);
  const [firstAck, setFirstAck] = useState<string | null>(null);
  const [acked, setAcked] = useState(false);
  const [candidates, setCandidates] = useState<Array<{ id: string; name: string; company: string | null }>>([]);
  const [same, setSame] = useState<string>('new');
  const [sameAnswered, setSameAnswered] = useState(false);
  const [newName, setNewName] = useState('');
  const [nameAnswered, setNameAnswered] = useState(false);
  const [duplicate, setDuplicate] = useState<string | null>(null);
  const body = useRef<Uint8Array | null>(null);

  const step: Step = aside ?? (preview ? flow[pos] ?? 'confirm' : 'input');
  const asks = (q: Question): boolean => flow.includes(q);

  /** what goes with both requests: what it is (when the rep said), the file's name, the client's page, the staged copy */
  const base = (k: SourceKind | null = kind): SourceMeta => ({
    ...(k ? { kind: k } : {}),
    ...(file?.name ? { fileName: file.name } : !file && initialFileName ? { fileName: initialFileName } : {}),
    ...(clientId ? { clientId } : {}),
    ...(stagedId ? { stagedId } : {}),
  });

  function take(r: PreviewResult): void {
    if (!r.ok) { setProblem(r.message); setAside(null); setPreview(null); return; }
    if (r.kind === 'chat') { onChat(file ? { file } : { text }); return; }
    if (r.kind === 'unsure') { setAside('what'); return; }
    const qs = new Set<Question>();
    const undated: number[] = [];
    for (const q of r.questions) {
      if (q.kind === 'speakers' || q.kind === 'client' || q.kind === 'rep') qs.add(q.kind);
      if (q.kind === 'date') { qs.add('date'); if (r.kind === 'email' && typeof q.emailIndex === 'number') undated.push(q.emailIndex); }
    }
    // a date question that names no email: every email without a date
    if (r.kind === 'email' && qs.has('date') && undated.length === 0) undated.push(...r.emails.filter((e) => !e.sentAt).map((e) => e.index));
    setAskedDates(undated);
    // [P104 · owner, 23 Dec] the person whose address is already exactly one client is preselected; the rep still
    // sees the question and confirms. A suggestion naming someone who cannot be chosen is ignored.
    if (r.kind === 'email' && r.suggestedClient) {
      const who = r.participants.find((p) => p.key === r.suggestedClient!.key);
      if (who && !who.copiedOnly && !who.isYou) { setClient(who.key); setSuggested({ key: who.key, clientName: r.suggestedClient.clientName }); } else setSuggested(null);
    } else setSuggested(null);
    setPreview(r);
    setFlow(ORDER.filter((s) => s === 'confirm' || qs.has(s)));
    setPos(0);
    setAside(null);
  }

  async function look(k: SourceKind | null = kind): Promise<void> {
    setProblem(null);
    setError(null);
    // a .zip is a WhatsApp export: the chat import reads it, and nothing is sent from here
    if (file && /\.zip$/i.test(file.name)) { onChat({ file }); return; }
    setBusy(true);
    try {
      body.current = file ? await readBytes(file) : new TextEncoder().encode(text);
      take(await api.preview(body.current, base(k)));
    } catch {
      setProblem('Tovira could not read that file. Try pasting the text instead.');
    } finally {
      setBusy(false);
    }
  }
  // a file sent to Tovira's WhatsApp number: looked at straight away
  const started = useRef(false);
  useEffect(() => {
    if (started.current || !initialText) return;
    started.current = true;
    void look();
  }, []); // once, on opening

  const speakerName = (label: string): string => names[label]?.trim() || label;
  const genericLabels = preview?.kind === 'call_transcript' ? preview.speakers.filter((s) => s.generic).map((s) => s.label) : [];
  const people: Option[] = !preview ? [] : preview.kind === 'email'
    ? preview.participants.map((p) => ({ key: p.key, label: p.name ?? p.email ?? p.key, hint: p.name && p.email ? p.email : undefined, tag: p.copiedOnly ? 'Copied in' : p.isYou ? 'You' : undefined, disabled: p.copiedOnly || p.isYou }))
    : preview.speakers.map((s) => ({ key: s.label, label: speakerName(s.label) }));
  const labelOf = (key: string | null): string | null => people.find((p) => p.key === key)?.label ?? null;

  function forward(): void {
    setError(null);
    if (step === 'speakers') {
      if (genericLabels.some((l) => isPlaceholder(names[l] ?? '', genericLabels))) { setError(ASK.speakers); return; }
    } else if (step === 'client') {
      if (!client) { setError(ASK.client); return; }
      if (rep === client) setRep(null);
    } else if (step === 'rep') {
      if (!rep) { setError(ASK.rep); return; }
    } else if (step === 'date') {
      const missing = preview?.kind === 'email' ? askedDates.some((i) => !dates[i]) : !callDate;
      if (missing) { setError(ASK.date); return; }
    }
    setPos((p) => Math.min(p + 1, flow.length - 1));
  }
  function back(): void {
    setError(null);
    setFirstAck(null);
    if (aside === 'what') { setAside(null); return; }
    if (aside) { setAside(null); return; } // back to the confirm step
    if (pos > 0) { setPos(pos - 1); return; }
    setPreview(null); // back to the box: the text is still there
  }
  function goTo(q: Question, message: string): void {
    const next = ORDER.filter((s) => s === q || flow.includes(s));
    setFlow(next);
    setPos(next.indexOf(q));
    setAside(null);
    setError(message);
  }

  async function add(over: { ack?: boolean; samePerson?: string; clientName?: string } = {}): Promise<void> {
    if (!preview || !body.current) return;
    setError(null);
    setFirstAck(null);
    const ack = over.ack ?? acked;
    const samePerson = over.samePerson ?? (sameAnswered ? same : undefined);
    const called = over.clientName ?? (nameAnswered ? newName.trim() : undefined);
    const meta: SourceMeta = { ...base(), consent: true, ...(ack ? { firstImportAck: true as const } : {}) };
    if (preview.kind === 'email') {
      if (client) meta.clientKey = client;
      if (rep && asks('rep')) meta.repKey = rep;
      const given = Object.fromEntries(askedDates.filter((i) => dates[i]).map((i) => [i, dates[i]!]));
      if (Object.keys(given).length > 0) meta.dates = given;
    } else {
      const given = Object.fromEntries(genericLabels.filter((l) => names[l]?.trim()).map((l) => [l, names[l]!.trim()]));
      if (Object.keys(given).length > 0) meta.speakerNames = given;
      if (client) meta.clientSpeaker = client;
      if (rep) meta.repSpeaker = rep;
      if (asks('date') && callDate) { meta.callDate = callDate; if (callTime) meta.callStartTime = callTime; }
    }
    if (samePerson) meta.samePerson = samePerson;
    if (called) meta.clientName = called;
    setBusy(true);
    let r: AddResult;
    try { r = await api.add(body.current, meta); } finally { setBusy(false); }
    if (r.ok && r.duplicate) { setDuplicate(r.message); setAside('duplicate'); return; }
    if (r.ok) { onAdded({ clientId: r.clientId, clientName: r.clientName, messages: r.messages, waiting: r.waiting, kind: preview.kind === 'email' ? 'email' : 'call' }); return; }
    if (r.error === 'answer_needed') {
      if (r.question === 'client_name_needed') { setAside('clientName'); return; }
      if (r.question === 'date_needed' && typeof r.emailIndex === 'number') setAskedDates((a) => (a.includes(r.emailIndex!) ? a : [...a, r.emailIndex!].sort((x, y) => x - y)));
      goTo(NEEDED[r.question] ?? 'client', r.message);
      return;
    }
    if (r.error === 'same_person') { setCandidates(r.candidates); setSame('new'); setAside('samePerson'); return; }
    if (r.error === 'acknowledgement_required') { setAside(null); setFirstAck(r.notice); return; }
    setAside(null);
    setError(r.message); // the tick is required, or it could not be read: the server's words
  }

  const ready = file !== null || text.trim().length > 0;
  const errorLine = error && <p role="alert" className="ui-danger" style={{ margin: 0 }}>{error}</p>;
  const cancel = <Button variant="text" onClick={onCancel}>Cancel</Button>;
  const goBack = <Button onClick={back} disabled={busy}>Back</Button>;
  const emailFrom = (index: number): string => {
    if (preview?.kind !== 'email') return '';
    const from = preview.emails.find((e) => e.index === index)?.from ?? 'an unknown sender';
    const twins = askedDates.filter((i) => (preview.emails.find((e) => e.index === i)?.from ?? 'an unknown sender') === from);
    return twins.length > 1 ? `The email from ${from} (${twins.indexOf(index) + 1} of ${twins.length})` : `The email from ${from}`;
  };
  const title = step === 'date' ? (preview?.kind === 'email' ? 'When was this email sent?' : 'When was the call?') : TITLE[step];
  const uses = preview ? preview.line ?? usesLine(preview.messages, preview.messagesLeft ?? messagesLeft) : null;

  return (
    <div className="ui-stack ui-gap-3" data-testid="add-source" data-step={step}>
      <h2 className="ui-section-title">{title}</h2>

      {step === 'input' && (
        <form className="ui-stack ui-gap-3" onSubmit={(e) => { e.preventDefault(); if (ready && !busy) void look(); }}>
          {clientName && <p className="ui-secondary" style={{ margin: 0 }}>{`For ${clientName}. Tovira works out what it is.`}</p>}
          <TextArea label="Paste it here" value={text} onChange={(e) => { setText(e.target.value); setProblem(null); }} rows={5} dir="auto" placeholder="A WhatsApp chat, an email thread or a call transcript." disabled={file !== null} />
          <FileButton label="Upload a file" accept={ACCEPT} onFiles={(files) => { setFile(files?.[0] ?? null); setProblem(null); }} chosen={file ? [{ name: file.name, size: file.size }] : undefined} />
          <p className="ui-caption">Text, .eml, .msg, .pdf, .vtt, .srt, .docx, or a WhatsApp .zip.</p>
          {file && <div><Button variant="text" size="sm" onClick={() => setFile(null)}>Remove the file</Button></div>}
          {problem && <p role="status" className="ui-secondary" data-testid="source-problem" style={{ margin: 0 }}>{problem}</p>}
          <ActionRow>
            <Button type="submit" variant="primary" loading={busy} disabled={!ready}>Continue</Button>
            {cancel}
          </ActionRow>
        </form>
      )}

      {step === 'what' && (
        <div className="ui-stack ui-gap-3">
          <p className="ui-secondary" style={{ margin: 0 }}>Tovira could not tell, so it asks. It never guesses.</p>
          <ActionRow>
            <Button variant="primary" disabled={busy} onClick={() => { setKind('email'); void look('email'); }}>An email</Button>
            <Button variant="primary" disabled={busy} onClick={() => { setKind('call_transcript'); void look('call_transcript'); }}>A call</Button>
          </ActionRow>
          <ActionRow>{goBack}{cancel}</ActionRow>
        </div>
      )}

      {step === 'speakers' && (
        <form className="ui-stack ui-gap-3" onSubmit={(e) => { e.preventDefault(); forward(); }}>
          <p className="ui-secondary" style={{ margin: 0 }}>The transcript does not say who is who. Type each person's name.</p>
          {genericLabels.map((l) => (
            <TextInput key={l} label={`${l} is…`} value={names[l] ?? ''} onChange={(e) => setNames((n) => ({ ...n, [l]: e.target.value }))} maxLength={80} autoComplete="off" dir="auto" />
          ))}
          {errorLine}
          <ActionRow><Button type="submit" variant="primary">Continue</Button>{goBack}{cancel}</ActionRow>
        </form>
      )}

      {(step === 'client' || step === 'rep') && (
        <div className="ui-stack ui-gap-3">
          <p className="ui-secondary" style={{ margin: 0 }}>{step === 'client' ? 'Tovira never guesses who the client is.' : 'So Tovira knows which words are yours.'}</p>
          {step === 'client'
            ? <>
                <Choices label={TITLE.client} options={people} value={client} onChange={(k) => { setClient(k); setError(null); }} />
                {suggested && client === suggested.key && <p className="ui-secondary" data-testid="client-suggested" style={{ margin: 0 }}>This address is already your client {suggested.clientName}. Check it is right, then continue.</p>}
              </>
            : <Choices label={TITLE.rep} options={people.filter((p) => p.key !== client).map((p) => ({ ...p, tag: p.tag === 'You' ? undefined : p.tag, disabled: p.tag === 'Copied in' }))} value={rep} onChange={(k) => { setRep(k); setError(null); }} />}
          {errorLine}
          <ActionRow><Button variant="primary" onClick={forward}>Continue</Button>{goBack}{cancel}</ActionRow>
        </div>
      )}

      {step === 'date' && preview && (
        <form className="ui-stack ui-gap-3" onSubmit={(e) => { e.preventDefault(); forward(); }}>
          <p className="ui-secondary" style={{ margin: 0 }}>{NEVER_A_DATE}</p>
          {preview.kind === 'email'
            ? askedDates.map((i) => <TextInput key={i} type="date" label={emailFrom(i)} value={dates[i] ?? ''} onChange={(e) => setDates((d) => ({ ...d, [i]: e.target.value }))} />)
            : <>
                <TextInput type="date" label="Date of the call" value={callDate} onChange={(e) => setCallDate(e.target.value)} />
                <TextInput type="time" label="Start time (optional)" value={callTime} onChange={(e) => setCallTime(e.target.value)} />
              </>}
          {errorLine}
          <ActionRow><Button type="submit" variant="primary">Continue</Button>{goBack}{cancel}</ActionRow>
        </form>
      )}

      {step === 'confirm' && preview && (
        <div className="ui-stack ui-gap-3">
          <div className="ui-stack ui-gap-1">
            <p className="ui-strong" data-testid="source-found" style={{ margin: 0 }}>{foundLine(preview)}</p>
            {labelOf(client) && <p className="ui-secondary" style={{ margin: 0 }}>{`Client: ${labelOf(client)}`}</p>}
            {rep && labelOf(rep) && <p className="ui-secondary" style={{ margin: 0 }}>{`You: ${labelOf(rep)}`}</p>}
          </div>
          {preview.kind === 'email' && preview.attachments.length > 0 && (
            <div className="ui-stack ui-gap-1" data-testid="source-attachments">
              <ul className="ui-plainlist ui-secondary">{preview.attachments.map((a, i) => <li key={`${a}-${i}`} style={{ overflowWrap: 'anywhere' }}>{a}</li>)}</ul>
              <p className="ui-secondary" style={{ margin: 0 }}>Attachments are not read.</p>
            </div>
          )}
          <p data-testid="source-uses" style={{ margin: 0 }}>{uses}</p>
          {preview.notEnough && <p role="status" className="ui-secondary" data-testid="source-will-wait" style={{ margin: 0 }}>You do not have enough messages left, so this will wait. Nothing is lost.</p>}
          <label style={{ display: 'flex', gap: 'var(--space-2)', alignItems: 'flex-start' }}>
            <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} />
            <span>{CONSENT_LABEL}</span>
          </label>
          {errorLine}
          {firstAck && (
            <div role="alert" className="ui-banner" data-testid="source-first-ack">
              <span>{firstAck}</span>
              <div className="ui-cluster ui-gap-3">
                <Button size="sm" variant="primary" loading={busy} onClick={() => { setAcked(true); void add({ ack: true }); }}>I have the right to upload this. Continue</Button>
                <Button size="sm" variant="text" disabled={busy} onClick={() => setFirstAck(null)}>Not now</Button>
              </div>
            </div>
          )}
          <ActionRow><Button variant="primary" loading={busy} disabled={!consent} onClick={() => void add()}>Add</Button>{goBack}{cancel}</ActionRow>
        </div>
      )}

      {step === 'clientName' && (
        <form className="ui-stack ui-gap-3" onSubmit={(e) => { e.preventDefault(); if (newName.trim()) { setNameAnswered(true); void add({ clientName: newName.trim() }); } }}>
          <p className="ui-secondary" style={{ margin: 0 }}>The thread gives only an address, and Tovira never makes up a name.</p>
          <TextInput label="Client name" value={newName} onChange={(e) => setNewName(e.target.value)} maxLength={80} autoComplete="off" dir="auto" autoFocus />
          <ActionRow><Button type="submit" variant="primary" loading={busy} disabled={!newName.trim()}>Continue</Button>{goBack}{cancel}</ActionRow>
        </form>
      )}

      {step === 'samePerson' && (
        <div className="ui-stack ui-gap-3">
          <p className="ui-secondary" style={{ margin: 0 }}>You already have a client with this name. Tovira never joins two people by name alone.</p>
          <Choices
            label={TITLE.samePerson}
            options={[...candidates.map((c) => ({ key: c.id, label: `Yes, ${c.name}`, hint: c.company ?? undefined })), { key: 'new', label: 'No, a new client' }]}
            value={same}
            onChange={setSame}
          />
          <ActionRow><Button variant="primary" loading={busy} onClick={() => { setSameAnswered(true); void add({ samePerson: same }); }}>Continue</Button>{goBack}{cancel}</ActionRow>
        </div>
      )}

      {step === 'duplicate' && (
        <div className="ui-stack ui-gap-3">
          <p role="status" data-testid="source-duplicate" style={{ margin: 0 }}>{duplicate}</p>
          <ActionRow><Button variant="primary" onClick={onCancel}>Done</Button></ActionRow>
        </div>
      )}
    </div>
  );
}
