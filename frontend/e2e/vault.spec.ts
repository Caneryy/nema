import { expect, test } from "@playwright/test";
import { Networks } from "@stellar/stellar-sdk";
import { SLIPPAGE_BPS } from "../src/lib/config";
import { connectWallet, gotoVault, networkWarning, selectTab, setAmount } from "./helpers";
import { healthyVault, mockVaultApi } from "./fixtures/mockApi";
import {
  installE2EBridge,
  patchBridge,
  positionedAccount,
  readBridge,
  readyAccount,
} from "./fixtures/mockWallet";

const ONE = 10_000_000n;

test.describe("vault browser e2e (mocked wallet + API)", () => {
  test("connects with the mocked Stellar Wallets Kit module", async ({ page }) => {
    await installE2EBridge(page);
    await mockVaultApi(page);
    await gotoVault(page);

    await expect(page.getByText(/connect a stellar wallet/i)).toBeVisible();
    await connectWallet(page);
    await expect(page.getByText(/testnet setup/i)).toBeVisible();
  });

  test("first-time trustline setup then deposit", async ({ page }) => {
    await installE2EBridge(page, {
      account: { exists: true, hasUsdt0Trustline: false, hasNusdt0Trustline: false, usdt0: "0", nusdt0: "0" },
    });
    await mockVaultApi(page);
    await gotoVault(page);
    await connectWallet(page);

    await expect(page.getByText(/enable usdt0 and nusdt0/i)).toBeVisible();
    await page.getByRole("button", { name: /^enable$/i }).click();
    await expect(page.getByText(/get 1,000 test usdt0/i)).toBeVisible({ timeout: 10_000 });

    const afterTrust = await readBridge(page);
    expect(afterTrust.account.hasUsdt0Trustline).toBe(true);
    expect(afterTrust.account.hasNusdt0Trustline).toBe(true);
    expect(afterTrust.classicSubmits).toBe(1);

    await page.getByRole("button", { name: /^get$/i }).click();
    await expect(page.getByLabel(/amount of usdt0/i)).toBeVisible({ timeout: 10_000 });

    await setAmount(page, "100");
    await page.getByRole("button", { name: /^deposit$/i }).click();
    await expect(page.getByText(/done\./i)).toBeVisible({ timeout: 15_000 });

    const afterDeposit = await readBridge(page);
    expect(afterDeposit.sorobanSubmits).toBe(1);
    expect(BigInt(afterDeposit.account.nusdt0)).toBeGreaterThan(0n);
    expect(afterDeposit.deposits).toHaveLength(1);
  });

  test("deposit applies the 0.5% slippage guard (minShares)", async ({ page }) => {
    await installE2EBridge(page, { account: readyAccount() });
    await mockVaultApi(page);
    await gotoVault(page);
    await connectWallet(page);

    const amount = 250n * ONE;
    await setAmount(page, "250");
    await page.getByRole("button", { name: /^deposit$/i }).click();
    await expect(page.getByText(/done\./i)).toBeVisible({ timeout: 15_000 });

    const bridge = await readBridge(page);
    expect(bridge.deposits).toHaveLength(1);
    const preview = amount; // share price 1.0
    const expectedMin = (preview * (10_000n - SLIPPAGE_BPS)) / 10_000n;
    expect(bridge.deposits[0]!.minShares).toBe(expectedMin.toString());
    expect(expectedMin).toBe((amount * 995n) / 1000n);
  });

  test("withdraw burns shares and returns USDT0", async ({ page }) => {
    await installE2EBridge(page, { account: positionedAccount() });
    await mockVaultApi(page);
    await gotoVault(page);
    await connectWallet(page);

    await selectTab(page, "withdraw");
    await setAmount(page, "100");
    await page.getByRole("button", { name: /^withdraw$/i }).click();
    await expect(page.getByText(/done\./i)).toBeVisible({ timeout: 15_000 });

    const bridge = await readBridge(page);
    expect(bridge.sorobanSubmits).toBe(1);
    expect(bridge.withdrawals).toHaveLength(1);
    expect(BigInt(bridge.account.nusdt0)).toBe(400n * ONE);
    expect(BigInt(bridge.account.usdt0)).toBe(600n * ONE);
  });

  test("faucet credits mock USDT0 via the onboarding step", async ({ page }) => {
    await installE2EBridge(page, {
      account: {
        exists: true,
        hasUsdt0Trustline: true,
        hasNusdt0Trustline: true,
        usdt0: "0",
        nusdt0: "0",
      },
    });
    await mockVaultApi(page);
    await gotoVault(page);
    await connectWallet(page);

    await page.getByRole("button", { name: /^get$/i }).click();
    await expect(page.getByLabel(/amount of usdt0/i)).toBeVisible({ timeout: 10_000 });

    const bridge = await readBridge(page);
    expect(BigInt(bridge.account.usdt0)).toBe(1000n * ONE);
  });

  test("shows NetworkWarning when the wallet is on the wrong network", async ({ page }) => {
    await installE2EBridge(page, {
      wallet: { network: "PUBLIC", networkPassphrase: Networks.PUBLIC },
      account: readyAccount(),
    });
    await mockVaultApi(page);
    await gotoVault(page);
    await connectWallet(page);

    const alert = networkWarning(page);
    await expect(alert).toBeVisible();
    await expect(alert).toContainText(/switch from mainnet to testnet/i);
    await expect(page.getByRole("button", { name: /switch wallet to testnet/i })).toBeDisabled();
  });

  test("paused vault blocks deposits but still allows withdraw", async ({ page }) => {
    await installE2EBridge(page, { account: positionedAccount() });
    const vault = healthyVault({ paused: true });
    await mockVaultApi(page, vault);
    await gotoVault(page);
    await connectWallet(page);

    await expect(page.getByText(/deposits paused/i)).toBeVisible();
    await setAmount(page, "10");
    await expect(page.getByRole("button", { name: /deposits are paused/i })).toBeDisabled();

    await selectTab(page, "withdraw");
    await setAmount(page, "10");
    const withdrawBtn = page.getByRole("button", { name: /^withdraw$/i });
    await expect(withdrawBtn).toBeEnabled();
    await withdrawBtn.click();
    await expect(page.getByText(/done\./i)).toBeVisible({ timeout: 15_000 });
  });

  test("tripped peg guard blocks deposits; withdraw still works", async ({ page }) => {
    await installE2EBridge(page, { account: positionedAccount() });
    await mockVaultApi(page, healthyVault({ guardStatus: "Depegged" }));
    await gotoVault(page);
    await connectWallet(page);

    await expect(page.getByText(/peg guard: depeg detected/i)).toBeVisible();
    await setAmount(page, "10");
    await expect(page.getByRole("button", { name: /peg guard tripped/i })).toBeDisabled();

    await selectTab(page, "withdraw");
    await setAmount(page, "10");
    await page.getByRole("button", { name: /^withdraw$/i }).click();
    await expect(page.getByText(/done\./i)).toBeVisible({ timeout: 15_000 });
  });

  test("flipping the wallet network mid-session shows then clears the warning", async ({ page }) => {
    await installE2EBridge(page, { account: readyAccount() });
    await mockVaultApi(page);
    await gotoVault(page);
    await connectWallet(page);

    await expect(networkWarning(page)).toHaveCount(0);

    await patchBridge(page, {
      wallet: { network: "PUBLIC", networkPassphrase: Networks.PUBLIC },
    });
    await expect(networkWarning(page)).toBeVisible({ timeout: 5_000 });

    await patchBridge(page, {
      wallet: { network: "TESTNET", networkPassphrase: Networks.TESTNET },
    });
    await page.getByRole("button", { name: /i switched/i }).click();
    await expect(networkWarning(page)).toHaveCount(0, { timeout: 5_000 });
  });
});
