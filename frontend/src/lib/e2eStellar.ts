/**
 * In-memory Stellar client used when NEXT_PUBLIC_E2E_MOCKS=true.
 * Builds real XDR envelopes for the mock wallet to sign, but never talks to
 * Horizon / Soroban / Friendbot.
 */
import { Account, BASE_FEE, Operation, TransactionBuilder } from "@stellar/stellar-sdk";
import { SLIPPAGE_BPS, config } from "./config";
import { accountFromBridge, getE2EBridge, type AccountStatusLike, type NemaE2EBridge } from "./e2e";
import { usdt0, nusdt0 } from "./stellarAssets";
import { planWithdraw, type WithdrawPlan } from "./withdrawPlan";

const { networkPassphrase } = config;
const ONE = 10_000_000n;

function bridge(): NemaE2EBridge {
  const b = getE2EBridge();
  if (!b) throw new Error("E2E bridge is not installed");
  return b;
}

const withSlippage = (amount: bigint) => (amount * (10_000n - SLIPPAGE_BPS)) / 10_000n;

function dummyTx(from: string, op: ReturnType<typeof Operation.manageData>): string {
  const account = new Account(from, "1");
  return new TransactionBuilder(account, { fee: BASE_FEE, networkPassphrase })
    .addOperation(op)
    .setTimeout(120)
    .build()
    .toXDR();
}

export async function e2eAccountStatus(_address: string): Promise<AccountStatusLike> {
  return accountFromBridge(bridge());
}

export async function e2eFundWithFriendbot(_address: string): Promise<void> {
  const b = bridge();
  b.friendbotCalls += 1;
  b.account.exists = true;
}

export async function e2eBuildTrustlines(address: string, status: AccountStatusLike): Promise<string> {
  const account = new Account(address, "1");
  const builder = new TransactionBuilder(account, { fee: BASE_FEE, networkPassphrase }).setTimeout(120);
  if (!status.hasUsdt0Trustline) builder.addOperation(Operation.changeTrust({ asset: usdt0 }));
  if (!status.hasNusdt0Trustline) builder.addOperation(Operation.changeTrust({ asset: nusdt0 }));
  return builder.build().toXDR();
}

export async function e2eSubmitClassic(_signedXdr: string): Promise<unknown> {
  const b = bridge();
  b.classicSubmits += 1;
  b.account.hasUsdt0Trustline = true;
  b.account.hasNusdt0Trustline = true;
  return { successful: true };
}

export async function e2ePreviewDeposit(assets: bigint): Promise<bigint> {
  const price = BigInt(bridge().sharePrice);
  return (assets * ONE) / price;
}

export async function e2ePreviewWithdraw(shares: bigint): Promise<bigint> {
  const price = BigInt(bridge().sharePrice);
  return (shares * price) / ONE;
}

export async function e2ePreviewWithdrawPlan(shares: bigint): Promise<WithdrawPlan> {
  const total = await e2ePreviewWithdraw(shares);
  return planWithdraw({ total, idle: total, strategies: [], slippageBps: SLIPPAGE_BPS });
}

export async function e2eBuildDeposit(from: string, assets: bigint): Promise<string> {
  const preview = await e2ePreviewDeposit(assets);
  const minShares = withSlippage(preview);
  const b = bridge();
  b.deposits.push({ assets: assets.toString(), minShares: minShares.toString() });
  b.pending = { kind: "deposit", assets: assets.toString() };
  return dummyTx(from, Operation.manageData({ name: "nema.deposit", value: assets.toString() }));
}

export async function e2eBuildWithdraw(from: string, shares: bigint): Promise<string> {
  const preview = await e2ePreviewWithdraw(shares);
  const minAssets = withSlippage(preview);
  const b = bridge();
  b.withdrawals.push({ shares: shares.toString(), minAssets: minAssets.toString() });
  b.pending = { kind: "withdraw", shares: shares.toString() };
  return dummyTx(from, Operation.manageData({ name: "nema.withdraw", value: shares.toString() }));
}

export async function e2eSubmitSoroban(_signedXdr: string): Promise<string> {
  const b = bridge();
  b.sorobanSubmits += 1;
  const pending = b.pending;
  b.pending = null;

  if (pending?.kind === "deposit") {
    const assets = BigInt(pending.assets);
    const minted = await e2ePreviewDeposit(assets);
    b.account.usdt0 = (BigInt(b.account.usdt0) - assets).toString();
    b.account.nusdt0 = (BigInt(b.account.nusdt0) + minted).toString();
  } else if (pending?.kind === "withdraw") {
    const shares = BigInt(pending.shares);
    const out = await e2ePreviewWithdraw(shares);
    b.account.nusdt0 = (BigInt(b.account.nusdt0) - shares).toString();
    b.account.usdt0 = (BigInt(b.account.usdt0) + out).toString();
  }

  return `e2e-tx-${b.sorobanSubmits}`;
}
