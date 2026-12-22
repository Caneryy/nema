/**
 * Testnet-only faucet for mock USDT0. Sends a classic payment from the mock
 * issuer, so the recipient needs a USDT0 trustline first.
 */
import { Asset, BASE_FEE, Horizon, Keypair, Operation, StrKey, TransactionBuilder } from "@stellar/stellar-sdk";
import { allowsMockControls, getConfig } from "./runtime";
import { getStore } from "./store";

const COOLDOWN_MS = 60 * 60_000;
/** Concurrent drips share the issuer's sequence number; a loser simply retries. */
const SEND_ATTEMPTS = 4;

let horizon: Horizon.Server | undefined;
function horizonServer() {
  if (!horizon) horizon = new Horizon.Server(getConfig().deployment.horizonUrl);
  return horizon;
}

function usdt0Asset() {
  const { assets } = getConfig().deployment;
  return new Asset(assets.usdt0.code, assets.usdt0.issuer);
}

export class FaucetError extends Error {
  constructor(
    message: string,
    readonly code: "disabled" | "invalid_address" | "no_account" | "no_trustline" | "cooldown",
  ) {
    super(message);
  }
}

const isBadSeq = (err: unknown) =>
  JSON.stringify((err as { response?: { data?: unknown } })?.response?.data ?? "").includes("tx_bad_seq");

async function send(address: string) {
  const { FAUCET_ISSUER_SECRET, FAUCET_AMOUNT, deployment } = getConfig();
  const issuer = Keypair.fromSecret(FAUCET_ISSUER_SECRET!);
  const usdt0 = usdt0Asset();
  for (let attempt = 1; ; attempt++) {
    const source = await horizonServer().loadAccount(issuer.publicKey());
    const tx = new TransactionBuilder(source, { fee: BASE_FEE, networkPassphrase: deployment.networkPassphrase })
      .addOperation(Operation.payment({ destination: address, asset: usdt0, amount: String(FAUCET_AMOUNT) }))
      .setTimeout(60)
      .build();
    tx.sign(issuer);
    try {
      return await horizonServer().submitTransaction(tx);
    } catch (err) {
      if (!isBadSeq(err) || attempt >= SEND_ATTEMPTS) throw err;
      await new Promise((r) => setTimeout(r, 300 * attempt + Math.random() * 500));
    }
  }
}

export async function drip(address: string, ip: string) {
  const config = getConfig();
  if (!config.FAUCET_ISSUER_SECRET || !allowsMockControls(config.deployment)) {
    throw new FaucetError("Faucet is disabled", "disabled");
  }
  if (!StrKey.isValidEd25519PublicKey(address)) {
    throw new FaucetError("Not a Stellar account address", "invalid_address");
  }

  const recipient = await horizonServer().loadAccount(address).catch(() => {
    throw new FaucetError("Account not found on testnet. Fund it with Friendbot first.", "no_account");
  });
  const usdt0 = usdt0Asset();
  const hasTrustline = recipient.balances.some(
    (b) => "asset_code" in b && b.asset_code === usdt0.code && b.asset_issuer === usdt0.issuer,
  );
  if (!hasTrustline) {
    throw new FaucetError("Add the USDT0 trustline first", "no_trustline");
  }

  const now = new Date();
  const keys = [`addr:${address}`, `ip:${ip}`];
  const claimed: string[] = [];
  const faucet = getStore().faucet;
  for (const key of keys) {
    const wait = await faucet.claim(key, now, COOLDOWN_MS);
    if (wait) {
      await faucet.release(claimed);
      throw new FaucetError(wait, "cooldown");
    }
    claimed.push(key);
  }

  try {
    const res = await send(address);
    return { hash: res.hash, amount: config.FAUCET_AMOUNT };
  } catch (err) {
    await faucet.release(claimed);
    throw err;
  }
}
