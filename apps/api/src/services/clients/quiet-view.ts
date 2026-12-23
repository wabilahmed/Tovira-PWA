import type { ClientRecord } from '../../ports/client-repository.js';
import type { NoteStoredTimes } from '../../ports/note-stored-times.js';
import { quietBasis, type QuietBasis } from './contact-clock.js';

/**
 * [P105 · owner, Prompt 98] "First import is calm."
 *
 * For chats, emails and calls added in a rep's first 7 days, or any item whose last message was already more than a
 * month old when it was added: no going-cold alert is sent for that client. One summary is shown instead ("7 clients
 * haven't heard from you in over a month. Here they are."). Normal alerts start from new activity after that.
 *
 * Nothing is stored for this: it is read from the client's last-contact date and the moment its newest item was
 * stored (contact-clock.ts, quietBasis). Any later activity moves the date, and the client is no longer calm.
 */
export interface QuietSummary { count: number; clients: Array<{ id: string; name: string; silentDays: number }> }

export interface QuietViewDeps {
  clients: { listByUser(userId: string): Promise<ClientRecord[]> };
  stored: NoteStoredTimes;
  /** When the rep's account was made (ms); null when unknown (then only the "already old when added" rule applies). */
  accountCreatedAt: (userId: string) => Promise<number | null>;
  coldThresholdDays: number;
  /** A client the rep may not be shown by name right now (an erasure restriction). Optional. */
  withheld?: (userId: string) => Promise<(clientName: string) => boolean>;
}

const DAY_MS = 86_400_000;

export class QuietView {
  constructor(private readonly deps: QuietViewDeps) {}

  /** Every client's basis, with the client. */
  async forUser(userId: string): Promise<Array<{ client: ClientRecord; basis: QuietBasis }>> {
    const [clients, stored, created] = await Promise.all([this.deps.clients.listByUser(userId), this.deps.stored.latestByClient(userId), this.deps.accountCreatedAt(userId)]);
    return clients.map((client) => ({ client, basis: quietBasis(client.lastTouchedAt, stored.get(client.id) ?? null, created, this.deps.coldThresholdDays) }));
  }

  /** The clients no going-cold alert is sent for. */
  async calmIds(userId: string): Promise<Set<string>> {
    return new Set((await this.forUser(userId)).filter((x) => x.basis.calm).map((x) => x.client.id));
  }

  /** Since when Tovira itself has watched each client's silence (the "looks lost" rule counts from here). */
  async observedSince(userId: string): Promise<Map<string, number>> {
    return new Map((await this.forUser(userId)).map((x) => [x.client.id, x.basis.observedSinceMs]));
  }

  /** The one summary: calm clients quiet past the threshold, longest first. Closed deals are not listed. */
  async summary(userId: string, nowMs: number): Promise<QuietSummary> {
    const hidden = this.deps.withheld ? await this.deps.withheld(userId) : () => false;
    const clients = (await this.forUser(userId))
      .filter(({ client, basis }) => basis.calm
        && nowMs - client.lastTouchedAt > this.deps.coldThresholdDays * DAY_MS
        && client.leadStatus !== 'done' && client.outcome !== 'won' && client.outcome !== 'lost_confirmed'
        && !hidden(client.name))
      .sort((a, b) => a.client.lastTouchedAt - b.client.lastTouchedAt)
      .map(({ client }) => ({ id: client.id, name: client.name, silentDays: Math.floor((nowMs - client.lastTouchedAt) / DAY_MS) }));
    return { count: clients.length, clients };
  }
}
