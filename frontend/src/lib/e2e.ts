/**
 * Browser E2E bridge. Enabled only when NEXT_PUBLIC_E2E_MOCKS=true (dev / CI).
 * Playwright injects `window.__NEMA_E2E__` before the app boots.
 */

export type E2EAccount = {
  exists: boolean;
  hasUsdt0Trustline: boolean;
  hasNusdt0Trustline: boolean;
  /** USDT0 balance in stroops, as a decimal string. */
  usdt0: string;
  /** nUSDT0 balance in stroops, as a decimal string. */
  nusdt0: string;
};

export type AccountStatusLike = {
  exists: boolean;
  hasUsdt0Trustline: boolean;
  hasNusdt0Trustline: boolean;
  usdt0: bigint;
  nusdt0: bigint;
};

export type E2EWallet = {
  network: string;
  networkPassphrase: string;
  rejectSignature?: boolean;
};

export type E2EDepositRecord = { assets: string; minShares: string };
export type E2EWithdrawRecord = { shares: string; minAssets: string };

export type E2EPending =
  | { kind: "deposit"; assets: string }
  | { kind: "withdraw"; shares: string };

export type NemaE2EBridge = {
  wallet: E2EWallet;
  account: E2EAccount;
  /** Share price in stroops (1e7 = 1.0). Used by mocked previews. */
  sharePrice: string;
  deposits: E2EDepositRecord[];
  withdrawals: E2EWithdrawRecord[];
  pending: E2EPending | null;
  friendbotCalls: number;
  classicSubmits: number;
  sorobanSubmits: number;
};

declare global {
  interface Window {
    __NEMA_E2E__?: NemaE2EBridge;
  }
}

export function e2eMocksEnabled(): boolean {
  return process.env.NEXT_PUBLIC_E2E_MOCKS === "true";
}

export function getE2EBridge(): NemaE2EBridge | null {
  if (typeof window === "undefined" || !e2eMocksEnabled()) return null;
  return window.__NEMA_E2E__ ?? null;
}

export function accountFromBridge(bridge: NemaE2EBridge): AccountStatusLike {
  return {
    exists: bridge.account.exists,
    hasUsdt0Trustline: bridge.account.hasUsdt0Trustline,
    hasNusdt0Trustline: bridge.account.hasNusdt0Trustline,
    usdt0: BigInt(bridge.account.usdt0),
    nusdt0: BigInt(bridge.account.nusdt0),
  };
}
