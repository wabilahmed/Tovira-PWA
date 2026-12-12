import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Page, PageHeader, Section, Button, ActionRow, SearchInput } from '../ui/index.js';
import { WAITING_FOR_MESSAGES } from '../processing/ProcessingCard.js';
import { clientsCount, useWhatsAppConnect } from './useWhatsAppConnect.js';
import { linkEnv, safariUrl } from './openLink.js';
import type { ConnectApi, ConnectContact, ConnectHistory, ConnectStatus } from './connectClient.js';

/**
 * Connect WhatsApp, the signed-in screen. The second way to bring chats in, equal to exporting one: the rep connects
 * their WhatsApp Business app once through Meta's own sign-up (which runs on a page outside the app), then picks the
 * clients Tovira follows. Tovira reads nothing until the rep chooses, and it never sends a message.
 *
 * What is on screen follows the server's status: the intro (not connected, or disconnected), the link to Meta's
 * sign-up and the wait for it, the contacts arriving, the picker, the count of older messages and its confirmation,
 * and the summary. While it waits for something the status is asked again every few seconds.
 */
type ErrorKind = 'start' | 'expired' | 'already_connected' | 'contacts' | 'follow' | 'unfollow' | 'history' | 'skip' | 'out_of_messages';
interface Problem { kind: ErrorKind; message: string }
export const CONNECT_ERRORS: Record<Exclude<ErrorKind, 'out_of_messages'>, string> = {
  start: 'Couldn’t start the connection just now. Check your internet and try again.',
  expired: 'That link ran out before WhatsApp was connected. Get a new link and try again.',
  already_connected: 'WhatsApp is already connected to your account. Here it is.',
  contacts: 'Couldn’t load your contacts. Try again in a moment.',
  follow: 'Couldn’t follow those clients just now. Nothing changed. Try again.',
  unfollow: 'Couldn’t stop following just now. Nothing changed. Try again.',
  history: 'Couldn’t start reading those chats. Your messages weren’t used. Try again.',
  skip: 'Couldn’t skip the older messages just now. Nothing changed. Try again.',
};
export const DISCONNECTED_LINE = {
  whatsapp: 'WhatsApp was disconnected from your phone. Nothing is lost. Connect again when you are ready.',
  you: 'You disconnected WhatsApp. Nothing new is read. Connect again when you are ready.',
} as const;
const EXPORT_LINE = 'To bring in older history for a client, export that chat.';
const count = (n: number): string => n.toLocaleString('en-US');

