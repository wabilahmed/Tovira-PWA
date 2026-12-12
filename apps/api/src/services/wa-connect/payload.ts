/**
 * [P100 · owner, Prompt 94] What Meta's webhooks deliver for a connected WhatsApp Business app number, reduced to the
 * few events Tovira acts on. Shapes as documented on 12 Dec 2026 (see the owner's meta-facts.md):
 *   messages             what the customer sends, live (text, media, edit, revoke)
 *   smb_message_echoes   what the rep sends from their app, live
 *   history              past chats, in chunks, after Tovira asks for them (or error 2593109: the rep declined)
 *   smb_app_state_sync   the rep's contacts (add, remove)
 *   account_update       PARTNER_REMOVED and friends: the rep disconnected in their WhatsApp Business app
 * Groups never arrive on this route; a message that names a group is dropped anyway. Reactions, statuses, calls and
 * "unsupported" placeholders are not messages and are dropped. Nothing here stores or logs anything.
 */
export interface FeedTarget { phoneNumberId: string | null; wabaId: string | null }
export interface FeedParty { phone: string | null; waUserId: string | null }
export interface ParsedFeedMessage { id: string; sentAtMs: number; fromRep: boolean; kind: 'text' | 'voice' | 'media'; body: string; mediaId: string | null }

export type FeedEvent = { target: FeedTarget } & (
  | { kind: 'message'; origin: 'live' | 'history'; contact: FeedParty; message: ParsedFeedMessage }
  | { kind: 'edit'; originalId: string; body: string }
  | { kind: 'revoke'; originalId: string }
  | { kind: 'contact'; action: 'add' | 'remove'; contact: FeedParty; name: string }
  | { kind: 'history_progress'; progress: number | null }
  | { kind: 'history_declined' }
  | { kind: 'disconnected' }
);

/** Shown in a thread where a photo, file or unread voice note was: the same words an export uses. */
export const MEDIA_PLACEHOLDER = '[media omitted]';
export const HISTORY_DECLINED_CODE = 2593109;
const DISCONNECT_EVENTS = new Set(['PARTNER_REMOVED', 'ACCOUNT_OFFBOARDED', 'PARTNER_APP_UNINSTALLED']);

const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : typeof v === 'number' ? String(v) : null);
const digits = (v: unknown): string | null => { const d = str(v)?.replace(/\D/g, '') ?? ''; return d ? d : null; };
type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj => (v && typeof v === 'object' ? (v as Obj) : {});
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

export function contactKey(p: FeedParty): string | null {
  if (p.phone) return p.phone;
  return p.waUserId ? `u:${p.waUserId}` : null;
}

function textOf(typed: Obj): string | null {
  return str(obj(typed.text).body) ?? str(obj(typed.image).caption) ?? str(obj(typed.video).caption) ?? str(obj(typed.document).caption);
}

/** One message object (live, echo or history) → a message, an edit, a revoke, or nothing. */
function parseMessage(raw: unknown, fromRep: boolean): ParsedFeedMessage | { edit: string; body: string } | { revoke: string } | null {
  const m = obj(raw);
  const type = str(m.type);
  if (type === 'revoke') { const id = str(obj(m.revoke).original_message_id); return id ? { revoke: id } : null; }
  if (type === 'edit') {
    const e = obj(m.edit); const id = str(e.original_message_id); const body = textOf(obj(e.message));
    return id && body ? { edit: id, body } : null;
  }
  const id = str(m.id); const ts = Number(str(m.timestamp));
  if (!id || !Number.isFinite(ts) || ts <= 0 || !type) return null;
  if (str(m.group_id) || str(obj(m.context).group_id)) return null; // groups are ignored entirely
  const base = { id, sentAtMs: ts * 1000, fromRep };
  if (type === 'text') { const body = str(obj(m.text).body); return body ? { ...base, kind: 'text', body, mediaId: null } : null; }
  if (type === 'audio') return { ...base, kind: 'voice', body: MEDIA_PLACEHOLDER, mediaId: str(obj(m.audio).id) };
  if (type === 'image' || type === 'video' || type === 'document' || type === 'sticker' || type === 'media_placeholder' || type === 'location' || type === 'contacts') {
    return { ...base, kind: 'media', body: textOf(m) ?? MEDIA_PLACEHOLDER, mediaId: null };
  }
  return null; // reaction, unsupported, system, interactive, order, button …
}

