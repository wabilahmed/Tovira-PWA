import { describe, expect, it } from 'vitest';
import { buildZip, iphoneZipWithoutMedia } from '../whatsapp/__fixtures__/iphone-export-zip.js';
import { docxText, pdfText, readMsg, readSourceFile, sniffFileKind, type FileTextResult } from './file-text.js';
import { looksLikeEmail, parseEmailText } from './email-parse.js';

/**
 * [P101] An uploaded file's BYTES become text. Every fixture here is built in code (no binary file committed) and every
 * name in it is invented.
 */

const bytesOf = (s: string, enc: BufferEncoding = 'utf8'): Uint8Array => new Uint8Array(Buffer.from(s, enc));

/** A refusal is a sentence a salesperson reads: short, plain, ending in a full stop, with no dash characters. */
function refused(r: { ok: true } | { ok: false; reason: string }): string {
  expect(r.ok).toBe(false);
  if (r.ok) throw new Error('expected a refusal');
  expect(r.reason).not.toMatch(/[‒-―]/);
  expect(r.reason.length).toBeGreaterThan(10);
  expect(r.reason.length).toBeLessThan(200);
  expect(r.reason).toMatch(/\.$/);
  expect(r.reason).not.toMatch(/\b(OLE|CFB|MIME|UTF|NUL|zlib|xref|sector|stream|bytes)\b/i);
  return r.reason;
}
function accepted(r: FileTextResult): Extract<FileTextResult, { ok: true }> {
  if (!r.ok) throw new Error(`expected text, got: ${r.reason}`);
  return r;
}

// ───────────────────────────── PDF fixture ─────────────────────────────

/** A valid minimal PDF: one page per content stream, Helvetica, uncompressed, with a correct xref table. */
function buildPdf(pages: string[], encrypt = false): Uint8Array {
  const objs: string[] = [''];
  objs[1] = '<< /Type /Catalog /Pages 2 0 R >>';
  objs[2] = `<< /Type /Pages /Kids [${pages.map((_, i) => `${4 + i * 2} 0 R`).join(' ')}] /Count ${pages.length} >>`;
  objs[3] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>';
  pages.forEach((content, i) => {
    objs[4 + i * 2] = `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents ${5 + i * 2} 0 R >>`;
    objs[5 + i * 2] = `<< /Length ${content.length} >>\nstream\n${content}\nendstream`;
  });
  let trailerExtra = '';
  if (encrypt) {
    // A standard security handler whose owner/user keys match no password: the reader must ask for one.
    const key = 'ab'.repeat(32);
    objs.push(`<< /Filter /Standard /V 1 /R 2 /O <${key}> /U <${key}> /P -4 >>`);
    trailerExtra = ` /Encrypt ${objs.length - 1} 0 R /ID [<${'01'.repeat(16)}> <${'01'.repeat(16)}>]`;
  }
  let out = '%PDF-1.4\n';
  const offsets: number[] = [0];
  for (let i = 1; i < objs.length; i++) { offsets[i] = out.length; out += `${i} 0 obj\n${objs[i]}\nendobj\n`; }
  const xref = out.length;
  out += `xref\n0 ${objs.length}\n0000000000 65535 f \n`;
  for (let i = 1; i < objs.length; i++) out += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  out += `trailer\n<< /Size ${objs.length} /Root 1 0 R${trailerExtra} >>\nstartxref\n${xref}\n%%EOF\n`;
  return bytesOf(out, 'latin1');
}

const PAGE_ONE = [
  'BT /F1 12 Tf 72 720 Td',
  '(Call with Layla Haddad, 3 March) Tj',
  '0 -16 Td (Sam Karimi: Thanks for making the time.) Tj',
  '0 -16 Td (Layla Haddad: We need delivery before June.) Tj',
  '300 0 Td (Page 1) Tj',
  '-300 -48 Td (Sam Karimi: I will send the revised quote on Thursday.) Tj',
  'ET',
].join('\n');
const PAGE_TWO = 'BT /F1 12 Tf 72 720 Td (Layla Haddad: Please copy my colleague on it.) Tj ET';
/** A page that only draws a grey box: what a scanned page looks like to a text reader (a picture, no text). */
const PAGE_PICTURE_ONLY = '0.8 g 72 72 468 648 re f';

// ───────────────────────────── DOCX fixture ─────────────────────────────

