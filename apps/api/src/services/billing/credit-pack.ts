import { packGateAed, packMessages } from '../../config.js';
import { PRICE_CURRENCY, legacyPackPriceFils, packPriceCents } from './prices.js';
import type { AiAllowanceRepository } from '../../ports/ai-allowance-repository.js';

/**
 * [P83 · owner, 21 Nov] Credit a pack AFTER Stripe confirms the payment (the webhook), exactly once per event. The
 * messages come from the server-set pack id (a fixed pack, a retired pack, or `custom_<N>`), never from the browser.
 * A custom pack is credited only if Stripe's amount paid equals the server's price for N, so an altered checkout can
 * never buy messages below the price. [P92 · owner, Prompt 89] That price is in US dollars (prices.ts), and the currency
 * Stripe charged must be US dollars too; a custom checkout opened before the change and paid in dirhams is credited at
 * its old dirham price. Each pack also adds AED gate headroom at the plan's ratio (an internal cost limit, not a
 * price), so the money gate never stops a rep who still has paid messages.
 */
export interface CreditPackDeps {
  allowance: AiAllowanceRepository;
  monthlyAllowanceAed: number;
  monthlyMessages: number;
  windowFor: (userId: string) => Promise<{ key: string; startMs: number }>;
  warn?: (message: string) => void;
}

export type CreditPackOutcome = 'credited' | 'replay' | 'unknown_pack' | 'amount_mismatch';

export function createPackCreditor(deps: CreditPackDeps) {
  const warn = deps.warn ?? ((m: string) => console.warn(m));
  return async function creditPack(eventId: string, userId: string, optionId: string, amountPaid?: number, currency?: string): Promise<CreditPackOutcome> {
    const messages = packMessages(optionId);
    if (messages === null) { warn(`[packs] unknown pack ${optionId} for ${userId}: not credited`); return 'unknown_pack'; }
    if (optionId.startsWith('custom_')) {
      const cur = currency?.toLowerCase();
      const price = packPriceCents(optionId);
      const paidInDollars = cur === PRICE_CURRENCY && price !== null && amountPaid === price;
      const legacy = legacyPackPriceFils(optionId);
      const paidBeforeTheChange = cur === 'aed' && legacy !== null && amountPaid === legacy;
      if (!paidInDollars && !paidBeforeTheChange) {
        warn(`[packs] custom pack ${optionId} for ${userId}: paid ${amountPaid ?? 'unknown'} ${cur ?? 'unknown currency'}, price ${price ?? 'none'} ${PRICE_CURRENCY}: not credited`);
        return 'amount_mismatch';
      }
    }
    const w = await deps.windowFor(userId);
    const ok = await deps.allowance.creditTopUpOnce(eventId, userId, w.key, w.startMs, deps.monthlyAllowanceAed,
      packGateAed(messages, deps.monthlyAllowanceAed, deps.monthlyMessages), messages);
    return ok ? 'credited' : 'replay';
  };
}