export function ConnectWhatsApp({ onImportChat, onOpenSubscription, back, pollMs = 3000, startInPicker = false }: {
  /** The existing import-a-chat flow (the export way in). */
  onImportChat: () => void;
  /** Where messages are added (Settings, Subscription). */
  onOpenSubscription: () => void;
  back?: { label: string; onBack: () => void };
  pollMs?: number;
  /** Opened from "Choose who Tovira follows". */
  startInPicker?: boolean;
}): JSX.Element {
  const { status, api, refresh, apply } = useWhatsAppConnect();
  const [link, setLink] = useState<{ url: string; minutes: number; expiresAt: number } | null>(null);
  const [opened, setOpened] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<Problem | null>(null);
  const [picking, setPicking] = useState(startInPicker);
  const [fromToday, setFromToday] = useState(false);
  const fail = (kind: Exclude<ErrorKind, 'out_of_messages'>): void => setProblem({ kind, message: CONNECT_ERRORS[kind] });

  const connected = status?.state === 'connected';
  const screen =
    status === undefined ? 'loading'
    : !status || !api ? 'off'
    : !connected ? (link ? (opened ? 'waiting' : 'link') : 'intro')
    : !status.contactsReady ? 'fetching'
    : picking || status.following === 0 ? 'picker'
    : status.history.state === 'waiting' ? 'counting'
    : status.history.state === 'ready' ? 'history'
    : 'summary';

  // Connected: the link has done its work.
  useEffect(() => { if (connected) { setLink(null); setOpened(false); } }, [connected]);

  // While something is awaited (the sign-up, the contacts, the count): ask again every few seconds.
  const waiting = screen === 'link' || screen === 'waiting' || screen === 'fetching' || screen === 'counting';
  const expiresAt = link?.expiresAt ?? null;
  useEffect(() => {
    if (!waiting) return;
    const t = setInterval(() => {
      if (expiresAt !== null && Date.now() >= expiresAt) { setLink(null); setOpened(false); setProblem({ kind: 'expired', message: CONNECT_ERRORS.expired }); return; }
      void refresh();
    }, pollMs);
    return () => clearInterval(t);
  }, [waiting, expiresAt, pollMs, refresh]);

  async function start(): Promise<void> {
    if (!api) return;
    setProblem(null); setBusy(true);
    const r = await api.start();
    setBusy(false);
    if (r.ok) { setOpened(false); setLink({ url: r.url, minutes: r.expiresInMinutes, expiresAt: Date.now() + r.expiresInMinutes * 60_000 }); return; }
    if (r.reason === 'already_connected') { fail('already_connected'); await refresh(); return; }
    fail('start');
  }

  const importChat = (): void => onImportChat();
  const problemLine = problem && (problem.kind === 'already_connected'
    ? <p className="ui-secondary" role="status" data-testid={`connect-error-${problem.kind}`}>{problem.message}</p>
    : <p className="ui-secondary ui-danger" role="alert" data-testid={`connect-error-${problem.kind}`}>{problem.message}</p>);

  return (
    <Page testId="whatsapp-connect" label="Connect WhatsApp">
      <PageHeader title="Connect WhatsApp" {...(back ? { back } : {})} />

      {screen === 'loading' && <p className="ui-secondary" role="status">Loading…</p>}

      {screen === 'off' && (
        <Section testId="connect-off">
          <p className="ui-body">This is not available on your account yet. You can still bring in any chat by exporting it from WhatsApp.</p>
          <div><Button onClick={importChat}>Import a chat</Button></div>
        </Section>
      )}

      {screen === 'intro' && status && (
        <>
          {status.state === 'disconnected' && (
            <Section testId="connect-disconnected">
              <p className="ui-body" role="status">{DISCONNECTED_LINE[status.disconnectedBy === 'whatsapp' ? 'whatsapp' : 'you']}</p>
            </Section>
          )}
          <div className="ui-stack ui-gap-5" data-testid="connect-intro">
            {status.state !== 'disconnected' && <p className="ui-body">Connect your WhatsApp Business app once. After that, Tovira reads the chats of the clients you pick, as they happen.</p>}
            <Section title="What you need">
              <ul className="wac-points">
                <li>The WhatsApp Business app on your phone. Normal WhatsApp cannot be connected.</li>
                <li>A Facebook login.</li>
              </ul>
            </Section>
            <Section title="What happens">
              <ul className="wac-points">
                <li>You pick which clients Tovira follows.</li>
                <li>Tovira reads only those chats.</li>
                <li>Tovira never sends a message and never replies for you.</li>
                <li>You keep using your WhatsApp Business app as before.</li>
              </ul>
            </Section>
            {problemLine}
            <div>
              <Button variant="primary" loading={busy} onClick={() => void start()}>
                {problem?.kind === 'expired' ? 'Get a new link' : status.state === 'disconnected' ? 'Connect WhatsApp again' : 'Connect WhatsApp'}
              </Button>
            </div>
          </div>
          <Section testId="connect-normal">
            <p className="ui-secondary">Not on the Business app? Exporting a chat works just as well.</p>
            <div><Button onClick={importChat}>I use normal WhatsApp</Button></div>
          </Section>
        </>
      )}

      {(screen === 'link' || screen === 'waiting') && link && (
        <LinkStep url={link.url} minutes={link.minutes} opened={screen === 'waiting'} onOpened={() => setOpened(true)} onStartAgain={() => { setLink(null); setOpened(false); }} />
      )}

      {screen === 'fetching' && (
        <Section title="Fetching your contacts" testId="connect-fetching">
          <p className="ui-body" role="status">WhatsApp is connected. Your contacts are on their way. This can take a minute.</p>
          <p className="ui-secondary">Tovira reads nothing until you choose who it follows.</p>
        </Section>
      )}

      {screen === 'picker' && status && api && (
        <Picker
          api={api} following={status.following} problem={problem} problemLine={problemLine}
          onProblem={(k) => (k ? fail(k) : setProblem(null))}
          onFollowed={(s) => { const { fromToday: ft, ...rest } = s; apply(rest); setFromToday(ft); setPicking(false); }}
          onUnfollowed={apply}
          onDone={() => { setProblem(null); setPicking(false); }}
        />
      )}

      {screen === 'counting' && status && (
        <Section title="Counting messages" testId="connect-counting">
          {problemLine}
          <p className="ui-body" role="status">
            Tovira is counting the older messages in the chats you chose.{status.history.progress !== null ? ` ${Math.round(status.history.progress)}% so far.` : ''}
          </p>
          <p className="ui-secondary">This can take a few minutes. Nothing is read until you say so. You can leave this screen and come back.</p>
        </Section>
      )}

      {screen === 'history' && status && api && (
        <HistoryConfirm
          api={api} history={status.history} problem={problem} problemLine={problemLine}
          onProblem={setProblem} onConfirmed={apply} onSkipped={(s) => { apply(s); setFromToday(true); }} onOpenSubscription={onOpenSubscription}
          onChoose={() => { setProblem(null); setPicking(true); }}
        />
      )}

      {screen === 'summary' && status && (
        <Summary status={status} fromToday={fromToday} problemLine={problemLine} onImportChat={importChat} onChoose={() => { setProblem(null); setPicking(true); }} />
      )}
    </Page>
  );
}

