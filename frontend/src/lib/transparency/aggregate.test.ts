import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { aggregateDaily, type EventInput, type SnapshotInput } from "./aggregate";

const U = 10_000_000; // 1 USDT0 in stroops
const at = (iso: string) => Date.parse(iso);
const snap = (iso: string, assets: number, shares = assets, price = U): SnapshotInput => ({
  t: at(iso),
  totalAssets: String(assets * U),
  totalShares: String(shares * U),
  sharePrice: String(price),
});
let n = 0;
const dep = (iso: string, account: string, assets: number, shares = assets): EventInput => ({
  id: `e${++n}`,
  kind: "deposit",
  account,
  data: { assets: String(assets * U), shares: String(shares * U) },
  at: iso,
});
const wd = (iso: string, account: string, assets: number, shares = assets): EventInput => ({
  ...dep(iso, account, assets, shares),
  kind: "withdraw",
});
const harvest = (iso: string, feeShares: number): EventInput => ({
  id: `e${++n}`,
  kind: "harvest",
  account: null,
  data: { total_assets: "0", total_shares: "0", fee_shares: String(feeShares) },
  at: iso,
});
const claim = (iso: string, shares: number): EventInput => ({
  id: `e${++n}`,
  kind: "fees_claimed",
  account: "GFEE",
  data: { shares: String(shares) },
  at: iso,
});

