import { createRequire } from 'node:module';
import { dirname } from 'node:path';
import { isZip, listZipEntries, readZipTextEntry } from '../import/zip.js';
import { isAllowedImage, isAppRecordingContainer, looksLikeAudio } from '../media/sniff.js';

/**
 * [P101 · owner, Prompt 96] An uploaded file's BYTES become text, for the two new sources (an email thread, a call
 * transcript). The file's name and the MIME type the browser claims are never looked at: what a file is, is decided by
 * its bytes, the same rule the voice gate (media/sniff.ts) and the chat import (import/zip.ts) follow.
 *
 *   %PDF-                         a PDF: its text layer, page by page (pdfjs-dist, no worker, no canvas, no fonts)
 *   PK.. with word/document.xml   a Word document: paragraphs, tabs, line breaks, tables
 *   PK.. anything else            a zip: refused here (a chat export goes through the chat import)
 *   D0 CF 11 E0 ..                a compound file: an Outlook message (.msg) when it holds the message streams;
 *                                 anything else in that container (an old .doc) is refused
 *   text                          UTF-8, or UTF-16 with a byte order mark, with no NUL: a caption file (WEBVTT, SRT),
 *                                 an email file (RFC 822 headers at the very top), or plain text; a web page is refused
 *   a recording or a picture      refused: Tovira reads the transcript, not the audio
 *
 * Nothing here guesses. A scanned PDF has no text, so it is refused, not read by eye; a message whose only body is RTF
 * or HTML is refused, not converted; a sender known only by an Exchange directory name has no address, so none is
 * returned. Text over a cap is refused whole, never cut short. Every `reason` is a sentence a salesperson reads.
 * Everything stays in memory; nothing is written to disk and nothing is logged.
 */
export type FileKind = 'pdf' | 'docx' | 'msg' | 'eml' | 'vtt' | 'srt' | 'text';

export interface MsgFields {
  subject: string | null;
  senderName: string | null;
  /** An SMTP address, as written. Null when the file gives only an Exchange directory name ("/O=…"). */
  senderEmail: string | null;
  /** The display "To" line, as Outlook wrote it (names, not always addresses). */
  to: string | null;
  cc: string | null;
  /** Wall-clock ISO 'YYYY-MM-DDTHH:MM' from the client-submit time (else the delivery time), or null. A .msg stores
   *  this instant in UTC, so this is the UTC wall clock; the caller treats it as the email's time. */
  sentAt: string | null;
  body: string;
  /** Attachment file names, in order. Attachment content is never read. */
  attachments: string[];
}

export type FileTextResult =
  | {
      ok: true;
      kind: FileKind;
      /** pdf, docx: the extracted text. msg: the body. eml, vtt, srt, text: the whole file, decoded and otherwise
       *  untouched (the caller parses the email's MIME, or the caption cues, itself). */
      text: string;
      /** only for 'msg' */
      msg?: MsgFields;
    }
  | { ok: false; reason: string };

export interface FileTextCaps { maxBytes?: number; maxTextChars?: number; maxPdfPages?: number }

export const DEFAULT_MAX_FILE_BYTES = 20 * 1024 * 1024;
export const DEFAULT_MAX_TEXT_CHARS = 2_000_000;
export const DEFAULT_MAX_PDF_PAGES = 300;
/** The most a Word document's main part may inflate to (a small zip can hold a very large one). */
export const DOCX_MAX_XML_BYTES = 30_000_000;

type Refusal = { ok: false; reason: string };
const no = (reason: string): Refusal => ({ ok: false, reason });

const REASON = {
  empty: 'That file is empty.',
  noText: 'There is no text in that file.',
  recording: 'That file is a recording. Tovira reads the transcript, not the audio.',
  picture: 'That file is a picture. Tovira reads text here: an email, or the transcript of a call.',
  zip: 'That file is a zip. A chat export is added as a chat import. Here Tovira reads an email or a call transcript.',
  webPage: 'That file is a web page, not an email or a transcript. Copy the text and paste it in.',
  unknown: 'Tovira cannot read that kind of file. Try a PDF, a Word document, an email file or plain text.',
  oldOffice: 'That is an older Word or Office file, which Tovira cannot read. Save it as a .docx or a PDF and try again.',
  lockedOffice: 'That document is locked with a password. Save a copy without the password and try again.',
  tooMuchText: 'That file has more text than Tovira can read at once. Try a shorter part of it.',
  pdfScan: 'This PDF is a scan, so there is no text to read. Paste the text in, or add a PDF saved from the document itself.',
  pdfLocked: 'This PDF is locked with a password. Save a copy without the password and try again.',
  pdfBroken: 'This PDF could not be opened. It may be damaged. Try saving it again.',
  docxNot: 'That file is not a Word document Tovira can read. Save it as a .docx or a PDF and try again.',
  docxBroken: 'This Word document could not be opened. It may be damaged. Try saving it again.',
  docxTooBig: 'This Word document is too big for Tovira to read. Try a shorter part of it.',
  docxEmpty: 'There is no text in that Word document.',
  msgNot: 'That file is not an Outlook email Tovira can read.',
  msgBroken: 'This email file could not be opened. It may be damaged. Try saving it from Outlook again.',
  msgRich: 'This email is saved without a plain text copy, so Tovira cannot read it. Open it, copy the text and paste it in.',
  msgEmpty: 'There is no text in that email.',
} as const;

