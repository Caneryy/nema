/**
 * Daily vault aggregates from share-price snapshots and indexed vault events.
 *
 * Pure and deterministic: the same inputs always give the same output, so
 * re-aggregating (after a re-index, or with duplicated rows) is idempotent.
 *
 * Rules
 * - Days are UTC calendar days (`YYYY-MM-DD`).
 * - TVL, total shares and share price are the day's last snapshot. A day with
 *   no snapshot carries the previous value forward (`tvlSource: "carried"`);
 *   before the first snapshot there is nothing to carry (`"none"`, nulls).
 * - Days without events are emitted with zero flows, never skipped.
 * - Depositors are accounts whose running share balance (deposit shares minus
 *   withdraw shares, from events) is positive at the end of the day. nUSDT0 is
 *   a transferable asset, so shares moved between wallets are invisible here;
 *   a balance that would go negative that way is clamped at zero.
 * - Fees accrued are the `fee_shares` of `harvest` events; fees claimed are the
 *   shares of `fees_claimed` events. Fee shares minted implicitly inside a
 *   deposit or withdrawal emit no event of their own and are not included.
 *   Asset values use the day's share price (`null` without one).
 * - Events are de-duplicated by id; rows with an unreadable timestamp or amount
 *   are skipped and counted in `skipped`.
 */

export interface SnapshotInput {
  /** Unix ms. */
  t: number;
  totalAssets: string;
  totalShares: string;
  sharePrice: string;
}

export interface EventInput {
  id: string;
  kind: string;
  account?: string | null;
  data: Record<string, string>;
  /** ISO timestamp. */
  at: string;
}

export type TvlSource = "snapshot" | "carried" | "none";

export interface DailyAggregate {
  /** UTC day, `YYYY-MM-DD`. */
  date: string;
  /** Stroops (i128 as a decimal string); null before the first snapshot. */
  tvl: string | null;
  totalShares: string | null;
  sharePrice: string | null;
  /** Unix ms of the snapshot the figures come from. */
  snapshotAt: number | null;
  tvlSource: TvlSource;
  depositors: number;
  deposits: string;
  withdrawals: string;
  netFlow: string;
  depositCount: number;
  withdrawCount: number;
  feesAccruedShares: string;
  feesClaimedShares: string;
  feesAccrued: string | null;
  feesClaimed: string | null;
}

export interface Totals {
  /** Sum of deposit shares minus withdraw shares over every event seen. */
  netShares: string;
  feeSharesAccrued: string;
  feeSharesClaimed: string;
  /** Whether any deposit was seen (the first one locks 1,000 shares forever). */
  hasDeposits: boolean;
  depositors: number;
  events: number;
}

export interface Aggregation {
  days: DailyAggregate[];
  totals: Totals;
  /** Events dropped for an unreadable timestamp or amount. */
  skipped: number;
}

export interface AggregateOptions {
  /** First day to output (inclusive, `YYYY-MM-DD`). Defaults to the first day with data. */
  from?: string;
  /** Last day to output (inclusive). Defaults to the last day with data. */
  to?: string;
}

/** One whole share, in stroops (matches the contract's ONE_SHARE). */
export const ONE_SHARE = 10_000_000n;
export const MAX_DAYS = 3_660;
const DAY_MS = 86_400_000;

export const dayOf = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/** Parses `YYYY-MM-DD` to the UTC midnight in ms, or null when it is not a real date. */
export function parseDay(day: string): number | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return null;
  const ms = Date.parse(`${day}T00:00:00.000Z`);
  return Number.isNaN(ms) || dayOf(ms) !== day ? null : ms;
}

const toBig = (value: string | undefined): bigint | null => {
  if (value === undefined || !/^-?\d+$/.test(value)) return null;
  return BigInt(value);
};

interface ParsedEvent {
  id: string;
  ms: number;
  kind: "deposit" | "withdraw" | "harvest" | "fees_claimed";
  account: string | null;
  assets: bigint;
  shares: bigint;
}

function parseEvent(e: EventInput): ParsedEvent | "skip" | null {
  if (e.kind !== "deposit" && e.kind !== "withdraw" && e.kind !== "harvest" && e.kind !== "fees_claimed") return null;
  const ms = Date.parse(e.at);
  if (Number.isNaN(ms)) return "skip";
  let assets = 0n;
  let shares: bigint | null;
  if (e.kind === "harvest") {
    shares = toBig(e.data.fee_shares);
  } else {
    shares = toBig(e.data.shares);
    if (e.kind === "deposit" || e.kind === "withdraw") {
      const a = toBig(e.data.assets);
      if (a === null) return "skip";
      assets = a;
    }
  }
  if (shares === null) return "skip";
  return { id: e.id, ms, kind: e.kind, account: e.account ?? null, assets, shares };
}

const value = (shares: bigint, sharePrice: string | null) =>
  sharePrice === null ? null : ((shares * BigInt(sharePrice)) / ONE_SHARE).toString();

