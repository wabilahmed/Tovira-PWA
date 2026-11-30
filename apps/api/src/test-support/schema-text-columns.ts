import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * [P88-2] Every table the migrations leave behind, with each column that can hold text: text, varchar, char, json,
 * jsonb, vector (an embedding of text) and arrays of them. Replays every migration in order (CREATE TABLE, ALTER TABLE
 * ADD / DROP / RENAME COLUMN, RENAME TO, DROP TABLE). The restriction registry guard compares it with what the
 * registry declares, and in CI the same set is read from a migrated real Postgres, so a statement this reader misses
 * still fails there.
 */
export const MIGRATIONS_DIR = fileURLToPath(new URL('../../migrations', import.meta.url));
const TEXTY = /^(text|varchar|character|char|citext|json|jsonb|vector|tsvector)\b/i;

function stripComments(sql: string): string {
  return sql.replace(/\/\*[\s\S]*?\*\//g, '').replace(/--[^\n]*/g, '');
}

/** Split on commas outside parentheses. */
function topLevel(body: string): string[] {
  const out: string[] = []; let depth = 0; let cur = '';
  for (const ch of body) {
    if (ch === '(') depth++;
    if (ch === ')') depth--;
    if (ch === ',' && depth === 0) { out.push(cur); cur = ''; } else cur += ch;
  }
  if (cur.trim()) out.push(cur);
  return out.map((x) => x.trim()).filter(Boolean);
}

/** The text inside the parenthesis that opens at `open`. */
function parenBody(s: string, open: number): string {
  let depth = 0;
  for (let i = open; i < s.length; i++) {
    if (s[i] === '(') depth++;
    if (s[i] === ')' && --depth === 0) return s.slice(open + 1, i);
  }
  return s.slice(open + 1);
}

const CONSTRAINT = /^(constraint|primary|unique|foreign|check|exclude|like)\b/i;
const unq = (n: string) => n.replace(/"/g, '').replace(/^public\./i, '').toLowerCase();

export function textColumnsFromMigrations(dir = MIGRATIONS_DIR): Map<string, Set<string>> {
  const tables = new Map<string, Set<string>>();
  const files = readdirSync(dir).filter((f) => /^\d{4}_.*\.sql$/.test(f)).sort();
  for (const f of files) {
    const sql = stripComments(readFileSync(join(dir, f), 'utf8'));
    // walk statements in file order so a later ALTER sees an earlier CREATE
    const re = /\bCREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?([\w."]+)\s*\(|\bALTER\s+TABLE\s+(?:IF\s+EXISTS\s+)?(?:ONLY\s+)?([\w."]+)\s+([\s\S]*?);|\bDROP\s+TABLE\s+(?:IF\s+EXISTS\s+)?([\w.", ]+?)\s*(?:CASCADE|RESTRICT)?\s*;/gi;
    for (const m of sql.matchAll(re)) {
      if (m[1]) {
        const t = unq(m[1]);
        const cols = new Set<string>();
        for (const def of topLevel(parenBody(sql, (m.index ?? 0) + m[0].length - 1))) {
          if (CONSTRAINT.test(def)) continue;
          const d = /^("?[\w]+"?)\s+([\w]+)/.exec(def);
          if (d && TEXTY.test(d[2]!)) cols.add(unq(d[1]!));
        }
        tables.set(t, cols);
      } else if (m[2]) {
        const t = unq(m[2]);
        const rename = /^RENAME\s+TO\s+([\w."]+)/i.exec(m[3]!.trim());
        if (rename) { const cols = tables.get(t); tables.delete(t); tables.set(unq(rename[1]!), cols ?? new Set()); continue; }
        const cols = tables.get(t) ?? new Set<string>();
        for (const act of topLevel(m[3]!)) {
          const add = /^ADD\s+(?:COLUMN\s+)?(?:IF\s+NOT\s+EXISTS\s+)?("?[\w]+"?)\s+([\w]+)/i.exec(act);
          if (add && !/^(constraint|primary|unique|foreign|check)$/i.test(add[1]!)) { if (TEXTY.test(add[2]!)) cols.add(unq(add[1]!)); continue; }
          const drop = /^DROP\s+(?:COLUMN\s+)?(?:IF\s+EXISTS\s+)?("?[\w]+"?)/i.exec(act);
          if (drop && !/^(constraint|default|not)$/i.test(drop[1]!)) { cols.delete(unq(drop[1]!)); continue; }
          const ren = /^RENAME\s+(?:COLUMN\s+)?("?[\w]+"?)\s+TO\s+("?[\w]+"?)/i.exec(act);
          if (ren && cols.delete(unq(ren[1]!))) cols.add(unq(ren[2]!));
        }
        if (tables.has(t)) tables.set(t, cols);
      } else if (m[4]) {
        for (const t of m[4].split(',')) tables.delete(unq(t.trim()));
      }
    }
  }
  return tables;
}
