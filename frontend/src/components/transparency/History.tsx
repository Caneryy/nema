"use client";

import { useId, useState } from "react";
import { Badge, Card } from "@/components/ui/Card";
import { type DailyAggregate } from "@/lib/transparency/aggregate";
import { stroops } from "@/lib/transparency/csv";
import type { Reconciliation } from "@/lib/transparency/reconcile";
import { config } from "@/lib/config";
import { useApi } from "@/lib/api";
import { formatInt } from "@/lib/format";

interface HistoryResponse {
  from: string;
  to: string;
  days: DailyAggregate[];
  totals: { depositors: number; events: number };
}

const RANGES = [30, 90, 365] as const;
const W = 600;
const H = 180;
const USDT = (v: number) => v.toLocaleString("en-US", { maximumFractionDigits: 2 });
const toUsdt = (v: string | null) => (v === null ? null : Number(BigInt(v)) / 1e7);

interface Series {
  label: string;
  color: string;
  values: (number | null)[];
}

/**
 * An accessible SVG chart: `role="img"` with a title and a text summary, so the
 * numbers are available without seeing the picture. The data table below the
 * charts has every value.
 */
function Chart({
  title,
  unit,
  dates,
  series,
  kind,
  format = USDT,
}: {
  title: string;
  unit: string;
  dates: string[];
  series: Series[];
  kind: "line" | "bars";
  format?: (v: number) => string;
}) {
  const id = useId();
  const all = series.flatMap((s) => s.values).filter((v): v is number => v !== null);
  const summary = series
    .map((s) => {
      const known = s.values.map((v, i) => ({ v, date: dates[i]! })).filter((p): p is { v: number; date: string } => p.v !== null);
      if (!known.length) return `${s.label}: no data.`;
      const last = known.at(-1)!;
      const max = known.reduce((a, b) => (b.v > a.v ? b : a));
      return `${s.label}: latest ${format(last.v)} ${unit} on ${last.date}; highest ${format(max.v)} ${unit} on ${max.date}.`;
    })
    .join(" ");
  const empty = all.length === 0;
  let lo = Math.min(0, ...all);
  let hi = Math.max(0, ...all);
  if (kind === "line" && !empty) lo = Math.min(...all) === Math.max(...all) ? 0 : Math.min(0, Math.min(...all));
  if (hi === lo) hi = lo + 1;
  const n = dates.length;
  const x = (i: number) => (n <= 1 ? W / 2 : (i / (n - 1)) * W);
  const y = (v: number) => H - ((v - lo) / (hi - lo)) * H;
  const step = W / Math.max(n, 1);

  return (
    <Card className="p-5">
      <h3 className="font-display text-[20px] uppercase leading-tight">{title}</h3>
      <div className="mt-1 flex flex-wrap gap-x-4 text-[12px] text-muted">
        {series.map((s) => (
          <span key={s.label} className="flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-sm border border-ink" style={{ background: s.color }} aria-hidden />
            {s.label} ({unit})
          </span>
        ))}
      </div>
      <figure className="mt-3">
        <svg
          viewBox={`0 0 ${W} ${H}`}
          preserveAspectRatio="none"
          className="h-[180px] w-full"
          role="img"
          aria-labelledby={`${id}-t ${id}-d`}
        >
          <title id={`${id}-t`}>{title}</title>
          <desc id={`${id}-d`}>
            {empty ? "No data in this range." : `From ${dates[0]} to ${dates.at(-1)} (UTC days). ${summary}`}
          </desc>
          {[0, 0.5, 1].map((f) => (
            <line key={f} x1={0} x2={W} y1={f * H} y2={f * H} stroke="var(--line)" vectorEffect="non-scaling-stroke" />
          ))}
          {lo < 0 && <line x1={0} x2={W} y1={y(0)} y2={y(0)} stroke="var(--ink)" strokeOpacity={0.4} vectorEffect="non-scaling-stroke" />}
          {series.map((s) =>
            kind === "line" ? (
              <path
                key={s.label}
                d={s.values
                  .map((v, i) => (v === null ? null : `${i === 0 || s.values[i - 1] === null ? "M" : "L"}${x(i).toFixed(1)} ${y(v).toFixed(1)}`))
                  .filter(Boolean)
                  .join(" ")}
                fill="none"
                stroke={s.color}
                strokeWidth={2.5}
                strokeLinejoin="round"
                vectorEffect="non-scaling-stroke"
              />
            ) : (
              s.values.map((v, i) =>
                v === null || v === 0 ? null : (
                  <rect
                    key={`${s.label}-${i}`}
                    x={i * step + step * 0.15 + (series.indexOf(s) * step * 0.7) / series.length}
                    width={(step * 0.7) / series.length}
                    y={Math.min(y(v), y(0))}
                    height={Math.abs(y(v) - y(0))}
                    fill={s.color}
                  />
                ),
              )
            ),
          )}
        </svg>
        <figcaption className="tabular mt-1 flex justify-between text-[11px] text-muted">
          <span>{dates[0] ?? ""}</span>
          <span>
            {empty ? "no data" : `${format(lo)} to ${format(hi)} ${unit}`}
          </span>
          <span>{dates.at(-1) ?? ""}</span>
        </figcaption>
      </figure>
      <p className="sr-only">{summary}</p>
    </Card>
  );
}

