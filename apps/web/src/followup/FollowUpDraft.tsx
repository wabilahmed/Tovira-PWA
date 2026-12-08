import { useState } from 'react';
import { whatsappLink } from '../whatsapp/waLink.js';
import { Locked } from '../billing/Locked.js';
import type { Plan } from '../billing/plans.js';
import { LOCKED, type Locked as LockedResult } from '../billing/gated.js';

export interface FollowUpApi {
  draftFollowUp(noteId: string): Promise<string | LockedResult | { dailyLimit: string } | null>;
}

/** Draft an editable follow-up from a note (P4-4) and, with one tap, open
 *  WhatsApp with it pre-filled (P4-7). Tovira NEVER sends — the rep reviews,
 *  edits, and taps send inside WhatsApp. */
export function FollowUpDraft({
  noteId,
  api,
  phone,
  onSubscribe,
  status,
  openLink = (url) => window.open(url, '_blank', 'noopener'),
}: {
  noteId: string;
  api: FollowUpApi;
  phone?: string;
  /** Navigate to Billing — used by the embedded <Locked> state when the trial
   *  has lapsed (LOCKED-EMBEDDED). */
  onSubscribe?: (plan: Plan) => void;
  /** [P18-10g] Billing status, so the embedded lock shows the RIGHT copy — a never-trialed account
   *  (status 'none') must not read "Your trial has ended". */
  status?: string;
  openLink?: (url: string) => void;
}): JSX.Element {
  const [draft, setDraft] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [locked, setLocked] = useState(false);
  const [limit, setLimit] = useState<string | null>(null);

  async function makeDraft(): Promise<void> {
    setBusy(true);
    setError(null);
    setLimit(null);
    setCopied(false);
    const text = await api.draftFollowUp(noteId);
    setBusy(false);
    if (text === LOCKED) {
      setLocked(true); // trial lapsed → the calm locked state, not an error
      return;
    }
    if (text != null && typeof text === 'object') {
      setLimit(text.dailyLimit); // [P99 · owner, Prompt 92] 50 drafts a day: said kindly, not as an error
      return;
    }
    if (text == null) {
      setError('Could not draft a follow-up. Try again.');
      return;
    }
    setDraft(text);
  }

  async function copy(): Promise<void> {
    try {
      await navigator.clipboard?.writeText(draft ?? '');
      setCopied(true);
    } catch {
      /* clipboard unavailable — the rep can still select + copy manually */
    }
  }

  if (locked) {
    return (
      <div style={{ marginTop: 'var(--space-2)' }}>
        <Locked onSubscribe={(plan) => onSubscribe?.(plan)} status={status} />
      </div>
    );
  }

  return (
    <div style={{ marginTop: 'var(--space-2)' }}>
      <button onClick={() => void makeDraft()} disabled={busy}>
        {busy ? 'Drafting…' : 'Draft follow-up'}
      </button>
      {error && <p role="alert" className="ui-danger">{error}</p>}
      {limit && <p role="status" data-testid="draft-daily-limit" className="ui-secondary">{limit}</p>}
      {draft != null && (
        <div style={{ marginTop: 'var(--space-2)' }}>
          <textarea
            value={draft}
            onChange={(e) => { setDraft(e.target.value); setCopied(false); }}
            aria-label="Follow-up draft"
            rows={5}
            style={{ width: '100%' }}
          />
          <button onClick={() => void copy()}>{copied ? 'Copied' : 'Copy'}</button>{' '}
          <button className="tov-primary" onClick={() => openLink(whatsappLink(draft, phone))}>Send via WhatsApp</button>
        </div>
      )}
    </div>
  );
}
