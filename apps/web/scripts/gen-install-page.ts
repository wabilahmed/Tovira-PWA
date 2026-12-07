/**
 * [P98 · owner, Prompt 93] Write the /install page (apps/web/install/index.html) from src/marketing/install-page.ts.
 * Run after changing the page or its steps: npx tsx apps/web/scripts/gen-install-page.ts
 */
import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { INSTALL_FILE, installPageHtml } from '../src/marketing/install-page.js';

const file = fileURLToPath(new URL(`../${INSTALL_FILE}`, import.meta.url));
const html = installPageHtml();
mkdirSync(dirname(file), { recursive: true });
const same = existsSync(file) && readFileSync(file, 'utf8') === html;
if (!same) writeFileSync(file, html);
console.log(`${same ? 'up to date' : 'wrote'} apps/web/${INSTALL_FILE}`);
