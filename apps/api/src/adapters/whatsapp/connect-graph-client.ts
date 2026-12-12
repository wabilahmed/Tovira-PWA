import { WaGraphError, type WaConnectGraph } from '../../ports/wa-connect.js';
import { MediaTooLargeError } from '../../ports/whatsapp.js';

/**
 * [P100 · owner, Prompt 94] The Graph API calls for a rep's connected WhatsApp Business app number. READ AND SUBSCRIBE
 * ONLY: exchange the sign-up code, read the number, subscribe to (or stop) its webhooks, ask the app for contacts and
 * history, and download a voice note. Nothing here sends a message, and nothing registers, deregisters or migrates a
 * number (wa-connect.guard.test.ts reads this file). Tokens go only as a Bearer header to graph.facebook.com and Meta's
 * media host and are never logged; errors carry Meta's numeric code only.
 */
export class WaConnectGraphClient implements WaConnectGraph {
  constructor(private readonly opts: { appId: string; appSecret: string; callbackUrl: string; verifyToken: string; graphVersion?: string; fetchImpl?: typeof fetch; timeoutMs?: number }) {}
  private get base(): string { return `https://graph.facebook.com/${this.opts.graphVersion ?? 'v27.0'}`; }
  private get f(): typeof fetch { return this.opts.fetchImpl ?? fetch; }
  private signal(): AbortSignal { return AbortSignal.timeout(this.opts.timeoutMs ?? 30_000); }
  private bearer(token: string): Record<string, string> { return { authorization: `Bearer ${token}` }; }

  private async json(res: Response, what: string): Promise<Record<string, unknown>> {
    const b = (await res.json().catch(() => ({}))) as { error?: { code?: number; error_subcode?: number } } & Record<string, unknown>;
    if (!res.ok) throw new WaGraphError(`${what} failed (${res.status})`, b.error?.error_subcode ?? b.error?.code ?? null);
    return b;
  }

  async exchangeCode(code: string): Promise<string> {
    const q = new URLSearchParams({ client_id: this.opts.appId, client_secret: this.opts.appSecret, code });
    const b = await this.json(await this.f(`${this.base}/oauth/access_token?${q.toString()}`, { signal: this.signal() }), 'code exchange');
    if (typeof b.access_token !== 'string' || !b.access_token) throw new WaGraphError('code exchange returned no token', null);
    return b.access_token;
  }

  async numberInfo(token: string, phoneNumberId: string): Promise<{ displayNumber: string | null; onBusinessApp: boolean | null }> {
    const b = await this.json(await this.f(`${this.base}/${encodeURIComponent(phoneNumberId)}?fields=display_phone_number,is_on_biz_app,platform_type`, { headers: this.bearer(token), signal: this.signal() }), 'number lookup');
    return { displayNumber: typeof b.display_phone_number === 'string' ? b.display_phone_number : null, onBusinessApp: typeof b.is_on_biz_app === 'boolean' ? b.is_on_biz_app : null };
  }

  async subscribe(token: string, wabaId: string): Promise<void> {
    await this.json(await this.f(`${this.base}/${encodeURIComponent(wabaId)}/subscribed_apps`, {
      method: 'POST', headers: { ...this.bearer(token), 'content-type': 'application/json' },
      body: JSON.stringify({ override_callback_uri: this.opts.callbackUrl, verify_token: this.opts.verifyToken }), signal: this.signal(),
    }), 'subscribe');
  }

  async unsubscribe(token: string, wabaId: string): Promise<void> {
    await this.json(await this.f(`${this.base}/${encodeURIComponent(wabaId)}/subscribed_apps`, { method: 'DELETE', headers: this.bearer(token), signal: this.signal() }), 'unsubscribe');
  }

  async requestSync(token: string, phoneNumberId: string, what: 'contacts' | 'history'): Promise<void> {
    await this.json(await this.f(`${this.base}/${encodeURIComponent(phoneNumberId)}/smb_app_data`, {
      method: 'POST', headers: { ...this.bearer(token), 'content-type': 'application/json' },
      body: JSON.stringify({ messaging_product: 'whatsapp', sync_type: what === 'contacts' ? 'smb_app_state_sync' : 'history' }), signal: this.signal(),
    }), 'sync request');
  }

  async mediaUrl(token: string, mediaId: string): Promise<{ url: string; fileSize: number | null }> {
    const b = await this.json(await this.f(`${this.base}/${encodeURIComponent(mediaId)}`, { headers: this.bearer(token), signal: this.signal() }), 'media lookup');
    if (typeof b.url !== 'string' || !/^https:\/\/[a-z0-9.-]+\.(facebook\.com|fbcdn\.net|whatsapp\.net|fbsbx\.com)\//i.test(b.url)) throw new WaGraphError('media lookup returned no usable url', null);
    return { url: b.url, fileSize: typeof b.file_size === 'number' ? b.file_size : null };
  }

  async download(token: string, url: string, maxBytes: number): Promise<Uint8Array> {
    const res = await this.f(url, { headers: this.bearer(token), signal: this.signal() });
    if (!res.ok || !res.body) throw new WaGraphError(`media download failed (${res.status})`, null);
    if (Number(res.headers.get('content-length') ?? '0') > maxBytes) throw new MediaTooLargeError();
    const chunks: Uint8Array[] = []; let size = 0;
    const reader = res.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxBytes) { await reader.cancel(); throw new MediaTooLargeError(); }
      chunks.push(value);
    }
    const out = new Uint8Array(size); let at = 0;
    for (const c of chunks) { out.set(c, at); at += c.byteLength; }
    return out;
  }
}
