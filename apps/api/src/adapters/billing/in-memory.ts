import type {
  SubscriptionRecord,
  SubscriptionRepository,
  SubscriptionPatch,
  TrialGrantRepository,
  WebhookEventRepository,
} from '../../ports/billing.js';

export class InMemorySubscriptionRepository implements SubscriptionRepository {
  private byUser = new Map<string, SubscriptionRecord>();

  async create(userId: string, trialEndsAt: number): Promise<SubscriptionRecord> {
    const record: SubscriptionRecord = {
      userId, status: 'trialing', trialEndsAt, stripeCustomerId: null, stripeSubscriptionId: null,
      currentPeriodEnd: null, currentPeriodStart: null, billingName: null, billingCompany: null,
      billingState: 'active', firstFailedAt: null, lastRetryAt: null, openInvoiceId: null, hostedInvoiceUrl: null,
      hardDeclineCount: 0, authRequiredCount: 0, deletionWarned30d: false, deletionWarned7d: false, endedAt: null,
    };
    this.byUser.set(userId, record);
    return record;
  }
  async get(userId: string): Promise<SubscriptionRecord | null> {
    return this.byUser.get(userId) ?? null;
  }
  async update(userId: string, patch: SubscriptionPatch): Promise<void> {
    const s = this.byUser.get(userId);
    if (!s) return;
    Object.assign(s, patch);
  }
  async findByCustomerId(customerId: string): Promise<SubscriptionRecord | null> {
    return [...this.byUser.values()].find((s) => s.stripeCustomerId === customerId) ?? null;
  }

  // [P72-2] a free-access row is left out of every billing job's list
  private billed(): SubscriptionRecord[] {
    return [...this.byUser.values()].filter((s) => s.freeAccessSince == null);
  }
  async listTrialing(): Promise<Array<{ userId: string; trialEndsAt: number }>> {
    return this.billed().filter((s) => s.status === 'trialing').map((s) => ({ userId: s.userId, trialEndsAt: s.trialEndsAt }));
  }
  async listInDunning(): Promise<SubscriptionRecord[]> {
    return this.billed().filter((s) => s.billingState === 'payment_failed' || s.billingState === 'suspended');
  }
  async listEnded(): Promise<SubscriptionRecord[]> {
    return this.billed().filter((s) => s.billingState === 'ended');
  }
  // [P96] ATOMIC: no await between the check and the write (as the single conditional UPDATE in pg)
  async beginPlanChange(userId: string, nowMs: number, staleBeforeMs: number): Promise<boolean> {
    const s = this.byUser.get(userId);
    if (!s) return false;
    if (s.planChangeStartedAt != null && s.planChangeStartedAt > staleBeforeMs) return false;
    s.planChangeStartedAt = nowMs;
    return true;
  }
  async endPlanChange(userId: string): Promise<void> {
    const s = this.byUser.get(userId);
    if (s) s.planChangeStartedAt = null;
  }
  async listFreeAccess(): Promise<Array<{ userId: string; since: number; by: string }>> {
    return [...this.byUser.values()]
      .filter((s) => s.freeAccessSince != null)
      .map((s) => ({ userId: s.userId, since: s.freeAccessSince!, by: s.freeAccessBy ?? '' }))
      .sort((a, b) => a.since - b.since);
  }
}

export class InMemoryTrialGrantRepository implements TrialGrantRepository {
  private grants = new Map<string, number>();
  async find(email: string): Promise<number | null> {
    return this.grants.get(email) ?? null;
  }
  async grantOrGet(email: string, nowMs: number): Promise<number> {
    const existing = this.grants.get(email);
    if (existing !== undefined) return existing;
    this.grants.set(email, nowMs);
    return nowMs;
  }
}

export class InMemoryWebhookEventRepository implements WebhookEventRepository {
  private ids = new Set<string>();
  async seen(eventId: string): Promise<boolean> {
    return this.ids.has(eventId);
  }
  async record(eventId: string): Promise<void> {
    this.ids.add(eventId);
  }
}
