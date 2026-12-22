import "./test/env";
import "./test/install-mocks";
import assert from "node:assert/strict";
import { beforeEach, describe, it } from "node:test";
import { resetKv, resetMemoryDb, seed, VAULT } from "./test/memory-db";
import { resetRpc } from "./test/rpc";

const ACCOUNT = "GB2QPSBXVEV6IMNORJAWKE4YW4RXJLRMNNSLXF32MF3YDLRF6BTNPVGB";
const HOUR = 3_600_000;
const DAY = 86_400_000;

describe("routes validation", () => {
  beforeEach(() => {
    resetMemoryDb();
    resetKv();
    resetRpc();
  });

  it("falls back to the default limit when limit is invalid", async () => {
    const now = Date.now();
    seed(
      "vault_events",
      Array.from({ length: 25 }, (_, i) => ({
        id: String(i).padStart(2, "0"),
        vault: VAULT,
        kind: "deposit",
        account: ACCOUNT,
        data: { assets: "1", shares: "1" },
        tx_hash: `tx-${i}`,
        at: new Date(now - i * 1000).toISOString(),
      })),
    );
    const { app } = await import("./routes");
    const bad = await app.request("/api/vault/activity?limit=0");
    const ok = await app.request("/api/vault/activity?limit=5");
    assert.equal(bad.status, 200);
    assert.equal(((await bad.json()) as unknown[]).length, 20);
    assert.equal(((await ok.json()) as unknown[]).length, 5);
  });

  it("rejects a bad Stellar address", async () => {
    const { app } = await import("./routes");
    const res = await app.request("/api/positions/not-a-stellar-address");
    assert.equal(res.status, 400);
    assert.deepEqual(await res.json(), { error: "invalid_address" });
  });

  it("falls back to 7d when the history range is unknown", async () => {
    const now = Date.now();
    seed("snapshots", [
      { vault: VAULT, t: now - 8 * DAY, share_price: "1", total_assets: "1", total_shares: "1" },
      { vault: VAULT, t: now - 2 * DAY, share_price: "2", total_assets: "1", total_shares: "1" },
      { vault: VAULT, t: now - HOUR, share_price: "3", total_assets: "1", total_shares: "1" },
    ]);
    const { app } = await import("./routes");
    const unknown = await app.request("/api/vault/history?range=year");
    const week = await app.request("/api/vault/history?range=7d");
    const day = await app.request("/api/vault/history?range=24h");
    const all = await app.request("/api/vault/history?range=all");
    assert.equal(unknown.status, 200);
    assert.deepEqual(
      ((await unknown.json()) as Array<{ sharePrice: string }>).map((row) => row.sharePrice),
      ["2", "3"],
    );
    assert.deepEqual(
      ((await week.json()) as Array<{ sharePrice: string }>).map((row) => row.sharePrice),
      ["2", "3"],
    );
    assert.deepEqual(
      ((await day.json()) as Array<{ sharePrice: string }>).map((row) => row.sharePrice),
      ["3"],
    );
    assert.deepEqual(
      ((await all.json()) as Array<{ sharePrice: string }>).map((row) => row.sharePrice),
      ["1", "2", "3"],
    );
  });
});