const W_NS = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
const CONTENT_TYPES = '<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="xml" ContentType="application/xml"/></Types>';
function buildDocx(bodyXml: string, deflate = true): Uint8Array {
  const doc = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document ${W_NS}><w:body>${bodyXml}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/></w:sectPr></w:body></w:document>`;
  return new Uint8Array(buildZip([
    { name: '[Content_Types].xml', data: Buffer.from(CONTENT_TYPES), deflate },
    { name: 'word/document.xml', data: Buffer.from(doc, 'utf8'), deflate },
  ]));
}
const p = (...runs: string[]): string => `<w:p><w:pPr><w:jc w:val="left"/></w:pPr>${runs.join('')}</w:p>`;
const r = (text: string): string => `<w:r><w:rPr><w:b/></w:rPr><w:t xml:space="preserve">${text}</w:t></w:r>`;

// ───────────────────────────── MSG fixture (a compound file writer) ─────────────────────────────

interface CfbNode { name: string; data?: Buffer; children?: CfbNode[] }
interface BuiltCfb { bytes: Uint8Array; fatEntryOffset: (sector: number) => number; dirEntryOffset: (id: number) => number; dirStart: number; idOf: (name: string) => number }

const FREE = 0xffffffff; const END = 0xfffffffe; const FATSECT = 0xfffffffd;

/** A compound file (v3: 512-byte sectors, or v4: 4096-byte sectors) with a mini stream for streams under 4096 bytes. */
function buildCfb(children: CfbNode[], v4 = false): BuiltCfb {
  const S = v4 ? 4096 : 512;
  interface Flat { name: string; type: number; data: Buffer | null; child: number; right: number; start: number; size: number }
  const flat: Flat[] = [{ name: 'Root Entry', type: 5, data: null, child: FREE, right: FREE, start: END, size: 0 }];
  const add = (nodes: CfbNode[], parent: number): void => {
    let prev = -1;
    for (const n of nodes) {
      const id = flat.length;
      flat.push({ name: n.name, type: n.children ? 1 : 2, data: n.children ? null : (n.data ?? Buffer.alloc(0)), child: FREE, right: FREE, start: n.children ? 0 : END, size: 0 });
      if (prev < 0) flat[parent]!.child = id; else flat[prev]!.right = id;
      prev = id;
      if (n.children) add(n.children, id);
    }
  };
  add(children, 0);

  // Small streams share the mini stream (64-byte mini sectors); the rest get whole sectors.
  const miniParts: Buffer[] = []; const miniFat: number[] = [];
  const big: Flat[] = [];
  for (const f of flat) {
    if (!f.data) continue;
    f.size = f.data.length;
    if (f.size === 0) continue;
    if (f.size < 4096) {
      const n = Math.ceil(f.size / 64);
      f.start = miniFat.length;
      for (let i = 0; i < n; i++) miniFat.push(i === n - 1 ? END : miniFat.length + 1);
      const padded = Buffer.alloc(n * 64); f.data.copy(padded); miniParts.push(padded);
    } else big.push(f);
  }
  const miniStream = Buffer.concat(miniParts);
  const dirSectors = Math.ceil((flat.length * 128) / S);
  const miniFatSectors = Math.ceil((miniFat.length * 4) / S);
  const miniStreamSectors = Math.ceil(miniStream.length / S);
  const fat: number[] = [];
  const chain = (count: number): number => {
    if (count === 0) return END;
    const first = fat.length;
    for (let i = 0; i < count; i++) fat.push(i === count - 1 ? END : fat.length + 1);
    return first;
  };
  const dirStart = chain(dirSectors);
  const miniFatStart = chain(miniFatSectors);
  flat[0]!.start = chain(miniStreamSectors); flat[0]!.size = miniStream.length;
  for (const f of big) f.start = chain(Math.ceil(f.size / S));
  const dataSectors = fat.length;
  let fatSectors = 1;
  while ((dataSectors + fatSectors) * 4 > fatSectors * S) fatSectors++;
  const fatStart = fat.length;
  for (let i = 0; i < fatSectors; i++) fat.push(FATSECT);

  const out = Buffer.alloc((fat.length + 1) * S);
  const at = (sector: number): number => (sector + 1) * S;
  Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]).copy(out, 0);
  out.writeUInt16LE(0x3e, 24); out.writeUInt16LE(v4 ? 4 : 3, 26); out.writeUInt16LE(0xfffe, 28);
  out.writeUInt16LE(v4 ? 12 : 9, 30); out.writeUInt16LE(6, 32);
  out.writeUInt32LE(v4 ? dirSectors : 0, 40); out.writeUInt32LE(fatSectors, 44); out.writeUInt32LE(dirStart, 48);
  out.writeUInt32LE(4096, 56);
  out.writeUInt32LE(miniFatSectors ? miniFatStart : END, 60); out.writeUInt32LE(miniFatSectors, 64);
  out.writeUInt32LE(END, 68); out.writeUInt32LE(0, 72);
  for (let i = 0; i < 109; i++) out.writeUInt32LE(i < fatSectors ? fatStart + i : FREE, 76 + i * 4);

  const dirEntryOffset = (id: number): number => at(dirStart) + id * 128; // the directory chain is contiguous here
  for (let id = 0; id < dirSectors * (S / 128); id++) {
    const o = dirEntryOffset(id); const f = flat[id];
    out.writeUInt32LE(FREE, o + 68); out.writeUInt32LE(FREE, o + 72); out.writeUInt32LE(FREE, o + 76);
    if (!f) continue;
    const name = Buffer.from(f.name, 'utf16le'); name.copy(out, o);
    out.writeUInt16LE(name.length + 2, o + 64); out[o + 66] = f.type; out[o + 67] = 1;
    out.writeUInt32LE(f.right, o + 72); out.writeUInt32LE(f.child, o + 76);
    out.writeUInt32LE(f.start >>> 0, o + 116); out.writeUInt32LE(f.size, o + 120);
  }
  for (let i = 0; i < miniFatSectors * (S / 4); i++) out.writeUInt32LE(miniFat[i] ?? FREE, at(miniFatStart) + i * 4);
  if (miniStreamSectors) miniStream.copy(out, at(flat[0]!.start));
  for (const f of big) f.data!.copy(out, at(f.start));
  const fatEntryOffset = (sector: number): number => at(fatStart) + sector * 4;
  for (let i = 0; i < fatSectors * (S / 4); i++) out.writeUInt32LE(fat[i] ?? FREE, fatEntryOffset(i));
  return { bytes: new Uint8Array(out), fatEntryOffset, dirEntryOffset, dirStart, idOf: (name) => flat.findIndex((f) => f.name === name) };
}

const hex4 = (n: number): string => n.toString(16).toUpperCase().padStart(4, '0');
const uni = (id: number, s: string): CfbNode => ({ name: `__substg1.0_${hex4(id)}001F`, data: Buffer.from(s, 'utf16le') });
const ansi = (id: number, s: string): CfbNode => ({ name: `__substg1.0_${hex4(id)}001E`, data: Buffer.from(s, 'latin1') });
const bin = (id: number, data: Buffer): CfbNode => ({ name: `__substg1.0_${hex4(id)}0102`, data });
/** A FILETIME (100 ns ticks since 1601) for a UTC instant. */
function fileTime(iso: string): Buffer {
  const b = Buffer.alloc(8); b.writeBigUInt64LE((BigInt(Date.parse(iso)) + 11644473600000n) * 10000n); return b;
}
const long = (n: number): Buffer => { const b = Buffer.alloc(8); b.writeUInt32LE(n); return b; };
/** The fixed-size property stream: a header (32 bytes for a message, 8 for an attachment), then 16-byte entries. */
function props(headerLen: number, entries: Array<{ id: number; type: number; value: Buffer }>): CfbNode {
  const b = Buffer.alloc(headerLen + entries.length * 16);
  entries.forEach((e, i) => {
    const o = headerLen + i * 16;
    b.writeUInt16LE(e.type, o); b.writeUInt16LE(e.id, o + 2); b.writeUInt32LE(6, o + 4); e.value.copy(b, o + 8);
  });
  return { name: '__properties_version1.0', data: b };
}
const attachment = (n: number, ...streams: CfbNode[]): CfbNode => ({
  name: `__attach_version1.0_#${n.toString(16).toUpperCase().padStart(8, '0')}`,
  children: [props(8, []), ...streams],
});

