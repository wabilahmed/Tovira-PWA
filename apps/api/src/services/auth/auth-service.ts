import { randomBytes, createHash } from 'node:crypto';
import type { UserRepository, UserRecord } from '../../ports/user-repository.js';
import type { SessionRepository } from '../../ports/session-repository.js';
import type { PasswordResetRepository } from '../../ports/password-reset-repository.js';
import type { EmailVerificationRepository } from '../../ports/email-verification-repository.js';
import { type PasswordHasher, DUMMY_VERIFY_HASH } from './password.js';
import { normalizeTimeZone, zonedTodayIso, zonedWallClockToInstant } from '../time/zone.js';

export class AuthError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}
export class AuthValidationError extends AuthError {
  override name = 'AuthValidationError';
  constructor(message: string) {
    super(400, message);
  }
}
export class EmailInUseError extends AuthError {
  override name = 'EmailInUseError';
  constructor() {
    super(409, 'That email is already registered.');
  }
}
export class InvalidCredentialsError extends AuthError {
  override name = 'InvalidCredentialsError';
  constructor() {
    // Deliberately generic — must NOT reveal whether the email exists.
    super(401, 'Invalid email or password.');
  }
}

export interface PublicUser {
  id: string;
  email: string;
  /** Opaque code for the share/referral link — never the raw user id (P5-6). */
  referralCode: string;
  /** Soft email verification (EMAIL-VERIFY) — NEVER gates access; only drives the
   *  quiet in-app "confirm your email" banner and the Settings verified state. */
  emailVerified: boolean;
  /** The rep's IANA timezone (NUDGE-TZ) — drives nudge timing and Settings. */
  timezone: string;
}

export interface AuthResult {
  user: PublicUser;
  token: string;
  expiresAt: number;
}

export interface Identity {
  userId: string;
}

export class InvalidResetTokenError extends AuthError {
  override name = 'InvalidResetTokenError';
  constructor() {
    // Generic — expired / reused / unknown all look identical (no oracle).
    super(400, 'This reset link is invalid or has expired. Request a new one.');
  }
}

export class InvalidInviteTokenError extends AuthError {
  override name = 'InvalidInviteTokenError';
  constructor() {
    // Generic — unknown / expired / already-used all look identical (no oracle).
    super(400, 'This invitation link is invalid, has expired, or has already been used.');
  }
}

export class InvalidVerificationTokenError extends AuthError {
  override name = 'InvalidVerificationTokenError';
  constructor() {
    // Generic — expired / reused / another user's token all look identical.
    super(400, 'This verification link is invalid or has expired. Request a new one.');
  }
}

export class VerificationRateLimitError extends AuthError {
  override name = 'VerificationRateLimitError';
  constructor() {
    super(429, "You've asked for too many verification emails today. Try again tomorrow.");
  }
}

export interface AuthServiceDeps {
  users: UserRepository;
  sessions: SessionRepository;
  passwordResets: PasswordResetRepository;
  emailVerifications: EmailVerificationRepository;
  hasher: PasswordHasher;
  sessionTtlMs: number;
  now?: () => number;
  /** [BETA-5] Optional invite guard. When present, an account with an OUTSTANDING invite (created by
   *  beta approval, not yet consumed) is invite-pending and must be unreachable by password reset — the
   *  account cannot be activated by any route except consuming its invite (BETA-6). `peek` lets the
   *  invite page check a token's validity without consuming it. */
  invites?: { hasOutstanding(userId: string, nowMs: number): Promise<boolean>; peek(tokenHash: string, nowMs: number): Promise<boolean> };
  /** [BETA-6] Atomic invite acceptance (consume + set password + record terms + activate). */
  inviteActivation?: { activate(input: { tokenHash: string; now: number; passwordHash: string; termsVersion: string; termsAcceptedIp: string | null }): Promise<{ userId: string } | null> };
  /** [P45-3] An account became usable (invite accepted): e.g. a matching hot lead → Signed up. Best-effort. */
  onAccountActivated?: (email: string) => Promise<void>;
  /** [P60] After every successful sign-in (best-effort; the admin hears about a person's first one). */
  onSignedIn?: (userId: string, email: string) => Promise<void>;
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
/** Password-reset tokens live for one hour. */
export const RESET_TTL_MS = 60 * 60 * 1000;
/** Email-verification tokens live for seven days (EMAIL-VERIFY). */
export const VERIFY_TTL_MS = 7 * 24 * 60 * 60 * 1000;
/** At most this many verification emails per user per calendar day (UTC) — the
 *  server-enforced resend rate limit. Counts the signup token too. */
export const VERIFY_RESEND_LIMIT = 3;
const hashToken = (raw: string): string => createHash('sha256').update(raw).digest('hex');

/** [P106] The saved-preferences key for "Got it" on the first-import summary. Never sent to the app. */
const QUIET_DISMISSED = 'quietSummaryDismissedAt';

export class AuthService {
  private readonly deps: AuthServiceDeps;
  private readonly now: () => number;

