/**
 * Average-cost position accounting from vault deposit/withdraw events.
 *
 * On each deposit the USDT0 paid is added to cost basis. On each withdrawal
 * a proportional slice of cost basis is removed and any excess assets received
 * count as realized yield. Unrealized yield is current value minus remaining
 * cost basis. All amounts are stroops (i128 as bigint).
 */

export const UNIT = 10_000_000n;

export interface CostBasisEvent {
  kind: "deposit" | "withdraw";
  /** USDT0 transferred, always positive. */
  assets: bigint;
  /** nUSDT0 minted or burned, always positive. */
  shares: bigint;
  at: string;
}

export interface CostBasisSnapshot {
  /** Unix ms. */
  t: number;
  sharePrice: bigint;
}

export interface CostBasisResult {
  shares: bigint;
  costBasis: bigint;
  deposited: bigint;
  withdrawn: bigint;
  sharesIn: bigint;
  sharesOut: bigint;
  realizedYield: bigint;
  currentValue: bigint;
  unrealizedYield: bigint;
  /** realizedYield + unrealizedYield */
  earnedToDate: bigint;
}

export interface ValuePoint {
  t: number;
  /** Position value in USDT0 stroops at this share price. */
  value: bigint;
  /** Net USDT0 put in (deposits − withdrawals) up to this point. */
  netInvested: bigint;
  shares: bigint;
}

function mulDiv(a: bigint, b: bigint, d: bigint): bigint {
  if (d === 0n) return 0n;
  return (a * b) / d;
}

/** Apply one event to running average-cost state. Mutates `state`. */
function applyEvent(
  state: {
    shares: bigint;
    cost: bigint;
    realized: bigint;
    deposited: bigint;
    withdrawn: bigint;
    sharesIn: bigint;
    sharesOut: bigint;
  },
  event: CostBasisEvent,
) {
  if (event.kind === "deposit") {
    state.deposited += event.assets;
    state.sharesIn += event.shares;
    state.cost += event.assets;
    state.shares += event.shares;
    return;
  }

  state.withdrawn += event.assets;
  state.sharesOut += event.shares;
  if (state.shares <= 0n || event.shares <= 0n) return;

  const sharesOut = event.shares > state.shares ? state.shares : event.shares;
  const costOut = mulDiv(state.cost, sharesOut, state.shares);
  state.cost -= costOut;
  state.shares -= sharesOut;
  state.realized += event.assets - costOut;
}

/**
 * Walk deposit/withdraw events (oldest first) and mark the position at the
 * given live share price.
 */
export function computeCostBasis(events: CostBasisEvent[], sharePrice: bigint): CostBasisResult {
  const state = {
    shares: 0n,
    cost: 0n,
    realized: 0n,
    deposited: 0n,
    withdrawn: 0n,
    sharesIn: 0n,
    sharesOut: 0n,
  };
  for (const event of events) applyEvent(state, event);

  const currentValue = mulDiv(state.shares, sharePrice, UNIT);
  const unrealizedYield = currentValue - state.cost;
  return {
    shares: state.shares,
    costBasis: state.cost,
    deposited: state.deposited,
    withdrawn: state.withdrawn,
    sharesIn: state.sharesIn,
    sharesOut: state.sharesOut,
    realizedYield: state.realized,
    currentValue,
    unrealizedYield,
    earnedToDate: state.realized + unrealizedYield,
  };
}

/**
 * Position value at each share-price sample, plus a point at every user event.
 * Events must be oldest first; snapshots ascending by `t`.
 */
export function valueSeries(
  events: CostBasisEvent[],
  snapshots: CostBasisSnapshot[],
  now?: { t: number; sharePrice: bigint },
): ValuePoint[] {
  const timed = events
    .map((e) => ({ ...e, t: Date.parse(e.at) }))
    .filter((e) => Number.isFinite(e.t))
    .sort((a, b) => a.t - b.t);
  if (!timed.length && !now) return [];

  const marks = new Map<number, bigint>();
  for (const s of snapshots) marks.set(s.t, s.sharePrice);
  for (const e of timed) {
    if (!marks.has(e.t)) {
      // Price at the event: last snapshot at or before it, else first after, else now.
      const before = [...snapshots].reverse().find((s) => s.t <= e.t);
      const after = snapshots.find((s) => s.t >= e.t);
      marks.set(e.t, before?.sharePrice ?? after?.sharePrice ?? now?.sharePrice ?? UNIT);
    }
  }
  if (now) marks.set(now.t, now.sharePrice);

  const times = [...marks.keys()].sort((a, b) => a - b);
  const start = timed[0]?.t ?? times[0] ?? 0;
  const points: ValuePoint[] = [];
  let i = 0;
  const state = {
    shares: 0n,
    cost: 0n,
    realized: 0n,
    deposited: 0n,
    withdrawn: 0n,
    sharesIn: 0n,
    sharesOut: 0n,
  };

  for (const t of times) {
    if (t < start) continue;
    while (i < timed.length && timed[i]!.t <= t) {
      applyEvent(state, timed[i]!);
      i += 1;
    }
    const price = marks.get(t) ?? UNIT;
    points.push({
      t,
      value: mulDiv(state.shares, price, UNIT),
      netInvested: state.deposited - state.withdrawn,
      shares: state.shares,
    });
  }
  return points;
}

/** Build CSV rows (header + body) for a wallet's deposit/withdraw events. */
export function eventsToCsv(
  events: Array<{
    kind: string;
    at: string;
    txHash: string;
    data: { assets?: string; shares?: string };
  }>,
): string {
  const header = "at,kind,assets_stroops,shares_stroops,tx_hash";
  const lines = events.map((e) =>
    [e.at, e.kind, e.data.assets ?? "0", e.data.shares ?? "0", e.txHash].map(csvEscape).join(","),
  );
  return [header, ...lines].join("\n");
}

function csvEscape(value: string): string {
  if (/[",\n\r]/.test(value)) return `"${value.replace(/"/g, '""')}"`;
  return value;
}