const BODY = 'Hi Sam,\r\n\r\nCan you send the revised quote by Thursday? Our budget is fixed until June.\r\n\r\nLayla';
function messageNodes(over: Partial<Record<'sender' | 'body' | 'time' | 'attachments', CfbNode[]>> = {}): CfbNode[] {
  return [
    ...(over.time ?? [props(32, [{ id: 0x0039, type: 0x0040, value: fileTime('2026-03-03T09:41:30Z') }, { id: 0x0e06, type: 0x0040, value: fileTime('2026-03-03T09:42:10Z') }])]),
    uni(0x0037, 'Revised quote for the spring order'),
    ...(over.sender ?? [uni(0x0c1a, 'Layla Haddad'), uni(0x0c1e, 'SMTP'), uni(0x0c1f, 'layla.haddad@example.com')]),
    uni(0x0e04, 'Sam Karimi'),
    uni(0x0e03, 'Noor Aziz; Omar Saleh'),
    ...(over.body ?? [uni(0x1000, BODY)]),
    { name: '__recip_version1.0_#00000000', children: [props(8, []), uni(0x3001, 'Sam Karimi')] },
    ...(over.attachments ?? [
      attachment(0, uni(0x3707, 'Spring quote v2.pdf'), uni(0x3704, 'SPRING~1.PDF'), bin(0x3701, Buffer.from('%PDF-1.4 attachment bytes that must never be read'))),
      attachment(1, uni(0x3704, 'floor.png')),
    ]),
  ];
}
const msgBytes = (over?: Parameters<typeof messageNodes>[0], v4 = false): Uint8Array => buildCfb(messageNodes(over), v4).bytes;
function readOk(bytes: Uint8Array) {
  const res = readMsg(bytes);
  if (!res.ok) throw new Error(`expected a message, got: ${res.reason}`);
  return res.msg;
}

// ───────────────────────────── text fixtures ─────────────────────────────

const VTT = 'WEBVTT\n\n00:00:01.000 --> 00:00:04.000\n<v Layla Haddad>We need delivery before June.\n\n00:00:04.500 --> 00:00:07.000\n<v Sam Karimi>Understood.\n';
const SRT = '1\n00:00:01,000 --> 00:00:04,000\nLayla Haddad: We need delivery before June.\n\n2\n00:00:04,500 --> 00:00:07,000\nSam Karimi: Understood.\n';
const EML = 'From: Layla Haddad <layla.haddad@example.com>\r\nTo: Sam Karimi <sam.karimi@example.com>\r\nSubject: Revised quote\r\nDate: Tue, 3 Mar 2026 09:41:30 +0400\r\nMIME-Version: 1.0\r\nContent-Type: text/plain; charset=utf-8\r\n\r\nCan you send the revised quote by Thursday?\r\n';
const PLAIN = 'Layla Haddad: We need delivery before June.\nSam Karimi: Understood, I will check with the warehouse.\n';
const HTML = '<!DOCTYPE html>\n<html><head><title>Sign in</title></head><body><p>From: nobody</p></body></html>';

const RECORDING = 'That file is a recording. Tovira reads the transcript, not the audio.';
const noise = (n: number): Buffer => { const b = Buffer.alloc(n); let x = 7; for (let i = 0; i < n; i++) { x = (x * 1103515245 + 12345) >>> 0; b[i] = x >>> 24; } return b; };
const WEBM = new Uint8Array(Buffer.concat([Buffer.from([0x1a, 0x45, 0xdf, 0xa3]), noise(64)]));
const OGG = new Uint8Array(Buffer.concat([Buffer.from('OggS\u0000', 'latin1'), noise(64)]));
const M4A = new Uint8Array(Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from('ftypM4A ', 'latin1'), noise(64)]));
const MP4 = new Uint8Array(Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from('ftypisom', 'latin1'), noise(64)]));
const PNG = new Uint8Array(Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), noise(64)]));

// ═════════════════════════════ tests ═════════════════════════════

describe('sniffFileKind: decided by the bytes', () => {
  it('names each kind it reads', () => {
    expect(sniffFileKind(buildPdf([PAGE_ONE]))).toBe('pdf');
    expect(sniffFileKind(buildDocx(p(r('Hello'))))).toBe('docx');
    expect(sniffFileKind(msgBytes())).toBe('msg');
    expect(sniffFileKind(bytesOf(EML))).toBe('eml');
    expect(sniffFileKind(bytesOf(VTT))).toBe('vtt');
    expect(sniffFileKind(bytesOf(SRT))).toBe('srt');
    expect(sniffFileKind(bytesOf(PLAIN))).toBe('text');
  });

  it('names what it does not read: another zip, recordings, pictures, anything else', () => {
    expect(sniffFileKind(iphoneZipWithoutMedia())).toBe('zip');
    for (const audio of [WEBM, OGG, M4A, MP4]) expect(sniffFileKind(audio)).toBe('audio');
    expect(sniffFileKind(PNG)).toBe('image');
    expect(sniffFileKind(new Uint8Array(noise(300)))).toBe('unknown');
    expect(sniffFileKind(bytesOf(HTML))).toBe('unknown');
    expect(sniffFileKind(new Uint8Array(0))).toBe('unknown');
  });

  it('a transcript with a byte order mark is still a transcript', () => {
    expect(sniffFileKind(new Uint8Array(Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(VTT)])))).toBe('vtt');
    expect(sniffFileKind(new Uint8Array(Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(SRT.replace(/\n/g, '\r\n'))])))).toBe('srt');
  });

  it('NEGATIVE: one header-looking line is not an email, and a "WEBVTT" word in a sentence is not a caption file', () => {
    expect(sniffFileKind(bytesOf('Subject: the spring order\n\nLayla wants delivery before June.\n'))).toBe('text');
    expect(sniffFileKind(bytesOf('Notes from the call\n\nFrom: Layla\nTo: Sam\nSubject: later in the text\n'))).toBe('text');
    expect(sniffFileKind(bytesOf('WEBVTTX is not a caption file\n'))).toBe('text');
    expect(sniffFileKind(bytesOf('1\nLayla said 00:00:01,000 was the time\n'))).toBe('text');
  });

  it('NEGATIVE: a compound file that is not an Outlook message is not a message', () => {
    const doc = buildCfb([{ name: 'WordDocument', data: Buffer.from('an old document') }, { name: '1Table', data: noise(200) }]).bytes;
    expect(sniffFileKind(doc)).toBe('unknown');
  });
});

