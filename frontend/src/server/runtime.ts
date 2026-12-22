import type { Deployment } from "../config/network.mts";

/** Fields both the Vercel app and the Node entry provide to shared server code. */
export interface ServerConfig {
  deployment: Deployment;
  KEEPER_SECRET?: string;
  FAUCET_ISSUER_SECRET?: string;
  FAUCET_AMOUNT: number;
  RISK_WEBHOOK_URL?: string;
  KEEPER_ENABLED: boolean;
  /** Webhook for keeper health alerts; falls back to RISK_WEBHOOK_URL. */
  KEEPER_ALERT_WEBHOOK_URL?: string;
  /** Consecutive step failures before a health alert fires. */
  KEEPER_ALERT_FAIL_THRESHOLD: number;
  /** Alert when any watched contract has this many ledgers of TTL left, or fewer. */
  KEEPER_TTL_ALERT_LEDGERS: number;
  /** Minimum ms between identical keeper health alerts. */
  KEEPER_ALERT_COOLDOWN_MS: number;
}

let current: ServerConfig | undefined;

/** Called once by each runtime before shared modules handle a request. */
export function initConfig(config: ServerConfig) {
  current = config;
}

export function getConfig(): ServerConfig {
  if (!current) throw new Error("Server runtime is not initialized");
  return current;
}

export function isConfigReady() {
  return current !== undefined;
}

/** Mainnet references from NEMA_BRIEF.md (verified on StellarExpert). */
export const mainnet = {
  usdt0: {
    code: "USDT0",
    issuer: "GATISXX6BZ6NC7IKQBY37CJD4SOZL3CYZJWXEDG6JVIY4WBS6KXJHN6Q",
    contract: "CBSJZEIO5C7KC2SF3MKSNXXJSW5G3VTNBX4ATMKUI3B2MR4JKM4R26YF",
  },
  xoxnoController: "CAUCMIN5KSXEVZ7NMXR3LZATGD5EFIEUI5XWTFLYRO2R5OTXI22WE5JX",
  aquariusUsdt0UsdcPool: "CCJHUCHZ2DC6MP7LMGQJYSENNTGIFWU4J4TCGFYYDLAC5LTD4YMF6HSQ",
} as const;

/** Testnet mock assets and mock lending: faucet and mock-oracle refresh. */
export function allowsMockControls(deployment: Pick<Deployment, "network" | "assets">): boolean {
  return deployment.network === "testnet" && deployment.assets.usdt0.mock === true;
}
