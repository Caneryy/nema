"use client";

import { Skeleton } from "@/components/ui/Card";
import { formatAmount } from "@/lib/format";
import type { WithdrawPlan } from "@/lib/withdrawPlan";

export type WithdrawPreviewState =
  | { status: "loading" }
  | { status: "error" }
  | { status: "ready"; plan: WithdrawPlan };

const fmt = (stroops: bigint) => formatAmount(stroops, 4);

/** Shows, before signing, which part of a withdrawal comes from the idle buffer and which from strategies. */
export function WithdrawPreview({ state }: { state: WithdrawPreviewState }) {
  return (
    <section
      aria-label="Where your withdrawal comes from"
      aria-live="polite"
      aria-busy={state.status === "loading"}
      className="rounded-[4px] border-2 border-ink bg-surface p-4 text-[13px]"
    >
      <h3 className="label text-[14px] text-muted">Where it comes from</h3>

      {state.status === "loading" && (
        <div className="mt-3 space-y-2" role="status">
          <span className="sr-only">Loading withdrawal breakdown…</span>
          <Skeleton className="h-4 w-full" />
          <Skeleton className="h-4 w-3/4" />
        </div>
      )}

      {state.status === "error" && (
        <p role="alert" className="mt-3 text-red-500">
          Couldn&apos;t load the breakdown. Withdrawals still work; the amount above is not affected.
        </p>
      )}

      {state.status === "ready" && <Breakdown plan={state.plan} />}
    </section>
  );
}

function Breakdown({ plan }: { plan: WithdrawPlan }) {
  const unwinds = plan.sources.filter((s) => s.kind === "strategy");
  return (
    <>
      <dl className="mt-3 space-y-1.5">
        {plan.sources.map((s) => (
          <div key={s.kind === "idle" ? "idle" : s.address} className="flex items-baseline justify-between gap-3">
            <dt className="text-muted">
              {s.kind === "idle" ? "Instant buffer (idle in vault)" : `Pulled back from ${s.name}`}
            </dt>
            <dd className="tabular font-semibold">{fmt(s.amount)} USDT0</dd>
          </div>
        ))}
        <div className="flex items-baseline justify-between gap-3 border-t-2 border-ink pt-1.5">
          <dt className="font-semibold">Expected total</dt>
          <dd className="tabular font-semibold">{fmt(plan.total)} USDT0</dd>
        </div>
        <div className="flex items-baseline justify-between gap-3">
          <dt className="text-muted">Minimum after slippage</dt>
          <dd className="tabular">{fmt(plan.minimum)} USDT0</dd>
        </div>
      </dl>

      {unwinds.length > 0 && (
        <p className="mt-3 text-muted">The buffer can&apos;t cover this alone, so the rest is unwound in the same transaction.</p>
      )}

      {plan.unfunded > 0n && (
        <p role="alert" className="mt-3 text-red-500">
          {fmt(plan.unfunded)} USDT0 can&apos;t be sourced right now, so this withdrawal would fail. Try a smaller amount.
        </p>
      )}

      {plan.impaired.length > 0 && (
        <div className="mt-3 rounded-[3px] border-2 border-ink bg-paper p-3 text-ink">
          <p className="font-semibold">
            {plan.impaired.map((s) => s.name).join(", ")} {plan.impaired.length > 1 ? "aren't" : "isn't"} answering
          </p>
          <p className="mt-1 text-muted">
            The vault counts {plan.impaired.length > 1 ? "them" : "it"} as zero for now, so you receive about{" "}
            <span className="tabular font-semibold text-ink">{fmt(plan.total)} USDT0</span> (at least{" "}
            <span className="tabular font-semibold text-ink">{fmt(plan.minimum)}</span>), paid from the buffer and healthy
            strategies only. Funds in {plan.impaired.length > 1 ? "those strategies are" : "that strategy is"} not lost,
            but your nUSDT0 is burned at this lower price, so you would not share in any later recovery for the
            amount you withdraw.
          </p>
        </div>
      )}
    </>
  );
}
