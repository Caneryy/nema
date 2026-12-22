import { Buffer } from "buffer";
import type { Page } from "@playwright/test";
import { Keypair, Networks } from "@stellar/stellar-sdk";
import type { E2EAccount, NemaE2EBridge } from "../../src/lib/e2e";

/** Must match `src/testing/mockWalletModule.ts` seed (byte 11). */
export const MOCK_WALLET_ADDRESS = Keypair.fromRawEd25519Seed(Buffer.alloc(32, 11)).publicKey();

const ONE = 10_000_000n;

export type BridgeOverrides = {
  wallet?: Partial<NemaE2EBridge["wallet"]>;
  account?: Partial<E2EAccount>;
  sharePrice?: string;
};

export function defaultBridge(overrides: BridgeOverrides = {}): NemaE2EBridge {
  return {
    wallet: {
      network: "TESTNET",
      networkPassphrase: Networks.TESTNET,
      rejectSignature: false,
      ...overrides.wallet,
    },
    account: {
      exists: false,
      hasUsdt0Trustline: false,
      hasNusdt0Trustline: false,
      usdt0: "0",
      nusdt0: "0",
      ...overrides.account,
    },
    sharePrice: overrides.sharePrice ?? ONE.toString(),
    deposits: [],
    withdrawals: [],
    pending: null,
    friendbotCalls: 0,
    classicSubmits: 0,
    sorobanSubmits: 0,
  };
}

/** Injects the E2E bridge before any page script runs. */
export async function installE2EBridge(page: Page, overrides: BridgeOverrides = {}) {
  const bridge = defaultBridge(overrides);
  await page.addInitScript((payload) => {
    window.__NEMA_E2E__ = payload as typeof window.__NEMA_E2E__;
  }, bridge);
  return bridge;
}

export async function readBridge(page: Page): Promise<NemaE2EBridge> {
  return page.evaluate(() => {
    if (!window.__NEMA_E2E__) throw new Error("E2E bridge missing");
    return window.__NEMA_E2E__;
  });
}

export async function patchBridge(page: Page, patch: BridgeOverrides) {
  await page.evaluate((p) => {
    const b = window.__NEMA_E2E__;
    if (!b) throw new Error("E2E bridge missing");
    if (p.wallet) Object.assign(b.wallet, p.wallet);
    if (p.account) Object.assign(b.account, p.account);
    if (p.sharePrice) b.sharePrice = p.sharePrice;
  }, patch);
}

/** A funded account ready to deposit (trustlines + 1,000 USDT0). */
export const readyAccount = (): Partial<E2EAccount> => ({
  exists: true,
  hasUsdt0Trustline: true,
  hasNusdt0Trustline: true,
  usdt0: (1000n * ONE).toString(),
  nusdt0: "0",
});

/** Account with a vault position (500 nUSDT0). */
export const positionedAccount = (): Partial<E2EAccount> => ({
  exists: true,
  hasUsdt0Trustline: true,
  hasNusdt0Trustline: true,
  usdt0: (500n * ONE).toString(),
  nusdt0: (500n * ONE).toString(),
});
