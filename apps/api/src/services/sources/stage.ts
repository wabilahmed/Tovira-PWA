import { readSourceFile, type MsgFields } from './file-text.js';
import { looksLikeEmail } from './email-parse.js';
import { looksLikeTranscript } from './transcript-parse.js';
import type { SourceKind } from './types.js';

/** An Outlook .msg, rebuilt as the plain header block the email reader already understands. */
export function msgAsText(m: MsgFields): string {
  const from = m.senderName && m.senderEmail ? `${m.senderName} <${m.senderEmail}>` : (m.senderName ?? m.senderEmail ?? '');
  const lines = [`From: ${from}`];
  if (m.sentAt) lines.push(`Date: ${m.sentAt.replace('T', ' ')}`);
  if (m.to) lines.push(`To: ${m.to}`);
  if (m.cc) lines.push(`Cc: ${m.cc}`);
  if (m.subject) lines.push(`Subject: ${m.subject}`);
  if (m.attachments.length > 0) lines.push(`Attachments: ${m.attachments.join('; ')}`);
  return `${lines.join('\n')}\n\n${m.body}`;
}

/**
 * [P101 · owner, Prompt 96] A file sent to Tovira's own WhatsApp number that is not a chat export: is it clearly an
 * email or clearly a call transcript? Then its TEXT may be staged for the rep to finish in the app. Anything else
 * (a brochure, a shopping list, something Tovira cannot tell) is null: it is refused, never staged, never guessed.
 */
export async function stageableSource(bytes: Uint8Array, _fileName: string): Promise<{ kind: SourceKind; text: string } | null> {
  const f = await readSourceFile(bytes);
  if (!f.ok) return null;
  if (f.kind === 'eml') return { kind: 'email', text: f.text };
  if (f.kind === 'msg') return f.msg ? { kind: 'email', text: msgAsText(f.msg) } : null;
  if (f.kind === 'vtt' || f.kind === 'srt') return { kind: 'call_transcript', text: f.text };
  const email = looksLikeEmail(f.text);
  const call = looksLikeTranscript(f.text);
  if (email === call) return null;
  return { kind: email ? 'email' : 'call_transcript', text: f.text };
}
