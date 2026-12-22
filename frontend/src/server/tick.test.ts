import "./test/env";
import "./test/install-mocks";
import assert from "node:assert/strict";
import { mock } from "node:test";
import { beforeEach, describe, it } from "node:test";
import { holdLease, resetKv, resetMemoryDb } from "./test/memory-db";
import { resetRpc } from "./test/rpc";

const ran: string[] = [];
let failSnapshot = false;

mock.module("./snapshots.ts", {
  namedExports: {
    recordSnapshot: async () => {
      ran.push("snapshot");
      if (failSnapshot) throw new Error("snapshot failed");
    },
    history: async () => [],
    realizedApy: async () => null,
  },
});
mock.module("./activity.ts", {
  namedExports: {
    indexEvents: async () => {
      ran.push("activity");
    },
    indexIfStale: async () => {},
    recentActivity: async () => [],
    positionSummary: async () => ({}),
  },
});
mock.module("./keeper.ts", {
  namedExports: {
    runKeeper: async () => {
      ran.push("keeper");
    },
    nudgeRebalance: async () => {},
    keeperKey: () => undefined,
  },
});
mock.module("./vault-alerts.ts", {
  namedExports: {
    deliverVaultAlerts: async () => {
      ran.push("vault-alerts");
    },
    vaultAlerts: {},
  },
});

describe("tick", () => {
  beforeEach(() => {
    resetMemoryDb();
    resetKv();
    resetRpc();
    ran.length = 0;
    failSnapshot = false;
  });

  it("does not run when another instance holds the lease", async () => {
    holdLease("tick");
    const { tick } = await import("./tick");
    const result = await tick();
    assert.deepEqual(result, { ran: false, failed: [] });
    assert.deepEqual(ran, []);
  });

  it("runs snapshot, activity, keeper and alerts, and keeps going after a failure", async () => {
    failSnapshot = true;
    const { tick } = await import("./tick");
    const result = await tick({ force: true });
    assert.equal(result.ran, true);
    assert.deepEqual(result.failed, ["snapshot"]);
    assert.deepEqual(ran, ["snapshot", "activity", "keeper", "vault-alerts"]);
  });
});
