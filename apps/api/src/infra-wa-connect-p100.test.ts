import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { waConnectAllowed, waConnectConfigFrom } from './services/wa-connect/config.js';

/**
 * [P100 · owner, 16 Dec] "Turn Connect WhatsApp on for my account only." The switch is on and the list holds one
 * account, the owner's (the same address as the WHATSAPP_ALLOWED_EMAILS pin in infra-whatsapp-p72.test.ts). Privacy
 * section 11 promises an email to users before anyone else is added, so a wider list must move this pin on purpose.
 */
const ecs = readFileSync(join(fileURLToPath(new URL('../../../', import.meta.url)), 'infra/terraform/ecs.tf'), 'utf8');
const plain = (k: string): string | null => ecs.match(new RegExp(`\\{ name = "${k}", value = "([^"]*)" \\}`))?.[1] ?? null;
const KEYS = ['WA_CONNECT_APP_ID', 'WA_CONNECT_CONFIG_ID', 'WA_CONNECT_APP_SECRET', 'WA_CONNECT_VERIFY_TOKEN', 'WA_CONNECT_TOKEN_KEY'];

describe('[P100] ecs.tf: Connect WhatsApp is on for the owner only', () => {
  const cfg = waConnectConfigFrom({ WA_CONNECT_ENABLED: plain('WA_CONNECT_ENABLED') ?? '', WA_CONNECT_ALLOWED_EMAILS: plain('WA_CONNECT_ALLOWED_EMAILS') ?? '' });
  it('the switch is on and the owner sees it', () => {
    expect(cfg.enabled).toBe(true);
    expect(waConnectAllowed(cfg, 'wabil@tovira.io')).toBe(true);
  });
  it('NEGATIVE: nobody else sees it: one account, never everyone', () => {
    expect(cfg.allowedEmails).toEqual(['wabil@tovira.io']);
    expect(waConnectAllowed(cfg, 'someone@example.com')).toBe(false);
    expect(waConnectAllowed(cfg, null)).toBe(false);
  });
  it('NEGATIVE: the five keys come from the secret, never a plain setting', () => {
    for (const k of KEYS) {
      expect(plain(k), k).toBeNull();
      expect(ecs, k).toContain(`{ name = "${k}", valueFrom = "\${aws_secretsmanager_secret.app.arn}:${k}::" }`);
    }
  });
});
