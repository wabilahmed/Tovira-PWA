import { createCipheriv, createDecipheriv, createHmac, hkdfSync, randomBytes } from 'node:crypto';

/**
 * [P100] Seals a rep's Meta business token at rest (AES-256-GCM, "w1.<iv>.<tag>.<body>", base64url). The key is derived
 * (HKDF) from WA_CONNECT_TOKEN_KEY in the secret store and bound to the rep's id, so a sealed token copied onto another
 * account's row does not open. The token is never logged and never leaves the server.
 */
export class TokenBox {
  constructor(private readonly tokenKey: string) {}
  private key(userId: string): Buffer {
    return Buffer.from(hkdfSync('sha256', this.tokenKey, 'tovira-wa-connect-token', `aes-256-gcm w1 ${userId}`, 32));
  }
  /** [P100-F4] A keyed, per-rep fingerprint of a contact key (a number). It cannot be turned back into the number, and
   *  the same number on another account gives another fingerprint. Used to keep an erased person's number shut. */
  fingerprint(userId: string, contactKey: string): string {
    return createHmac('sha256', Buffer.from(hkdfSync('sha256', this.tokenKey, 'tovira-wa-connect-shut', `hmac f1 ${userId}`, 32))).update(contactKey).digest('hex');
  }
  seal(userId: string, plain: string): string {
    const iv = randomBytes(12);
    const c = createCipheriv('aes-256-gcm', this.key(userId), iv);
    const body = Buffer.concat([c.update(plain, 'utf8'), c.final()]);
    return ['w1', iv.toString('base64url'), c.getAuthTag().toString('base64url'), body.toString('base64url')].join('.');
  }
  open(userId: string, sealed: string): string {
    const [v, iv, tag, body] = sealed.split('.');
    if (v !== 'w1' || !iv || !tag || !body) throw new Error('bad sealed token');
    const d = createDecipheriv('aes-256-gcm', this.key(userId), Buffer.from(iv, 'base64url'));
    d.setAuthTag(Buffer.from(tag, 'base64url'));
    return Buffer.concat([d.update(Buffer.from(body, 'base64url')), d.final()]).toString('utf8');
  }
}
