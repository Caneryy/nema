import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { aggregateDaily, type EventInput } from "./aggregate";
import { reconcile } from "./reconcile";

const U = 10_000_000;
const NOW = Date.parse("2026-03-02T12:30:00Z");

// A vault with one depositor: 1000 locked + 99_000 net shares + 50 fee shares claimed + 20 unclaimed.
const snapshots = [
  { t: Date.parse("2026-03-02T12:00:00Z"), totalAssets: String(100_070 * U), totalShares: String(100_070 * U), sharePrice: String(U) },
];
const events: EventInput[] = [
  { id: "1", kind: "deposit", account: "A", data: { assets: String(99_000 * U), shares: String(99_000 * U) }, at: "2026-03-01T00:00:00Z" },
  { id: "2", kind: "fees_claimed", account: "F", data: { shares: String(50 * U) }, at: "2026-03-02T00:00:00Z" },
];
// LOCKED is 1,000 stroops, not whole shares: model it exactly.
const exact = {
  snapshots: [{ ...snapshots[0]!, totalShares: String(99_000 * U + 1_000 + 50 * U + 20 * U) }],
  events,
};
const chain = { totalAssets: String(100_070 * U), totalShares: String(99_000 * U + 1_000 + 50 * U + 20 * U), unclaimedFeeShares: String(20 * U) };

describe("reconcile", () => {
  const { days, totals } = aggregateDaily(exact.snapshots, exact.events);

  it("reports ok when the snapshot, the events and the chain agree", () => {
    const r = reconcile(days, totals, chain, { now: NOW });
    assert.equal(r.status, "ok");
    assert.equal(r.date, "2026-03-02");
    assert.deepEqual(r.checks.map((c) => [c.name, c.drift, c.status]), [
      ["tvl", "0", "ok"],
      ["total_shares", "0", "ok"],
      ["share_ledger", "0", "ok"],
    ]);
  });

  it("flags TVL drift beyond the tolerance and reports its size", () => {
    const r = reconcile(days, totals, { ...chain, totalAssets: String(100_270 * U) }, { now: NOW });
    assert.equal(r.status, "drift");
    const tvl = r.checks.find((c) => c.name === "tvl")!;
    assert.equal(tvl.drift, String(200 * U));
    assert.equal(tvl.status, "drift");
    assert.ok(tvl.driftBps! > 19 && tvl.driftBps! < 21, String(tvl.driftBps)); // ~19.9 bps of 100_270
  });

  it("accepts drift inside the tolerance", () => {
    const r = reconcile(days, totals, { ...chain, totalAssets: String(100_270 * U) }, { now: NOW, toleranceBps: 25 });
    assert.equal(r.status, "ok");
  });

  it("flags events missing from the index through the share ledger", () => {
    const missing = aggregateDaily(exact.snapshots, [events[1]!]);
    const r = reconcile(missing.days, missing.totals, chain, { now: NOW });
    assert.equal(r.status, "drift");
    assert.equal(r.checks.find((c) => c.name === "share_ledger")!.status, "drift");
    assert.equal(r.checks.find((c) => c.name === "total_shares")!.status, "ok");
  });

  it("reports stale instead of comparing an old snapshot", () => {
    const r = reconcile(days, totals, { ...chain, totalAssets: "1" }, { now: NOW + 3 * 3_600_000 });
    assert.equal(r.status, "stale");
  });

  it("only uses days backed by a real snapshot", () => {
    const gap = aggregateDaily(exact.snapshots, events, { to: "2026-03-05" });
    const r = reconcile(gap.days, gap.totals, chain, { now: NOW });
    assert.equal(r.date, "2026-03-02");
  });

  it("reports no_data without snapshots", () => {
    const none = aggregateDaily([], events);
    assert.equal(reconcile(none.days, none.totals, chain, { now: NOW }).status, "no_data");
  });

  it("handles an empty vault", () => {
    const empty = aggregateDaily(
      [{ t: Date.parse("2026-03-02T12:00:00Z"), totalAssets: "0", totalShares: "0", sharePrice: String(U) }],
      [],
    );
    const r = reconcile(empty.days, empty.totals, { totalAssets: "0", totalShares: "0", unclaimedFeeShares: "0" }, { now: NOW });
    assert.equal(r.status, "ok");
  });
});
