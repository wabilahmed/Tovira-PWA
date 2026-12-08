/**
 * [P99 follow-up · owner, 8 Dec] READ-ONLY: how many accounts exist that are not the owner's or test accounts, and how
 * many of those accepted an earlier Terms version than the one published now (so: who a "Terms changed" notice would
 * go to). Counts only (no email address, no id leaves the database connection), inside one READ ONLY transaction that
 * is rolled back. Refuses --apply.
 *
 * Whose account is it?
 *   owner : the address is in ADMIN_EMAILS, or its domain is tovira.io or prospera-technologies.com
 *   test  : a reserved test domain (example.com, example.org, example.net, test.com, *.test), a plus address
 *           (name+something@), or a local part that starts with "test" or "qa"
 *   other : everyone else
 *
 *   Local:   DATABASE_URL=… npx tsx apps/api/src/scripts/terms-acceptance-audit.ts
 *   In prod: scripts/ops/run-backfill.sh --script terms-acceptance-audit
 */
import { pathToFileURL } from 'node:url';
import { createPool } from '../db/pool.js';
import { TERMS_VERSION } from '../services/legal/versions.js';

export const TERMS_AUDIT_SQL = `
SELECT u.email, u.terms_version_accepted, s.status
FROM users u LEFT JOIN subscriptions s ON s.user_id = u.id`;

export type AccountKind = 'owner' | 'test' | 'other';
const OWNER_DOMAINS = ['tovira.io', 'prospera-technologies.com'];
const TEST_DOMAINS = ['example.com', 'example.org', 'example.net', 'test.com'];

export function classifyAccount(email: string, adminEmails: string[]): AccountKind {
  const e = email.trim().toLowerCase();
  const [local = '', domain = ''] = e.split('@');
  if (adminEmails.map((a) => a.trim().toLowerCase()).includes(e) || OWNER_DOMAINS.includes(domain)) return 'owner';
  if (TEST_DOMAINS.includes(domain) || domain.endsWith('.test') || local.includes('+') || /^(test|qa)/.test(local)) return 'test';
  return 'other';
}

export interface TermsAuditResult {
  accounts: number; owner: number; test: number; others: number;
  othersAcceptedEarlier: number; othersAcceptedCurrent: number; othersNoVersion: number;
  othersByVersion: Record<string, number>;
  othersByStatus: Record<string, number>;
  currentVersion: string;
}
interface Queryable { query: (sql: string, params?: unknown[]) => Promise<{ rows: Array<Record<string, unknown>> }> }

export function parseTermsAuditArgs(argv: string[]): Record<string, never> {
  for (const a of argv) {
    if (a === '--apply') throw new Error('terms-acceptance-audit is read-only: it has nothing to apply');
    throw new Error(`unknown argument: ${a} (terms-acceptance-audit takes none; it is read-only)`);
  }
  return {};
}

export async function runTermsAudit(db: Queryable, opts: { adminEmails: string[]; currentVersion: string }): Promise<TermsAuditResult> {
  await db.query('BEGIN TRANSACTION READ ONLY');
  try {
    const rows = (await db.query(TERMS_AUDIT_SQL)).rows;
    const r: TermsAuditResult = { accounts: rows.length, owner: 0, test: 0, others: 0, othersAcceptedEarlier: 0, othersAcceptedCurrent: 0, othersNoVersion: 0, othersByVersion: {}, othersByStatus: {}, currentVersion: opts.currentVersion };
    const bump = (m: Record<string, number>, k: string): void => { m[k] = (m[k] ?? 0) + 1; };
    for (const row of rows) {
      const kind = classifyAccount(String(row.email ?? ''), opts.adminEmails);
      if (kind === 'owner') { r.owner += 1; continue; }
      if (kind === 'test') { r.test += 1; continue; }
      r.others += 1;
      const v = typeof row.terms_version_accepted === 'string' && row.terms_version_accepted ? row.terms_version_accepted : null;
      if (v === null) r.othersNoVersion += 1;
      else if (v < opts.currentVersion) r.othersAcceptedEarlier += 1;
      else r.othersAcceptedCurrent += 1;
      bump(r.othersByVersion, v ?? '(none recorded)');
      if (typeof row.status === 'string' && row.status) bump(r.othersByStatus, row.status);
    }
    return r;
  } finally {
    await db.query('ROLLBACK');
  }
}

export function formatTermsAudit(r: TermsAuditResult): string[] {
  const list = (m: Record<string, number>): string => Object.keys(m).sort().map((k) => `${k}: ${m[k]}`).join(', ') || 'none';
  return [
    `accounts in total: ${r.accounts}`,
    `the owner's accounts (ADMIN_EMAILS, tovira.io, prospera-technologies.com): ${r.owner}`,
    `test accounts (test domains, plus addresses, names starting with test or qa): ${r.test}`,
    `all other accounts: ${r.others}`,
    `of those, accepted an earlier Terms version than ${r.currentVersion}: ${r.othersAcceptedEarlier + r.othersNoVersion} (${r.othersAcceptedEarlier} with an earlier version recorded, ${r.othersNoVersion} with none recorded)`,
    `of those, accepted ${r.currentVersion} or later: ${r.othersAcceptedCurrent}`,
    `other accounts by accepted version: ${list(r.othersByVersion)}`,
    `other accounts by subscription status: ${list(r.othersByStatus)}`,
  ];
}

async function main(): Promise<void> {
  parseTermsAuditArgs(process.argv.slice(2));
  const url = process.env.DATABASE_URL;
  if (!url) { console.error('DATABASE_URL is required.'); process.exit(1); }
  const adminEmails = (process.env.ADMIN_EMAILS ?? '').split(',').map((s) => s.trim()).filter(Boolean);
  const pool = createPool(url);
  try {
    const client = await pool.connect();
    try {
      for (const line of formatTermsAudit(await runTermsAudit(client, { adminEmails, currentVersion: TERMS_VERSION }))) console.log(`[terms-acceptance-audit] ${line}`);
    } finally {
      client.release();
    }
  } finally {
    await pool.end();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((e) => { console.error('[terms-acceptance-audit] failed', e instanceof Error ? e.message : e); process.exit(1); });
}
