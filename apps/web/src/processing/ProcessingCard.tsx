import { useState } from 'react';
import { Button } from '../ui/index.js';
import { NOUN, foundNothing, type FoundCounts, type ProcessingItem } from './processingClient.js';
import { CHOOSE_OWN } from '../usage/usageCopy.js';

/**
 * [P65 · owner] The status card at the top of a client's page: while Tovira is reading what the rep sent (the real
 * stage only, never a fake progress bar), what it found when it is done (each count opens its section), plainly when it
 * found nothing, and why when it couldn't read it (with Try again, or the way to top up). A finished card can be
 * dismissed (remembered on this device); the status itself always comes from the server.
 */
export type SectionLink = 'cares' | 'promises' | 'meetings' | 'wants' | 'people';

const plural = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`;
const DISMISS_KEY = 'tovira.processing.dismissed';
function readDismissed(): string[] {
  try { const v = JSON.parse(localStorage.getItem(DISMISS_KEY) ?? '[]') as unknown; return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []; } catch { return []; }
}
function writeDismissed(ids: string[]): void {
  try { localStorage.setItem(DISMISS_KEY, JSON.stringify(ids.slice(-50))); } catch { /* a private window: dismissed for this visit only */ }
}

export function minutesLine(eta: number | undefined): string {
  return !eta || eta <= 1 ? 'Usually about a minute.' : `Usually about ${eta} minutes.`;
}
export function stageLine(i: ProcessingItem): string {
  if (i.stage === 'transcribing') return 'Transcribing';
  if (i.stage === 'reading') return i.kind === 'chat' && i.messageCount ? `Analysing ${i.messageCount.toLocaleString('en-US')} messages` : 'Analysing';
  return 'Waiting to start';
}

/** "4 promises (1 overdue)", "2 dates", "3 requirements", "2 people": only what was found, each with its section. */
export function foundParts(f: FoundCounts, clientName = 'they'): Array<{ text: string; section: SectionLink }> {
  const out: Array<{ text: string; section: SectionLink }> = [];
  // [P69 · owner] what the client cares about leads ("3 things Anjali Mehra cares about"); asks are counted in it
  const cares = f.caresAbout ?? 0;
  if (cares) out.push({ text: `${plural(cares, 'thing')} ${clientName} ${clientName === 'they' ? 'care' : 'cares'} about`, section: 'cares' });
  if (f.promises) out.push({ text: `${plural(f.promises, 'promise')}${f.overduePromises ? ` (${f.overduePromises} overdue)` : ''}`, section: 'promises' });
  if (f.dates) out.push({ text: plural(f.dates, 'date'), section: 'meetings' });
  if (f.requirements && f.caresAbout === undefined) out.push({ text: plural(f.requirements, 'requirement'), section: 'wants' }); // an older server
  if (f.people) out.push({ text: plural(f.people, 'person', 'people'), section: 'people' });
  return out;
}

// [P99 · owner, Prompt 92] no 'allowance' hold: nothing waits for cost. A capture that waits for messages is below.
const HOLD_REASON: Record<Exclude<NonNullable<ProcessingItem['hold']>, 'messages'>, string> = {
  subscribe: 'Your trial has ended.',
  payment: 'Your last payment didn’t go through.',
};
const HOLD_SAVED: Record<Exclude<NonNullable<ProcessingItem['hold']>, 'messages'>, string> = {
  subscribe: 'It’s saved. Tovira analyses it once you subscribe.',
  payment: 'It’s saved. Tovira analyses it once your payment is updated.',
};

/** [P84-9 · owner] the line on a chat held for messages */
export const WAITING_FOR_MESSAGES = 'Waiting for messages: add messages to read this chat';
/** [P99 · owner, Prompt 92] a voice note or a typed note waits the same way; [P101] so do an email and a call */
export const waitingForMessages = (kind: ProcessingItem['kind']): string => (kind === 'chat' ? WAITING_FOR_MESSAGES : `Waiting for messages: add messages to read this ${NOUN[kind]}`);
/** [P101 · owner, Prompt 96, 22 Dec] A note, a voice note, an email and a call use 1 message per 140 characters (at least 2 [P104 · owner, 23 Dec]), so the
 *  card says how many this one uses: "This voice note uses 5 messages." (A chat is unchanged: its messages are counted
 *  one for one, and the card already says how many it is reading.) */
export const usesMessages = (kind: ProcessingItem['kind'], messages: number): string => `This ${NOUN[kind]} uses ${messages.toLocaleString('en-US')} ${messages === 1 ? 'message' : 'messages'}.`;
const usesLineOf = (i: ProcessingItem): string | null => (i.kind !== 'chat' && typeof i.messageCount === 'number' && i.messageCount > 0 ? usesMessages(i.kind, i.messageCount) : null);
/** [P84-6 · owner] a chat that could not be read (its messages were given back) */
export const CHAT_NOT_READ = "Couldn't read this chat. Your messages weren't used.";

export function ProcessingCard({ items, onOpenSection, onRetry, onTopUp, onSubscribe, onUpdatePayment, packs }: {
  items: ProcessingItem[];
  /** [P84-9] the packs to offer on a chat waiting for messages (labels only, no price); empty for a trial. */
  packs?: Array<{ id: string; label: string }>;
  onOpenSection: (s: SectionLink) => void;
  onRetry: (noteId: string) => Promise<boolean>;
  onTopUp?: () => void;
  onSubscribe?: () => void;
  onUpdatePayment?: () => void;
}): JSX.Element | null {
  const [dismissed, setDismissed] = useState<string[]>(readDismissed);
  const [retrying, setRetrying] = useState<string | null>(null);
  const shown = items.filter((i) => i.state === 'working' || i.state === 'held' || !dismissed.includes(i.noteId));
  if (shown.length === 0) return null;
  const dismiss = (id: string): void => { const next = [...dismissed, id]; setDismissed(next); writeDismissed(next); };
  return (
    <div className="ui-stack ui-gap-2" data-testid="processing-cards" style={{ margin: 'var(--space-3) 0' }}>
      {shown.map((i) => {
        const what = `this ${NOUN[i.kind]}`;
        const uses = usesLineOf(i);
        const close = <Button variant="text" size="sm" onClick={() => dismiss(i.noteId)}>Dismiss</Button>;
        if (i.state === 'working') {
          return (
            <div key={i.noteId} className="ui-banner" role="status" data-testid={`processing-${i.noteId}`} data-state="working">
              <div>
                <p className="ui-strong" style={{ margin: 0 }}>{`Tovira is analysing ${what}.`}</p>
                <p style={{ margin: 0 }}>{`${minutesLine(i.etaMinutes)} You can leave this page.`}</p>
                <p className="ui-secondary" style={{ margin: 0 }} data-testid="processing-stage">{stageLine(i)}</p>
                {uses && <p className="ui-secondary" style={{ margin: 0 }} data-testid="processing-uses">{uses}</p>}
              </div>
            </div>
          );
        }
        if (i.state === 'held' && i.hold === 'messages') {
          const canBuy = (packs ?? []).length > 0;
          return (
            <div key={i.noteId} className="ui-banner ui-banner--warning" role="status" data-testid={`processing-${i.noteId}`} data-state="held">
              <div>
                <p className="ui-strong" style={{ margin: 0 }}>{waitingForMessages(i.kind)}</p>
                {uses && <p style={{ margin: 0 }} data-testid="processing-uses">{uses}</p>}
                <p className="ui-secondary" style={{ margin: 0 }}>{canBuy ? 'It’s saved. Tovira reads it as soon as you add messages or the month resets.' : 'It’s saved. Tovira reads it once you subscribe.'}</p>
              </div>
              <div className="ui-cluster ui-gap-3">
                {canBuy
                  ? [...packs!.map((p) => <Button key={p.id} size="sm" onClick={() => onTopUp?.()}>{p.label}</Button>), <Button key="custom" size="sm" variant="text" onClick={() => onTopUp?.()}>{CHOOSE_OWN}</Button>]
                  : onSubscribe && <Button size="sm" onClick={onSubscribe}>Subscribe</Button>}
              </div>
            </div>
          );
        }
        if (i.state === 'held') {
          const hold = (i.hold === 'payment' ? 'payment' : 'subscribe') as keyof typeof HOLD_REASON;
          const action = hold === 'subscribe' ? (onSubscribe && <Button size="sm" onClick={onSubscribe}>Subscribe</Button>)
            : (onUpdatePayment && <Button size="sm" onClick={onUpdatePayment}>Update payment</Button>);
          return (
            <div key={i.noteId} className="ui-banner ui-banner--warning" role="status" data-testid={`processing-${i.noteId}`} data-state="held">
              <div>
                <p className="ui-strong" style={{ margin: 0 }}>{`Tovira couldn't analyse ${what}.`}</p>
                <p style={{ margin: 0 }}>{HOLD_REASON[hold]}</p>
                <p className="ui-secondary" style={{ margin: 0 }}>{HOLD_SAVED[hold]}</p>
              </div>
              {action && <div className="ui-cluster ui-gap-3">{action}</div>}
            </div>
          );
        }
        if (i.state === 'failed') {
          const missing = i.failure?.reason === 'recording_missing';
          const chat = i.kind === 'chat' && !missing;
          return (
            <div key={i.noteId} className="ui-banner ui-banner--danger" role="alert" data-testid={`processing-${i.noteId}`} data-state="failed">
              <div>
                {chat
                  ? <p className="ui-strong" style={{ margin: 0 }}>{CHAT_NOT_READ}</p>
                  : <>
                      <p className="ui-strong" style={{ margin: 0 }}>{`Tovira couldn't analyse ${what}.`}</p>
                      <p style={{ margin: 0 }}>{missing ? 'The recording was not found, so it couldn’t be transcribed.' : 'Something went wrong on our side.'}</p>
                    </>}
              </div>
              <div className="ui-cluster ui-gap-3">
                {i.failure?.canRetry && (
                  <Button size="sm" loading={retrying === i.noteId} onClick={() => { setRetrying(i.noteId); void onRetry(i.noteId).finally(() => setRetrying(null)); }}>Try again</Button>
                )}
                {close}
              </div>
            </div>
          );
        }
        const f = i.found!;
        if (foundNothing(f)) {
          return (
            <div key={i.noteId} className="ui-banner" role="status" data-testid={`processing-${i.noteId}`} data-state="nothing">
              <div>
                <p className="ui-strong" style={{ margin: 0 }}>{`Done. Tovira didn't find any promises or dates in ${what}.`}</p>
                {i.kind === 'chat' && <p className="ui-secondary" style={{ margin: 0 }}>Try a chat where you discussed next steps.</p>}
              </div>
              <div className="ui-cluster ui-gap-3">{close}</div>
            </div>
          );
        }
        const parts = foundParts(f, i.clientName);
        return (
          <div key={i.noteId} className="ui-banner ui-banner--success" role="status" data-testid={`processing-${i.noteId}`} data-state="done">
            <div>
              <p style={{ margin: 0 }}>
                <span className="ui-strong">{f.caresAbout ? 'Done. ' : `Done. From ${what} Tovira found: `}</span>
                {parts.map((p, n) => (
                  <span key={p.section}>
                    <button type="button" className="tov-link" onClick={() => onOpenSection(p.section)}>{p.text}</button>
                    {n < parts.length - 1 ? ', ' : '.'}
                  </span>
                ))}
              </p>
              {f.needsAnswer > 0 && (
                <p style={{ margin: 0 }}>
                  <button type="button" className="tov-link ui-strong" onClick={() => onOpenSection('promises')}>{`${plural(f.needsAnswer, 'thing needs', 'things need')} your answer.`}</button>
                </p>
              )}
            </div>
            <div className="ui-cluster ui-gap-3">{close}</div>
          </div>
        );
      })}
    </div>
  );
}
