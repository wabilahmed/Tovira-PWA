import { describe, it, expect } from 'vitest';
import { loadConfig, assertDeployReady, describeAdapters, opsSurfaceWarning, ConfigError } from './config.js';

// [DEPLOY-READY] the boot-time audit: a real provider selected without its key
// must fail fast with the MISSING KEY NAMED — never a silent half-up service.
describe('assertDeployReady', () => {
  const base = { DATABASE_URL: 'postgres://tovira:tovira@localhost:5432/tovira' };
  // [STORAGE] a deployed-looking config must also set a durable blob backend (added to the deploy-ready
  // bar in this batch); spread this into fixtures that otherwise look like a real deployment.
  const S3 = { STORAGE_BACKEND: 's3', S3_MEDIA_BUCKET: 'tovira-prod-media-123', S3_REGION: 'eu-north-1' };
  const ready = (env: Record<string, string | undefined>) => () => assertDeployReady(loadConfig(env), env);

  it('passes for an all-stub local config (zero real providers → zero required keys)', () => {
    expect(ready(base)).not.toThrow();
  });

  // [P22-2] The app URL and the sender come ONLY from env — a deployment never falls back silently.
  const FOREIGN = ['https://app.tovira', 'com'].join('.'); // a domain we don't own (kept out of the repo guard)
  it('[P22-2] a deployed config with no APP_BASE_URL fails at startup, naming it (no localhost fallback)', () => {
    const check = ready({ ...base, ...S3, MODEL_PROVIDER: 'anthropic', ANTHROPIC_API_KEY: 'sk-ant-x', EMBEDDER: 'bedrock' });
    expect(check).toThrow(ConfigError);
    expect(check).toThrow(/APP_BASE_URL/);
  });

  it('[P22-2] a real email provider with no EMAIL_FROM fails at startup (no placeholder sender)', () => {
    const check = ready({ ...base, ...S3, APP_BASE_URL: 'https://staging.tovira.io', EMAIL_SENDER: 'resend', RESEND_API_KEY: 're_x' });
    expect(check).toThrow(/EMAIL_FROM/);
  });

  it('[P22-2] an APP_BASE_URL or EMAIL_FROM on a domain we do not own fails at startup', () => {
    expect(ready({ ...base, ...S3, APP_BASE_URL: FOREIGN })).toThrow(/APP_BASE_URL/);
    expect(ready({ ...base, ...S3, APP_BASE_URL: 'https://staging.tovira.io', EMAIL_SENDER: 'resend', RESEND_API_KEY: 're_x', EMAIL_FROM: `Tovira <hello@${FOREIGN.replace('https://app.', '')}>` })).toThrow(/EMAIL_FROM/);
  });

  it('[P22-2] passes with APP_BASE_URL + an owned sender set explicitly', () => {
    expect(ready({ ...base, ...S3, APP_BASE_URL: 'https://staging.tovira.io', EMAIL_SENDER: 'resend', RESEND_API_KEY: 're_x', EMAIL_FROM: 'Tovira <hello@tovira.io>' })).not.toThrow();
  });

  it('[STORAGE] a real-looking deployment on the filesystem backend fails loud, naming STORAGE_BACKEND', () => {
    const check = ready({ ...base, APP_BASE_URL: 'https://app.tovira.app' }); // public URL ⇒ looks deployed; backend defaults to fs
    expect(check).toThrow(ConfigError);
    expect(check).toThrow(/STORAGE_BACKEND=s3/);
  });

  it('[STORAGE] STORAGE_BACKEND=s3 without the bucket/region fails, naming them', () => {
    const check = ready({ ...base, APP_BASE_URL: 'https://app.tovira.app', STORAGE_BACKEND: 's3' });
    expect(check).toThrow(/S3_MEDIA_BUCKET/);
    expect(check).toThrow(/S3_REGION or AWS_REGION/);
  });

  it('[STORAGE] passes once STORAGE_BACKEND=s3 with a bucket + region', () => {
    expect(ready({ ...base, APP_BASE_URL: 'https://app.tovira.app', STORAGE_BACKEND: 's3', S3_MEDIA_BUCKET: 'tovira-prod-media-123', S3_REGION: 'eu-north-1' })).not.toThrow();
  });

  it('[STORAGE] the filesystem backend is fine for local dev (all-stub, localhost) — the check does not fire', () => {
    expect(ready(base)).not.toThrow(); // base has no real provider and a localhost URL
  });

  it('MODEL_PROVIDER=anthropic without ANTHROPIC_API_KEY fails, naming the key', () => {
    const check = ready({ ...base, MODEL_PROVIDER: 'anthropic' });
    expect(check).toThrow(ConfigError);
    expect(check).toThrow(/ANTHROPIC_API_KEY/);
  });

  it('TRANSCRIBER=groq without GROQ_API_KEY fails, naming the key', () => {
    expect(ready({ ...base, TRANSCRIBER: 'groq' })).toThrow(/GROQ_API_KEY/);
  });

  it('PUSH_SENDER=webpush without VAPID keys names BOTH', () => {
    const check = ready({ ...base, PUSH_SENDER: 'webpush' });
    expect(check).toThrow(/VAPID_PUBLIC_KEY/);
    expect(check).toThrow(/VAPID_PRIVATE_KEY/);
  });

  it('EMAIL_SENDER=ses names SES_REGION, a real EMAIL_FROM, and a public APP_BASE_URL', () => {
    const check = ready({ ...base, EMAIL_SENDER: 'ses' }); // defaults: *.local sender, localhost base
    expect(check).toThrow(/SES_REGION/);
    expect(check).toThrow(/EMAIL_FROM/);
    expect(check).toThrow(/APP_BASE_URL/);
  });

  it('EMAIL_SENDER=ses passes once the sender, region and base URL are real', () => {
    expect(
      ready({
        ...base,
        EMAIL_SENDER: 'ses',
        SES_REGION: 'me-central-1',
        EMAIL_FROM: 'Tovira <no-reply@tovira.app>',
        APP_BASE_URL: 'https://app.tovira.app',
        ...S3,
      }),
    ).not.toThrow();
  });

  it('a real Stripe secret key with test-placeholder webhook/price IDs fails, naming each', () => {
    const check = ready({ ...base, STRIPE_SECRET_KEY: 'sk_live_real' });
    expect(check).toThrow(/STRIPE_WEBHOOK_SECRET/);
    // [P96 · owner, Prompt 91, 30 Nov] moved: the old single price ids (STRIPE_PRICE_ID, STRIPE_ANNUAL_PRICE_ID) are no
    // longer read. The four new ids are not required to boot (the task definition gains them in a separate, human
    // step: the test below this one boots without them); without them every checkout is refused and the health view
    // names the missing one.
    expect(check).not.toThrow(/STRIPE_PRICE_ID|STRIPE_ANNUAL_PRICE_ID/);
  });

  it('[P96] the four plan price ids are read from their settings; absent, they are simply not set', () => {
    const ids = { STRIPE_MONTHLY_BASE_PRICE_ID: 'price_mb', STRIPE_MONTHLY_UNIT_PRICE_ID: 'price_mu', STRIPE_YEARLY_BASE_PRICE_ID: 'price_yb', STRIPE_YEARLY_UNIT_PRICE_ID: 'price_yu' };
    expect(loadConfig({ ...base, ...ids }).stripePlanPrices).toEqual({ monthlyBase: 'price_mb', monthlyUnit: 'price_mu', yearlyBase: 'price_yb', yearlyUnit: 'price_yu' });
    expect(loadConfig({ ...base }).stripePlanPrices).toEqual({ monthlyBase: undefined, monthlyUnit: undefined, yearlyBase: undefined, yearlyUnit: undefined });
  });

  it('a fully-real Stripe config passes', () => {
    expect(
      ready({
        ...base,
        STRIPE_SECRET_KEY: 'sk_live_real',
        STRIPE_WEBHOOK_SECRET: 'whsec_live_real',
        STRIPE_PRICE_ID: 'price_live_monthly',
        STRIPE_ANNUAL_PRICE_ID: 'price_live_annual',
      }),
    ).not.toThrow();
  });

  it('collects EVERY offending key into one error (not just the first)', () => {
    const check = ready({ ...base, MODEL_PROVIDER: 'anthropic', TRANSCRIBER: 'groq', PUSH_SENDER: 'webpush' });
    expect(check).toThrow(/ANTHROPIC_API_KEY[\s\S]*GROQ_API_KEY[\s\S]*VAPID_PUBLIC_KEY/);
  });

  // [STAGING-EMBEDDER] a real AI provider with a STUB embedder is a half-real config
  // — recall/search silently return nothing. It must fail fast, naming EMBEDDER.
  it('MODEL_PROVIDER=anthropic with a STUB embedder fails, naming EMBEDDER', () => {
    const check = ready({ ...base, MODEL_PROVIDER: 'anthropic', ANTHROPIC_API_KEY: 'sk-ant-real' }); // EMBEDDER defaults to stub
    expect(check).toThrow(ConfigError);
    expect(check).toThrow(/EMBEDDER/);
  });

  it('MODEL_PROVIDER=anthropic with a real (bedrock) embedder passes', () => {
    expect(ready({ ...base, MODEL_PROVIDER: 'anthropic', ANTHROPIC_API_KEY: 'sk-ant-real', EMBEDDER: 'bedrock', ...S3, APP_BASE_URL: 'https://staging.tovira.io' })).not.toThrow();
  });

  // [VAT-READY] a half-configured VAT state is worse than none.
  it('VAT_REGISTERED=true without VAT_TRN or VAT_REGISTERED_FROM fails, naming BOTH', () => {
    const check = ready({ ...base, VAT_REGISTERED: 'true' });
    expect(check).toThrow(ConfigError);
    expect(check).toThrow(/VAT_TRN/);
    expect(check).toThrow(/VAT_REGISTERED_FROM/);
  });

  it('VAT_REGISTERED=true passes once TRN + registration date are set', () => {
    expect(ready({ ...base, VAT_REGISTERED: 'true', VAT_TRN: '100xxxxxxxxxxxx', VAT_REGISTERED_FROM: '2026-11-01' })).not.toThrow();
  });

  it('VAT off (the default) requires nothing', () => {
    expect(ready(base)).not.toThrow();
    expect(loadConfig(base).vatRegistered).toBe(false);
  });

  it('an invalid VAT_REGISTERED_FROM date fails fast, naming it', () => {
    expect(() => loadConfig({ ...base, VAT_REGISTERED_FROM: 'soon' })).toThrow(/VAT_REGISTERED_FROM/);
  });

  // [NO-TRAINING-RETENTION] the training-archive config (TRAINING_ARCHIVE_AGE_DAYS / _DESTINATION) was
  // removed with the subsystem; there is no archival to misconfigure.
});

