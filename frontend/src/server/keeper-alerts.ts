/**
 * Keeper health persistence + webhook alerts (kv-backed, de-duplicated).
 */
import { getConfig } from "./runtime";
import { kv } from "./store";
import {
  applyStepResult,
  buildKeeperStatus,
  failuresReachThreshold,
  isTtlNearExpiry,
  sanitizeError,
  shouldFireAlert,
  type AlertRecord,
  type KeeperStatus,
  type KeeperStep,
  type StepRecord,
  KEEPER_STEPS,
} from "./keeper-health";
import { logger } from "./log";

const log = logger("keeper-health");

function healthKey(step: KeeperStep) {
  return `keeper:health:${step}`;
}

function alertKey(kind: string) {
  return `keeper:alert:${kind}`;
}

export async function loadStepRecord(step: KeeperStep): Promise<StepRecord | undefined> {
  return kv.get<StepRecord>(healthKey(step));
}

export async function recordStepSuccess(step: KeeperStep, at = Date.now()): Promise<StepRecord> {
  const next = applyStepResult(await loadStepRecord(step), true, null, at);
  await kv.set(healthKey(step), next);
  return next;
}

export async function recordStepFailure(step: KeeperStep, err: unknown, at = Date.now()): Promise<StepRecord> {
  const next = applyStepResult(await loadStepRecord(step), false, sanitizeError(err), at);
  await kv.set(healthKey(step), next);
  return next;
}

async function postWebhook(message: string) {
  const url = getConfig().KEEPER_ALERT_WEBHOOK_URL ?? getConfig().RISK_WEBHOOK_URL;
  if (!url) return;
  await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ content: `🦑 Nema keeper: ${message}`, text: `🦑 Nema keeper: ${message}` }),
    signal: AbortSignal.timeout(10_000),
  }).catch((e) => log.warn("webhook failed", String(e)));
}

/**
 * Fires a de-duplicated webhook for `kind` if the cooldown has elapsed.
 * Returns whether the alert was accepted (timestamp recorded).
 */
export async function maybeAlert(
  kind: string,
  message: string,
  opts: { now?: number; cooldownMs?: number; send?: boolean } = {},
): Promise<boolean> {
  const now = opts.now ?? Date.now();
  const cooldownMs = opts.cooldownMs ?? getConfig().KEEPER_ALERT_COOLDOWN_MS;
  const last = await kv.get<AlertRecord>(alertKey(kind));
  if (!shouldFireAlert(last, now, cooldownMs)) return false;
  await kv.set(alertKey(kind), { at: now });
  log.error(message);
  if (opts.send !== false) await postWebhook(message);
  return true;
}

/** After a step failure, alert if consecutive failures reached the threshold. */
export async function alertIfFailures(step: KeeperStep, record: StepRecord): Promise<boolean> {
  if (!failuresReachThreshold(record, getConfig().KEEPER_ALERT_FAIL_THRESHOLD)) return false;
  return maybeAlert(
    `fail:${step}`,
    `${step} failed ${record.consecutiveFailures} times in a row: ${record.lastError ?? "unknown"}`,
  );
}

/** Alert when instance TTL is within the configured threshold of expiry. */
export async function alertIfTtlNearExpiry(ledgersLeft: number): Promise<boolean> {
  if (!isTtlNearExpiry(ledgersLeft, getConfig().KEEPER_TTL_ALERT_LEDGERS)) return false;
  return maybeAlert(
    "ttl",
    `instance TTL nearing expiry (${ledgersLeft} ledgers left; threshold ${getConfig().KEEPER_TTL_ALERT_LEDGERS})`,
  );
}

export async function readKeeperStatus(ledgersLeft: number | null): Promise<KeeperStatus> {
  const entries = await Promise.all(KEEPER_STEPS.map(async (name) => [name, await loadStepRecord(name)] as const));
  const records = Object.fromEntries(entries) as Partial<Record<KeeperStep, StepRecord>>;
  return buildKeeperStatus(
    records,
    { ledgersLeft, thresholdLedgers: getConfig().KEEPER_TTL_ALERT_LEDGERS },
    {
      alertsConfigured: Boolean(getConfig().KEEPER_ALERT_WEBHOOK_URL ?? getConfig().RISK_WEBHOOK_URL),
      failThreshold: getConfig().KEEPER_ALERT_FAIL_THRESHOLD,
      now: Date.now(),
    },
  );
}
