import "./test/env";
import "./test/install-mocks";
import assert from "node:assert/strict";
import { mock } from "node:test";
import { beforeEach, describe, it } from "node:test";
import { resetKv, resetMemoryDb } from "./test/memory-db";
import { resetRpc, rpc } from "./test/rpc";

const STRATEGY = "CBIEBF2O7MN25SDPTWX7YGDWBV43TEATYIQGDPVNMQRD66DNRN2UDKQC";
const order: string[] = [];

const vaultState = async () => ({
  totalAssets: 1_000_000_000_000n,
  idleAssets: 1_000_000_000_000n,
  paused: false,
  guardStatus: "Healthy",
  bufferBps: 500,
  strategies: [{ address: STRATEGY, name: "XOXNO Lending", target_bps: 9500, balance: 0n }],
});

mock.module("./keepalive.ts", {
  namedExports: {
    keepAlive: async () => {
      order.push("keepalive");
      return 0;
    },
  },
});
mock.module("./risk.ts", {
  namedExports: {
    watchRisk: async () => {
      order.push("risk");
    },
  },
});
mock.module("./vault.ts", {
  namedExports: {
    vaultState,
    position: async () => ({}),
  },
});

describe("keeper", () => {
  beforeEach(() => {
    resetMemoryDb();
    resetKv();
    resetRpc();
    order.length = 0;
    rpc.reads.lastprice = { timestamp: BigInt(Math.floor(Date.now() / 1000)) };
    rpc.readImpl = async (_contract, method) => {
      if (method === "lastprice") return rpc.reads.lastprice;
      if (method in rpc.reads) return rpc.reads[method];
      throw new Error(`unmocked read ${method}`);
    };
    rpc.invokeImpl = async (method) => {
      order.push(method);
      return { hash: "tx", result: 1n };
    };
  });

  it("runs keepalive (TTL), harvest and rebalance in that order", async () => {
    const { runKeeper } = await import("./keeper");
    await runKeeper();
    assert.deepEqual(order, ["keepalive", "risk", "harvest", "rebalance"]);
  });

  it("continues later steps when one step fails", async () => {
    rpc.invokeImpl = async (method) => {
      order.push(method);
      if (method === "harvest") throw new Error("harvest failed");
      return { hash: "tx", result: 1n };
    };
    const { runKeeper } = await import("./keeper");
    await runKeeper();
    assert.deepEqual(order, ["keepalive", "risk", "harvest", "rebalance"]);
  });
});