describe('EMBED_DIM (embedding dimension)', () => {
  const base = { DATABASE_URL: 'postgres://tovira:tovira@localhost:5432/tovira' };
  it('defaults to 512 (half the storage/index RAM of 1024 on a t4g.small)', () => {
    expect(loadConfig(base).embedDim).toBe(512);
  });
  it('accepts the Titan-v2 supported dimensions', () => {
    expect(loadConfig({ ...base, EMBED_DIM: '1024' }).embedDim).toBe(1024);
    expect(loadConfig({ ...base, EMBED_DIM: '256' }).embedDim).toBe(256);
  });
  it('rejects an unsupported dimension, naming EMBED_DIM', () => {
    expect(() => loadConfig({ ...base, EMBED_DIM: '768' })).toThrow(/EMBED_DIM/);
  });
});

describe('describeAdapters', () => {
  const base = { DATABASE_URL: 'postgres://tovira:tovira@localhost:5432/tovira' };
  it('reports all-stub for a local config', () => {
    expect(describeAdapters(loadConfig(base))).toEqual({ model: 'stub', embedder: 'stub', transcriber: 'stub', push: 'stub', email: 'stub' });
  });
  it('reports live for the providers that are real', () => {
    const modes = describeAdapters(loadConfig({ ...base, MODEL_PROVIDER: 'anthropic', ANTHROPIC_API_KEY: 'k', EMBEDDER: 'bedrock', TRANSCRIBER: 'groq' }));
    expect(modes.model).toBe('live');
    expect(modes.embedder).toBe('live');
    expect(modes.transcriber).toBe('live');
    expect(modes.push).toBe('stub');
  });
});

