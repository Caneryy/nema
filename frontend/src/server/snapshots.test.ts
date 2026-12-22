import "./test/env";
import "./test/install-mocks";
import assert from "node:assert/strict";
import { beforeEach, describe, it } from "node:test";
import { resetKv, resetMemoryDb, rowsOf, seed, VAULT } from "./test/memory-db";
import { resetRpc, rpc } from "./test/rpc";

const HOUR = 3_600_000;
const DAY = 86_400_000;

function snap(t: number, sharePrice: string) {
  return { vault: VAULT, t, share_price: sharePrice, total_assets: "1", total_shares: "1" };
}

describe("snapshots", () => {
  beforeEach(() => {
    resetMemoryDb();
    resetKv();
    resetRpc();
  });

  it("returns history for the 24h, 7d and all ranges", async () => {
    const now = Date.now();
    seed("snapshots", [
      snap(now - 8 * DAY, "10000000"),
      snap(now - 2 * DAY, "10100000"),
      snap(now - HOUR, "10200000"),
    ]);
    const { history } = await import("./snapshots");

    const day = await history(now - DAY);
    const week = await history(now - 7 * DAY);
    const all = await history(0);

    assert.deepEqual(
      day.map((row) => row.sharePrice),
      ["10200000"],
    );
    assert.deepEqual(
      week.map((row) => row.sharePrice),
      ["10100000", "10200000"],
    );
    assert.deepEqual(
      all.map((row) => row.sharePrice),
      ["10000000", "10100000", "10200000"],
    );
  });

  it("returns null APY when there are too few samples", async () => {
    const { realizedApy } = await import("./snapshots");
    assert.equal(await realizedApy({ fresh: true }), null);

    const now = Date.now();
    seed("snapshots", [snap(now - 30 * 60_000, "10000000"), snap(now, "10100000")]);
    assert.equal(await realizedApy({ fresh: true }), null);
  });

  it("returns a negative APY when the share price falls", async () => {
    const now = Date.now();
    seed("snapshots", [snap(now - 2 * HOUR, "10000000"), snap(now, "9000000")]);
    const { realizedApy } = await import("./snapshots");
    const apy = await realizedApy({ fresh: true });
    assert.ok(apy != null && apy < 0);
  });

  it("records a snapshot from mocked contract reads", async () => {
    rpc.reads.share_price = 10_500_000n;
    rpc.reads.total_assets = 42n;
    rpc.reads.total_shares = 40n;
    const { recordSnapshot } = await import("./snapshots");
    await recordSnapshot();
    const rows = rowsOf("snapshots");
    assert.equal(rows.length, 1);
    assert.equal(rows[0]?.share_price, "10500000");
    assert.equal(rows[0]?.total_assets, "42");
    assert.equal(rows[0]?.vault, VAULT);
  });
});
