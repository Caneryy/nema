import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  applyStepResult,
  buildKeeperStatus,
  computeStepStatus,
  DEFAULT_ALERT_COOLDOWN_MS,
  DEFAULT_FAIL_THRESHOLD,
  DEFAULT_TTL_ALERT_LEDGERS,
  failuresReachThreshold,
  isTtlNearExpiry,
  sanitizeError,
  shouldFireAlert,
  statusContainsSecrets,
  type StepRecord,
} from "./keeper-health";

describe("applyStepResult", () => {
  it("records success and clears consecutive failures", () => {
    const prev: StepRecord = {
      lastSuccessAt: 1,
      lastFailureAt: 2,
      lastError: "boom",
      consecutiveFailures: 4,
    };
    const next = applyStepResult(prev, true, null, 100);
    assert.equal(next.lastSuccessAt, 100);
    assert.equal(next.lastFailureAt, 2);
    assert.equal(next.lastError, null);
    assert.equal(next.consecutiveFailures, 0);
  });

  it("increments consecutive failures and keeps last success", () => {
    const next = applyStepResult(undefined, false, "rpc down", 50);
    assert.equal(next.lastFailureAt, 50);
    assert.equal(next.lastError, "rpc down");
    assert.equal(next.consecutiveFailures, 1);
    assert.equal(next.lastSuccessAt, null);

    const again = applyStepResult(next, false, "still down", 60);
    assert.equal(again.consecutiveFailures, 2);
    assert.equal(again.lastError, "still down");
  });
});

describe("computeStepStatus / buildKeeperStatus", () => {
  it("marks never-run steps stale and computes age", () => {
    const now = 1_000_000;
    const status = computeStepStatus("keepalive", undefined, now, 30_000);
    assert.equal(status.stale, true);
    assert.equal(status.ageMs, null);

    const fresh = computeStepStatus(
      "harvest",
      { lastSuccessAt: now - 10_000, lastFailureAt: null, lastError: null, consecutiveFailures: 0 },
      now,
      60_000,
    );
    assert.equal(fresh.stale, false);
    assert.equal(fresh.ageMs, 10_000);
  });

  it("exposes per-step state without secrets", () => {
    const status = buildKeeperStatus(
      {
        harvest: {
          lastSuccessAt: 10,
          lastFailureAt: 5,
          lastError: null,
          consecutiveFailures: 0,
        },
      },
      { ledgersLeft: 5_000, thresholdLedgers: DEFAULT_TTL_ALERT_LEDGERS },
      { alertsConfigured: true, failThreshold: DEFAULT_FAIL_THRESHOLD, now: 20 },
    );
    assert.equal(status.steps.length, 5);
    assert.equal(status.ttl.nearExpiry, true);
    assert.equal(status.alertsConfigured, true);
    assert.equal(statusContainsSecrets(status), false);
    assert.ok(!JSON.stringify(status).includes("webhook"));
  });
});

describe("TTL near expiry", () => {
  it("alerts before expiry, not after or when healthy", () => {
    assert.equal(isTtlNearExpiry(1, 100), true);
    assert.equal(isTtlNearExpiry(100, 100), true);
    assert.equal(isTtlNearExpiry(101, 100), false);
    assert.equal(isTtlNearExpiry(0, 100), false);
    assert.equal(isTtlNearExpiry(-1, 100), false);
  });
});

describe("alert de-duplication", () => {
  it("fires once then suppresses until cooldown elapses", () => {
    const now = 1_000_000;
    assert.equal(shouldFireAlert(null, now, DEFAULT_ALERT_COOLDOWN_MS), true);
    assert.equal(shouldFireAlert({ at: now }, now + 1, DEFAULT_ALERT_COOLDOWN_MS), false);
    assert.equal(
      shouldFireAlert({ at: now }, now + DEFAULT_ALERT_COOLDOWN_MS, DEFAULT_ALERT_COOLDOWN_MS),
      true,
    );
  });

  it("gates failure alerts on the consecutive threshold", () => {
    const record: StepRecord = {
      lastSuccessAt: null,
      lastFailureAt: 1,
      lastError: "x",
      consecutiveFailures: 2,
    };
    assert.equal(failuresReachThreshold(record, 3), false);
    assert.equal(failuresReachThreshold({ ...record, consecutiveFailures: 3 }, 3), true);
  });
});

describe("sanitizeError", () => {
  it("redacts stellar secret seeds", () => {
    const secret = "S" + "A".repeat(55);
    const out = sanitizeError(new Error(`signed with ${secret} failed`));
    assert.ok(!out.includes(secret));
    assert.ok(out.includes("[redacted]"));
  });
});