describe('readSourceFile: text files', () => {
  it('returns the text of a plain file, a caption file and an email file, with the kind', async () => {
    const t = accepted(await readSourceFile(bytesOf(PLAIN)));
    expect(t.kind).toBe('text'); expect(t.text).toBe(PLAIN);
    const v = accepted(await readSourceFile(bytesOf(VTT)));
    expect(v.kind).toBe('vtt'); expect(v.text).toContain('<v Layla Haddad>We need delivery before June.');
    const s = accepted(await readSourceFile(bytesOf(SRT)));
    expect(s.kind).toBe('srt'); expect(s.text).toContain('00:00:04,500 --> 00:00:07,000');
    const e = accepted(await readSourceFile(bytesOf(EML)));
    expect(e.kind).toBe('eml'); expect(e.text).toContain('Subject: Revised quote'); expect(e.text).toContain('Can you send the revised quote by Thursday?');
  });

  it('decodes UTF-16 text that carries a byte order mark (both byte orders)', async () => {
    const le = new Uint8Array(Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(PLAIN, 'utf16le')]));
    const a = accepted(await readSourceFile(le));
    expect(a.kind).toBe('text'); expect(a.text).toBe(PLAIN);
    const be = new Uint8Array(Buffer.concat([Buffer.from([0xfe, 0xff]), Buffer.from(PLAIN, 'utf16le').swap16()]));
    expect(accepted(await readSourceFile(be)).text).toBe(PLAIN);
    const vtt16 = new Uint8Array(Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(VTT, 'utf16le')]));
    expect(accepted(await readSourceFile(vtt16)).kind).toBe('vtt');
  });

  it('keeps non-English text exactly', async () => {
    const text = 'ليلى حداد: نحتاج التسليم قبل يونيو.\nSam Karimi: D’accord, très bien.\n';
    expect(accepted(await readSourceFile(bytesOf(text))).text).toBe(text);
  });

  it('NEGATIVE: text with a NUL byte is refused', async () => {
    refused(await readSourceFile(bytesOf('Layla Haddad: hello\u0000there\n')));
    const utf16 = new Uint8Array(Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from('Layla\u0000Haddad', 'utf16le')]));
    refused(await readSourceFile(utf16));
  });

  it('NEGATIVE: bytes that are not valid text are refused, never half-decoded', async () => {
    refused(await readSourceFile(new Uint8Array(Buffer.concat([Buffer.from('Layla Haddad: caf'), Buffer.from([0xe9, 0x20, 0xff])]))));
    refused(await readSourceFile(new Uint8Array(noise(500))));
  });

  it('NEGATIVE: an HTML page is refused', async () => {
    expect(refused(await readSourceFile(bytesOf(HTML)))).toMatch(/web page/i);
    refused(await readSourceFile(bytesOf('\n  <html lang="en"><body>From: a\nTo: b</body></html>')));
  });

  it('NEGATIVE: an empty file is refused', async () => {
    refused(await readSourceFile(new Uint8Array(0)));
    refused(await readSourceFile(bytesOf('  \n\n ')));
  });
});

describe('readSourceFile: what Tovira does not read here', () => {
  it('NEGATIVE: a recording is refused with the kind sentence (webm, ogg, m4a, mp4)', async () => {
    for (const audio of [WEBM, OGG, M4A, MP4]) expect(refused(await readSourceFile(audio))).toBe(RECORDING);
  });

  it('NEGATIVE: a picture is refused', async () => {
    expect(refused(await readSourceFile(PNG))).toMatch(/picture/i);
  });

  it('NEGATIVE: a WhatsApp export zip is refused kindly and pointed at the chat import', async () => {
    expect(refused(await readSourceFile(iphoneZipWithoutMedia()))).toMatch(/chat/i);
  });

  it('NEGATIVE: an old .doc (a compound file with no message in it) is refused kindly', async () => {
    const doc = buildCfb([{ name: 'WordDocument', data: Buffer.from('an old document') }]).bytes;
    expect(refused(await readSourceFile(doc))).toMatch(/older|\.docx/i);
  });
});

describe('PDF', () => {
  it('reads the lines in order, joins a same-line gap, keeps a paragraph gap, and breaks between pages', async () => {
    const res = await pdfText(buildPdf([PAGE_ONE, PAGE_TWO]));
    if (!res.ok) throw new Error(res.reason);
    expect(res.pages).toBe(2);
    expect(res.text).toBe([
      'Call with Layla Haddad, 3 March',
      'Sam Karimi: Thanks for making the time.',
      'Layla Haddad: We need delivery before June. Page 1',
      '',
      'Sam Karimi: I will send the revised quote on Thursday.',
      '',
      'Layla Haddad: Please copy my colleague on it.',
    ].join('\n'));
  });

  it('readSourceFile returns the same text with kind pdf', async () => {
    const res = accepted(await readSourceFile(buildPdf([PAGE_ONE, PAGE_TWO])));
    expect(res.kind).toBe('pdf');
    expect(res.text.indexOf('Thanks for making the time')).toBeLessThan(res.text.indexOf('Please copy my colleague'));
  });

  it('does not change the caller’s bytes', async () => {
    const pdf = buildPdf([PAGE_ONE]); const copy = Buffer.from(pdf);
    await pdfText(pdf);
    expect(pdf.byteLength).toBe(copy.length);
    expect(Buffer.from(pdf).equals(copy)).toBe(true);
  });

  it('NEGATIVE: a PDF with no text layer is refused as a scan', async () => {
    expect(refused(await pdfText(buildPdf([PAGE_PICTURE_ONLY, PAGE_PICTURE_ONLY])))).toMatch(/^This PDF is a scan, so there is no text to read\./);
    expect(refused(await readSourceFile(buildPdf([PAGE_PICTURE_ONLY])))).toMatch(/scan/);
  });

  it('NEGATIVE: truncated or corrupt bytes are refused, never thrown', async () => {
    const pdf = buildPdf([PAGE_ONE, PAGE_TWO]);
    refused(await pdfText(pdf.slice(0, 40)));
    refused(await pdfText(pdf.slice(0, Math.floor(pdf.length / 2))));
    refused(await pdfText(new Uint8Array(Buffer.concat([Buffer.from('%PDF-1.7\n'), noise(4000)]))));
    refused(await readSourceFile(pdf.slice(0, 40)));
  });

  it('NEGATIVE: a password-protected PDF is refused, never thrown', async () => {
    expect(refused(await pdfText(buildPdf([PAGE_ONE], true)))).toMatch(/password/i);
  });

  it('NEGATIVE: bytes that are not a PDF are sniffed by content, whatever the file was called', async () => {
    // "transcript.pdf" that is really plain text: read as text, and the PDF reader itself refuses it.
    const notPdf = bytesOf(PLAIN);
    expect(sniffFileKind(notPdf)).toBe('text');
    expect(accepted(await readSourceFile(notPdf)).kind).toBe('text');
    refused(await pdfText(notPdf));
    // "notes.txt" that is really a PDF: read as a PDF.
    expect(accepted(await readSourceFile(buildPdf([PAGE_ONE]))).kind).toBe('pdf');
  });
});