  constructor(deps: AuthServiceDeps) {
    this.deps = deps;
    this.now = deps.now ?? (() => Date.now());
  }

  /**
   * Create an account. When the caller supplies a `termsVersion` (the web always
   * does — see the route), the accepted version is stored WITH a timestamp and the
   * acceptance IP against the user (P5-4), so acceptance is auditable
   * ("accepted <version> at <time> from <ip>"). Renamed from consent_* — this records
   * acceptance of contractual terms, not a PDPL "consent" lawful basis.
   */
  async signup(emailRaw: string, password: string, termsVersion?: string, timezone?: string, termsAcceptedIp?: string): Promise<AuthResult> {
    const email = normalizeEmail(emailRaw);
    if (!EMAIL_RE.test(email)) throw new AuthValidationError('A valid email is required.');
    if (!password || password.length < 8) {
      throw new AuthValidationError('Password must be at least 8 characters.');
    }
    if (await this.deps.users.findByEmail(email)) throw new EmailInUseError();

    const passwordHash = await this.deps.hasher.hash(password);
    // An opaque, urlsafe referral code — the share link carries this, not the id.
    const referralCode = randomBytes(6).toString('base64url');
    const user = await this.deps.users.create({
      email,
      passwordHash,
      referralCode,
      timezone: normalizeTimeZone(timezone), // browser-supplied, validated → default if absent/bad
      ...(termsVersion ? { termsAcceptedAt: this.now(), termsVersionAccepted: termsVersion, termsAcceptedIp: termsAcceptedIp ?? null } : {}),
    });
    return this.issue(user);
  }

  async login(emailRaw: string, password: string): Promise<AuthResult> {
    const email = normalizeEmail(emailRaw);
    const user = await this.deps.users.findByEmail(email);
    // Always run a verify (even on unknown email) to avoid a timing oracle, and fail with one generic
    // error for both cases — no user enumeration. [LOGIN-TIMING] The placeholder is WELL-FORMED
    // (DUMMY_VERIFY_HASH), so the unknown-email path runs the FULL scrypt like a real one — the old
    // 'scrypt$00$00' short-circuited before the KDF, making unknown emails answer far faster (a
    // measurable enumeration oracle the response-shape design could not see).
    const ok = await this.deps.hasher.verify(password, user?.passwordHash ?? DUMMY_VERIFY_HASH);
    if (!user || !ok) throw new InvalidCredentialsError();
    const issued = await this.issue(user);
    if (this.deps.onSignedIn) await this.deps.onSignedIn(user.id, user.email).catch(() => undefined); // [P60]
    return issued;
  }

  async authenticate(token: string): Promise<Identity | null> {
    if (!token) return null;
    const session = await this.deps.sessions.find(token);
    if (!session) return null;
    if (session.expiresAt <= this.now()) {
      await this.deps.sessions.delete(token);
      return null;
    }
    return { userId: session.userId };
  }

  async logout(token: string): Promise<void> {
    if (token) await this.deps.sessions.delete(token);
  }

  async deleteUser(userId: string): Promise<void> {
    await this.deps.users.delete(userId);
  }

  /** All user ids — drives the nightly priorities precompute (P4b-3). */
  async allUserIds(): Promise<string[]> {
    return this.deps.users.listAllIds();
  }

  async getPublicUser(userId: string): Promise<PublicUser | null> {
    const user = await this.deps.users.findById(userId);
    return user ? toPublic(user) : null;
  }

  /** The rep's IANA timezone, or the default if the user is missing. Drives nudge timing. */
  async timezoneFor(userId: string): Promise<string> {
    const user = await this.deps.users.findById(userId);
    return normalizeTimeZone(user?.timezone);
  }

  /** Update the rep's timezone (Settings); the raw value is validated to a real IANA
   *  zone (or the default) before it is stored. Returns the normalized value. */
  async updateTimezone(userId: string, timezoneRaw: string): Promise<string> {
    const timezone = normalizeTimeZone(timezoneRaw);
    await this.deps.users.updateTimezone(userId, timezone);
    return timezone;
  }