export function aggregateDaily(
  snapshots: readonly SnapshotInput[],
  events: readonly EventInput[],
  options: AggregateOptions = {},
): Aggregation {
  let skipped = 0;
  const seen = new Set<string>();
  const parsed: ParsedEvent[] = [];
  for (const e of events) {
    if (seen.has(e.id)) continue;
    seen.add(e.id);
    const p = parseEvent(e);
    if (p === null) continue;
    if (p === "skip") {
      skipped++;
      continue;
    }
    parsed.push(p);
  }
  parsed.sort((a, b) => a.ms - b.ms || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));

  // Last snapshot of each UTC day (a duplicate timestamp keeps one row).
  const lastSnapshot = new Map<string, SnapshotInput>();
  for (const s of [...snapshots].sort((a, b) => a.t - b.t)) {
    if (!Number.isFinite(s.t) || toBig(s.totalAssets) === null || toBig(s.totalShares) === null || toBig(s.sharePrice) === null) continue;
    lastSnapshot.set(dayOf(s.t), s);
  }

  const firstMs = Math.min(parsed[0]?.ms ?? Infinity, ...[...lastSnapshot.values()].map((s) => s.t));
  const lastMs = Math.max(parsed.at(-1)?.ms ?? -Infinity, ...[...lastSnapshot.values()].map((s) => s.t));
  const dataStart = Number.isFinite(firstMs) ? parseDay(dayOf(firstMs))! : null;
  const dataEnd = Number.isFinite(lastMs) ? parseDay(dayOf(lastMs))! : null;

  const fromMs = options.from !== undefined ? parseDay(options.from) : dataStart;
  const toMs = options.to !== undefined ? parseDay(options.to) : dataEnd;
  if (options.from !== undefined && fromMs === null) throw new RangeError(`invalid from date: ${options.from}`);
  if (options.to !== undefined && toMs === null) throw new RangeError(`invalid to date: ${options.to}`);

  const balances = new Map<string, bigint>();
  let depositors = 0;
  let netShares = 0n;
  let accrued = 0n;
  let claimed = 0n;
  let hasDeposits = false;
  let counted = 0;

  const totals = (): Totals => ({
    netShares: netShares.toString(),
    feeSharesAccrued: accrued.toString(),
    feeSharesClaimed: claimed.toString(),
    hasDeposits,
    depositors,
    events: counted,
  });

  if (dataStart === null && (fromMs === null || toMs === null)) return { days: [], totals: totals(), skipped };
  const start = Math.min(dataStart ?? fromMs!, fromMs ?? dataStart!);
  const end = toMs ?? dataEnd!;
  if (fromMs !== null && end < fromMs) throw new RangeError("from is after to");
  if ((end - start) / DAY_MS + 1 > MAX_DAYS) throw new RangeError(`range exceeds ${MAX_DAYS} days`);

  const days: DailyAggregate[] = [];
  let carry: SnapshotInput | null = null;
  let next = 0;

  for (let dayMs = start; dayMs <= end; dayMs += DAY_MS) {
    const date = dayOf(dayMs);
    const day = { deposits: 0n, withdrawals: 0n, depositCount: 0, withdrawCount: 0, accrued: 0n, claimed: 0n };
    for (; next < parsed.length && parsed[next]!.ms < dayMs + DAY_MS; next++) apply(parsed[next]!, day);

    const own = lastSnapshot.get(date);
    // Snapshots before the first output day still seed the carried value.
    carry = own ?? carry;
    const sharePrice = carry?.sharePrice ?? null;
    if (dayMs >= (fromMs ?? start)) {
      days.push({
        date,
        tvl: carry?.totalAssets ?? null,
        totalShares: carry?.totalShares ?? null,
        sharePrice,
        snapshotAt: carry?.t ?? null,
        tvlSource: own ? "snapshot" : carry ? "carried" : "none",
        depositors,
        deposits: day.deposits.toString(),
        withdrawals: day.withdrawals.toString(),
        netFlow: (day.deposits - day.withdrawals).toString(),
        depositCount: day.depositCount,
        withdrawCount: day.withdrawCount,
        feesAccruedShares: day.accrued.toString(),
        feesClaimedShares: day.claimed.toString(),
        feesAccrued: value(day.accrued, sharePrice),
        feesClaimed: value(day.claimed, sharePrice),
      });
    }
  }
  for (; next < parsed.length; next++) apply(parsed[next]!, null);
  return { days, totals: totals(), skipped };

  function apply(e: ParsedEvent, day: { deposits: bigint; withdrawals: bigint; depositCount: number; withdrawCount: number; accrued: bigint; claimed: bigint } | null) {
    counted++;
    if (e.kind === "harvest") {
      accrued += e.shares;
      if (day) day.accrued += e.shares;
      return;
    }
    if (e.kind === "fees_claimed") {
      claimed += e.shares;
      if (day) day.claimed += e.shares;
      return;
    }
    const sign = e.kind === "deposit" ? 1n : -1n;
    hasDeposits ||= e.kind === "deposit";
    netShares += sign * e.shares;
    if (day) {
      if (e.kind === "deposit") {
        day.deposits += e.assets;
        day.depositCount++;
      } else {
        day.withdrawals += e.assets;
        day.withdrawCount++;
      }
    }
    if (e.account) {
      const before = balances.get(e.account) ?? 0n;
      const after = before + sign * e.shares;
      const clamped = after < 0n ? 0n : after;
      balances.set(e.account, clamped);
      depositors += Number(clamped > 0n) - Number(before > 0n);
    }
  }
}
