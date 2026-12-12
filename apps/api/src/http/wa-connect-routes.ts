import { randomBytes } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { AuthService } from '../services/auth/auth-service.js';
import type { WaConnectService } from '../services/wa-connect/connect-service.js';
import { COPY } from '../services/wa-connect/copy.js';
import { windowCsp, windowPage } from '../services/wa-connect/window-page.js';
import { validHubSignature, verifyHandshake } from '../services/whatsapp/signature.js';
import { BadJsonError, extractToken, readJsonBody, readRawBody, sendJson } from './helpers.js';

/**
 * [P100 · owner, Prompt 94] Connect WhatsApp. BUILT BEHIND A SWITCH: without `waConnect` (its keys not set) every path
 * here is a 404. With the keys but WA_CONNECT_ENABLED off, only Meta's verify check answers and deliveries are dropped.
 * The rep routes need the switch on AND the account on the allowlist; anyone else gets the same 404.
 *
 *   GET    /webhooks/whatsapp-connect      Meta's subscribe handshake.                                   public
 *   POST   /webhooks/whatsapp-connect      deliveries; X-Hub-Signature-256 checked. Unsigned = refused.  public, signed
 *   GET    /whatsapp/connect               the rep's connection.                                         rep
 *   POST   /whatsapp/connect/start         { understood: true }  a one-time link to the sign-up page.    rep
 *   GET    /whatsapp/connect/window?t=     the sign-up page (Meta's Embedded Signup).                    one-time token
 *   POST   /whatsapp/connect/finish        the page hands over Meta's code and ids.                      one-time token
 *   GET    /whatsapp/connect/contacts      the rep's WhatsApp contacts.                                  rep
 *   POST   /whatsapp/connect/follow        { keys, same?, numbers? }                                     rep
 *   POST   /whatsapp/connect/unfollow      { key, keep }                                                 rep
 *   POST   /whatsapp/connect/history       { keys }  confirm which clients' history to read.             rep
 *   POST   /whatsapp/connect/read          { clientId }  read that client's waiting messages now.        rep
 *   POST   /whatsapp/connect/hide          { number }  hide a number under "Not followed yet".            rep
 *   DELETE /whatsapp/connect               { keep }  disconnect.                                         rep
 *
 * There is no route that sends a message, and none that registers or deregisters a number.
 */
export interface WaConnectRouteDeps {
  auth: AuthService;
  waConnect?: {
    service: WaConnectService; appSecret: string; verifyToken: string; enabled: boolean; allowed: (email: string | null) => boolean;
    page: { appId: string; configId: string; graphVersion: string; appUrl: string };
  };
  /** Tovira's own-number service, when it is on: if the Meta app's one webhook address is this one, a message to
   *  Tovira's own number arrives here. Each side keeps only what is for its own numbers. */
  alsoAccept?: (body: unknown) => void;
}

const MAX_WEBHOOK_BYTES = 3_000_000;