  /** [P36-5] The rep's saved UI preferences — only the known client-page sections, as booleans. */
  async uiPrefs(userId: string): Promise<UiPrefs> {
    return { clientSections: cleanSections((await this.deps.users.getUiPrefs(userId)).clientSections) };
  }

  /** [P36-5] Merge a change into the rep's saved UI preferences (per section); anything unknown is dropped. */
  async updateUiPrefs(userId: string, patch: unknown): Promise<UiPrefs> {
    const current = await this.uiPrefs(userId);
    const incoming = cleanSections((patch as { clientSections?: unknown } | null)?.clientSections);
    const next: UiPrefs = { clientSections: { ...current.clientSections, ...incoming } };
    // [P106] what the account keeps beside the sections (the "Got it" on the first-import summary) is not the app's to drop
    const at = await this.quietSummaryDismissedAt(userId);
    await this.deps.users.updateUiPrefs(userId, { ...(next as unknown as Record<string, unknown>), ...(at !== null ? { [QUIET_DISMISSED]: at } : {}) });
    return next;
  }

  /** [P106 · owner, Prompt 99] When the rep tapped "Got it" on the first-import summary (ms); null when never. */
  async quietSummaryDismissedAt(userId: string): Promise<number | null> {
    const v = (await this.deps.users.getUiPrefs(userId))[QUIET_DISMISSED];
    return typeof v === 'number' && Number.isFinite(v) ? v : null;
  }

  /** [P106] Record "Got it". Kept with the account, so it stays gone on every device. Never moves backwards. */
  async dismissQuietSummary(userId: string, atMs: number): Promise<void> {
    const raw = await this.deps.users.getUiPrefs(userId);
    const was = typeof raw[QUIET_DISMISSED] === 'number' ? (raw[QUIET_DISMISSED] as number) : 0;
    await this.deps.users.updateUiPrefs(userId, { ...raw, [QUIET_DISMISSED]: Math.max(was, atMs) });
  }

  /**
   * Begin a password reset (TASK EMAIL). Returns the RAW token + the user when
   * the email has an account, else null — the ROUTE responds 200 either way (no
   * user enumeration). The caller emails the token; only its hash is stored.
   */
  async createPasswordReset(emailRaw: string): Promise<{ user: PublicUser; token: string } | null> {
    const email = normalizeEmail(emailRaw);
    const user = await this.deps.users.findByEmail(email);
    if (!user) return null;
    // [BETA-5] An invite-pending account must not be reachable by password reset — otherwise a reset
    // link would activate it, bypassing the invite. Behave exactly as for an unknown email (return
    // null → the route still answers 200, no enumeration), so the ONLY way in is consuming the invite.
    if (this.deps.invites && (await this.deps.invites.hasOutstanding(user.id, this.now()))) return null;
    const token = randomBytes(32).toString('base64url');
    await this.deps.passwordResets.create({ tokenHash: hashToken(token), userId: user.id, expiresAt: this.now() + RESET_TTL_MS });
    return { user: toPublic(user), token };
  }

  /**
   * Complete a reset: validate the new password, set it, then INVALIDATE — every
   * session revoked, every reset token for the user cleared (single-use +
   * password-change invalidation). Throws on a bad token or weak password.
   */
  async resetPassword(rawToken: string, newPassword: string): Promise<void> {
    if (!newPassword || newPassword.length < 8) {
      throw new AuthValidationError('Password must be at least 8 characters.');
    }
    const userId = await this.deps.passwordResets.consume(hashToken(rawToken), this.now());
    if (!userId) throw new InvalidResetTokenError();
    const passwordHash = await this.deps.hasher.hash(newPassword);
    await this.deps.users.updatePassword(userId, passwordHash);
    await this.deps.sessions.deleteByUser(userId); // every existing session dies
    await this.deps.passwordResets.deleteForUser(userId); // and any other outstanding tokens
  }

  /** [BETA-6] Is a beta invite token currently usable? Non-consuming (for the invite page's load check). */
  async peekInvite(rawToken: string): Promise<boolean> {
    if (!this.deps.invites) return false;
    return this.deps.invites.peek(hashToken(rawToken), this.now());
  }