const tooBig = (maxBytes: number): string => {
  const mb = maxBytes / (1024 * 1024);
  return `That file is too big for Tovira to read. The limit is ${mb >= 1 ? `${Math.floor(mb)} MB` : `${Math.max(1, Math.floor(maxBytes / 1024))} KB`}.`;
};

const asBuffer = (bytes: Uint8Array): Buffer => Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
const hasText = (s: string): boolean => /\S/.test(s);

// ───────────────────────────── sniffing ─────────────────────────────

const OLE_MAGIC = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1] as const;
const isPdf = (b: Uint8Array): boolean => b.length >= 5 && b[0] === 0x25 && b[1] === 0x50 && b[2] === 0x44 && b[3] === 0x46 && b[4] === 0x2d; // %PDF-
const isOle = (b: Uint8Array): boolean => b.length >= 8 && OLE_MAGIC.every((v, i) => b[i] === v);

/** An export with media holds many entries; only the directory is walked to look for the document part. */
const ZIP_MAX_ENTRIES = 10_000;
const DOCX_MAIN_PART = 'word/document.xml';

function docxMainPart(buf: Buffer): { name: string; method: number; compSize: number; uncompSize: number; localOffset: number } | null {
  try {
    const dir = listZipEntries(buf, ZIP_MAX_ENTRIES);
    return dir.ok ? (dir.entries.find((e) => e.name === DOCX_MAIN_PART) ?? null) : null;
  } catch {
    return null;
  }
}

/** Text is UTF-8, or UTF-16 with a byte order mark, that decodes without error and holds no NUL. Else null. */
function decodeText(b: Uint8Array): string | null {
  let label = 'utf-8';
  if (b.length >= 2 && b[0] === 0xff && b[1] === 0xfe) label = 'utf-16le';
  else if (b.length >= 2 && b[0] === 0xfe && b[1] === 0xff) label = 'utf-16be';
  else if (b.includes(0x00)) return null;
  try {
    const text = new TextDecoder(label, { fatal: true }).decode(b); // the byte order mark is dropped
    return text.includes('\u0000') ? null : text;
  } catch {
    return null;
  }
}

const looksLikeWebPage = (text: string): boolean => /^\s*(<!doctype html|<html[\s>])/i.test(text.slice(0, 512));

const SRT_TIME = /^\d{1,2}:\d{2}:\d{2}[,.]\d{1,3}\s+-->\s+\d{1,2}:\d{2}:\d{2}[,.]\d{1,3}/;
/** SRT cue structure near the top: a line that is only a number, then the "from --> to" line. */
function looksLikeSrt(text: string): boolean {
  const lines = text.slice(0, 2000).split(/\r?\n/).slice(0, 12).map((l) => l.trim());
  for (let i = 0; i + 1 < lines.length; i++) {
    if (/^\d+$/.test(lines[i] ?? '') && SRT_TIME.test(lines[i + 1] ?? '')) return true;
  }
  return false;
}

const EMAIL_HEADERS = new Set(['from', 'to', 'subject', 'date', 'mime-version', 'received', 'message-id']);
/** RFC 822 headers at the very top: every line before the first blank line is a header (or a folded continuation), and
 *  at least two of From/To/Subject/Date/MIME-Version/Received/Message-ID are among them. */
function looksLikeEmail(text: string): boolean {
  const seen = new Set<string>();
  const lines = text.slice(0, 64_000).split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] ?? '';
    if (line === '') break;
    if (i > 0 && /^[ \t]/.test(line)) continue; // a folded header line
    const m = /^([A-Za-z][A-Za-z0-9-]*):/.exec(line);
    if (!m) return false;
    const name = (m[1] ?? '').toLowerCase();
    if (EMAIL_HEADERS.has(name)) seen.add(name);
  }
  return seen.size >= 2;
}

type Sniffed =
  | { kind: 'pdf' | 'docx' | 'msg' | 'zip' | 'audio' | 'image' | 'unknown' | 'web_page' | 'ole_other' | 'ole_locked' | 'ole_broken' }
  | { kind: 'eml' | 'vtt' | 'srt' | 'text'; text: string };

function sniff(bytes: Uint8Array): Sniffed {
  if (isPdf(bytes)) return { kind: 'pdf' };
  const buf = asBuffer(bytes);
  if (isZip(buf)) return { kind: docxMainPart(buf) ? 'docx' : 'zip' };
  if (isOle(bytes)) {
    const cfb = openCfb(buf);
    if (!cfb) return { kind: 'ole_broken' };
    const top = cfb.children(0);
    if (top.some((e) => e.name.startsWith(SUBSTG))) return { kind: 'msg' };
    return { kind: top.some((e) => e.name === 'EncryptedPackage') ? 'ole_locked' : 'ole_other' };
  }
  if (isAllowedImage(bytes)) return { kind: 'image' };
  // Text is tried before the audio signatures: several of those are plain letters ("ID3", "RIFF", "OggS"), and a note
  // that happens to start with them is still a note. A real recording never decodes as clean text.
  const text = decodeText(bytes);
  if (text === null) return { kind: looksLikeAudio(bytes) || isAppRecordingContainer(bytes) ? 'audio' : 'unknown' };
  if (looksLikeWebPage(text)) return { kind: 'web_page' };
  if (/^WEBVTT(?:[ \t\r\n]|$)/.test(text)) return { kind: 'vtt', text };
  if (looksLikeSrt(text)) return { kind: 'srt', text };
  if (looksLikeEmail(text)) return { kind: 'eml', text };
  return { kind: 'text', text };
}