export async function handleWaConnectRoute(req: IncomingMessage, res: ServerResponse, deps: WaConnectRouteDeps): Promise<boolean> {
  const method = req.method ?? 'GET';
  const [path = '/', query = ''] = (req.url ?? '/').split('?');
  if (path !== '/webhooks/whatsapp-connect' && path !== '/whatsapp/connect' && !path.startsWith('/whatsapp/connect/')) return false;
  const wa = deps.waConnect;
  if (!wa) { sendJson(res, 404, { error: 'not_found' }); return true; }

  if (path === '/webhooks/whatsapp-connect') {
    if (method === 'GET') {
      const challenge = verifyHandshake(new URLSearchParams(query), wa.verifyToken);
      if (challenge === null) { sendJson(res, 403, { error: 'forbidden' }); return true; }
      res.writeHead(200, { 'content-type': 'text/plain' });
      res.end(challenge);
      return true;
    }
    if (method !== 'POST') { sendJson(res, 405, { error: 'method_not_allowed' }); return true; }
    let raw: Buffer;
    try { raw = await readRawBody(req, MAX_WEBHOOK_BYTES); } catch { sendJson(res, 413, { error: 'too_large' }); return true; }
    if (!validHubSignature(raw, req.headers['x-hub-signature-256'], wa.appSecret)) {
      console.warn('[wa-connect] webhook signature check failed; ignored'); // never the body
      sendJson(res, 401, { error: 'bad_signature' });
      return true;
    }
    let body: unknown;
    try { body = JSON.parse(raw.toString('utf8')); } catch { sendJson(res, 400, { error: 'bad_request' }); return true; }
    if (wa.enabled) wa.service.accept(body); // switch off: acknowledged and dropped
    deps.alsoAccept?.(body);
    sendJson(res, 200, { ok: true });
    return true;
  }

  if (!wa.enabled) { sendJson(res, 404, { error: 'not_found' }); return true; }

  // The sign-up page and its hand-over: the one-time token is the rep (no session: it may open in another browser).
  if (path === '/whatsapp/connect/window') {
    if (method !== 'GET') { sendJson(res, 405, { error: 'method_not_allowed' }); return true; }
    const token = new URLSearchParams(query).get('t') ?? '';
    const live = !!token && (await wa.service.windowLive(token));
    const nonce = randomBytes(16).toString('base64');
    res.writeHead(live ? 200 : 410, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'content-security-policy': windowCsp(nonce), 'referrer-policy': 'no-referrer', 'x-content-type-options': 'nosniff' });
    res.end(windowPage({ live, token, nonce, ...wa.page }));
    return true;
  }
  if (path === '/whatsapp/connect/finish') {
    if (method !== 'POST') { sendJson(res, 405, { error: 'method_not_allowed' }); return true; }
    const b = await jsonBody(req, res); if (!b) return true;
    const s = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');
    if (!s(b.t) || !s(b.code) || !/^\d{5,25}$/.test(s(b.wabaId)) || !/^\d{5,25}$/.test(s(b.phoneNumberId))) { sendJson(res, 400, { error: 'meta', message: COPY.metaFailed }); return true; }
    const r = await wa.service.finish(s(b.t), s(b.code), s(b.wabaId), s(b.phoneNumberId));
    if (r.ok) { sendJson(res, 200, { ok: true }); return true; }
    const status = r.reason === 'expired' ? 410 : r.reason === 'taken' ? 409 : r.reason === 'not_business_app' ? 422 : 502;
    const message = r.reason === 'expired' ? COPY.linkExpired : r.reason === 'taken' ? COPY.numberTaken : r.reason === 'not_business_app' ? COPY.notBusinessApp : COPY.metaFailed;
    sendJson(res, status, { error: r.reason, message });
    return true;
  }

  const identity = await deps.auth.authenticate(extractToken(req));
  if (!identity) { sendJson(res, 401, { error: 'unauthorized' }); return true; }
  const userId = identity.userId;
  if (!wa.allowed((await deps.auth.getPublicUser(userId))?.email ?? null)) { sendJson(res, 404, { error: 'not_found' }); return true; }

  if (path === '/whatsapp/connect' && method === 'GET') { sendJson(res, 200, await wa.service.status(userId)); return true; }
  if (path === '/whatsapp/connect' && method === 'DELETE') {
    const b = await jsonBody(req, res); if (!b) return true;
    if (typeof b.keep !== 'boolean') { sendJson(res, 400, { error: 'validation' }); return true; } // keep or delete is always asked
    const gone = await wa.service.disconnect(userId, b.keep);
    if (!gone) { sendJson(res, 409, { error: 'not_connected', message: COPY.notConnected }); return true; }
    sendJson(res, 200, { ...(await wa.service.status(userId)), removedClients: gone.removedClients });
    return true;
  }
  if (path === '/whatsapp/connect/contacts' && method === 'GET') { sendJson(res, 200, await wa.service.contacts(userId)); return true; }
  if (method !== 'POST') { sendJson(res, 405, { error: 'method_not_allowed' }); return true; }

  if (path === '/whatsapp/connect/start') {
    // The rep ticks "I understand" (what connecting changes in their WhatsApp) before Meta's window can open.
    let understood = false;
    try { understood = ((await readJsonBody(req)) as { understood?: unknown } | null)?.understood === true; } catch (err) { if (!(err instanceof BadJsonError)) throw err; }
    if (!understood) { sendJson(res, 400, { error: 'confirm_first', message: COPY.confirmFirst }); return true; }
    const r = await wa.service.start(userId);
    if (!r.ok) { sendJson(res, 409, { error: 'already_connected', message: COPY.alreadyConnected }); return true; }
    sendJson(res, 200, { url: r.url, expiresInMinutes: r.expiresInMinutes });
    return true;
  }
  const keysOf = (v: unknown): string[] | null => (Array.isArray(v) && v.length <= 5_000 && v.every((k) => typeof k === 'string') ? (v as string[]) : null);
  if (path === '/whatsapp/connect/follow') {
    const b = await jsonBody(req, res); if (!b) return true;
    const keys = keysOf(b.keys);
    const same = b.same === undefined ? {} : b.same && typeof b.same === 'object' && !Array.isArray(b.same) && Object.values(b.same).every((v) => typeof v === 'string') ? (b.same as Record<string, string>) : null;
    const numbers = b.numbers === undefined ? [] : Array.isArray(b.numbers) && b.numbers.length <= 200 ? b.numbers.map((n) => { const o = (n ?? {}) as { number?: unknown; name?: unknown }; return { number: typeof o.number === 'string' ? o.number : '', name: typeof o.name === 'string' ? o.name.trim() : '' }; }) : null;
    if (!keys || !same || !numbers || numbers.some((n) => !/\d{5,}/.test(n.number.replace(/\D/g, '')) || n.name.length < 1 || n.name.length > 120)) { sendJson(res, 400, { error: 'validation' }); return true; }
    const r = await wa.service.follow(userId, keys, same, numbers);
    if (!r.ok) {
      const bad = r.reason === 'nothing' || r.reason === 'not_listed';
      sendJson(res, bad ? 400 : 409, { error: r.reason, message: r.reason === 'cannot_follow' ? COPY.cannotFollow : bad ? COPY.pickFirst : COPY.notConnected });
      return true;
    }
    sendJson(res, 200, { ...(await wa.service.status(userId)), fromToday: r.fromToday });
    return true;
  }
  if (path === '/whatsapp/connect/unfollow') {
    const b = await jsonBody(req, res); if (!b) return true;
    if (typeof b.key !== 'string' || typeof b.keep !== 'boolean') { sendJson(res, 400, { error: 'validation' }); return true; }
    const gone = await wa.service.unfollow(userId, b.key, b.keep);
    if (!gone) { sendJson(res, 404, { error: 'not_found' }); return true; }
    sendJson(res, 200, { ...(await wa.service.status(userId)), removedClients: gone.removedClients });
    return true;
  }
  if (path === '/whatsapp/connect/history') {
    const b = await jsonBody(req, res); if (!b) return true;
    const keys = keysOf(b.keys);
    if (!keys) { sendJson(res, 400, { error: 'validation' }); return true; }
    const r = await wa.service.confirmHistory(userId, keys);
    if (!r.ok && r.reason === 'out_of_messages') { sendJson(res, 402, { error: 'out_of_messages', message: COPY.notEnough }); return true; }
    if (!r.ok) { sendJson(res, 409, { error: r.reason }); return true; }
    sendJson(res, 200, await wa.service.status(userId));
    return true;
  }
  if (path === '/whatsapp/connect/hide') {
    const b = await jsonBody(req, res); if (!b) return true;
    if (typeof b.number !== 'string' || !/\d{5,}/.test(b.number.replace(/\D/g, ''))) { sendJson(res, 400, { error: 'validation' }); return true; }
    if (!(await wa.service.hide(userId, b.number))) { sendJson(res, 404, { error: 'not_found' }); return true; }
    sendJson(res, 200, { ok: true });
    return true;
  }
  if (path === '/whatsapp/connect/read') {
    const b = await jsonBody(req, res); if (!b) return true;
    if (typeof b.clientId !== 'string' || !b.clientId) { sendJson(res, 400, { error: 'validation' }); return true; }
    sendJson(res, 200, await wa.service.readNow(userId, b.clientId));
    return true;
  }
  sendJson(res, 404, { error: 'not_found' });
  return true;
}

async function jsonBody(req: IncomingMessage, res: ServerResponse): Promise<Record<string, unknown> | null> {
  try {
    const b = await readJsonBody(req);
    if (b && typeof b === 'object') return b as Record<string, unknown>;
  } catch (err) { if (!(err instanceof BadJsonError)) throw err; }
  sendJson(res, 400, { error: 'validation' });
  return null;
}
