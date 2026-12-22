import { expect, type Locator, type Page } from "@playwright/test";
import { shortAddress } from "../src/lib/format";
import { MOCK_WALLET_ADDRESS } from "./fixtures/mockWallet";

/** NetworkWarning banner — excludes Next.js route announcer (`role=alert`). */
export function networkWarning(page: Page): Locator {
  return page.getByRole("alert").filter({ hasText: /switch from/i });
}

export async function gotoVault(page: Page) {
  await page.goto("/app");
  await expect(page.getByRole("heading", { name: /the vault/i })).toBeVisible();
}

export async function connectWallet(page: Page) {
  const connect = page.getByRole("button", { name: /connect wallet|connect/i }).first();
  await expect(connect).toBeEnabled({ timeout: 15_000 });
  await connect.click();
  await expect(page.getByText(shortAddress(MOCK_WALLET_ADDRESS))).toBeVisible({ timeout: 10_000 });
}

export async function setAmount(page: Page, value: string) {
  await page.getByLabel(/amount of/i).fill(value);
}

export async function selectTab(page: Page, name: "deposit" | "withdraw") {
  await page.getByRole("tab", { name }).click();
}