/** What the bytes are. 'unknown' covers everything Tovira does not read (a web page, an old .doc, other binary). */
export function sniffFileKind(bytes: Uint8Array): FileKind | 'zip' | 'audio' | 'image' | 'unknown' {
  if (bytes.length === 0) return 'unknown';
  const k = sniff(bytes).kind;
  return k === 'web_page' || k === 'ole_other' || k === 'ole_locked' || k === 'ole_broken' ? 'unknown' : k;
}

/** Bytes to text, by what the bytes are. Never throws; a refusal carries a sentence for the salesperson. */
export async function readSourceFile(bytes: Uint8Array, caps: FileTextCaps = {}): Promise<FileTextResult> {
  const maxBytes = caps.maxBytes ?? DEFAULT_MAX_FILE_BYTES;
  const maxTextChars = caps.maxTextChars ?? DEFAULT_MAX_TEXT_CHARS;
  if (bytes.length === 0) return no(REASON.empty);
  if (bytes.length > maxBytes) return no(tooBig(maxBytes));

  let s: Sniffed;
  try { s = sniff(bytes); } catch { return no(REASON.unknown); }
  const within = (kind: FileKind, text: string, emptyReason: string, msg?: MsgFields): FileTextResult => {
    if (!hasText(text)) return no(emptyReason);
    if (text.length > maxTextChars) return no(REASON.tooMuchText);
    return { ok: true, kind, text, ...(msg ? { msg } : {}) };
  };

  switch (s.kind) {
    case 'pdf': {
      const r = await pdfText(bytes, { maxTextChars, ...(caps.maxPdfPages !== undefined ? { maxPdfPages: caps.maxPdfPages } : {}) });
      return r.ok ? within('pdf', r.text, REASON.pdfScan) : r;
    }
    case 'docx': {
      const r = docxText(bytes);
      return r.ok ? within('docx', r.text, REASON.docxEmpty) : r;
    }
    case 'msg': {
      const r = readMsg(bytes);
      return r.ok ? within('msg', r.msg.body, REASON.msgEmpty, r.msg) : r;
    }
    case 'eml': case 'vtt': case 'srt': case 'text': return within(s.kind, s.text, REASON.noText);
    case 'zip': return no(REASON.zip);
    case 'audio': return no(REASON.recording);
    case 'image': return no(REASON.picture);
    case 'web_page': return no(REASON.webPage);
    case 'ole_other': return no(REASON.oldOffice);
    case 'ole_locked': return no(REASON.lockedOffice);
    case 'ole_broken': return no(REASON.unknown);
    default: return no(REASON.unknown);
  }
}

// ───────────────────────────── PDF ─────────────────────────────

type PdfJs = typeof import('pdfjs-dist/legacy/build/pdf.mjs');
let pdfjsModule: Promise<PdfJs> | null = null;
/** Loaded on the first PDF only (the library is large), and once. The legacy build is the one that runs under Node. */
function loadPdfJs(): Promise<PdfJs> {
  pdfjsModule ??= import('pdfjs-dist/legacy/build/pdf.mjs');
  pdfjsModule.catch(() => { pdfjsModule = null; });
  return pdfjsModule;
}

/** Where the library keeps its character maps and the metrics of the 14 standard fonts (read from disk, by path). */
function pdfJsDataDirs(): { cMapUrl: string; standardFontDataUrl: string } | null {
  try {
    const root = dirname(createRequire(import.meta.url).resolve('pdfjs-dist/package.json'));
    return { cMapUrl: `${root}/cmaps/`, standardFontDataUrl: `${root}/standard_fonts/` };
  } catch {
    return null;
  }
}

interface PdfTextItem { str: string; transform: number[]; width: number; height: number }
const isTextItem = (it: object): it is PdfTextItem => 'str' in it && 'transform' in it;

/**
 * One page's text items → lines. Items arrive in the page's own drawing order. Items on the same baseline are one
 * line, with a space where there is a gap between them; a change of baseline starts a new line; a vertical gap well
 * over one line's height leaves a blank line (a new paragraph). No word is added, changed or reordered.
 */
