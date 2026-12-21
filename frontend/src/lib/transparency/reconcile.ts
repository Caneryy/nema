import { type DailyAggregate, type Totals } from "./aggregate";

/** Shares the first deposit locks forever (the contract's LOCKED_SHARES). */
export const LOCKED_SHARES = 1_000n;

/** What the vault contract reports right now. */
export interface ChainState {
  totalAssets: string;
  totalShares: string;
  /** Fee shares accrued on-chain and not yet claimed. */
  unclaimedFeeShares: string;
}

export type CheckStatus = "ok" | "drift";

export interface Check {
  name: "tvl" | "total_shares" | "share_ledger";
  /** What the indexed data says. */
  indexed: string;
  /** What the chain says. */
  chain: string;
  /** chain minus indexed (stroops). */
  drift: string;
  /** |drift| relative to the chain value, in bps (null when the chain value is 0). */
  driftBps: number | null;
  status: CheckStatus;
}

export interface Reconciliation {
  /** "stale": the latest snapshot is too old to compare; "no_data": nothing to compare. */
  status: "ok" | "drift" | "stale" | "no_data";
  /** UTC day and timestamp of the snapshot that was compared. */
  date: string | null;
  snapshotAt: number | null;
  snapshotAgeMs: number | null;
  toleranceBps: number;
  checks: Check[];
}

export interface ReconcileOptions {
  /** Allowed relative drift, in bps. Default 10 (0.1%). */
  toleranceBps?: number;
  /** A snapshot older than this is reported as stale, not as drift. Default 1 hour. */
  maxSnapshotAgeMs?: number;
  now?: number;
}

const abs = (n: bigint) => (n < 0n ? -n : n);

function check(name: Check["name"], indexed: bigint, chain: bigint, toleranceBps: number): Check {
  const drift = chain - indexed;
  const bps = chain === 0n ? (drift === 0n ? 0 : null) : Number((abs(drift) * 10_000_000n) / abs(chain)) / 1000;
  const within = bps !== null && bps <= toleranceBps;
  return {
    name,
    indexed: indexed.toString(),
    chain: chain.toString(),
    drift: drift.toString(),
    driftBps: bps,
    status: within ? "ok" : "drift",
  };
}

/**
 * Compares the latest daily aggregate (its snapshot) with a live vault read.
 *
 * - `tvl`: snapshot total assets vs `total_assets()`.
 * - `total_shares`: snapshot total shares vs `total_shares()`.
 * - `share_ledger`: shares the events explain (net deposited/withdrawn, the
 *   locked 1,000, fee shares accrued) vs `total_shares()`. A gap here means
 *   events are missing from the index or shares were minted outside them.
 *
 * Differences also arise legitimately from yield and from deposits made after
 * the snapshot, which is why a tolerance and a freshness limit exist.
 */
export function reconcile(
  days: readonly DailyAggregate[],
  totals: Totals,
  chain: ChainState,
  options: ReconcileOptions = {},
): Reconciliation {
  const toleranceBps = options.toleranceBps ?? 10;
  const maxAge = options.maxSnapshotAgeMs ?? 3_600_000;
  const now = options.now ?? Date.now();
  const latest = [...days].reverse().find((d) => d.tvlSource === "snapshot" && d.tvl !== null && d.totalShares !== null);
  if (!latest) {
    return { status: "no_data", date: null, snapshotAt: null, snapshotAgeMs: null, toleranceBps, checks: [] };
  }

  const chainShares = BigInt(chain.totalShares);
  const explained =
    BigInt(totals.netShares) +
    (totals.hasDeposits ? LOCKED_SHARES : 0n) +
    BigInt(chain.unclaimedFeeShares) +
    BigInt(totals.feeSharesClaimed);
  const checks = [
    check("tvl", BigInt(latest.tvl!), BigInt(chain.totalAssets), toleranceBps),
    check("total_shares", BigInt(latest.totalShares!), chainShares, toleranceBps),
    check("share_ledger", explained, chainShares, toleranceBps),
  ];
  const snapshotAgeMs = now - latest.snapshotAt!;
  const status = snapshotAgeMs > maxAge ? "stale" : checks.some((c) => c.status === "drift") ? "drift" : "ok";
  return { status, date: latest.date, snapshotAt: latest.snapshotAt, snapshotAgeMs, toleranceBps, checks };
}