describe('DOCX', () => {
  const BODY_XML = [
    p(r('Call with Layla Haddad')),
    p(r('Sam Karimi: Thanks for '), r('making the time.')),
    p(r('Budget'), '<w:r><w:tab/></w:r>', r('40,000'), '<w:r><w:br/></w:r>', r('Fixed until June')),
    p(),
    p(r('Haddad &amp; Karimi said &lt;soon&gt; &quot;maybe&quot; &apos;yes&apos; caf&#233; it&#x2019;s')),
    '<w:tbl><w:tblPr><w:tblW w:w="0" w:type="auto"/></w:tblPr>',
    `<w:tr><w:tc><w:tcPr><w:tcW w:w="100"/></w:tcPr>${p(r('Item'))}</w:tc><w:tc>${p(r('Price'))}</w:tc></w:tr>`,
    `<w:tr><w:tc>${p(r('Shelving'))}</w:tc><w:tc>${p(r('12,500'))}</w:tc></w:tr>`,
    '</w:tbl>',
    p(r('Layla Haddad: Send it Thursday.')),
  ].join('');
  const EXPECTED = [
    'Call with Layla Haddad',
    'Sam Karimi: Thanks for making the time.',
    'Budget\t40,000',
    'Fixed until June',
    '',
    'Haddad & Karimi said <soon> "maybe" \'yes\' café it’s',
    'Item\tPrice',
    'Shelving\t12,500',
    'Layla Haddad: Send it Thursday.',
  ].join('\n');

  it('reads paragraphs, split runs, tabs, line breaks, entities and a table (deflated and stored)', () => {
    for (const deflate of [true, false]) {
      const res = docxText(buildDocx(BODY_XML, deflate));
      if (!res.ok) throw new Error(res.reason);
      expect(res.text).toBe(EXPECTED);
    }
  });

  it('readSourceFile returns the same text with kind docx', async () => {
    const res = accepted(await readSourceFile(buildDocx(BODY_XML)));
    expect(res.kind).toBe('docx'); expect(res.text).toBe(EXPECTED);
  });

  it('does not read deleted text, field codes or the fallback copy of a text box', () => {
    const xml = [
      p(r('Kept'), '<w:del><w:r><w:delText>Removed</w:delText></w:r></w:del>', '<w:r><w:instrText> PAGE </w:instrText></w:r>'),
      p('<mc:AlternateContent><mc:Choice Requires="wps">', r('Box text'), '</mc:Choice><mc:Fallback>', r('Box text'), '</mc:Fallback></mc:AlternateContent>'),
    ].join('');
    const res = docxText(buildDocx(xml));
    if (!res.ok) throw new Error(res.reason);
    expect(res.text).toBe('Kept\nBox text');
  });

  it('NEGATIVE: a document with no text is refused', () => {
    refused(docxText(buildDocx(p() + p())));
  });

  it('NEGATIVE: not a zip, a zip without the document part, and a damaged document part are refused', () => {
    refused(docxText(bytesOf(PLAIN)));
    refused(docxText(iphoneZipWithoutMedia()));
    const good = Buffer.from(buildDocx(BODY_XML));
    refused(docxText(new Uint8Array(good.subarray(0, good.length - 30))));
    // Deflated data overwritten: it no longer inflates.
    const broken = Buffer.from(good); const at = broken.indexOf('word/document.xml') + 'word/document.xml'.length;
    broken.fill(0xff, at, at + 40);
    refused(docxText(new Uint8Array(broken)));
  });

  it('NEGATIVE: a document part that inflates past the cap is refused, not read', () => {
    const big = buildDocx(p(r('A'.repeat(200_000))));
    expect(big.length).toBeLessThan(5_000); // it is tiny on disk
    expect(refused(docxText(big, { maxXmlBytes: 50_000 }))).toMatch(/too (big|long|much)/i);
    expect(docxText(big, { maxXmlBytes: 500_000 }).ok).toBe(true);
  });
});

