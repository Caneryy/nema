import "dotenv/config";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { Asset, StrKey } from "@stellar/stellar-sdk";
import { z } from "zod";
import { parseNetwork, verifyDeployment } from "../../frontend/src/config/network.mts";

const contractId = z.string().regex(/^C[A-Z2-7]{55}$/);
const accountId = z.string().regex(/^G[A-Z2-7]{55}$/);

const Deployment = z.object({
  network: z.string(),
  rpcUrl: z.url(),
  horizonUrl: z.url(),
  networkPassphrase: z.string(),
  deployedAt: z.string(),
  admin: accountId,
  assets: z.object({
    usdt0: z.object({ code: z.string(), issuer: accountId, contract: contractId, mock: z.boolean() }),
    nusdt0: z.object({ code: z.string(), issuer: accountId, contract: contractId }),
  }),
  contracts: z.object({
    vault: contractId,
    strategyXoxno: contractId,
    lending: contractId,
    oracle: contractId,
    strategyAquarius: contractId.optional(),
    aquariusPool: contractId.optional(),
  }),
  lending: z.object({ mock: z.boolean(), hubId: z.number(), spokeId: z.number(), aprBps: z.number() }),
  vault: z.object({ feeBps: z.number(), bufferBps: z.number(), targetBps: z.number(), aquariusTargetBps: z.number().optional() }),
});
export type Deployment = z.infer<typeof Deployment>;

const Env = z.object({
  PORT: z.coerce.number().default(8787),
  CORS_ORIGIN: z.string().default("http://localhost:3000"),
  NEMA_NETWORK: z.enum(["testnet", "mainnet"]).default("testnet"),
  DEPLOYMENT_FILE: z.string().optional(),
  KEEPER_SECRET: z.string().startsWith("S").optional(),
  FAUCET_ISSUER_SECRET: z.string().startsWith("S").optional(),
  KEEPER_ENABLED: z.stringbool().default(true),
  KEEPER_INTERVAL_SECONDS: z.coerce.number().min(30).default(300),
  SNAPSHOT_INTERVAL_SECONDS: z.coerce.number().min(30).default(300),
  FAUCET_AMOUNT: z.coerce.number().positive().max(100_000).default(1_000),
  RISK_WEBHOOK_URL: z.url().optional(),
  /** Optional Discord/Slack-compatible webhook for keeper health (failures / TTL). */
  KEEPER_ALERT_WEBHOOK_URL: z.url().optional(),
  /** Consecutive step failures before a health alert fires. */
  KEEPER_ALERT_FAIL_THRESHOLD: z.coerce.number().int().positive().default(3),
  /** Alert when any watched contract has this many ledgers of TTL left, or fewer. */
  KEEPER_TTL_ALERT_LEDGERS: z.coerce.number().int().positive().default(17_280),
  /** Minimum ms between identical keeper health alerts. */
  KEEPER_ALERT_COOLDOWN_MS: z.coerce.number().int().positive().default(6 * 60 * 60_000),
  DATA_DIR: z.string().default("data"),
});

const env = Env.parse(process.env);
const network = parseNetwork(env.NEMA_NETWORK);
const deploymentPath = resolve(process.cwd(), env.DEPLOYMENT_FILE ?? `../deployments/${network}.json`);
const deployment = verifyDeployment(Deployment.parse(JSON.parse(readFileSync(deploymentPath, "utf8"))), network, {
  isValidContract: StrKey.isValidContract,
  isValidAccount: StrKey.isValidEd25519PublicKey,
  assetContract: (code, issuer, passphrase) => new Asset(code, issuer).contractId(passphrase),
});

export const deploymentFile = deploymentPath;

export const config = {
  ...env,
  deployment,
};
