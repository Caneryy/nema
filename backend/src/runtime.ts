import { resolve } from "node:path";
import { createMemoryStore } from "../../frontend/src/server/memory-store.ts";
import { initConfig, isConfigReady } from "../../frontend/src/server/runtime.ts";
import { initStore, isStoreReady } from "../../frontend/src/server/store.ts";
import { config } from "./config.ts";

/** Wires the Node process to the shared server modules and the in-memory store. */
export function initNodeRuntime() {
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
  initStore(
    createMemoryStore({
      vault: config.deployment.contracts.vault,
      dataDir: resolve(process.cwd(), config.DATA_DIR),
    }),
  );
}
