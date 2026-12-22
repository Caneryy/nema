/** Share-price samples for the price chart and realized APY. */
import { cached } from "./cache";
import { logger } from "./log";
import { getConfig } from "./runtime";
import { read } from "./soroban";
import { getStore, type Snapshot } from "./store";

export type { Snapshot };

const SECONDS_PER_YEAR = 31_536_000;
/** The chart never needs more points than this; older ranges are thinned. */
const MAX_POINTS = 600;
const log = logger("snapshots");

export async function recordSnapshot() {
  const vault = getConfig().deployment.contracts.vault;
  const [sharePrice, totalAssets, totalShares] = await Promise.all([
    read<bigint>(vault, "share_price"),
    read<bigint>(vault, "total_assets"),
    read<bigint>(vault, "total_shares"),
  ]);
  await getStore().snapshots.insert({
    t: Date.now(),
    sharePrice: sharePrice.toString(),
    totalAssets: totalAssets.toString(),
    totalShares: totalShares.toString(),
  });
}

export async function history(sinceMs = 0): Promise<Snapshot[]> {
  const rows = await getStore().snapshots.list(sinceMs);
  const step = Math.ceil(rows.length / MAX_POINTS);
  return step > 1 ? rows.filter((_, i) => i % step === 0 || i === rows.length - 1) : rows;
}

/** Annualized share-price growth over the recorded window, in percent. Changes slowly; cached 5 min. */
export const realizedApy = cached(5 * 60_000, async (): Promise<number | null> => {
  const [first, last] = await Promise.all([getStore().snapshots.first(), getStore().snapshots.last()]);
  if (!first || !last) return null;
  const seconds = (last.t - first.t) / 1000;
  if (seconds < 3600) return null;
  const growth = Number(last.sharePrice) / Number(first.sharePrice);
  return (growth ** (SECONDS_PER_YEAR / seconds) - 1) * 100;
});

export function startSnapshots(intervalSeconds: number) {
  const tick = () => recordSnapshot().catch((err) => log.warn("snapshot failed", String(err)));
  tick();
  return setInterval(tick, intervalSeconds * 1000);
}