export function feedEvents(body: unknown): FeedEvent[] {
  const out: FeedEvent[] = [];
  for (const e of arr(obj(body).entry)) {
    const entry = obj(e);
    for (const ch of arr(entry.changes)) {
      const field = str(obj(ch).field); const value = obj(obj(ch).value);
      const meta = obj(value.metadata);
      const target: FeedTarget = { phoneNumberId: str(meta.phone_number_id), wabaId: field === 'account_update' ? str(obj(value.waba_info).waba_id) : str(entry.id) };
      const own = digits(meta.display_phone_number);

      if (field === 'messages') {
        for (const raw of arr(value.messages)) {
          const from: FeedParty = { phone: digits(obj(raw).from), waUserId: str(obj(raw).from_user_id) };
          push(out, target, 'live', from, parseMessage(raw, false));
        }
      } else if (field === 'smb_message_echoes') {
        for (const raw of arr(value.message_echoes)) {
          const to: FeedParty = { phone: digits(obj(raw).to), waUserId: str(obj(raw).to_user_id) };
          push(out, target, 'live', to, parseMessage(raw, true));
        }
      } else if (field === 'history') {
        if (JSON.stringify(value).includes(String(HISTORY_DECLINED_CODE))) { out.push({ target, kind: 'history_declined' }); continue; }
        for (const h of arr(value.history)) {
          const progress = Number(obj(obj(h).metadata).progress);
          for (const t of arr(obj(h).threads)) {
            const thread = obj(t); const ctx = obj(thread.context);
            const who: FeedParty = { phone: digits(ctx.wa_id) ?? digits(thread.id), waUserId: str(ctx.user_id) };
            for (const raw of arr(thread.messages)) {
              const from = digits(obj(raw).from);
              // In a thread the customer's messages come from the thread's own number; everything else is the rep.
              const fromRep = who.phone ? from !== who.phone : !!own && from === own;
              push(out, target, 'history', who, parseMessage(raw, fromRep));
            }
          }
          out.push({ target, kind: 'history_progress', progress: Number.isFinite(progress) ? Math.max(0, Math.min(100, progress)) : null });
        }
      } else if (field === 'smb_app_state_sync') {
        for (const s of arr(value.state_sync)) {
          const c = obj(obj(s).contact); const action = str(obj(s).action);
          if (str(obj(s).type) !== 'contact' || (action !== 'add' && action !== 'remove')) continue;
          const contact: FeedParty = { phone: digits(c.phone_number), waUserId: str(c.user_id) };
          const name = str(c.full_name) ?? str(c.first_name) ?? (contact.phone ? `+${contact.phone}` : '');
          if (contactKey(contact) && name) out.push({ target, kind: 'contact', action, contact, name });
        }
      } else if (field === 'account_update') {
        if (DISCONNECT_EVENTS.has(str(value.event) ?? '') && target.wabaId) out.push({ target, kind: 'disconnected' });
      }
    }
  }
  return out;
}

function push(out: FeedEvent[], target: FeedTarget, origin: 'live' | 'history', contact: FeedParty, parsed: ReturnType<typeof parseMessage>): void {
  if (!parsed) return;
  if ('revoke' in parsed) { out.push({ target, kind: 'revoke', originalId: parsed.revoke }); return; }
  if ('edit' in parsed) { out.push({ target, kind: 'edit', originalId: parsed.edit, body: parsed.body }); return; }
  if (!contactKey(contact)) return;
  out.push({ target, kind: 'message', origin, contact, message: parsed });
}