/** The link to Meta's sign-up, opened the way this device needs, and the wait for it. */
function LinkStep({ url, minutes, opened, onOpened, onStartAgain }: { url: string; minutes: number; opened: boolean; onOpened: () => void; onStartAgain: () => void }): JSX.Element {
  const env = useMemo(() => linkEnv(), []);
  const [copied, setCopied] = useState<'yes' | 'no' | null>(null);
  const cls = `ui-btn ${opened ? 'ui-btn--secondary' : 'ui-btn--primary'}`;
  async function copy(): Promise<void> {
    try { await navigator.clipboard.writeText(url); setCopied('yes'); } catch { setCopied('no'); }
  }
  const mins = Math.max(1, Math.round(minutes));
  return (
    <Section title={opened ? 'Waiting for WhatsApp' : 'Sign up with Meta'} testId={opened ? 'connect-waiting' : 'connect-link'}>
      {opened
        ? <p className="ui-body" role="status">Finish the sign-up in the window that opened. This screen moves on by itself once WhatsApp is connected.</p>
        : <p className="ui-body">The sign-up is Meta’s own and opens outside Tovira. Log in with Facebook and choose your WhatsApp Business number.</p>}
      <p className="ui-secondary">Meta shows a QR code to scan with your phone, or sends a code to your WhatsApp to type in. You choose.</p>
      {!opened && <p className="ui-secondary">This link works for {mins} {mins === 1 ? 'minute' : 'minutes'}. Come back here when you are done.</p>}
      <div className="ui-cluster ui-gap-3">
        {env.installed && env.ios
          ? <a className={cls} href={safariUrl(url)} onClick={onOpened}>{opened ? 'Open in Safari again' : 'Open in Safari'}</a>
          : <a className={cls} href={url} target="_blank" rel="noopener" onClick={onOpened}>{opened ? 'Open the sign-up again' : 'Open Meta’s sign-up'}</a>}
        {env.installed && <Button onClick={() => void copy()}>Copy the link</Button>}
        {opened && <Button variant="text" onClick={onStartAgain}>Start again</Button>}
      </div>
      {env.installed && <p className="ui-secondary">You can open this link in any browser, on this phone or on a computer.</p>}
      {copied === 'yes' && <p className="ui-secondary" role="status">Link copied.</p>}
      {copied === 'no' && <p className="ui-secondary" role="status">Couldn’t copy it here. Open the link with the button instead.</p>}
    </Section>
  );
}