describe('MSG (Outlook message)', () => {
  it('reads subject, sender, To, Cc, body, date and the attachment names', () => {
    const msg = readOk(msgBytes());
    expect(msg).toEqual({
      subject: 'Revised quote for the spring order',
      senderName: 'Layla Haddad',
      senderEmail: 'layla.haddad@example.com',
      to: 'Sam Karimi',
      cc: 'Noor Aziz; Omar Saleh',
      sentAt: '2026-03-03T09:41', // the client-submit time, UTC wall clock
      body: BODY.replace(/\r\n/g, '\n'),
      attachments: ['Spring quote v2.pdf', 'floor.png'],
    });
  });

  it('reads a version 4 file (4096-byte sectors) the same way', () => {
    expect(readOk(msgBytes(undefined, true))).toEqual(readOk(msgBytes()));
    expect(sniffFileKind(msgBytes(undefined, true))).toBe('msg');
  });

  it('reads a long body stored in full sectors, not the mini stream', () => {
    const longBody = Array.from({ length: 400 }, (_, i) => `Line ${i + 1}: Layla Haddad asked about delivery.`).join('\n');
    expect(Buffer.byteLength(longBody, 'utf16le')).toBeGreaterThan(4096);
    for (const v4 of [false, true]) expect(readOk(msgBytes({ body: [uni(0x1000, longBody)] }, v4)).body).toBe(longBody);
  });

  it('reads a body stored in the code page (type 001E)', () => {
    const msg = readOk(msgBytes({
      time: [props(32, [{ id: 0x0039, type: 0x0040, value: fileTime('2026-03-03T09:41:30Z') }, { id: 0x3ffd, type: 0x0003, value: long(1252) }])],
      body: [ansi(0x1000, 'Café visit on Thursday – déjà agreed'.replace('–', '\u0096'))],
    }));
    expect(msg.body).toBe('Café visit on Thursday – déjà agreed');
  });

  it('falls back to the delivery time when there is no client-submit time, and to null when there is neither', () => {
    expect(readOk(msgBytes({ time: [props(32, [{ id: 0x0e06, type: 0x0040, value: fileTime('2026-12-31T23:59:59Z') }])] })).sentAt).toBe('2026-12-31T23:59');
    expect(readOk(msgBytes({ time: [props(32, [])] })).sentAt).toBeNull();
    expect(readOk(msgBytes({ time: [] })).sentAt).toBeNull();
    expect(readOk(msgBytes({ time: [props(32, [{ id: 0x0039, type: 0x0040, value: Buffer.alloc(8) }])] })).sentAt).toBeNull();
  });

  it('NEGATIVE: a sender known only by an Exchange legacy name gets no address (never an invented one)', () => {
    const dn = '/O=EXCHANGELABS/OU=EXCHANGE ADMINISTRATIVE GROUP/CN=RECIPIENTS/CN=0123ABCD-LAYLA';
    const msg = readOk(msgBytes({ sender: [uni(0x0c1a, 'Layla Haddad'), uni(0x0c1e, 'EX'), uni(0x0c1f, dn), uni(0x0065, dn)] }));
    expect(msg.senderName).toBe('Layla Haddad');
    expect(msg.senderEmail).toBeNull();
  });

  it('prefers the SMTP address when the sender also has an Exchange legacy name', () => {
    const dn = '/o=ExchangeLabs/ou=Exchange Administrative Group/cn=Recipients/cn=layla';
    expect(readOk(msgBytes({ sender: [uni(0x0c1a, 'Layla Haddad'), uni(0x0c1e, 'EX'), uni(0x0c1f, dn), uni(0x5d01, 'layla.haddad@example.com')] })).senderEmail).toBe('layla.haddad@example.com');
    expect(readOk(msgBytes({ sender: [uni(0x0c1a, 'Layla Haddad'), uni(0x0c1f, dn), uni(0x0065, 'layla.haddad@example.com')] })).senderEmail).toBe('layla.haddad@example.com');
  });

  it('a message with no sender, subject or attachments still reads, with nulls', () => {
    const msg = readOk(buildCfb([props(32, []), uni(0x1000, 'Just the words.')]).bytes);
    expect(msg).toEqual({ subject: null, senderName: null, senderEmail: null, to: null, cc: null, sentAt: null, body: 'Just the words.', attachments: [] });
  });

  it('never reads attachment content: a broken attachment data stream does not matter', () => {
    const built = buildCfb(messageNodes());
    const bytes = Buffer.from(built.bytes);
    // Point the attachment's data stream at a sector far outside the file.
    bytes.writeUInt32LE(0x00ffff00, built.dirEntryOffset(built.idOf('__substg1.0_37010102')) + 116);
    expect(readOk(new Uint8Array(bytes)).attachments).toEqual(['Spring quote v2.pdf', 'floor.png']);
  });

  it('readSourceFile returns the body as the text, with the fields', async () => {
    const res = accepted(await readSourceFile(msgBytes()));
    expect(res.kind).toBe('msg');
    expect(res.text).toBe(BODY.replace(/\r\n/g, '\n'));
    expect(res.msg?.subject).toBe('Revised quote for the spring order');
    expect(res.msg?.attachments).toEqual(['Spring quote v2.pdf', 'floor.png']);
  });

  it('NEGATIVE: a body that exists only as RTF or HTML is refused rather than guessed', async () => {
    const rtfOnly = msgBytes({ body: [bin(0x1009, noise(300))] });
    expect(sniffFileKind(rtfOnly)).toBe('msg');
    refused(readMsg(rtfOnly));
    refused(await readSourceFile(rtfOnly));
    refused(readMsg(msgBytes({ body: [bin(0x1013, Buffer.from('<html><body>Hello Sam</body></html>'))] })));
  });

  it('NEGATIVE: a compound file with no message streams is refused', () => {
    refused(readMsg(buildCfb([{ name: 'WordDocument', data: Buffer.from('an old document') }]).bytes));
    refused(readMsg(buildCfb([]).bytes));
  });

  it('NEGATIVE: not a compound file at all is refused', () => {
    refused(readMsg(bytesOf(PLAIN)));
    refused(readMsg(new Uint8Array(0)));
    refused(readMsg(buildPdf([PAGE_ONE])));
  });

  it('NEGATIVE: a truncated file is refused, never thrown', async () => {
    const full = msgBytes();
    for (const n of [8, 100, 511, 512, 700, 1024, full.length - 512, full.length - 1]) {
      refused(readMsg(full.slice(0, n)));
    }
    refused(await readSourceFile(full.slice(0, 700)));
    const longBody = 'Layla Haddad asked about delivery. '.repeat(400);
    const big = msgBytes({ body: [uni(0x1000, longBody)] });
    refused(readMsg(big.slice(0, big.length - 512)));
  });

  it('NEGATIVE: a FAT chain that loops does not hang', { timeout: 2000 }, () => {
    // The directory chain points back at itself.
    const a = buildCfb(messageNodes());
    const looped = Buffer.from(a.bytes);
    looped.writeUInt32LE(a.dirStart, a.fatEntryOffset(a.dirStart));
    const res = readMsg(new Uint8Array(looped));
    expect(typeof res.ok).toBe('boolean');
    // Every FAT entry points at sector 0: every chain loops.
    const all = Buffer.from(a.bytes);
    for (let s = 0; s < 8; s++) all.writeUInt32LE(0, a.fatEntryOffset(s));
    expect(typeof readMsg(new Uint8Array(all)).ok).toBe('boolean');
    // A long body whose chain loops on its first sector.
    const b = buildCfb(messageNodes({ body: [uni(0x1000, 'Layla Haddad asked about delivery. '.repeat(400))] }));
    const bodyLoop = Buffer.from(b.bytes);
    const bodyStart = bodyLoop.readUInt32LE(b.dirEntryOffset(b.idOf('__substg1.0_1000001F')) + 116);
    bodyLoop.writeUInt32LE(bodyStart, b.fatEntryOffset(bodyStart));
    expect(typeof readMsg(new Uint8Array(bodyLoop)).ok).toBe('boolean');
  });

  it('NEGATIVE: a directory whose entries point at each other in a circle does not hang', { timeout: 2000 }, () => {
    const a = buildCfb(messageNodes());
    const bytes = Buffer.from(a.bytes);
    // Entry 2's right sibling becomes entry 1, and entry 1's left sibling entry 2; the root's child points at itself too.
    bytes.writeUInt32LE(1, a.dirEntryOffset(2) + 72);
    bytes.writeUInt32LE(2, a.dirEntryOffset(1) + 68);
    expect(typeof readMsg(new Uint8Array(bytes)).ok).toBe('boolean');
    const self = Buffer.from(a.bytes);
    self.writeUInt32LE(0, a.dirEntryOffset(0) + 76);
    expect(typeof readMsg(new Uint8Array(self)).ok).toBe('boolean');
  });

  it('NEGATIVE: random damage anywhere in the file never throws', () => {
    const base = Buffer.from(msgBytes());
    let x = 99;
    const next = (): number => { x = (x * 1103515245 + 12345) >>> 0; return x; };
    for (let round = 0; round < 300; round++) {
      const copy = Buffer.from(base);
      for (let k = 0; k < 6; k++) copy[next() % copy.length] = next() & 0xff;
      expect(() => readMsg(new Uint8Array(copy))).not.toThrow();
      expect(() => sniffFileKind(new Uint8Array(copy))).not.toThrow();
    }
  });
});

