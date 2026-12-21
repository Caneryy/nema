import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { fixtures } from "./withdrawPlan.fixtures";
import { applySlippage, planWithdraw } from "./withdrawPlan";

const SLIPPAGE_BPS = 50n;
const UNIT = 10_000_000n;
const sum = (xs: bigint[]) => xs.reduce((a, b) => a + b, 0n);

describe("planWithdraw against contract preview_withdraw fixtures", () => {
  for (const f of fixtures) {
    it(`${f.name}: sources add up to preview_withdraw and match the observed unwinds`, () => {
      const plan = planWithdraw({ total: f.previewWithdraw, idle: f.idle, strategies: f.strategies, slippageBps: SLIPPAGE_BPS });

      assert.equal(plan.total, f.previewWithdraw);
      assert.equal(sum(plan.sources.map((s) => s.amount)), f.previewWithdraw);
      assert.equal(plan.unfunded, 0n);

      const unwound = f.strategies.map((s) => {
        const hit = plan.sources.find((p) => p.kind === "strategy" && p.address === s.address);
        return hit?.amount ?? 0n;
      });
      assert.deepEqual(unwound, f.unwound);
      assert.equal(plan.sources[0]?.kind, "idle");
      assert.equal(plan.sources[0]?.amount, f.previewWithdraw - sum(f.unwound));
    });
  }
});

describe("planWithdraw", () => {
  it("takes the minimum after slippage from the total, rounding down", () => {
    const plan = planWithdraw({ total: 1_000n * UNIT, idle: 1_000n * UNIT, strategies: [], slippageBps: SLIPPAGE_BPS });
    assert.equal(plan.minimum, 995n * UNIT);
    assert.equal(applySlippage(999n, 50n), 994n);
    assert.equal(applySlippage(0n, 50n), 0n);
  });

  it("lists impaired strategies and never draws from them", () => {
    const f = fixtures.find((x) => x.name === "first strategy impaired")!;
    const plan = planWithdraw({ total: f.previewWithdraw, idle: f.idle, strategies: f.strategies, slippageBps: SLIPPAGE_BPS });
    assert.deepEqual(plan.impaired, [{ address: "A", name: "Strategy A" }]);
    assert.ok(!plan.sources.some((s) => s.kind === "strategy" && s.address === "A"));
  });

  it("reports an unfunded remainder instead of inventing a source", () => {
    const plan = planWithdraw({
      total: 500n * UNIT,
      idle: 100n * UNIT,
      strategies: [{ address: "A", name: "A", balance: 200n * UNIT, impaired: false }],
      slippageBps: SLIPPAGE_BPS,
    });
    assert.equal(plan.unfunded, 200n * UNIT);
    assert.equal(sum(plan.sources.map((s) => s.amount)), 300n * UNIT);
  });

  it("skips empty strategies and caps idle at the total", () => {
    const plan = planWithdraw({
      total: 10n * UNIT,
      idle: 100n * UNIT,
      strategies: [{ address: "A", name: "A", balance: 5n * UNIT, impaired: false }],
      slippageBps: SLIPPAGE_BPS,
    });
    assert.deepEqual(plan.sources, [{ kind: "idle", amount: 10n * UNIT }]);
  });
});