/** The rep's contacts: nothing ticked until they tick it. A followed contact can be stopped (keep or delete). */
function Picker({ api, following, problem, problemLine, onProblem, onFollowed, onUnfollowed, onDone }: {
  api: ConnectApi;
  following: number;
  problem: Problem | null;
  problemLine: ReactNode;
  onProblem: (kind: 'contacts' | 'follow' | 'unfollow' | null) => void;
  onFollowed: (s: ConnectStatus & { fromToday: boolean }) => void;
  onUnfollowed: (s: ConnectStatus) => void;
  onDone: () => void;
}): JSX.Element {
  const [contacts, setContacts] = useState<ConnectContact[] | null>(null);
  const [ticked, setTicked] = useState<Set<string>>(() => new Set());
  const [query, setQuery] = useState('');
  const [stopping, setStopping] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const alive = useRef(true);
  const problemRef = useRef(onProblem);
  problemRef.current = onProblem;

  const load = useCallback(async (): Promise<void> => {
    problemRef.current(null);
    const list = await api.contacts();
    if (!alive.current) return;
    if (!list) { problemRef.current('contacts'); return; }
    setContacts(list);
  }, [api]);
  useEffect(() => { alive.current = true; void load(); return () => { alive.current = false; }; }, [load]);

  const q = query.trim().toLowerCase();
  const digits = q.replace(/\D/g, '');
  const shown = (contacts ?? []).filter((c) => !q || c.name.toLowerCase().includes(q) || (digits.length > 0 && (c.number ?? '').replace(/\D/g, '').includes(digits)));
  const canTick = shown.filter((c) => !c.followed);
  const toggle = (key: string): void => setTicked((prev) => { const next = new Set(prev); if (next.has(key)) next.delete(key); else next.add(key); return next; });

  async function follow(): Promise<void> {
    const keys = (contacts ?? []).filter((c) => !c.followed && ticked.has(c.key)).map((c) => c.key);
    if (keys.length === 0) return;
    onProblem(null); setBusy(true);
    const s = await api.follow(keys);
    if (!alive.current) return;
    setBusy(false);
    if (!s) { onProblem('follow'); return; }
    onFollowed(s);
  }
  async function stop(c: ConnectContact, keep: boolean): Promise<void> {
    onProblem(null); setBusy(true);
    const s = await api.unfollow(c.key, keep);
    if (!alive.current) return;
    setBusy(false);
    if (!s) { setStopping(null); onProblem('unfollow'); return; }
    setContacts((prev) => (prev ?? []).map((x) => (x.key === c.key ? { ...x, followed: false } : x)));
    setTicked((prev) => { const next = new Set(prev); next.delete(c.key); return next; });
    setStopping(null);
    onUnfollowed(s);
  }

  const chosen = ticked.size;
  return (
    <Section title="Choose who Tovira follows" testId="connect-picker">
      <p className="ui-secondary">Tovira reads nothing until you choose. Groups are never followed.</p>
      {problemLine}
      {problem?.kind === 'contacts' && <div><Button onClick={() => void load()}>Try again</Button></div>}
      {contacts === null && !problem && <p className="ui-secondary" role="status">Loading your contacts…</p>}
      {contacts !== null && (
        <>
          <SearchInput label="Search your contacts" placeholder="Search by name or number" value={query} onChange={setQuery} />
          <div className="ui-cluster ui-cluster--between ui-gap-2">
            <span className="ui-secondary" data-testid="connect-chosen" aria-live="polite">{chosen === 0 ? 'None chosen' : `${count(chosen)} chosen`}</span>
            <Button size="sm" disabled={canTick.length === 0} onClick={() => setTicked((prev) => new Set([...prev, ...canTick.map((c) => c.key)]))}>Select all shown</Button>
          </div>
          {contacts.length === 0 && <p className="ui-secondary">WhatsApp sent no contacts yet. Give it a minute, then open this screen again.</p>}
          {contacts.length > 0 && shown.length === 0 && <p className="ui-secondary">No contact matches that.</p>}
          <ul className="ui-list wac-list">
            {shown.map((c) => c.followed ? (
              <li key={c.key} className="wac-row wac-row--followed" data-testid={`connect-followed-${c.key}`}>
                <div className="wac-row__line">
                  <span className="wac-row__text">
                    <span className="wac-row__name" dir="auto">{c.name}</span>
                    <span className="ui-secondary">Followed{c.number ? ` · ${c.number}` : ''}</span>
                  </span>
                  {stopping !== c.key && <Button size="sm" aria-label={`Stop following ${c.name}`} onClick={() => { onProblem(null); setStopping(c.key); }}>Stop following</Button>}
                </div>
                {stopping === c.key && (
                  <div className="wac-ask" data-testid="connect-stop">
                    <p className="ui-body ui-strong">Stop following {c.name}?</p>
                    <p className="ui-secondary">Tovira stops reading this chat. What about what it already learned from it?</p>
                    <div className="ui-stack ui-gap-2">
                      <Button block disabled={busy} onClick={() => void stop(c, true)}>Keep what Tovira learned</Button>
                      <Button block disabled={busy} onClick={() => void stop(c, false)}>Delete what Tovira learned</Button>
                      <p className="ui-secondary">Deleting removes what came through the connection for this client. This cannot be undone.</p>
                      <Button block variant="text" disabled={busy} onClick={() => setStopping(null)}>Cancel</Button>
                    </div>
                  </div>
                )}
              </li>
            ) : (
              <li key={c.key} className="wac-row">
                <label className="wac-tick">
                  <input type="checkbox" checked={ticked.has(c.key)} onChange={() => toggle(c.key)} />
                  <span className="wac-row__text">
                    <span className="wac-row__name" dir="auto">{c.name}</span>
                    {c.number && <span className="ui-secondary">{c.number}</span>}
                  </span>
                </label>
              </li>
            ))}
          </ul>
          <ActionRow>
            <Button variant="primary" loading={busy && stopping === null} disabled={chosen === 0} onClick={() => void follow()}>Follow these clients</Button>
            {following > 0 && <Button variant="text" onClick={onDone}>Done</Button>}
          </ActionRow>
        </>
      )}
    </Section>
  );
}

