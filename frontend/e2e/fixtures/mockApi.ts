import type { Page, Route } from "@playwright/test";
import type { VaultState } from "../../src/lib/api";

const ONE = "10000000";

export function healthyVault(overrides: Partial<VaultState> = {}): VaultState {
  return {
    totalAssets: "10000000000",
    totalShares: "10000000000",
    sharePrice: ONE,
    idleAssets: "500000000",
    paused: false,
    guardStatus: "Healthy",
    feeBps: 1000,
    bufferBps: 500,
    strategies: [
      {
        address: "CBIEBF2O7MN25SDPTWX7YGDWBV43TEATYIQGDPVNMQRD66DNRN2UDKQC",
        name: "XOXNO",
        cap_bps: 10000,
        target_bps: 9500,
        balance: "9500000000",
        aprBps: 76,
        allocationBps: 9500,
      },
    ],
    netAprBps: 76,
    impaired: [],
    realizedApy: 0.0076,
    updatedAt: new Date().toISOString(),
    ...overrides,
  };
}

async function json(route: Route, body: unknown, status = 200) {
  await route.fulfill({
    status,
    contentType: "application/json",
    body: JSON.stringify(body),
  });
}

/**
 * Intercepts vault API calls so CI never needs Supabase, Horizon, or a faucet key.
 * Mutates `vault` in place when tests change paused / guard state.
 */
export async function mockVaultApi(page: Page, vault: VaultState = healthyVault()) {
  await page.route("**/api/vault**", async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname.endsWith("/history")) {
      const now = Date.now();
      return json(route, [
        { t: now - 86_400_000, sharePrice: ONE, totalAssets: vault.totalAssets },
        { t: now, sharePrice: vault.sharePrice, totalAssets: vault.totalAssets },
      ]);
    }
    if (url.pathname.endsWith("/activity")) {
      return json(route, []);
    }
    return json(route, vault);
  });

  await page.route("**/api/positions/**", async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname.endsWith("/summary")) {
      return json(route, {
        deposited: "0",
        withdrawn: "0",
        sharesIn: "0",
        sharesOut: "0",
        firstAt: null,
        events: [],
      });
    }
    if (url.pathname.includes("/history")) {
      return json(route, []);
    }
    return json(route, { shares: "0", assets: "0" });
  });

  await page.route("**/api/faucet", async (route) => {
    if (route.request().method() !== "POST") return route.fallback();
    await page.evaluate(() => {
      const b = window.__NEMA_E2E__;
      if (!b) return;
      b.account.usdt0 = (BigInt(b.account.usdt0) + 1000n * 10_000_000n).toString();
    });
    return json(route, { ok: true, amount: "10000000000" });
  });

  return vault;
}
