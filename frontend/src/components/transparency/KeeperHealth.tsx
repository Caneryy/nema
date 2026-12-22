"use client";

import { useApi } from "@/lib/api";
import { Badge, Card } from "@/components/ui/Card";

type StepStatus = {
  name: string;
  lastSuccessAt: number | null;
  lastFailureAt: number | null;
  lastError: string | null;
  consecutiveFailures: number;
  stale: boolean;
  ageMs: number | null;
};

type KeeperStatus = {
  steps: StepStatus[];
  ttl: { ledgersLeft: number | null; nearExpiry: boolean; thresholdLedgers: number };
  alertsConfigured: boolean;
  failThreshold: number;
  checkedAt: number;
};

function ago(ms: number | null): string {
  if (ms == null) return "never";
  if (ms < 60_000) return `${Math.round(ms / 1000)}s ago`;
  if (ms < 3_600_000) return `${Math.round(ms / 60_000)}m ago`;
  return `${Math.round(ms / 3_600_000)}h ago`;
}

function stepTone(step: StepStatus): "good" | "bad" | "neutral" {
  if (step.consecutiveFailures > 0) return "bad";
  if (step.stale || step.lastSuccessAt == null) return "neutral";
  return "good";
}

function stepLabel(step: StepStatus): string {
  if (step.consecutiveFailures > 0) return "failing";
  if (step.stale || step.lastSuccessAt == null) return "stale";
  return "ok";
}

export function KeeperHealth() {
  const { data, error, loading } = useApi<KeeperStatus>("/api/keeper/status", 60_000);

  return (
    <section className="mt-12">
      <h2 className="font-display text-[30px] uppercase">Keeper health</h2>
      <p className="mt-2 max-w-2xl text-[15px] text-muted">
        Harvest, rebalance and TTL bumps run on a cron (and visitor nudges). Last outcomes are public; alert webhooks stay
        off this page.
      </p>

      {loading && !data && (
        <Card className="mt-4 p-5 text-[15px] text-muted">Loading keeper status…</Card>
      )}
      {error && !data && (
        <Card className="mt-4 p-5 text-[15px] text-muted">Keeper status unavailable right now.</Card>
      )}

      {data && (
        <>
          <div className="mt-4 flex flex-wrap items-center gap-2">
            <Badge tone={data.ttl.nearExpiry ? "bad" : "good"}>
              {data.ttl.nearExpiry
                ? `TTL near expiry (${data.ttl.ledgersLeft ?? "?"} ledgers)`
                : data.ttl.ledgersLeft != null
                  ? `TTL ${data.ttl.ledgersLeft.toLocaleString()} ledgers left`
                  : "TTL unknown"}
            </Badge>
            <Badge tone={data.alertsConfigured ? "ocean" : "neutral"}>
              {data.alertsConfigured ? "alerts configured" : "alerts off"}
            </Badge>
            <span className="text-[13px] text-muted">fail threshold {data.failThreshold}</span>
          </div>

          <Card className="mt-4 divide-y divide-line">
            {data.steps.map((step) => (
              <div key={step.name} className="grid gap-2 p-5 sm:grid-cols-[140px_1fr_auto] sm:items-center sm:gap-4">
                <div className="text-[15px] font-semibold capitalize">{step.name}</div>
                <div className="text-[14px] text-muted">
                  <div>last ok · {ago(step.lastSuccessAt == null ? null : data.checkedAt - step.lastSuccessAt)}</div>
                  {step.lastFailureAt != null && (
                    <div className="mt-0.5">
                      last fail · {ago(data.checkedAt - step.lastFailureAt)}
                      {step.lastError ? ` · ${step.lastError}` : ""}
                    </div>
                  )}
                </div>
                <Badge tone={stepTone(step)}>{stepLabel(step)}</Badge>
              </div>
            ))}
          </Card>
        </>
      )}
    </section>
  );
}