/** The older messages are counted: the rep confirms which chats are read, never more than the messages they have left. */
function HistoryConfirm({ api, history, problem, problemLine, onProblem, onConfirmed, onSkipped, onOpenSubscription, onChoose }: {
  api: ConnectApi;
  history: ConnectHistory;
  problem: Problem | null;
  problemLine: ReactNode;
  onProblem: (p: Problem | null) => void;
  onConfirmed: (s: ConnectStatus) => void;
  /** None of the older messages are read (the held history is deleted): the clients are followed from today. */
  onSkipped: (s: ConnectStatus) => void;
  onOpenSubscription: () => void;
  onChoose: () => void;
}): JSX.Element {
  const per = history.perClient ?? [];
  const [ticked, setTicked] = useState<Set<string>>(() => new Set(per.map((c) => c.key)));
  const [busy, setBusy] = useState(false);
  const total = per.filter((c) => ticked.has(c.key)).reduce((n, c) => n + c.messages, 0);
  const left = history.left;
  const tooMany = left !== undefined && total > left;
  const toggle = (key: string): void => { onProblem(null); setTicked((prev) => { const next = new Set(prev); if (next.has(key)) next.delete(key); else next.add(key); return next; }); };

  async function confirm(): Promise<void> {
    onProblem(null); setBusy(true);
    const r = await api.history(per.filter((c) => ticked.has(c.key)).map((c) => c.key));
    setBusy(false);
    if (r.ok) { onConfirmed(r.status); return; }
    onProblem(r.reason === 'out_of_messages' ? { kind: 'out_of_messages', message: r.message } : { kind: 'history', message: CONNECT_ERRORS.history });
  }

  async function skip(): Promise<void> {
    onProblem(null); setBusy(true);
    const r = await api.history([]);
    setBusy(false);
    if (r.ok) { onSkipped(r.status); return; }
    onProblem({ kind: 'skip', message: CONNECT_ERRORS.skip });
  }

  return (
    <Section title="Older messages" testId="connect-history">
      {history.line && <p className="ui-body">{history.line}</p>}
      <p className="ui-secondary">Tick the chats Tovira should read. Older messages of the ones you leave out are not kept. New messages are followed either way.</p>
      <ul className="ui-list wac-list">
        {per.map((c) => (
          <li key={c.key} className="wac-row">
            <label className="wac-tick">
              <input type="checkbox" checked={ticked.has(c.key)} onChange={() => toggle(c.key)} />
              <span className="wac-row__text">
                <span className="wac-row__name" dir="auto">{c.name}</span>
                <span className="ui-secondary">{count(c.messages)} {c.messages === 1 ? 'message' : 'messages'}</span>
              </span>
            </label>
          </li>
        ))}
      </ul>
      <p className="ui-body ui-strong" data-testid="connect-total" aria-live="polite">Chosen: {count(total)} messages.{left !== undefined ? ` You have ${count(left)} left.` : ''}</p>
      {tooMany && <p className="ui-secondary" data-testid="connect-too-many">That is more than you have left. Choose fewer clients, or add messages.</p>}
      {problemLine}
      <ActionRow>
        <Button variant="primary" loading={busy} disabled={tooMany || total === 0 || ticked.size === 0} onClick={() => void confirm()}>Read these chats</Button>
        {(tooMany || problem?.kind === 'out_of_messages') && <Button onClick={onOpenSubscription}>Add messages</Button>}
        <Button variant="text" disabled={busy} onClick={() => void skip()}>Skip older messages</Button>
        <Button variant="text" onClick={onChoose}>Choose who Tovira follows</Button>
      </ActionRow>
      <p className="ui-secondary">Skip, and Tovira follows these clients from today. The older messages are not kept.</p>
    </Section>
  );
}

