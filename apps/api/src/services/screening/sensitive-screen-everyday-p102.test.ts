import { describe, it, expect } from 'vitest';
import { screenSensitive } from './sensitive-screen.js';
import { checkPointers } from '../extraction/pointer-postcheck.js';
import type { Pointer } from '../extraction/types.js';

/**
 * [P102 · owner, Prompt 97, 23 Dec] The broad screen runs on the tips the AI writes for the rep (pointer-postcheck), and
 * it dropped a whole tip for the everyday word "back" ("before you go back to him", "come back with a breakdown").
 * "back" now counts as a health word only where it is about a body: someone's back, a bad or sore back, back pain or
 * trouble. "pain point" is a sales phrase, not a pain. A real health mention must still be caught: both sides below.
 */
const health = (t: string) => screenSensitive(t).filter((m) => m.category === 'health').map((m) => m.span.toLowerCase());

describe('[P102] everyday "back" is not a health word', () => {
  const everyday = [
    'Before you go back to him, bring a clear breakdown of the service charge.',
    'Come back with a revised option once he has had the room he asked for.',
    "I'll call you back on Friday.", 'Call her back after lunch.', 'She asked you to ring her back on Monday.', 'Pay her back the deposit first.',
    'Get back to Yusuf by Thursday.', 'He said he would get back to us.', 'Back off on urgency.', 'Step back and let her decide.',
    'Send the signed copy back to him.', 'She wants her money back.', 'Bring him back to the showroom.', 'They moved the date back a week.',
    'The delivery lorry can only park in the back lane.', 'Our back office will confirm the order.', 'Welcome her back from her trip.',
    'Back in March he asked for three quotes.', 'He pushed back on the price.', 'Circle back once the board has met.', 'Win her back with the itemised quote.',
  ];
  for (const t of everyday) it(`kept: ${t}`, () => expect(health(t)).toEqual([]));
});

describe('[P102] NEGATIVE: a real back complaint is still caught', () => {
  const real = [
    'my back is killing me today', 'He hurt his back lifting the samples.', 'She has a bad back, so keep the site visit short.', 'He is off work with his back again.',
    'Her back has been playing up since the move.', 'She hurt her back last week.', 'He has back trouble, so no stairs.', 'She is seeing someone about her back problems.',
    'Lower back is bad again, he said.', 'He mentioned a sore back.', 'He threw his back out.', 'Their back is giving them grief.', 'He has had backache all week.',
    'The back is playing up again.', 'He needs a back brace now.',
  ];
  for (const t of real) it(`caught: ${t}`, () => expect(health(t).length).toBeGreaterThan(0));
  it('other health words are untouched: surgery, pain, a doctor, blood pressure', () => {
    for (const t of ['He had back surgery in May.', 'She is in a lot of pain.', 'He is seeing the doctor on Monday.', 'His blood pressure is high.', 'She has been sick all week.']) expect(health(t).length).toBeGreaterThan(0);
  });
});

describe('[P102] "pain point" is a sales phrase', () => {
  it('kept: a pain point', () => { expect(health('His main pain point is the service charge.')).toEqual([]); expect(health('List her pain points before the call.')).toEqual([]); });
  it('NEGATIVE: pain itself is still caught', () => { expect(health('The pain is worse at this point.')).toContain('pain'); expect(health('He has chest pain.')).toContain('pain'); });
});

describe('[P102] the tip the gate lost is kept, and a tip that names a health matter is still dropped', () => {
  const at = '2026-09-01T09:00:00.000Z';
  const tip = (text: string): Pointer => ({ section: 'close', text, receipts: [{ source_message_at: at, source_span: 'x' }] } as unknown as Pointer);
  const run = (text: string) => checkPointers({ pointers: [tip(text)], inputText: 'x', inputMessageAts: new Set([at]), currentPointers: [], dealState: 'open' }).pointers.length;
  it('kept', () => expect(run('Reopen on the service charge: before you go back to him, bring a clear breakdown of what it covers.')).toBe(1));
  it('NEGATIVE: dropped', () => { expect(run('Go easy on site visits, he has a bad back.')).toBe(0); expect(run('Ask how her back is after the surgery.')).toBe(0); });
});
