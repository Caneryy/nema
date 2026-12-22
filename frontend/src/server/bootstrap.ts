import { config } from "./config";
import { createSupabaseStore } from "./db";
import { createMemoryStore } from "./memory-store";
import { initConfig, isConfigReady } from "./runtime";
import { initStore, isStoreReady } from "./store";

/** Wires Vercel/Next.js config and storage. Safe to import from every server entry. */
export function bootstrapFrontend() {
  if (isConfigReady() && isStoreReady()) return;

  initConfig({
    deployment: config.deployment,
    KEEPER_SECRET: config.KEEPER_SECRET,
    FAUCET_ISSUER_SECRET: config.FAUCET_ISSUER_SECRET,
    FAUCET_AMOUNT: config.FAUCET_AMOUNT,
    RISK_WEBHOOK_URL: config.RISK_WEBHOOK_URL,
    KEEPER_ENABLED: config.KEEPER_ENABLED,
    KEEPER_ALERT_WEBHOOK_URL: config.KEEPER_ALERT_WEBHOOK_URL,
    KEEPER_ALERT_FAIL_THRESHOLD: config.KEEPER_ALERT_FAIL_THRESHOLD,
    KEEPER_TTL_ALERT_LEDGERS: config.KEEPER_TTL_ALERT_LEDGERS,
    KEEPER_ALERT_COOLDOWN_MS: config.KEEPER_ALERT_COOLDOWN_MS,
  });

  const hasSupabase = Boolean(config.supabaseUrl && config.SUPABASE_SERVICE_ROLE_KEY);
  if (process.env.VERCEL && !hasSupabase) {
    throw new Error("Supabase is not configured (SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY)");
  }
  initStore(hasSupabase ? createSupabaseStore() : createMemoryStore({ vault: config.deployment.contracts.vault }));
}

bootstrapFrontend();