/** Connected: the number, how many clients are followed, and how reading works from here. */
function Summary({ status, fromToday, problemLine, onImportChat, onChoose }: { status: ConnectStatus; fromToday: boolean; problemLine: ReactNode; onImportChat: () => void; onChoose: () => void }): JSX.Element {
  const h = status.history.state;
  const note =
    h === 'declined' ? `You chose not to share older messages. Tovira follows these clients from today. ${EXPORT_LINE}`
    : h === 'unavailable' ? `Tovira follows these clients from today. Older messages can no longer be fetched from WhatsApp. ${EXPORT_LINE}`
    : fromToday ? `Tovira follows these clients from today. ${EXPORT_LINE}`
    : null;
  return (
    <>
      {problemLine}
      {note && (
        <Section testId="connect-from-today">
          <p className="ui-body" role="status">{note}</p>
          <div><Button onClick={onImportChat}>Import a chat</Button></div>
        </Section>
      )}
      <Section title="WhatsApp is connected" testId="connect-summary">
        <dl className="wa-status">
          <div><dt>Number</dt><dd data-testid="connect-number">{status.number ?? 'Not shown by WhatsApp'}</dd></div>
          <div><dt>Following</dt><dd data-testid="connect-following">{clientsCount(status.following)}</dd></div>
        </dl>
        {h === 'reading' && <p className="ui-body" role="status">Tovira is reading the older chats you chose.</p>}
        <div><Button variant="primary" onClick={onChoose}>Choose who Tovira follows</Button></div>
        <p className="ui-secondary">Tovira reads new messages after a conversation goes quiet. It never sends a message and never replies for you.</p>
        <p className="ui-secondary">With no messages left, new chats wait. They show as “{WAITING_FOR_MESSAGES.split(':')[0]}” and nothing is lost.</p>
        <p className="ui-secondary">To disconnect, open Settings.</p>
      </Section>
    </>
  );
}