  /**
   * [BETA-6] Accept an invite: set the password (same policy as signup/reset — min 8, unchanged) and
   * record acceptance of `termsVersion`. The invite is consumed ATOMICALLY as the password is set, so
   * the same link activates at most once, even under concurrent requests. Throws InvalidInviteTokenError
   * if the token is unknown / expired / already used. Does not issue a session — the now-active account
   * logs in normally.
   */
  async acceptInvite(rawToken: string, newPassword: string, termsVersion: string, termsAcceptedIp: string | null): Promise<{ userId: string }> {
    if (!newPassword || newPassword.length < 8) {
      throw new AuthValidationError('Password must be at least 8 characters.');
    }
    if (!this.deps.inviteActivation) throw new Error('invite activation is not configured');
    const passwordHash = await this.deps.hasher.hash(newPassword);
    const result = await this.deps.inviteActivation.activate({ tokenHash: hashToken(rawToken), now: this.now(), passwordHash, termsVersion, termsAcceptedIp });
    if (!result) throw new InvalidInviteTokenError();
    // [P61-4 · owner] the invite link went to this address and was opened: the address is proved
    await this.deps.users.markEmailVerified(result.userId);
    if (this.deps.onAccountActivated) {
      try {
        const u = await this.deps.users.findById(result.userId);
        if (u) await this.deps.onAccountActivated(u.email);
      } catch (err) {
        console.warn(`[auth] activation hook failed (the account is active): ${err instanceof Error ? err.message : String(err)}`);
      }
    }
    return result;
  }

  /**
   * Issue a single-use email-verification token (EMAIL-VERIFY). Returns the RAW
   * token — the caller puts it in the welcome/resend email link; only its hash is
   * stored. Never gates anything; verification is soft.
   */
  async createEmailVerification(userId: string): Promise<string> {
    const token = randomBytes(32).toString('base64url');
    const now = this.now();
    await this.deps.emailVerifications.create({
      tokenHash: hashToken(token),
      userId,
      expiresAt: now + VERIFY_TTL_MS,
      createdAt: now,
    });
    return token;
  }

  /**
   * Consume a verification token and mark the user verified. Throws
   * InvalidVerificationTokenError when the token is expired, already used, or
   * unknown (another user's token consumes to their own id — it can never verify
   * a different account).
   */
  async verifyEmail(rawToken: string): Promise<void> {
    const userId = await this.deps.emailVerifications.consume(hashToken(rawToken), this.now());
    if (!userId) throw new InvalidVerificationTokenError();
    await this.deps.users.markEmailVerified(userId);
  }

  /**
   * Re-issue a verification token, server-side rate-limited to
   * VERIFY_RESEND_LIMIT per user per UTC day. Returns the raw token to email, or
   * throws VerificationRateLimitError once the day's budget is spent.
   */
  async resendVerification(userId: string): Promise<string> {
    const now = this.now();
    // [TZ-BOUNDARY] the "3 per day" resets at the REP's local midnight, not 00:00 UTC.
    const tz = normalizeTimeZone((await this.deps.users.findById(userId))?.timezone);
    const startOfLocalDay = zonedWallClockToInstant(`${zonedTodayIso(tz, new Date(now))}T00:00`, tz).getTime();
    const usedToday = await this.deps.emailVerifications.countCreatedSince(userId, startOfLocalDay);
    if (usedToday >= VERIFY_RESEND_LIMIT) throw new VerificationRateLimitError();
    return this.createEmailVerification(userId);
  }

  /** Resolve an opaque referral code to its user id (P5-6), or null. */
  async findUserIdByReferralCode(code: string): Promise<string | null> {
    const user = await this.deps.users.findByReferralCode(code);
    return user?.id ?? null;
  }

  get sessionTtlSeconds(): number {
    return Math.floor(this.deps.sessionTtlMs / 1000);
  }

  private async issue(user: UserRecord): Promise<AuthResult> {
    const token = randomBytes(32).toString('base64url');
    const expiresAt = this.now() + this.deps.sessionTtlMs;
    await this.deps.sessions.create({ token, userId: user.id, expiresAt });
    return { user: toPublic(user), token, expiresAt };
  }
}

function toPublic(user: UserRecord): PublicUser {
  return { id: user.id, email: user.email, referralCode: user.referralCode, emailVerified: user.emailVerified, timezone: user.timezone };
}

function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

/** [P36-5] The client page's accordion sections, in page order. */
export const CLIENT_SECTIONS = ['cares', 'meeting', 'wants', 'promises', 'meetings', 'people', 'conversations'] as const;
export type ClientSection = (typeof CLIENT_SECTIONS)[number];
export interface UiPrefs { clientSections: Partial<Record<ClientSection, boolean>> }

function cleanSections(raw: unknown): Partial<Record<ClientSection, boolean>> {
  const out: Partial<Record<ClientSection, boolean>> = {};
  if (!raw || typeof raw !== 'object') return out;
  for (const k of CLIENT_SECTIONS) {
    const v = (raw as Record<string, unknown>)[k];
    if (typeof v === 'boolean') out[k] = v;
  }
  return out;
}
