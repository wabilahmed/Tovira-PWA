/**
 * [P100 · owner, Prompt 94] What the API builds at boot for Connect WhatsApp (composition root: it picks the concrete
 * Graph adapter). Without its keys nothing is built and every Connect WhatsApp path is a 404. With them the webhook
 * answers Meta's verify check; whether anything is processed, and who sees it, is `enabled` and `allowed` per request.
 */
import { WaConnectGraphClient } from './adapters/whatsapp/connect-graph-client.js';
import type { WaConnectGraph } from './ports/wa-connect.js';
import { WaConnectService, type WaConnectDeps } from './services/wa-connect/connect-service.js';
import { waConnectAllowed, waConnectKeysReady, type WaConnectConfig } from './services/wa-connect/config.js';
import { TokenBox } from './services/wa-connect/token-box.js';

export type WaConnectParts = Omit<WaConnectDeps, 'graph' | 'box' | 'settings'> & { appBaseUrl: string; graph?: WaConnectGraph; fetchImpl?: typeof fetch };

export interface BuiltWaConnect {
  service: WaConnectService;
  appSecret: string;
  verifyToken: string;
  enabled: boolean;
  allowed: (email: string | null) => boolean;
  page: { appId: string; configId: string; graphVersion: string; appUrl: string };
}

export const WA_CONNECT_GRAPH_VERSION = 'v27.0';

export function buildWaConnect(cfg: WaConnectConfig, parts: WaConnectParts): BuiltWaConnect | undefined {
  if (!waConnectKeysReady(cfg)) return undefined;
  const { appBaseUrl, graph: given, fetchImpl, ...rest } = parts;
  const graph = given ?? new WaConnectGraphClient({
    appId: cfg.appId, appSecret: cfg.appSecret, verifyToken: cfg.verifyToken, graphVersion: WA_CONNECT_GRAPH_VERSION,
    callbackUrl: `${appBaseUrl}/api/webhooks/whatsapp-connect`, ...(fetchImpl ? { fetchImpl } : {}),
  });
  const service = new WaConnectService({
    ...rest, graph, box: new TokenBox(cfg.tokenKey),
    settings: { appBaseUrl, quietMs: cfg.quietMinutes * 60_000, maxWaitMs: cfg.maxWaitMinutes * 60_000 },
  });
  return {
    service, appSecret: cfg.appSecret, verifyToken: cfg.verifyToken, enabled: cfg.enabled, allowed: (email) => waConnectAllowed(cfg, email),
    page: { appId: cfg.appId, configId: cfg.configId, graphVersion: WA_CONNECT_GRAPH_VERSION, appUrl: `${appBaseUrl}/app` },
  };
}
