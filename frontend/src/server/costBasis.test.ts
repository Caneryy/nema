import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  UNIT,
  computeCostBasis,
  eventsToCsv,
  valueSeries,
  type CostBasisEvent,
} from "./costBasis.ts";

/** 1 USDT0 / nUSDT0 in stroops. */
const one = (n: number | string) => BigInt(Math.round(Number(n) * Number(UNIT)));

describe("computeCostBasis", () => {
  it("matches a hand calculation with a partial withdrawal", () => {
    // Deposit 1_000 USDT0 → 1_000 nUSDT0 at price 1.0
    // Price rises to 1.1; withdraw 400 nUSDT0 → 440 USDT0
    // Remaining 600 shares, cost basis 600, value 660
    // Realized = 440 − 400 = 40; unrealized = 660 − 600 = 60; earned = 100
    const events: CostBasisEvent[] = [
      {
        kind: "deposit",
        assets: one(1000),
        shares: one(1000),
        at: "2026-01-01T00:00:00.000Z",
      },
      {
        kind: "withdraw",
        assets: one(440),
        shares: one(400),
        at: "2026-01-02T00:00:00.000Z",
      },
    ];
    const result = computeCostBasis(events, one(1.1));

    assert.equal(result.deposited, one(1000));
    assert.equal(result.withdrawn, one(440));
    assert.equal(result.sharesIn, one(1000));
    assert.equal(result.sharesOut, one(400));
    assert.equal(result.shares, one(600));
    assert.equal(result.costBasis, one(600));
    assert.equal(result.currentValue, one(660));
    assert.equal(result.realizedYield, one(40));
    assert.equal(result.unrealizedYield, one(60));
    assert.equal(result.earnedToDate, one(100));
  });

  it("keeps average cost across a second deposit after a partial withdraw", () => {
    // 100 @ 1.0 → withdraw 50 for 55 (realized 5) → deposit 50 @ 1.2
    // Remaining after withdraw: 50 shares, cost 50
    // After second deposit: 100 shares, cost 50+60=110
    // At price 1.3: value 130, unrealized 20, realized 5, earned 25
    const events: CostBasisEvent[] = [
      { kind: "deposit", assets: one(100), shares: one(100), at: "2026-01-01T00:00:00.000Z" },
      { kind: "withdraw", assets: one(55), shares: one(50), at: "2026-01-02T00:00:00.000Z" },
      { kind: "deposit", assets: one(60), shares: one(50), at: "2026-01-03T00:00:00.000Z" },
    ];
    const result = computeCostBasis(events, one(1.3));

    assert.equal(result.shares, one(100));
    assert.equal(result.costBasis, one(110));
    assert.equal(result.currentValue, one(130));
    assert.equal(result.realizedYield, one(5));
    assert.equal(result.unrealizedYield, one(20));
    assert.equal(result.earnedToDate, one(25));
  });

  it("realizes the full PnL when the position is closed", () => {
    const events: CostBasisEvent[] = [
      { kind: "deposit", assets: one(200), shares: one(200), at: "2026-01-01T00:00:00.000Z" },
      { kind: "withdraw", assets: one(220), shares: one(200), at: "2026-01-02T00:00:00.000Z" },
    ];
    const result = computeCostBasis(events, one(1.5));

    assert.equal(result.shares, 0n);
    assert.equal(result.costBasis, 0n);
    assert.equal(result.currentValue, 0n);
    assert.equal(result.realizedYield, one(20));
    assert.equal(result.unrealizedYield, 0n);
    assert.equal(result.earnedToDate, one(20));
  });

  it("returns zeros for an empty history", () => {
    const result = computeCostBasis([], one(1));
    assert.equal(result.shares, 0n);
    assert.equal(result.costBasis, 0n);
    assert.equal(result.earnedToDate, 0n);
  });
});

describe("valueSeries", () => {
  it("tracks position value across snapshots and a partial withdraw", () => {
    const events: CostBasisEvent[] = [
      { kind: "deposit", assets: one(1000), shares: one(1000), at: "2026-01-01T00:00:00.000Z" },
      { kind: "withdraw", assets: one(440), shares: one(400), at: "2026-01-02T00:00:00.000Z" },
    ];
    const snapshots = [
      { t: Date.parse("2026-01-01T00:00:00.000Z"), sharePrice: one(1) },
      { t: Date.parse("2026-01-01T12:00:00.000Z"), sharePrice: one(1.05) },
      { t: Date.parse("2026-01-02T00:00:00.000Z"), sharePrice: one(1.1) },
      { t: Date.parse("2026-01-02T12:00:00.000Z"), sharePrice: one(1.1) },
    ];
    const series = valueSeries(events, snapshots);

    const at = (iso: string) => series.find((p) => p.t === Date.parse(iso));
    assert.equal(at("2026-01-01T00:00:00.000Z")?.value, one(1000));
    assert.equal(at("2026-01-01T12:00:00.000Z")?.value, one(1050));
    assert.equal(at("2026-01-02T00:00:00.000Z")?.value, one(660));
    assert.equal(at("2026-01-02T12:00:00.000Z")?.shares, one(600));
  });
});

describe("eventsToCsv", () => {
  it("emits a header and one row per event", () => {
    const csv = eventsToCsv([
      {
        kind: "deposit",
        at: "2026-01-01T00:00:00.000Z",
        txHash: "abc",
        data: { assets: "1000000000", shares: "1000000000" },
      },
    ]);
    const lines = csv.split("\n");
    assert.equal(lines[0], "at,kind,assets_stroops,shares_stroops,tx_hash");
    assert.equal(lines[1], "2026-01-01T00:00:00.000Z,deposit,1000000000,1000000000,abc");
  });
});
