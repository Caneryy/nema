/** Daily transparency history: loads snapshots and events, aggregates, reconciles with the chain. */
import { aggregateDaily, dayOf, type Aggregation, type EventInput, type SnapshotInput } from "@/lib/transparency/aggregate";
import { reconcile, type Reconciliation } from "@/lib/transparency/reconcile";
import { cached } from "./cache";
import { db, must, VAULT } from "./db";
import { vaultState } from "./vault";

const DAY_MS = 86_400_000;
const PAGE = 1000;
export const MAX_RANGE_DAYS = 366;
export const DEFAULT_RANGE_DAYS = 90;

interface SnapshotRow {
  t: number;
  share_price: string;
  total_assets: string;
  total_shares: string;
}

const toSnapshot = (r: SnapshotRow): SnapshotInput => ({
  t: Number(r.t),
  sharePrice: r.share_price,
  totalAssets: r.total_assets,
  totalShares: r.total_shares,
});

/** PostgREST caps a response at 1,000 rows; page through `query`. */
async function pages<T>(query: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>) {
  const rows: T[] = [];
  for (let from = 0; ; from += PAGE) {
    const page = must(await query(from, from + PAGE - 1)) ?? [];
    rows.push(...page);
    if (page.length < PAGE) return rows;
  }
}

async function load(from: string, to: string): Promise<Aggregation> {
  const fromMs = Date.parse(`${from}T00:00:00Z`);
  const toMs = Date.parse(`${to}T00:00:00Z`) + DAY_MS;
  const columns = "t, share_price, total_assets, total_shares";

  const [inRange, before, events] = await Promise.all([
    pages<SnapshotRow>((a, b) =>
      db().from("snapshots").select(columns).eq("vault", VAULT).gte("t", fromMs).lt("t", toMs).order("t").range(a, b),
    ),
    // The newest sample before the range seeds days that have no snapshot of their own.
    db().from("snapshots").select(columns).eq("vault", VAULT).lt("t", fromMs).order("t", { ascending: false }).limit(1),
    // Depositor counts need every event since the start, not just the range.
    pages<{ id: string; kind: string; account: string | null; data: Record<string, string>; at: string }>((a, b) =>
      db()
        .from("vault_events")
        .select("id, kind, account, data, at")
        .eq("vault", VAULT)
        .in("kind", ["deposit", "withdraw", "harvest", "fees_claimed"])
        .order("at")
        .order("id")
        .range(a, b),
    ),
  ]);
  const snapshots = [...(must(before) as SnapshotRow[]), ...inRange].map(toSnapshot);
  return aggregateDaily(snapshots, events as EventInput[], { from, to });
}

const cache = new Map<string, ReturnType<typeof cached<Aggregation>>>();

/** Aggregates for `[from, to]` (UTC days). Cached for 10 minutes per range, at most 8 ranges. */
export function dailyHistory(from: string, to: string, opts?: { fresh?: boolean }) {
  const key = `${from}:${to}`;
  let entry = cache.get(key);
  if (!entry) {
    if (cache.size >= 8) cache.delete(cache.keys().next().value!);
    entry = cached(10 * 60_000, () => load(from, to));
    cache.set(key, entry);
  }
  return entry(opts);
}

export const utcToday = (now = Date.now()) => dayOf(now);
export const daysBefore = (day: string, days: number) => dayOf(Date.parse(`${day}T00:00:00Z`) - days * DAY_MS);

/** Latest aggregate vs the vault contract, read now. */
export async function reconciliation(): Promise<Reconciliation> {
  const to = utcToday();
  const [{ days, totals }, chain] = await Promise.all([
    dailyHistory(daysBefore(to, 6), to, { fresh: true }),
    vaultState({ fresh: true }),
  ]);
  return reconcile(days, totals, {
    totalAssets: chain.totalAssets.toString(),
    totalShares: chain.totalShares.toString(),
    unclaimedFeeShares: chain.unclaimedFeeShares.toString(),
  });
}