describe("aggregateDaily", () => {
  it("returns nothing for no data", () => {
    const r = aggregateDaily([], []);
    assert.deepEqual(r.days, []);
    assert.equal(r.totals.events, 0);
  });

  it("sums deposits and withdrawals per UTC day and nets them", () => {
    const { days } = aggregateDaily(
      [snap("2026-03-01T23:59:59Z", 70)],
      [dep("2026-03-01T10:00:00Z", "A", 100), wd("2026-03-01T23:59:59Z", "A", 30)],
    );
    assert.equal(days.length, 1);
    const d = days[0]!;
    assert.equal(d.date, "2026-03-01");
    assert.equal(d.deposits, String(100 * U));
    assert.equal(d.withdrawals, String(30 * U));
    assert.equal(d.netFlow, String(70 * U));
    assert.equal(d.tvl, String(70 * U));
    assert.equal(d.depositCount, 1);
    assert.equal(d.withdrawCount, 1);
  });

  it("uses UTC day boundaries", () => {
    const { days } = aggregateDaily([], [dep("2026-03-01T23:59:59.999Z", "A", 1), dep("2026-03-02T00:00:00.000Z", "B", 2)]);
    assert.deepEqual(days.map((d) => [d.date, d.depositCount]), [["2026-03-01", 1], ["2026-03-02", 1]]);
    // An offset timestamp is placed by its UTC instant.
    const off = aggregateDaily([], [dep("2026-03-02T01:00:00+03:00", "A", 1)]);
    assert.equal(off.days[0]!.date, "2026-03-01");
  });

  it("emits empty days explicitly and carries the last snapshot over the gap", () => {
    const { days } = aggregateDaily(
      [snap("2026-03-01T12:00:00Z", 100), snap("2026-03-04T12:00:00Z", 120)],
      [dep("2026-03-01T11:00:00Z", "A", 100)],
    );
    assert.deepEqual(days.map((d) => d.date), ["2026-03-01", "2026-03-02", "2026-03-03", "2026-03-04"]);
    assert.deepEqual(days.map((d) => d.tvlSource), ["snapshot", "carried", "carried", "snapshot"]);
    const empty = days[1]!;
    assert.equal(empty.tvl, String(100 * U));
    assert.equal(empty.snapshotAt, at("2026-03-01T12:00:00Z"));
    assert.equal(empty.netFlow, "0");
    assert.equal(empty.depositCount, 0);
    assert.equal(empty.depositors, 1);
    assert.equal(days[3]!.tvl, String(120 * U));
  });

  it("marks days before the first snapshot as having no TVL", () => {
    const { days } = aggregateDaily([snap("2026-03-02T12:00:00Z", 5)], [dep("2026-03-01T12:00:00Z", "A", 5)]);
    assert.equal(days[0]!.tvlSource, "none");
    assert.equal(days[0]!.tvl, null);
    assert.equal(days[0]!.feesAccrued, null);
    assert.equal(days[1]!.tvlSource, "snapshot");
  });

  it("takes the last snapshot of the day regardless of input order", () => {
    const { days } = aggregateDaily([snap("2026-03-01T20:00:00Z", 30), snap("2026-03-01T08:00:00Z", 10)], []);
    assert.equal(days[0]!.tvl, String(30 * U));
  });

  it("counts depositors by net-positive share balance", () => {
    const { days, totals } = aggregateDaily(
      [],
      [
        dep("2026-03-01T01:00:00Z", "A", 10),
        dep("2026-03-01T02:00:00Z", "B", 10),
        wd("2026-03-02T01:00:00Z", "A", 10), // A exits fully
        dep("2026-03-03T01:00:00Z", "A", 5), // A returns
        wd("2026-03-03T02:00:00Z", "B", 4), // B partially exits, still counted
      ],
    );
    assert.deepEqual(days.map((d) => d.depositors), [2, 1, 2]);
    assert.equal(totals.depositors, 2);
  });

  it("does not count a wallet twice and clamps balances that went negative via transfers", () => {
    const { days } = aggregateDaily(
      [],
      [
        dep("2026-03-01T01:00:00Z", "A", 1),
        dep("2026-03-01T02:00:00Z", "A", 1),
        wd("2026-03-01T03:00:00Z", "C", 5), // C received shares by transfer
        dep("2026-03-02T01:00:00Z", "C", 2),
      ],
    );
    assert.equal(days[0]!.depositors, 1);
    assert.equal(days[1]!.depositors, 2);
  });

  it("handles several events in one day in time order, not input order", () => {
    const { days } = aggregateDaily(
      [],
      [wd("2026-03-01T12:00:00Z", "A", 10), dep("2026-03-01T09:00:00Z", "A", 10), dep("2026-03-01T10:00:00Z", "B", 3)],
    );
    const d = days[0]!;
    assert.equal(d.depositors, 1); // A deposited first, then fully withdrew; B remains
    assert.equal(d.deposits, String(13 * U));
    assert.equal(d.withdrawals, String(10 * U));
    assert.equal(d.depositCount, 2);
  });

  it("tracks fees accrued (harvest) and claimed, valued at the day's share price", () => {
    const price = 11_000_000; // 1.1 USDT0 per share
    const { days, totals } = aggregateDaily(
      [snap("2026-03-01T12:00:00Z", 100, 90, price), snap("2026-03-02T12:00:00Z", 110, 90, price)],
      [harvest("2026-03-01T06:00:00Z", 2 * U), harvest("2026-03-01T18:00:00Z", 1 * U), claim("2026-03-02T01:00:00Z", 3 * U)],
    );
    assert.equal(days[0]!.feesAccruedShares, String(3 * U));
    assert.equal(days[0]!.feesAccrued, String(3.3 * U));
    assert.equal(days[0]!.feesClaimedShares, "0");
    assert.equal(days[1]!.feesClaimedShares, String(3 * U));
    assert.equal(days[1]!.feesClaimed, String(3.3 * U));
    assert.equal(totals.feeSharesAccrued, String(3 * U));
    assert.equal(totals.feeSharesClaimed, String(3 * U));
  });

  it("honours from/to, emitting leading and trailing days with no data", () => {
    const events = [dep("2026-03-05T10:00:00Z", "A", 7)];
    const snaps = [snap("2026-03-05T12:00:00Z", 7)];
    const { days } = aggregateDaily(snaps, events, { from: "2026-03-03", to: "2026-03-07" });
    assert.deepEqual(days.map((d) => d.date), ["2026-03-03", "2026-03-04", "2026-03-05", "2026-03-06", "2026-03-07"]);
    assert.deepEqual(days.map((d) => d.tvlSource), ["none", "none", "snapshot", "carried", "carried"]);
    assert.deepEqual(days.map((d) => d.depositors), [0, 0, 1, 1, 1]);
  });

  it("keeps history before `from` in depositor counts and carried TVL", () => {
    const { days, totals } = aggregateDaily(
      [snap("2026-03-01T12:00:00Z", 9)],
      [dep("2026-03-01T10:00:00Z", "A", 9), dep("2026-03-09T10:00:00Z", "B", 1)],
      { from: "2026-03-05", to: "2026-03-06" },
    );
    assert.deepEqual(days.map((d) => d.depositors), [1, 1]);
    assert.equal(days[0]!.tvl, String(9 * U));
    assert.equal(days[0]!.tvlSource, "carried");
    // Events after `to` still count toward all-time totals.
    assert.equal(totals.depositors, 2);
    assert.equal(totals.events, 2);
  });

  it("is idempotent: re-running, duplicated rows and shuffled input give identical output", () => {
    const events = [
      dep("2026-03-01T10:00:00Z", "A", 100),
      wd("2026-03-03T10:00:00Z", "A", 40),
      harvest("2026-03-02T10:00:00Z", 5),
      claim("2026-03-03T11:00:00Z", 5),
    ];
    const snaps = [snap("2026-03-01T12:00:00Z", 100), snap("2026-03-03T12:00:00Z", 60)];
    const once = aggregateDaily(snaps, events);
    assert.deepEqual(aggregateDaily(snaps, events), once);
    assert.deepEqual(aggregateDaily([...snaps, ...snaps], [...events, ...events]), once);
    assert.deepEqual(aggregateDaily([...snaps].reverse(), [...events].reverse()), once);
  });

  it("skips malformed events and reports them", () => {
    const bad: EventInput[] = [
      { id: "x1", kind: "deposit", account: "A", data: { assets: "abc", shares: "1" }, at: "2026-03-01T00:00:00Z" },
      { id: "x2", kind: "deposit", account: "A", data: { assets: "1", shares: "1" }, at: "not a date" },
      { id: "x3", kind: "rebalance", account: null, data: {}, at: "2026-03-01T00:00:00Z" },
    ];
    const r = aggregateDaily([], [...bad, dep("2026-03-01T01:00:00Z", "A", 1)]);
    assert.equal(r.skipped, 2); // the unrelated rebalance is ignored, not skipped
    assert.equal(r.days[0]!.depositCount, 1);
  });

  it("rejects invalid or oversized ranges", () => {
    assert.throws(() => aggregateDaily([], [], { from: "2026-02-30", to: "2026-03-01" }), RangeError);
    assert.throws(() => aggregateDaily([], [], { from: "2026-03-02", to: "2026-03-01" }), RangeError);
    assert.throws(() => aggregateDaily([], [], { from: "2000-01-01", to: "2026-03-01" }), RangeError);
  });

  it("keeps i128-sized amounts exact", () => {
    const big = "170141183460469231731687303715884105727";
    const r = aggregateDaily([], [{ id: "b", kind: "deposit", account: "A", data: { assets: big, shares: "1" }, at: "2026-03-01T00:00:00Z" }]);
    assert.equal(r.days[0]!.deposits, big);
  });
});