function linesFromItems(items: readonly object[]): string {
  const lines: string[] = [];
  let cur = ''; let open = false;
  let y = 0; let xStart = 0; let xEnd = 0; let height = 0;
  for (const it of items) {
    if (!isTextItem(it) || it.str === '') continue;
    const ix = it.transform[4] ?? 0; const iy = it.transform[5] ?? 0;
    const ih = it.height > 0 ? it.height : Math.abs(it.transform[3] ?? 0);
    if (it.str.trim() === '') {
      // A space the library found between two runs: kept as one space, never the start of a line.
      if (open && !cur.endsWith(' ')) cur += ' ';
      if (open) { xStart = Math.min(xStart, ix); xEnd = Math.max(xEnd, ix + it.width); }
      continue;
    }
    const lineHeight = Math.max(height, ih) || 12;
    if (!open) {
      cur = it.str; open = true; y = iy; xStart = ix; xEnd = ix + it.width; height = ih;
      continue;
    }
    const dy = Math.abs(iy - y);
    if (dy > Math.max(2, lineHeight * 0.5)) {
      lines.push(cur.trimEnd());
      if (dy > lineHeight * 1.8) lines.push('');
      cur = it.str; y = iy; xStart = ix; xEnd = ix + it.width; height = ih;
      continue;
    }
    // Same baseline. The gap is measured either way round, so right-to-left text is spaced too.
    const gap = Math.max(ix - xEnd, xStart - (ix + it.width));
    if (gap > lineHeight * 0.2 && !cur.endsWith(' ') && !it.str.startsWith(' ')) cur += ' ';
    cur += it.str;
    xStart = Math.min(xStart, ix); xEnd = Math.max(xEnd, ix + it.width); height = Math.max(height, ih);
  }
  if (open) lines.push(cur.trimEnd());
  return lines.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

/** Under this many characters in the whole file (or this few per page), a PDF is pictures of pages, not text. */
const PDF_SCAN_MIN_CHARS = 20;
const PDF_SCAN_MIN_CHARS_PER_PAGE = 5;

/**
 * A PDF's text layer, page by page, pages separated by a blank line. Runs in this process with no worker thread, no
 * canvas and no font loading; scripts in the file are never run. Never throws: a locked, damaged or scanned PDF, or one
 * over a cap, is refused with a sentence.
 */
export async function pdfText(
  bytes: Uint8Array,
  caps: { maxPdfPages?: number; maxTextChars?: number } = {},
): Promise<{ ok: true; text: string; pages: number } | { ok: false; reason: string }> {
  const maxPages = caps.maxPdfPages ?? DEFAULT_MAX_PDF_PAGES;
  const maxChars = caps.maxTextChars ?? DEFAULT_MAX_TEXT_CHARS;
  if (!isPdf(bytes)) return no(REASON.pdfBroken);

  let pdfjs: PdfJs;
  try { pdfjs = await loadPdfJs(); } catch { return no(REASON.pdfBroken); }

  let task: ReturnType<PdfJs['getDocument']> | null = null;
  try {
    task = pdfjs.getDocument({
      data: new Uint8Array(bytes), // a copy: the library takes ownership of the buffer it is given
      verbosity: 0, // silent: nothing about the file reaches the log
      disableFontFace: true,
      isEvalSupported: false,
      useSystemFonts: false,
      useWorkerFetch: false,
      isOffscreenCanvasSupported: false,
      isImageDecoderSupported: false,
      enableXfa: false,
      stopAtErrors: true, // a page that cannot be read fails the file: half a page is never passed off as the page
      ...(pdfJsDataDirs() ?? {}),
      cMapPacked: true,
    });
    const doc = await task.promise;
    const pages = doc.numPages;
    if (pages > maxPages) return no(`This PDF has ${pages} pages. Tovira reads up to ${maxPages} pages at a time.`);

    const parts: string[] = [];
    let chars = 0; let inked = 0;
    for (let n = 1; n <= pages; n++) {
      const page = await doc.getPage(n);
      const content = await page.getTextContent();
      const text = linesFromItems(content.items);
      page.cleanup();
      if (text === '') continue;
      chars += text.length + 2;
      if (chars > maxChars) return no(REASON.tooMuchText);
      inked += text.replace(/\s/g, '').length;
      parts.push(text);
    }
    if (inked < PDF_SCAN_MIN_CHARS || inked < pages * PDF_SCAN_MIN_CHARS_PER_PAGE) return no(REASON.pdfScan);
    return { ok: true, text: parts.join('\n\n'), pages };
  } catch (err) {
    return no((err as { name?: unknown } | null)?.name === 'PasswordException' ? REASON.pdfLocked : REASON.pdfBroken);
  } finally {
    try { await task?.destroy(); } catch { /* already gone */ }
  }
}

// ───────────────────────────── DOCX ─────────────────────────────

const XML_ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
function decodeXmlEntities(s: string): string {
  if (!s.includes('&')) return s;
  return s.replace(/&(#x[0-9a-fA-F]{1,6}|#[0-9]{1,7}|[a-zA-Z]+);/g, (whole, ref: string) => {
    if (ref.startsWith('#')) {
      const code = ref[1] === 'x' || ref[1] === 'X' ? parseInt(ref.slice(2), 16) : parseInt(ref.slice(1), 10);
      // Only characters XML itself allows; anything else is left as it was written.
      const allowed = code === 0x9 || code === 0xa || code === 0xd || (code >= 0x20 && code <= 0xd7ff) || (code >= 0xe000 && code <= 0xfffd) || (code >= 0x10000 && code <= 0x10ffff);
      return allowed ? String.fromCodePoint(code) : whole;
    }
    return XML_ENTITIES[ref] ?? whole;
  });
}

/**
 * The main document part → text. A tolerant scan, not an XML parser: each `<w:p>` is a line, the `<w:t>` runs inside
 * it are joined as written, `<w:tab/>` is a tab, `<w:br/>` and `<w:cr/>` a line break; a table row is one line with a
 * tab between cells. Deleted text (`<w:delText>`), field codes and the fallback copy of a text box are not text.
 */
function documentXmlToText(xml: string): string {
  const lines: string[] = [];
  const tables: Array<{ cells: string[]; parts: string[] }> = [];
  let cur = '';
  let inText = false; let tabStops = 0; let fallback = 0;
  const emit = (line: string, into: number): void => {
    const t = tables[into];
    if (t) t.parts.push(line); else lines.push(line);
  };

  const token = /<([^>]*)>|([^<]+)/g;
  let m: RegExpExecArray | null;
  while ((m = token.exec(xml)) !== null) {
    const tag = m[1];
    if (tag === undefined) {
      if (inText && fallback === 0) cur += decodeXmlEntities(m[2] ?? '');
      continue;
    }
    const closing = tag.startsWith('/');
    const selfClosing = tag.endsWith('/');
    const name = /^\/?([A-Za-z_][\w:.-]*)/.exec(tag)?.[1];
    if (!name) continue; // a declaration or a comment

    if (name === 'mc:Fallback') { if (!selfClosing) fallback = Math.max(0, fallback + (closing ? -1 : 1)); continue; }
    if (fallback > 0) continue;

    switch (name) {
      case 'w:t': inText = !closing && !selfClosing; break;
      case 'w:tabs': if (!selfClosing) tabStops = Math.max(0, tabStops + (closing ? -1 : 1)); break;
      case 'w:tab': if (!closing && tabStops === 0) cur += '\t'; break; // inside <w:tabs> it is a tab stop setting
      case 'w:ptab': if (!closing) cur += '\t'; break;
      case 'w:br': case 'w:cr': if (!closing) cur += '\n'; break;
      case 'w:noBreakHyphen': if (!closing) cur += '‑'; break;
      case 'w:p':
        if (closing || selfClosing) { emit(cur, tables.length - 1); cur = ''; inText = false; }
        break;
      case 'w:tbl':
        if (selfClosing) break;
        if (closing) tables.pop(); else tables.push({ cells: [], parts: [] });
        break;
      case 'w:tc': {
        const t = tables[tables.length - 1];
        if (closing && t) { t.cells.push(t.parts.filter((s) => s !== '').join(' ')); t.parts = []; }
        break;
      }
      case 'w:tr': {
        const t = tables[tables.length - 1];
        if (closing && t) { const row = t.cells.join('\t'); t.cells = []; t.parts = []; emit(row, tables.length - 2); }
        break;
      }
      default: break;
    }
  }
  if (cur !== '') lines.push(cur);
  return lines.map((l) => l.replace(/[ \t]+$/gm, '')).join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

/** A Word document's text. Only `word/document.xml` is opened (capped as it inflates); nothing else in the zip is. */
export function docxText(bytes: Uint8Array, caps: { maxXmlBytes?: number } = {}): { ok: true; text: string } | { ok: false; reason: string } {
  try {
    const buf = asBuffer(bytes);
    if (!isZip(buf)) return no(REASON.docxNot);
    const dir = listZipEntries(buf, ZIP_MAX_ENTRIES);
    if (!dir.ok) return no(REASON.docxBroken);
    const part = dir.entries.find((e) => e.name === DOCX_MAIN_PART);
    if (!part) return no(REASON.docxNot);
    const xml = readZipTextEntry(buf, part, caps.maxXmlBytes ?? DOCX_MAX_XML_BYTES);
    if (xml === 'too_large') return no(REASON.docxTooBig);
    if (xml === null) return no(REASON.docxBroken);
    const text = documentXmlToText(xml);
    return hasText(text) ? { ok: true, text } : no(REASON.docxEmpty);
  } catch {
    return no(REASON.docxBroken);
  }
}

// ───────────────────────────── compound file (the container of a .msg) ─────────────────────────────

/**
 * A minimal reader of the compound file format ([MS-CFB], versions 3 and 4): header, DIFAT, FAT, directory, mini FAT
 * and mini stream. Read-only, in memory. Every chain walk is bounded by the number of sectors in the file and refuses
 * a sector it has already visited, so a damaged or hostile file can fail but can never loop.
 */
const CFB_END = 0xfffffffe;
const CFB_MAX_REG = 0xfffffffa; // sector numbers above this are markers (free, end of chain, FAT, DIFAT)
const CFB_MINI_CUTOFF = 4096;
const CFB_MINI_SECTOR = 64;
const CFB_DIR_ENTRY = 128;
const CFB_MAX_DIR_ENTRIES = 20_000;

interface CfbEntry { id: number; name: string; type: number; left: number; right: number; child: number; start: number; size: number }
interface Cfb {
  entries: CfbEntry[];
  /** The streams and storages directly inside storage `id` (0 is the root). */
  children: (id: number) => CfbEntry[];
  /** A stream's bytes, or null when it is over `maxBytes` or cannot be read. */
  read: (e: CfbEntry, maxBytes: number) => Buffer | null;
}

function openCfb(buf: Buffer): Cfb | null {
  try {
    return openCfbUnsafe(buf);
  } catch {
    return null; // a read past the end of a damaged file
  }
}

function openCfbUnsafe(buf: Buffer): Cfb | null {
  if (buf.length < 512 || !isOle(buf)) return null;
  const major = buf.readUInt16LE(26);
  const sectorShift = buf.readUInt16LE(30);
  if (!((major === 3 && sectorShift === 9) || (major === 4 && sectorShift === 12))) return null;
  if (buf.readUInt16LE(28) !== 0xfffe || buf.readUInt16LE(32) !== 6) return null;
  const S = 1 << sectorShift;
  const sectors = Math.floor(buf.length / S) - 1; // whole sectors after the header
  if (sectors < 1) return null;
  const at = (sector: number): number => (sector + 1) * S;
  const perSector = S / 4;

  // DIFAT: where the FAT's own sectors are. 109 in the header, the rest in a chain of DIFAT sectors.
  const fatCount = buf.readUInt32LE(44);
  if (fatCount < 1 || fatCount > sectors) return null;
  const fatSectors: number[] = [];
  for (let i = 0; i < 109 && fatSectors.length < fatCount; i++) {
    const s = buf.readUInt32LE(76 + i * 4);
    if (s > CFB_MAX_REG) continue;
    if (s >= sectors) return null;
    fatSectors.push(s);
  }
  let difat = buf.readUInt32LE(68);
  const seenDifat = new Set<number>();
  while (difat <= CFB_MAX_REG && fatSectors.length < fatCount) {
    if (difat >= sectors || seenDifat.has(difat)) return null;
    seenDifat.add(difat);
    for (let i = 0; i < perSector - 1 && fatSectors.length < fatCount; i++) {
      const s = buf.readUInt32LE(at(difat) + i * 4);
      if (s > CFB_MAX_REG) continue;
      if (s >= sectors) return null;
      fatSectors.push(s);
    }
    difat = buf.readUInt32LE(at(difat) + (perSector - 1) * 4);
  }
  if (fatSectors.length === 0) return null;

  const fat = new Uint32Array(fatSectors.length * perSector);
  fatSectors.forEach((s, k) => { for (let i = 0; i < perSector; i++) fat[k * perSector + i] = buf.readUInt32LE(at(s) + i * 4); });

  /** Follow a chain to its end marker: at most `limit` sectors, each in range and seen once. */
  const chainToEnd = (table: Uint32Array, start: number, limit: number, range: number): number[] | null => {
    const out: number[] = []; const seen = new Set<number>();
    let s = start;
    while (s !== CFB_END) {
      if (s >= range || s >= table.length || seen.has(s) || out.length >= limit) return null;
      seen.add(s); out.push(s);
      s = table[s] ?? CFB_END;
    }
    return out;
  };
  /** Exactly `count` sectors of a chain (a stream's size says how many it has). */
  const chainOf = (table: Uint32Array, start: number, count: number, range: number): number[] | null => {
    const out: number[] = []; const seen = new Set<number>();
    let s = start;
    for (let i = 0; i < count; i++) {
      if (s >= range || s >= table.length || seen.has(s)) return null;
      seen.add(s); out.push(s);
      s = table[s] ?? CFB_END;
    }
    return out;
  };

  // The directory.
  const dirChain = chainToEnd(fat, buf.readUInt32LE(48), Math.min(sectors, Math.ceil((CFB_MAX_DIR_ENTRIES * CFB_DIR_ENTRY) / S)), sectors);
  if (!dirChain || dirChain.length === 0) return null;
  const entries: CfbEntry[] = [];
  for (const sector of dirChain) {
    for (let k = 0; k < S / CFB_DIR_ENTRY; k++) {
      const o = at(sector) + k * CFB_DIR_ENTRY;
      const nameLen = Math.min(64, buf.readUInt16LE(o + 64));
      const sizeHigh = major === 4 ? buf.readUInt32LE(o + 124) : 0;
      entries.push({
        id: entries.length,
        name: nameLen >= 2 ? buf.toString('utf16le', o, o + ((nameLen - 2) & ~1)) : '',
        type: buf[o + 66] ?? 0,
        left: buf.readUInt32LE(o + 68), right: buf.readUInt32LE(o + 72), child: buf.readUInt32LE(o + 76),
        start: buf.readUInt32LE(o + 116),
        size: sizeHigh === 0 ? buf.readUInt32LE(o + 120) : Number.MAX_SAFE_INTEGER, // larger than any file read here
      });
    }
  }
  const root = entries[0];
  if (!root || root.type !== 5) return null;

  // The mini FAT and the mini stream (small streams live inside the root entry's stream), built when first needed.
  let mini: { fat: Uint32Array; data: Buffer } | null | undefined;
  const loadMini = (): { fat: Uint32Array; data: Buffer } | null => {
    if (mini !== undefined) return mini;
    mini = null;
    const miniFatChain = chainToEnd(fat, buf.readUInt32LE(60), sectors, sectors);
    if (!miniFatChain || root.size > buf.length) return null;
    const table = new Uint32Array(miniFatChain.length * perSector);
    miniFatChain.forEach((s, k) => { for (let i = 0; i < perSector; i++) table[k * perSector + i] = buf.readUInt32LE(at(s) + i * 4); });
    const container = chainOf(fat, root.start, Math.ceil(root.size / S), sectors);
    if (!container) return null;
    const data = Buffer.concat(container.map((s) => buf.subarray(at(s), at(s) + S))).subarray(0, root.size);
    mini = { fat: table, data };
    return mini;
  };

  const read = (e: CfbEntry, maxBytes: number): Buffer | null => {
    try {
      if (e.type !== 2 || e.size > maxBytes || e.size > buf.length) return null;
      if (e.size === 0) return Buffer.alloc(0);
      if (e.size < CFB_MINI_CUTOFF) {
        const ms = loadMini();
        if (!ms) return null;
        const range = Math.floor(ms.data.length / CFB_MINI_SECTOR);
        const chain = chainOf(ms.fat, e.start, Math.ceil(e.size / CFB_MINI_SECTOR), range);
        if (!chain) return null;
        return Buffer.concat(chain.map((s) => ms.data.subarray(s * CFB_MINI_SECTOR, (s + 1) * CFB_MINI_SECTOR))).subarray(0, e.size);
      }
      const chain = chainOf(fat, e.start, Math.ceil(e.size / S), sectors);
      if (!chain) return null;
      return Buffer.concat(chain.map((s) => buf.subarray(at(s), at(s) + S))).subarray(0, e.size);
    } catch {
      return null;
    }
  };

  /** A storage's children are a binary tree of siblings under its `child`; walked with a visited set. */
  const children = (id: number): CfbEntry[] => {
    const out: CfbEntry[] = []; const seen = new Set<number>([id]);
    const stack: number[] = [entries[id]?.child ?? CFB_END];
    while (stack.length > 0) {
      const i = stack.pop();
      if (i === undefined || i >= entries.length || seen.has(i)) continue;
      seen.add(i);
      const e = entries[i];
      if (!e) continue;
      if (e.type === 1 || e.type === 2) out.push(e);
      stack.push(e.left, e.right);
    }
    return out;
  };

  return { entries, children, read };
}

// ───────────────────────────── MSG ─────────────────────────────

const SUBSTG = '__substg1.0_';
const PROPS = '__properties_version1.0';
const ATTACH = '__attach_version1.0_#';
/** The most read for one property (the body included): well over any real email's text. */
const MSG_MAX_PROP_BYTES = 16 * 1024 * 1024;

const PT_UNICODE = '001F'; const PT_STRING8 = '001E';
const hex4 = (n: number): string => n.toString(16).toUpperCase().padStart(4, '0');

/** Windows code page number → the label TextDecoder knows. Unknown pages fall back to Windows-1252 (Outlook's own). */
function codePageLabel(cp: number): string {
  if (cp >= 1250 && cp <= 1258) return `windows-${cp}`;
  if (cp >= 28591 && cp <= 28606) return `iso-8859-${cp - 28590}`;
  switch (cp) {
    case 65001: return 'utf-8';
    case 20127: return 'utf-8'; // US-ASCII is a subset
    case 874: return 'windows-874';
    case 932: return 'shift_jis';
    case 936: return 'gbk';
    case 949: return 'euc-kr';
    case 950: return 'big5';
    case 866: return 'ibm866';
    case 20866: return 'koi8-r';
    case 21866: return 'koi8-u';
    case 54936: return 'gb18030';
    default: return 'windows-1252';
  }
}
/** Windows-1252's 0x80 to 0x9F (curly quotes, dashes, the euro sign). Node 20's TextDecoder reads "windows-1252" as
 *  Latin-1 and leaves these as control characters, so this page is decoded here. The five unassigned bytes stay as is. */
const CP1252_HIGH = '\u20ac\u0081\u201a\u0192\u201e\u2026\u2020\u2021\u02c6\u2030\u0160\u2039\u0152\u008d\u017d\u008f\u0090\u2018\u2019\u201c\u201d\u2022\u2013\u2014\u02dc\u2122\u0161\u203a\u0153\u009d\u017e\u0178';
const decodeWindows1252 = (b: Buffer): string => b.toString('latin1').replace(/[\u0080-\u009f]/g, (c) => CP1252_HIGH[c.charCodeAt(0) - 0x80] ?? c);
function decodeCodePage(b: Buffer, cp: number): string {
  if (cp === 28591) return b.toString('latin1');
  const label = codePageLabel(cp);
  if (label === 'windows-1252') return decodeWindows1252(b);
  try { return new TextDecoder(label).decode(b); } catch { return decodeWindows1252(b); }
}

/** An SMTP address, as opposed to an Exchange directory name ("/O=ORG/OU=…/CN=…"). */
const SMTP_ADDRESS = /^[^\s@<>"/,;:]+@[^\s@<>",;:]+\.[^\s@<>",;:]+$/;

interface MsgProps { times: Map<number, Buffer>; codePage: number | null }
/** The fixed-size properties: a header (32 bytes at the top level), then 16-byte entries (type, id, flags, value). */
function parseMsgProps(b: Buffer | null, headerLen: number): MsgProps {
  const out: MsgProps = { times: new Map(), codePage: null };
  if (!b) return out;
  let messageCodePage: number | null = null; let internetCodePage: number | null = null;
  for (let o = headerLen; o + 16 <= b.length; o += 16) {
    const type = b.readUInt16LE(o); const id = b.readUInt16LE(o + 2);
    if (type === 0x0040) out.times.set(id, b.subarray(o + 8, o + 16));
    else if (type === 0x0003 && id === 0x3ffd) messageCodePage = b.readUInt32LE(o + 8);
    else if (type === 0x0003 && id === 0x3fde) internetCodePage = b.readUInt32LE(o + 8);
  }
  out.codePage = messageCodePage ?? internetCodePage;
  return out;
}

/**
 * A FILETIME (100-nanosecond ticks since 1601-01-01, UTC) → 'YYYY-MM-DDTHH:MM'. A .msg stores its times in UTC and
 * carries no time zone for the sender, so this is the UTC wall clock; the caller treats it as the email's time. A zero
 * or absurd value is null, never a guessed date.
 */
function fileTimeToIso(b: Buffer | undefined): string | null {
  if (!b || b.length < 8) return null;
  const ticks = b.readBigUInt64LE(0);
  if (ticks === 0n) return null;
  const ms = Number(ticks / 10000n) - 11_644_473_600_000;
  if (!(ms >= Date.UTC(1980, 0, 1) && ms < Date.UTC(2200, 0, 1))) return null;
  return new Date(ms).toISOString().slice(0, 16);
}

/**
 * An Outlook message (.msg): subject, sender, the display To and Cc lines, the plain text body, the sent time and the
 * attachment file names. Attachment content is never opened. Never throws.
 */
export function readMsg(bytes: Uint8Array): { ok: true; msg: MsgFields } | { ok: false; reason: string } {
  try {
    const buf = asBuffer(bytes);
    if (!isOle(buf)) return no(REASON.msgNot);
    const cfb = openCfb(buf);
    if (!cfb) return no(REASON.msgBroken);
    const top = cfb.children(0);
    if (!top.some((e) => e.type === 2 && e.name.startsWith(SUBSTG))) return no(REASON.msgNot);

    const byName = (list: CfbEntry[]): Map<string, CfbEntry> => {
      const map = new Map<string, CfbEntry>();
      for (const e of list) if (e.type === 2 && !map.has(e.name.toUpperCase())) map.set(e.name.toUpperCase(), e);
      return map;
    };
    const streams = byName(top);
    const propsEntry = top.find((e) => e.type === 2 && e.name === PROPS);
    const props = parseMsgProps(propsEntry ? cfb.read(propsEntry, 1024 * 1024) : null, 32);
    const codePage = props.codePage ?? 1252;

    /** A string property: undefined when the file has none, null when it has one that cannot be read. */
    const str = (from: Map<string, CfbEntry>, id: number): string | null | undefined => {
      const wide = from.get(`${SUBSTG}${hex4(id)}${PT_UNICODE}`.toUpperCase());
      const narrow = wide ? undefined : from.get(`${SUBSTG}${hex4(id)}${PT_STRING8}`.toUpperCase());
      const entry = wide ?? narrow;
      if (!entry) return undefined;
      const data = cfb.read(entry, MSG_MAX_PROP_BYTES);
      if (!data) return null;
      const text = wide ? data.subarray(0, data.length & ~1).toString('utf16le') : decodeCodePage(data, codePage);
      let end = text.length;
      while (end > 0 && text.charCodeAt(end - 1) === 0) end--; // a stored string ends in a NUL
      return text.slice(0, end);
    };
    const line = (id: number, from = streams): string | null => {
      const s = str(from, id)?.trim();
      return s ? s : null;
    };

    // The body: plain text only. RTF (0x1009) or HTML (0x1013) alone is refused, not converted.
    const hasRich = [...streams.keys()].some((n) => n.startsWith(`${SUBSTG}1009`.toUpperCase()) || n.startsWith(`${SUBSTG}1013`.toUpperCase()));
    const rawBody = str(streams, 0x1000);
    if (rawBody === null) return no(REASON.msgBroken);
    if ((rawBody === undefined || !hasText(rawBody)) && hasRich) return no(REASON.msgRich);
    const body = (rawBody ?? '').replace(/\r\n?/g, '\n');

    // The sender's address: the SMTP one when the file has it; an Exchange directory name is not an address.
    let senderEmail: string | null = null;
    for (const id of [0x5d01, 0x0c1f, 0x0065, 0x5d02]) {
      const candidate = line(id);
      if (candidate && SMTP_ADDRESS.test(candidate)) { senderEmail = candidate; break; }
    }

    const attachments: string[] = [];
    const storages = top.filter((e) => e.type === 1 && e.name.startsWith(ATTACH)).sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    for (const storage of storages) {
      const inside = byName(cfb.children(storage.id));
      const name = line(0x3707, inside) ?? line(0x3704, inside); // the long file name, else the short one
      if (name) attachments.push(name);
    }

    return {
      ok: true,
      msg: {
        subject: line(0x0037),
        senderName: line(0x0c1a),
        senderEmail,
        to: line(0x0e04),
        cc: line(0x0e03),
        sentAt: fileTimeToIso(props.times.get(0x0039)) ?? fileTimeToIso(props.times.get(0x0e06)),
        body,
        attachments,
      },
    };
  } catch {
    return no(REASON.msgBroken);
  }
}
