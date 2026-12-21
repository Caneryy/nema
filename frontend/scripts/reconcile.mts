/**
 * Compares the vault's latest daily aggregate with the contract's current state
 * and prints the drift per figure. Exits 1 on drift or a stale snapshot.
 *   npm run reconcile                          (against http://localhost:3000)
 *   API_URL=https://… npm run reconcile
 * The 10 bps tolerance and 1 hour freshness limit live in src/lib/transparency/reconcile.ts.
 */
import type { Reconciliation } from "../src/lib/transparency/reconcile.ts";

const api = (process.env.API_URL ?? "http://localhost:3000").replace(/\/$/, "");
const res = await fetch(`${api}/api/transparency/reconciliation`);
if (!res.ok) {
  console.error(`reconciliation request failed: ${res.status} ${await res.text()}`);
  process.exit(2);
}
const report = (await res.json()) as Reconciliation;

const stroops = (v: string) => (Number(BigInt(v)) / 1e7).toLocaleString("en-US", { maximumFractionDigits: 7 });
console.log(`status ${report.status.toUpperCase()}  day ${report.date ?? "-"}  tolerance ${report.toleranceBps} bps`);
if (report.snapshotAgeMs !== null) console.log(`snapshot age ${Math.round(report.snapshotAgeMs / 60_000)} min`);
for (const c of report.checks) {
  console.log(
    `${c.status.padEnd(5)} ${c.name.padEnd(13)} indexed ${stroops(c.indexed)}  chain ${stroops(c.chain)}  drift ${stroops(c.drift)} (${c.driftBps ?? "n/a"} bps)`,
  );
}
process.exit(report.status === "ok" ? 0 : 1);