describe('caps', () => {
  it('NEGATIVE: a file over maxBytes is refused before anything is read', async () => {
    expect(refused(await readSourceFile(bytesOf(PLAIN), { maxBytes: 20 }))).toMatch(/too big/i);
    expect(refused(await readSourceFile(buildPdf([PAGE_ONE]), { maxBytes: 100 }))).toMatch(/too big/i);
    expect((await readSourceFile(bytesOf(PLAIN), { maxBytes: PLAIN.length })).ok).toBe(true);
  });

  it('NEGATIVE: a PDF over maxPdfPages is refused', async () => {
    const three = buildPdf([PAGE_TWO, PAGE_TWO, PAGE_TWO]);
    expect(refused(await readSourceFile(three, { maxPdfPages: 2 }))).toMatch(/3 pages/);
    expect(refused(await pdfText(three, { maxPdfPages: 2 }))).toMatch(/pages/);
    expect((await readSourceFile(three, { maxPdfPages: 3 })).ok).toBe(true);
  });

  it('NEGATIVE: text over maxTextChars is refused, never cut short (text, PDF, DOCX, MSG)', async () => {
    refused(await readSourceFile(bytesOf(PLAIN), { maxTextChars: 30 }));
    refused(await readSourceFile(buildPdf([PAGE_ONE, PAGE_TWO]), { maxTextChars: 30 }));
    refused(await pdfText(buildPdf([PAGE_ONE, PAGE_TWO]), { maxTextChars: 30 }));
    refused(await readSourceFile(buildDocx(p(r('Sam Karimi: Thanks for making the time, Layla.'))), { maxTextChars: 30 }));
    refused(await readSourceFile(msgBytes(), { maxTextChars: 30 }));
    expect((await readSourceFile(bytesOf(PLAIN), { maxTextChars: PLAIN.length })).ok).toBe(true);
  });
});

// ───────────────────────────── a conversation printed to PDF ─────────────────────────────

/**
 * [P104] A PDF in the shape Gmail and Outlook print a conversation, built in code, read back through the real PDF
 * reader and then the email reader. These pages are drawn from knowledge of the two print layouts: they are NOT a
 * real printed file. Everyone in them is invented.
 */
