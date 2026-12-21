/**
 * Vault states whose `preview_withdraw` total and per-strategy unwinds were
 * observed on the contract. They mirror the `withdrawal_sources_*` tests in
 * contracts/vault/src/test.rs (1,000 USDT0 deposited, two strategies at 45%,
 * 5% buffer: 100 idle, 450 + 450 deployed); keep the two in step.
 */
import type { PlanStrategy } from "./withdrawPlan";

const UNIT = 10_000_000n;

export interface Fixture {
  name: string;
  idle: bigint;
  strategies: PlanStrategy[];
  /** `preview_withdraw(shares)`, as the contract returned it. */
  previewWithdraw: bigint;
  /** What each strategy handed the vault during the real `withdraw`, in strategy order. */
  unwound: bigint[];
}

const healthy = (): PlanStrategy[] => [
  { address: "A", name: "Strategy A", balance: 450n * UNIT, impaired: false },
  { address: "B", name: "Strategy B", balance: 450n * UNIT, impaired: false },
];

export const fixtures: Fixture[] = [
  { name: "idle only", idle: 100n * UNIT, strategies: healthy(), previewWithdraw: 40n * UNIT, unwound: [0n, 0n] },
  {
    name: "partial unwind of the first strategy",
    idle: 100n * UNIT,
    strategies: healthy(),
    previewWithdraw: 300n * UNIT,
    unwound: [200n * UNIT, 0n],
  },
  {
    name: "multi-strategy unwind",
    idle: 100n * UNIT,
    strategies: healthy(),
    previewWithdraw: 700n * UNIT,
    unwound: [450n * UNIT, 150n * UNIT],
  },
  {
    name: "first strategy impaired",
    idle: 100n * UNIT,
    // The vault cannot read an impaired strategy; its 450 stays where it is.
    strategies: [{ ...healthy()[0]!, impaired: true }, healthy()[1]!],
    previewWithdraw: 165n * UNIT,
    unwound: [0n, 65n * UNIT],
  },
];
