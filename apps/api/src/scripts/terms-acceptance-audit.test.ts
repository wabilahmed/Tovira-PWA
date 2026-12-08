import { describe, it, expect } from 'vitest';
import { TERMS_AUDIT_SQL, classifyAccount, formatTermsAudit, parseTermsAuditArgs, runTermsAudit } from './terms-acceptance-audit.js';

/**
 * [P99 follow-up · owner, 8 Dec] READ-ONLY: how many accounts exist that are not the owner's or test accounts, and how
 * many of those accepted an earlier Terms version than the one published now. Counts only: no email address, no id.
 */
const rows = [
  { email: 'owner@tovira.io', terms_version_accepted: '2026-10-21', status: 'active' }, // the owner's domain
  { email: 'Admin@Example.org', terms_version_accepted: '2026-10-21', status: 'active' }, // in ADMIN_EMAILS
  { email: 'qa+import@gmail.com', terms_version_accepted: '2026-11-17', status: 'trialing' }, // a plus address: test
  { email: 'someone@example.com', terms_version_accepted: null, status: null }, // a test domain
  { email: 'rep1@brokerage.ae', terms_version_accepted: '2026-11-17', status: 'active' },
  { email: 'rep2@brokerage.ae', terms_version_accepted: '2026-10-21', status: 'trialing' },
  { email: 'rep3@agency.in', terms_version_accepted: '2026-12-09', status: 'trialing' },
  { email: 'rep4@agency.in', terms_version_accepted: null, status: 'trial_expired' },
];
const fake = () => { const seen: string[] = []; return { seen, query: async (sql: string) => { seen.push(sql); return { rows: sql === TERMS_AUDIT_SQL ? rows : [] }; } }; };

describe('[P99-3] terms acceptance audit', () => {
  it('classifies the owner\'s accounts and test accounts apart from real ones', () => {
    const admins = ['admin@example.org'];
    expect(classifyAccount('owner@tovira.io', admins)).toBe('owner');
    expect(classifyAccount('x@prospera-technologies.com', admins)).toBe('owner');
    expect(classifyAccount('Admin@Example.org', admins)).toBe('owner');
    expect(classifyAccount('qa+import@gmail.com', admins)).toBe('test');
    expect(classifyAccount('someone@example.com', admins)).toBe('test');
    expect(classifyAccount('test.user@gmail.com', admins)).toBe('test');
    expect(classifyAccount('rep1@brokerage.ae', admins)).toBe('other');
  });
  it('one read-only transaction; counts the others, by accepted version, against the current version', async () => {
    const c = fake();
    const r = await runTermsAudit(c, { adminEmails: ['admin@example.org'], currentVersion: '2026-12-09' });
    expect(c.seen).toEqual(['BEGIN TRANSACTION READ ONLY', TERMS_AUDIT_SQL, 'ROLLBACK']);
    expect(r).toEqual({
      accounts: 8, owner: 2, test: 2, others: 4,
      othersAcceptedEarlier: 2, othersAcceptedCurrent: 1, othersNoVersion: 1,
      othersByVersion: { '2026-10-21': 1, '2026-11-17': 1, '2026-12-09': 1, '(none recorded)': 1 },
      othersByStatus: { active: 1, trialing: 2, trial_expired: 1 },
      currentVersion: '2026-12-09',
    });
  });
  it('prints counts in plain words and NEVER an email address or an id', async () => {
    const lines = formatTermsAudit(await runTermsAudit(fake(), { adminEmails: [], currentVersion: '2026-12-09' }));
    expect(lines[0]).toBe('accounts in total: 8');
    expect(lines.join('\n')).toContain('accepted an earlier Terms version than 2026-12-09: 3');
    expect(lines.join('\n')).not.toMatch(/@|brokerage|agency/);
  });
  it('the query only reads', () => {
    expect(TERMS_AUDIT_SQL.trim()).toMatch(/^SELECT/i);
    expect(TERMS_AUDIT_SQL).not.toMatch(/\b(INSERT|UPDATE|DELETE|ALTER|DROP|TRUNCATE|CREATE)\b/i);
  });
  it('NEGATIVE: refuses --apply or any other argument', () => {
    expect(parseTermsAuditArgs([])).toEqual({});
    expect(() => parseTermsAuditArgs(['--apply'])).toThrow(/read-only/);
    expect(() => parseTermsAuditArgs(['--email', 'x'])).toThrow();
  });
});