function ReconciliationBadge() {
  const { data, error } = useApi<Reconciliation>("/api/transparency/reconciliation", 300_000);
  if (error && !data) return <Badge tone="neutral">Reconciliation unavailable</Badge>;
  if (!data) return <Badge tone="neutral">Reconciling…</Badge>;
  const tvl = data.checks.find((c) => c.name === "tvl");
  const tone = data.status === "ok" ? "good" : data.status === "drift" ? "bad" : "neutral";
  const label =
    data.status === "ok"
      ? "Reconciled with on-chain state"
      : data.status === "drift"
        ? "Drift versus on-chain state"
        : data.status === "stale"
          ? "Snapshot too old to reconcile"
          : "No snapshots yet";
  return (
    <span className="flex flex-wrap items-center gap-2">
      <Badge tone={tone}>{label}</Badge>
      {tvl && (
        <span className="tabular text-[12px] text-muted">
          TVL drift {tvl.driftBps === null ? "n/a" : `${tvl.driftBps.toFixed(2)} bps`} · {data.date}
        </span>
      )}
    </span>
  );
}

export function History() {
  const [range, setRange] = useState<(typeof RANGES)[number]>(90);
  const path = `/api/transparency/history?days=${range}`;
  const { data, error, loading } = useApi<HistoryResponse>(path, 600_000);
  const days = data?.days ?? [];
  const dates = days.map((d) => d.date);

  return (
    <section className="mt-12" aria-labelledby="history-heading">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 id="history-heading" className="font-display text-[30px] uppercase">
            History
          </h2>
          <p className="mt-1 max-w-2xl text-[14px] text-muted">
            Daily figures in UTC, from vault snapshots and on-chain events. Depositors are wallets with a positive
            nUSDT0 balance built from deposits and withdrawals; fees cover harvest and claim events.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="label flex overflow-hidden rounded-[4px] border-2 border-ink text-[14px]" role="group" aria-label="Range">
            {RANGES.map((r) => (
              <button
                key={r}
                onClick={() => setRange(r)}
                aria-pressed={range === r}
                className={`px-3 py-1 uppercase ${range === r ? "bg-navy text-paper" : "text-muted hover:text-ink"}`}
              >
                {r}d
              </button>
            ))}
          </div>
          <a
            href={`${config.apiUrl}${path}&format=csv`}
            download
            className="label rounded-[4px] border-2 border-ink px-3 py-1 text-[14px] uppercase hover:bg-surface-2"
          >
            Download CSV
          </a>
        </div>
      </div>
      <div className="mt-3">
        <ReconciliationBadge />
      </div>

      {error && !data ? (
        <Card className="mt-4 p-6 text-[15px] text-muted">History is unavailable right now.</Card>
      ) : loading ? (
        <Card className="mt-4 p-6 text-[15px] text-muted">Loading history…</Card>
      ) : (
        <>
          <div className="mt-4 grid gap-4 sm:grid-cols-2">
            <Chart title="Total value locked" unit="USDT0" dates={dates} kind="line" series={[{ label: "TVL", color: "var(--ocean)", values: days.map((d) => toUsdt(d.tvl)) }]} />
            <Chart title="Depositors" unit="wallets" dates={dates} kind="line" format={formatInt} series={[{ label: "Depositors", color: "#10b981", values: days.map((d) => d.depositors) }]} />
            <Chart
              title="Net flows"
              unit="USDT0"
              dates={dates}
              kind="bars"
              series={[
                { label: "Deposits", color: "#10b981", values: days.map((d) => toUsdt(d.deposits)) },
                { label: "Withdrawals", color: "var(--ocean)", values: days.map((d) => toUsdt(d.withdrawals)) },
              ]}
            />
            <Chart
              title="Fees"
              unit="USDT0"
              dates={dates}
              kind="bars"
              series={[
                { label: "Accrued", color: "#10b981", values: days.map((d) => toUsdt(d.feesAccrued)) },
                { label: "Claimed", color: "var(--ocean)", values: days.map((d) => toUsdt(d.feesClaimed)) },
              ]}
            />
          </div>
          <details className="mt-4">
            <summary className="label cursor-pointer text-[15px] uppercase">Data table ({days.length} days)</summary>
            <div className="mt-3 max-h-96 overflow-auto rounded border-2 border-ink">
              <table className="tabular w-full min-w-[720px] text-left text-[12px]">
                <caption className="sr-only">Daily vault history in UTC. Amounts in USDT0.</caption>
                <thead className="sticky top-0 bg-surface-2">
                  <tr>
                    {["Date (UTC)", "TVL", "Depositors", "Deposits", "Withdrawals", "Net flow", "Fees accrued", "Fees claimed", "TVL source"].map((h) => (
                      <th key={h} scope="col" className="px-3 py-2 font-semibold">
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {[...days].reverse().map((d) => (
                    <tr key={d.date} className="border-t border-line">
                      <th scope="row" className="px-3 py-1.5 font-medium">
                        {d.date}
                      </th>
                      <td className="px-3 py-1.5">{stroops(d.tvl) || "n/a"}</td>
                      <td className="px-3 py-1.5">{d.depositors}</td>
                      <td className="px-3 py-1.5">{stroops(d.deposits)}</td>
                      <td className="px-3 py-1.5">{stroops(d.withdrawals)}</td>
                      <td className="px-3 py-1.5">{stroops(d.netFlow)}</td>
                      <td className="px-3 py-1.5">{stroops(d.feesAccrued) || "n/a"}</td>
                      <td className="px-3 py-1.5">{stroops(d.feesClaimed) || "n/a"}</td>
                      <td className="px-3 py-1.5">{d.tvlSource}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </details>
        </>
      )}
    </section>
  );
}