describe('a conversation printed to PDF, through the PDF reader and the email reader', () => {
  const LAYLA = 'layla@haddad-interiors.example';
  const SAM = 'sam@northwind.example';
  const OMAR = 'omar.aziz@haddad-interiors.example';
  /** One page: each item is [x, y, text], drawn in the order given. */
  const page = (items: [number, number, string][]): string =>
    ['BT /F1 10 Tf', ...items.map(([x, y, t]) => `1 0 0 1 ${x} ${y} Tm (${t.replace(/[\\()]/g, '\\$&')}) Tj`), 'ET'].join('\n');
  const emailsOf = async (pages: string[]) => {
    const pdf = accepted(await readSourceFile(buildPdf(pages)));
    expect(pdf.kind).toBe('pdf');
    expect(looksLikeEmail(pdf.text)).toBe(true);
    const r = parseEmailText(pdf.text);
    if (!r.ok) throw new Error(r.reason);
    return r.thread;
  };
  const flat = (s: string): string => s.replace(/\s+/g, ' ').trim();

  it('Gmail: two messages over two pages, the date drawn before the sender in one and after it in the other', async () => {
    const url = 'https://mail.google.com/mail/u/0/?ik=4f0c2d9a1b&view=pt&search=all';
    const t = await emailsOf([
      page([
        [40, 770, '12/16/26, 8:15 AM'], [250, 770, 'Gmail - Oak panels for the lobby'],
        [40, 740, `Sam Karimi <${SAM}>`],
        [40, 716, 'Oak panels for the lobby'],
        [40, 702, '2 messages'],
        [400, 670, 'Mon, Dec 14, 2026 at 9:41 AM'], [40, 670, `Layla Haddad <${LAYLA}>`], // the right column first
        [40, 656, `To: Sam Karimi <${SAM}>`],
        [40, 636, 'Can you deliver forty oak panels before the end of the month?'],
        [40, 600, `Sam Karimi <${SAM}>`], [400, 600, 'Mon, Dec 14, 2026 at 11:05 AM'],
        [40, 586, `To: Layla Haddad <${LAYLA}>`],
        [40, 572, `Cc: Omar Aziz <${OMAR}>`],
        [40, 552, 'Yes. I will send the revised quote on Thursday. The first twenty panels'],
        [40, 30, url], [560, 30, '1/2'],
      ]),
      page([
        [40, 770, '12/16/26, 8:15 AM'], [250, 770, 'Gmail - Oak panels for the lobby'],
        [40, 740, 'can leave our warehouse next week.'],
        [40, 726, '[Quoted text hidden]'],
        [40, 700, 'revised-quote.pdf'],
        [40, 688, '120K'],
        [40, 30, url], [560, 30, '2/2'],
      ]),
    ]);
    expect(t.emails).toHaveLength(2);
    expect(t.emails[0]).toMatchObject({
      from: { name: 'Layla Haddad', email: LAYLA }, to: [{ name: 'Sam Karimi', email: SAM }], cc: [], sentAt: '2026-12-14T09:41',
      subject: 'Oak panels for the lobby', body: 'Can you deliver forty oak panels before the end of the month?',
    });
    expect(t.emails[1]).toMatchObject({ from: { name: 'Sam Karimi', email: SAM }, cc: [{ name: 'Omar Aziz', email: OMAR }], sentAt: '2026-12-14T11:05' });
    expect(flat(t.emails[1]!.body)).toBe('Yes. I will send the revised quote on Thursday. The first twenty panels can leave our warehouse next week.');
    expect(t.attachments).toEqual(['revised-quote.pdf']);
    // NEGATIVE: nothing the printer added is in a body
    expect(t.emails.map((e) => e.body).join('\n')).not.toMatch(/mail\.google|Gmail|8:15|[12]\/2|Quoted text|120K|2 messages/);
  });

  it('Outlook on the web: the sender line, the date line under it, and the page furniture', async () => {
    const t = await emailsOf([
      page([
        [40, 770, '12/16/26, 8:15 AM'], [250, 770, 'Mail - Sam Karimi - Outlook'],
        [40, 740, 'Re: Site visit'],
        [40, 716, `Layla Haddad <${LAYLA}>`],
        [40, 702, 'Tue 12/15/2026 9:41 AM'],
        [40, 688, `To: Sam Karimi <${SAM}>`],
        [40, 674, `Cc: Omar Aziz <${OMAR}>`],
        [40, 650, 'Thursday at ten works for the site visit.'],
        [40, 30, 'https://outlook.office.com/mail/inbox/id/AAQkADk3ZmE0LTQ5'], [560, 30, '1/1'],
      ]),
    ]);
    expect(t.emails).toHaveLength(1);
    expect(t.emails[0]).toMatchObject({
      from: { name: 'Layla Haddad', email: LAYLA }, to: [{ name: 'Sam Karimi', email: SAM }], cc: [{ name: 'Omar Aziz', email: OMAR }],
      sentAt: '2026-12-15T09:41', subject: 'Re: Site visit', body: 'Thursday at ten works for the site visit.',
    });
  });

  it('NEGATIVE, Outlook on the web: a date line that reads two ways comes back with no date, never a guessed one', async () => {
    const t = await emailsOf([
      page([
        [40, 740, 'Re: Site visit'],
        [40, 716, `Layla Haddad <${LAYLA}>`],
        [40, 702, 'Tue 03/04/2026 9:41 AM'],
        [40, 688, `To: Sam Karimi <${SAM}>`],
        [40, 650, 'Thursday at ten works for the site visit.'],
      ]),
    ]);
    expect(t.emails).toHaveLength(1);
    expect(t.emails[0]).toMatchObject({ from: { email: LAYLA }, sentAt: null, body: 'Thursday at ten works for the site visit.' });
  });

  it('classic Outlook: the mailbox owner on the first line, labels and values in two columns, two pages', async () => {
    const t = await emailsOf([
      page([
        [40, 770, 'Sam Karimi'],
        [40, 740, 'From:'], [130, 740, `Layla Haddad <${LAYLA}>`],
        [40, 726, 'Sent:'], [130, 726, 'Tuesday, December 15, 2026 9:41 AM'],
        [40, 712, 'To:'], [130, 712, `Sam Karimi <${SAM}>`],
        [40, 698, 'Cc:'], [130, 698, `Omar Aziz <${OMAR}>`],
        [40, 684, 'Subject:'], [130, 684, 'RE: Tile samples'],
        [40, 660, 'Two samples of the grey tile will do. Please send them to the'],
        [280, 30, 'Page 1 of 2'],
      ]),
      page([
        [40, 770, 'site office.'],
        [40, 740, 'From:'], [130, 740, `Sam Karimi <${SAM}>`],
        [40, 726, 'Sent:'], [130, 726, '14 December 2026 16:20'],
        [40, 712, 'To:'], [130, 712, `Layla Haddad <${LAYLA}>`],
        [40, 698, 'Subject:'], [130, 698, 'Tile samples'],
        [40, 674, 'How many tile samples do you need?'],
        [280, 30, 'Page 2 of 2'],
      ]),
    ]);
    expect(t.emails).toHaveLength(2);
    expect(t.emails[0]).toMatchObject({ from: { name: 'Sam Karimi', email: SAM }, sentAt: '2026-12-14T16:20', subject: 'Tile samples', body: 'How many tile samples do you need?' });
    expect(t.emails[1]).toMatchObject({
      from: { name: 'Layla Haddad', email: LAYLA }, to: [{ name: 'Sam Karimi', email: SAM }], cc: [{ name: 'Omar Aziz', email: OMAR }],
      sentAt: '2026-12-15T09:41', subject: 'RE: Tile samples',
    });
    expect(flat(t.emails[1]!.body)).toBe('Two samples of the grey tile will do. Please send them to the site office.');
    expect(t.emails.map((e) => e.body).join('\n')).not.toMatch(/Page \d of \d|^Sam Karimi$/m);
  });
});
