/**
 * [P100 · owner, Prompt 94] Connect WhatsApp settings, read at boot from the environment (the production secret and
 * plain settings). Three states, like the export-to-our-number feature: keys missing = nothing is built and every route
 * is a 404; WA_CONNECT_ENABLED off = the webhook answers Meta's verify check and drops deliveries; on = only the
 * accounts in WA_CONNECT_ALLOWED_EMAILS see it (empty = nobody, "*" = everyone).
 *
 * Secrets:  WA_CONNECT_APP_SECRET, WA_CONNECT_VERIFY_TOKEN, WA_CONNECT_TOKEN_KEY
 * Settings: WA_CONNECT_ENABLED, WA_CONNECT_ALLOWED_EMAILS, WA_CONNECT_APP_ID, WA_CONNECT_CONFIG_ID,
 *           WA_CONNECT_QUIET_MINUTES, WA_CONNECT_MAX_WAIT_MINUTES
 */
export interface WaConnectConfig {
  enabled: boolean;
  allowedEmails: string[] | '*';
  appId: string;
  configId: string;
  appSecret: string;
  verifyToken: string;
  tokenKey: string;
  quietMinutes: number;
  maxWaitMinutes: number;
}

/** Proposed and default: a conversation is read once it has been quiet for 30 minutes, and never waits past 6 hours. */
export const DEFAULT_QUIET_MINUTES = 30;
export const DEFAULT_MAX_WAIT_MINUTES = 360;

const minutes = (v: string | undefined, fallback: number): number => {
  const n = Number(v);
  return Number.isFinite(n) && n >= 1 && n <= 24 * 60 ? Math.round(n) : fallback;
};

export function waConnectConfigFrom(env: NodeJS.ProcessEnv): WaConnectConfig {
  const list = (env.WA_CONNECT_ALLOWED_EMAILS ?? '').trim();
  return {
    enabled: env.WA_CONNECT_ENABLED?.trim() === 'true',
    allowedEmails: list === '*' ? '*' : list.split(',').map((e) => e.trim().toLowerCase()).filter(Boolean),
    appId: (env.WA_CONNECT_APP_ID ?? '').trim(),
    configId: (env.WA_CONNECT_CONFIG_ID ?? '').trim(),
    appSecret: (env.WA_CONNECT_APP_SECRET ?? '').trim(),
    verifyToken: (env.WA_CONNECT_VERIFY_TOKEN ?? '').trim(),
    tokenKey: (env.WA_CONNECT_TOKEN_KEY ?? '').trim(),
    quietMinutes: minutes(env.WA_CONNECT_QUIET_MINUTES, DEFAULT_QUIET_MINUTES),
    maxWaitMinutes: minutes(env.WA_CONNECT_MAX_WAIT_MINUTES, DEFAULT_MAX_WAIT_MINUTES),
  };
}

/** Everything needed to build it. A token key shorter than 32 characters is refused (it protects every rep's token). */
export function waConnectKeysReady(c: WaConnectConfig): boolean {
  return !!c.appId && !!c.configId && !!c.appSecret && !!c.verifyToken && c.tokenKey.length >= 32;
}

/** Fails closed: an empty list is nobody. */
export function waConnectAllowed(c: WaConnectConfig, email: string | null): boolean {
  if (!c.enabled) return false;
  if (c.allowedEmails === '*') return true;
  return !!email && c.allowedEmails.includes(email.trim().toLowerCase());
}
