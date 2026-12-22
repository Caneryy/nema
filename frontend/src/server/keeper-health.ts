/**
 * Pure keeper-health helpers: step records, status, TTL near-expiry, alert de-dup.
 * I/O (kv / webhook) lives in keeper.ts and routes.ts.
 */

export const KEEPER_STEPS = ["keepalive", "risk", "oracle", "harvest", "rebalance"] as const;
export type KeeperStep = (typeof KEEPER_STEPS)[number];

export type StepRecord = {
  lastSuccessAt: number | null;
  lastFailureAt: number | null;
  lastError: string | null;
  consecutiveFailures: number;
};

export type StepStatus = StepRecord & {
  name: KeeperStep;
  /** True when neither success nor failure is recent enough. */
  stale: boolean;
  /** Ms since the latest of lastSuccessAt / lastFailureAt, or null if never ran. */
  ageMs: number | null;
};

export type TtlInfo = {
  /** Minimum instance ledgers remaining across watched contracts. */
  ledgersLeft: number | null;
  nearExpiry: boolean;
  thresholdLedgers: number;
};

export type KeeperStatus = {
  steps: StepStatus[];
  ttl: TtlInfo;
  /** Whether a webhook URL is configured (never the URL itself). */
  alertsConfigured: boolean;
  failThreshold: number;
  checkedAt: number;
};

export type AlertRecord = {
  at: number;
};

/** Default: alert after this many consecutive failures of one step. */
export const DEFAULT_FAIL_THRESHOLD = 3;
/** Default: alert when instance TTL has ≤ this many ledgers left (~1 day). */
export const DEFAULT_TTL_ALERT_LEDGERS = 17_280;
/** Re-alert cooldown so the same condition does not spam the webhook. */
export const DEFAULT_ALERT_COOLDOWN_MS = 6 * 60 * 60_000;
/** A step with no outcome newer than this is marked stale (harvest is hourly). */
export const DEFAULT_STALE_MS: Record<KeeperStep, number> = {
  keepalive: 30 * 60_000,
  risk: 30 * 60_000,
  oracle: 7 * 60 * 60_000,
  harvest: 2 * 60 * 60_000,
  rebalance: 30 * 60_000,
};

const emptyRecord = (): StepRecord => ({
  lastSuccessAt: null,
  lastFailureAt: null,
  lastError: null,
  consecutiveFailures: 0,
});

/** Strip anything that looks like a Stellar secret seed from error text. */
export function sanitizeError(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err);
  return raw.replace(/S[A-Z0-9]{55}/g, "[redacted]").slice(0, 500);
}

export function applyStepResult(prev: StepRecord | undefined, ok: boolean, error: string | null, at: number): StepRecord {
  const base = prev ?? emptyRecord();
  if (ok) {
    return {
      lastSuccessAt: at,
      lastFailureAt: base.lastFailureAt,
      lastError: null,
      consecutiveFailures: 0,
    };
  }
  return {
    lastSuccessAt: base.lastSuccessAt,
    lastFailureAt: at,
    lastError: error,
    consecutiveFailures: base.consecutiveFailures + 1,
  };
}

export function computeStepStatus(
  name: KeeperStep,
  record: StepRecord | undefined,
  now: number,
  staleAfterMs: number = DEFAULT_STALE_MS[name],
): StepStatus {
  const r = record ?? emptyRecord();
  const lastAt = Math.max(r.lastSuccessAt ?? 0, r.lastFailureAt ?? 0) || null;
  const ageMs = lastAt == null ? null : Math.max(0, now - lastAt);
  const stale = ageMs == null || ageMs > staleAfterMs;
  return { name, ...r, stale, ageMs };
}

/** True while the entry is still live but within the alert window — fires before expiry. */
export function isTtlNearExpiry(ledgersLeft: number, thresholdLedgers: number): boolean {
  return ledgersLeft > 0 && ledgersLeft <= thresholdLedgers;
}

/**
 * De-duplicated alert gate: fires once, then suppresses until `cooldownMs`
 * has passed since `lastAlert.at`.
 */
export function shouldFireAlert(lastAlert: AlertRecord | null | undefined, now: number, cooldownMs: number): boolean {
  if (!lastAlert) return true;
  return now - lastAlert.at >= cooldownMs;
}

export function failuresReachThreshold(record: StepRecord, threshold: number): boolean {
  return record.consecutiveFailures >= threshold;
}

export function buildKeeperStatus(
  records: Partial<Record<KeeperStep, StepRecord>>,
  ttl: { ledgersLeft: number | null; thresholdLedgers: number },
  opts: { alertsConfigured: boolean; failThreshold: number; now: number; staleMs?: Partial<Record<KeeperStep, number>> },
): KeeperStatus {
  const steps = KEEPER_STEPS.map((name) =>
    computeStepStatus(name, records[name], opts.now, opts.staleMs?.[name] ?? DEFAULT_STALE_MS[name]),
  );
  const ledgersLeft = ttl.ledgersLeft;
  return {
    steps,
    ttl: {
      ledgersLeft,
      nearExpiry: ledgersLeft != null && isTtlNearExpiry(ledgersLeft, ttl.thresholdLedgers),
      thresholdLedgers: ttl.thresholdLedgers,
    },
    alertsConfigured: opts.alertsConfigured,
    failThreshold: opts.failThreshold,
    checkedAt: opts.now,
  };
}

/** Assert the public status payload never contains secret-like fields or values. */
export function statusContainsSecrets(status: KeeperStatus): boolean {
  const json = JSON.stringify(status);
  if (/"KEEPER_SECRET"|"FAUCET_ISSUER_SECRET"|"CRON_SECRET"|"WEBHOOK_URL"|"SERVICE_ROLE"/i.test(json)) return true;
  if (/S[A-Z0-9]{55}/.test(json)) return true;
  if (/https?:\/\/[^\s"]*hooks[^\s"]*/i.test(json) && /discord|slack|webhook/i.test(json)) return true;
  return false;
}
