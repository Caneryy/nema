import { Asset, StrKey } from "@stellar/stellar-sdk";
import { z } from "zod";
import testnet from "./testnet.json";
import { parseNetwork, verifyDeployment } from "./network.mts";

const asset = z.object({ code: z.string(), issuer: z.string(), contract: z.string() });
const schema = z.object({
  network: z.enum(["mainnet", "testnet"]),
  networkPassphrase: z.string(),
  deployedAt: z.string(),
  rpcUrl: z.url(),
  horizonUrl: z.url(),
  admin: z.string(),
  assets: z.object({ usdt0: asset.extend({ mock: z.boolean() }), nusdt0: asset }),
  contracts: z.object({
    vault: z.string(),
    strategyXoxno: z.string(),
    lending: z.string(),
    oracle: z.string(),
    strategyAquarius: z.string().optional(),
    aquariusPool: z.string().optional(),
  }),
  lending: z.object({ mock: z.boolean(), hubId: z.number(), spokeId: z.number(), aprBps: z.number() }),
  vault: z.object({ feeBps: z.number(), bufferBps: z.number(), targetBps: z.number(), aquariusTargetBps: z.number().optional() }),
});

export function loadServerDeployment(env: NodeJS.ProcessEnv = process.env) {
  const network = parseNetwork(env.NEMA_NETWORK);
  const override = network === "mainnet" ? env.NEMA_MAINNET_DEPLOYMENT_JSON : env.NEMA_TESTNET_DEPLOYMENT_JSON;
  if (!override && network === "mainnet") throw new Error("Set NEMA_MAINNET_DEPLOYMENT_JSON to the mainnet deployment record.");
  return verifyDeployment(schema.parse(override ? JSON.parse(override) : testnet), network, {
    isValidContract: StrKey.isValidContract,
    isValidAccount: StrKey.isValidEd25519PublicKey,
    assetContract: (code, issuer, passphrase) => new Asset(code, issuer).contractId(passphrase),
  });
}