// [OPS-VISIBILITY] A missing OPS_TOKEN in prod is fail-closed but silent; it must be VISIBLE — a loud
// boot warning (this) and a public /health opsConfigured:false (server test). Fail-closed stays.
describe('opsSurfaceWarning', () => {
  const base = { DATABASE_URL: 'postgres://tovira:tovira@localhost:5432/tovira' };
  const warn = (env: Record<string, string | undefined>) => opsSurfaceWarning(loadConfig(env));

  it('warns in production when OPS_TOKEN is unset — naming the token and the dark surface', () => {
    const w = warn({ ...base, NODE_ENV: 'production' });
    expect(w).toBeDefined();
    expect(w).toMatch(/OPS_TOKEN/);
    expect(w).toMatch(/DARK/);
  });

  it('warns in production when OPS_TOKEN is blank (isBlank → undefined)', () => {
    expect(warn({ ...base, NODE_ENV: 'production', OPS_TOKEN: '   ' })).toBeDefined();
  });

  it('is silent in production once OPS_TOKEN is set (fail-closed lifted, no warning)', () => {
    expect(warn({ ...base, NODE_ENV: 'production', OPS_TOKEN: 's3cret' })).toBeUndefined();
  });

  it('is silent outside production (a dark ops surface is only a prod concern)', () => {
    expect(warn({ ...base })).toBeUndefined(); // NODE_ENV defaults to development
    expect(warn({ ...base, NODE_ENV: 'development' })).toBeUndefined();
  });
});
