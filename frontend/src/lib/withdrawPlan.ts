/**
 * Where a withdrawal's USDT0 comes from. Pure and dependency-free so it can
 * be tested against the vault contract's own numbers.
 *
 * The vault's `withdraw` pays from its idle cash first. Only for the
 * remainder it walks the strategy list in storage order, skipping impaired
 * strategies, and asks each one for `min(shortfall, balance)` until the
 * shortfall is covered (`ensure_liquidity` in contracts/vault/src/lib.rs).
 * `preview_withdraw` returns only the total, so the split is derived here
 * with the same ordering rules. Impaired strategies are valued at zero by the
 * contract, which is already reflected in the total it returns.
 */

export interface PlanStrategy {
  address: string;
  name: string;
  /** What the strategy holds. Ignored while `impaired`: the vault counts it as zero. */
  balance: bigint;
  impaired: boolean;
}

export type WithdrawSource =
  | { kind: "idle"; amount: bigint }
  | { kind: "strategy"; address: string; name: string; amount: bigint };

export interface WithdrawPlan {
  /** What the vault pays out: `preview_withdraw` for the shares being returned. */
  total: bigint;
  /** The least the transaction accepts, after slippage. */
  minimum: bigint;
  /** Idle cash first, then each strategy that has to unwind, in contract order. */
  sources: WithdrawSource[];
  /** Part of `total` that no source can cover right now; 0 when the withdrawal is fully funded. */
  unfunded: bigint;
  /** Strategies the vault wrote down because they stopped answering. */
  impaired: { address: string; name: string }[];
}

/** `amount` less `slippageBps` basis points, rounded down: the on-chain `min_assets`. */
export const applySlippage = (amount: bigint, slippageBps: bigint) => (amount * (10_000n - slippageBps)) / 10_000n;

export function planWithdraw(input: {
  /** `preview_withdraw` for the shares being returned. */
  total: bigint;
  /** USDT0 the vault holds itself. */
  idle: bigint;
  /** The vault's strategies, in the order the contract lists them. */
  strategies: readonly PlanStrategy[];
  slippageBps: bigint;
}): WithdrawPlan {
  const { total, idle, strategies, slippageBps } = input;
  const fromIdle = total < idle ? total : idle;
  let shortfall = total - fromIdle;

  const sources: WithdrawSource[] = [{ kind: "idle", amount: fromIdle }];
  for (const s of strategies) {
    if (shortfall <= 0n) break;
    if (s.impaired) continue;
    const amount = shortfall < s.balance ? shortfall : s.balance;
    if (amount <= 0n) continue;
    sources.push({ kind: "strategy", address: s.address, name: s.name, amount });
    shortfall -= amount;
  }

  return {
    total,
    minimum: applySlippage(total, slippageBps),
    sources,
    unfunded: shortfall > 0n ? shortfall : 0n,
    impaired: strategies.filter((s) => s.impaired).map(({ address, name }) => ({ address, name })),
  };
}
