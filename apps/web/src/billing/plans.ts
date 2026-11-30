/**
 * [P11-ship] The single source of the plan ids and their displayed prices, shared by the Subscription screen and every
 * Subscribe prompt. [P96 · owner, Prompt 91, 30 Nov] The numbers of "choose your messages" live in
 * ../marketing/plan-price.ts, because the landing's picker uses them too and the landing may not load app code; the app
 * reads them from here.
 */
export * from '../marketing/plan-price.js';
