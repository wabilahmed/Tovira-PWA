import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { readFileSync, readdirSync, existsSync, statSync, mkdtempSync, cpSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { TABLES, OTHER_STORES, ADAPTER_TABLES } from './restriction-registry.js';
import { textColumnsFromMigrations, MIGRATIONS_DIR } from '../../test-support/schema-text-columns.js';
import { loadMigrations, runMigrations } from '../../db/migrate.js';

/**
 * [P88-2 · owner, 26 Nov] "A single registry of these stores, each mapped to its restriction path. The test fails if a
 * table or surface holding message-derived content is not in the registry. A new feature then cannot ship without
 * declaring how a restriction hides it." The registry is services/erasure/restriction-registry.ts. The surfaces are
 * swept by the P47 guard (http/erasure-discovery.guard.test.ts), whose fixture now carries the unnamed class too.
 */
const SRC = fileURLToPath(new URL('../../', import.meta.url));
/** The migration runner creates this one itself (db/migrate.ts), so no migration declares it. */
const RUNNER_TABLES: Record<string, string[]> = { schema_migrations: ['name'] };

/** Differences between a schema (table → text columns) and the registry, as readable lines. */
function registryDiff(schema: Map<string, Set<string>>): string[] {
  const out: string[] = [];
  for (const [t, cols] of schema) {
    const e = TABLES[t];
    if (!e) { out.push(`table ${t} is not in the registry (columns: ${[...cols].sort().join(', ') || 'none that hold text'})`); continue; }
    const want = [...e.text].sort().join(','); const have = [...cols].sort().join(',');
    if (want !== have) out.push(`table ${t}: text columns are [${have}], the registry declares [${want}]`);
  }
  for (const t of Object.keys(TABLES)) if (!schema.has(t)) out.push(`the registry lists ${t}, which no longer exists`);
  return out;
}
const withRunner = (m: Map<string, Set<string>>) => { for (const [t, c] of Object.entries(RUNNER_TABLES)) m.set(t, new Set(c)); return m; };

function exported(ref: string): boolean {
  const [file, name] = ref.split('#');
  const path = join(SRC, file!);
  if (!existsSync(path)) return false;
  return new RegExp(`export\\s+(?:async\\s+)?(?:function|class|const|let)\\s+${name}\\b`).test(readFileSync(path, 'utf8'));
}

const walk = (d: string): string[] => readdirSync(d).flatMap((f) => { const p = join(d, f); return statSync(p).isDirectory() ? walk(p) : [p]; });
/** Runtime state: a class field or module binding that starts as an empty Map or Set. */
const STATE = /(?:private|public|protected|readonly|^(?:export\s+)?(?:const|let))[^=(\n]*=\s*new\s+(?:Map|Set)(?:<[^\n]*>)?\(\)/m;

describe('[P88-2] every store is in the restriction registry', () => {
  it('NEGATIVE: every table the migrations create is listed, with exactly its text columns', () => {
    expect(registryDiff(withRunner(textColumnsFromMigrations()))).toEqual([]);
  });

  it('NEGATIVE: the check fails for a new table, and for a new text column on a listed table', () => {
    const dir = mkdtempSync(join(tmpdir(), 'p88-registry-'));
    try {
      cpSync(MIGRATIONS_DIR, dir, { recursive: true });
      writeFileSync(join(dir, '9999_new_feature.sql'), 'CREATE TABLE IF NOT EXISTS chat_digests (id uuid PRIMARY KEY, body text NOT NULL, n int);\nALTER TABLE users ADD COLUMN IF NOT EXISTS bio text;\n');
      const diff = registryDiff(withRunner(textColumnsFromMigrations(dir)));
      expect(diff).toHaveLength(2);
      expect(diff).toContain('table chat_digests is not in the registry (columns: body)');
      expect(diff.some((l) => /^table users: text columns are \[.*\bbio\b.*\], the registry declares/.test(l))).toBe(true);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  it('NEGATIVE: each withheld store names code that exists and a proof test that names the store', () => {
    const bad: string[] = [];
    for (const [key, e] of [...Object.entries(TABLES), ...Object.entries(OTHER_STORES)]) {
      if (e.kind !== 'withheld') { if (!e.why.trim()) bad.push(`${key}: no reason`); continue; }
      if (!e.holds.trim() || !e.how.trim()) bad.push(`${key}: say what it holds and how it is hidden`);
      if (e.via.length === 0) bad.push(`${key}: names no code that hides it`);
      for (const v of e.via) if (!exported(v)) bad.push(`${key}: ${v} is not an export`);
      if (e.proof.length === 0) bad.push(`${key}: names no proof test`);
      for (const p of e.proof) {
        const path = join(SRC, p);
        if (!existsSync(path)) { bad.push(`${key}: proof ${p} does not exist`); continue; }
        if (key in TABLES && !readFileSync(path, 'utf8').includes(key)) bad.push(`${key}: proof ${p} does not name it`);
      }
    }
    expect(bad).toEqual([]);
  });

  it('NEGATIVE: every adapter folder is named by the registry, and only real tables are', () => {
    const named = new Set([...Object.keys(ADAPTER_TABLES), ...Object.values(OTHER_STORES).flatMap((e) => e.adapters ?? [])]);
    const folders = readdirSync(join(SRC, 'adapters')).filter((f) => statSync(join(SRC, 'adapters', f)).isDirectory());
    expect(folders.filter((f) => !named.has(f))).toEqual([]);
    expect(Object.values(ADAPTER_TABLES).flat().filter((t) => !(t in TABLES))).toEqual([]);
  });

  it('NEGATIVE: every service that keeps state in memory is named by the registry', () => {
    const files = [...walk(join(SRC, 'services')), ...walk(join(SRC, 'http')), join(SRC, 'server.ts'), join(SRC, 'index.ts')]
      .filter((f) => f.endsWith('.ts') && !f.endsWith('.test.ts'))
      .filter((f) => STATE.test(readFileSync(f, 'utf8')))
      .map((f) => f.slice(SRC.length));
    const named = new Set(Object.values(OTHER_STORES).flatMap((e) => e.memory ?? []));
    expect(files.filter((f) => !named.has(f))).toEqual([]);
    expect([...named].filter((f) => !existsSync(join(SRC, f)))).toEqual([]);
  });

  it('the state detector sees a new in-memory cache (so the check above cannot pass blind)', () => {
    expect(STATE.test('export class BriefCache {\n  private readonly byClient = new Map<string, string>();\n}')).toBe(true);
    expect(STATE.test('const LAST = new Map();')).toBe(true);
    expect(STATE.test("const WORDS = new Set(['a', 'b']);")).toBe(false); // a constant list, not a store
  });
});

// In CI (migrations-pg): the same comparison against a migrated real Postgres, so a statement the migration reader does
// not understand still fails here.
const ADMIN_URL = process.env.MIGRATIONS_TEST_DB_URL;
const suite = ADMIN_URL ? describe : describe.skip;
const DB = 'tovira_p88_registry_test';
const TEXT_TYPES = ['text', 'varchar', 'bpchar', 'citext', 'json', 'jsonb', 'vector', 'tsvector'];

suite('[P88-2] the registry matches a migrated real Postgres', () => {
  let admin: pg.Pool; let pool: pg.Pool;
  beforeAll(async () => {
    admin = new pg.Pool({ connectionString: ADMIN_URL });
    await admin.query(`DROP DATABASE IF EXISTS ${DB} WITH (FORCE)`);
    await admin.query(`CREATE DATABASE ${DB}`);
    const url = new URL(ADMIN_URL!); url.pathname = `/${DB}`;
    pool = new pg.Pool({ connectionString: url.toString() });
    pool.on('error', () => {}); // [P87] teardown drops this database WITH (FORCE) (57P01 on a closing connection)
    const c = await pool.connect();
    try { await runMigrations(c, loadMigrations(MIGRATIONS_DIR)); } finally { c.release(); }
  }, 120_000);
  afterAll(async () => {
    await pool?.end();
    await admin?.query(`DROP DATABASE IF EXISTS ${DB} WITH (FORCE)`);
    await admin?.end();
  });

  it('NEGATIVE: every table, with exactly its text columns', async () => {
    const { rows } = await pool.query<{ table_name: string; column_name: string | null }>(`
      SELECT t.table_name, c.column_name
        FROM information_schema.tables t
        LEFT JOIN information_schema.columns c
          ON c.table_schema = t.table_schema AND c.table_name = t.table_name
         AND (c.udt_name = ANY($1) OR (c.data_type = 'ARRAY' AND substr(c.udt_name, 2) = ANY($1)))
       WHERE t.table_schema = 'public' AND t.table_type = 'BASE TABLE'`, [TEXT_TYPES]);
    const live = new Map<string, Set<string>>();
    for (const r of rows) {
      const s = live.get(r.table_name) ?? new Set<string>();
      if (r.column_name) s.add(r.column_name);
      live.set(r.table_name, s);
    }
    expect(registryDiff(live)).toEqual([]);
  });
});
