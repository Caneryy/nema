import "./test/env";
import "./test/install-mocks";
import assert from "node:assert/strict";
import { nativeToScVal } from "@stellar/stellar-sdk";
import { beforeEach, describe, it } from "node:test";
import { kv, resetKv, resetMemoryDb, rowsOf, seed, VAULT } from "./test/memory-db";
import { cursorFor, resetRpc, rpc } from "./test/rpc";

const ACCOUNT = "GB2QPSBXVEV6IMNORJAWKE4YW4RXJLRMNNSLXF32MF3YDLRF6BTNPVGB";

function event(id: string, kind: string, data: Record<string, string>, account = ACCOUNT) {
  return {
    id,
    topic: [nativeToScVal(kind, { type: "symbol" }), nativeToScVal(account, { type: "address" })],
    value: nativeToScVal(Object.fromEntries(Object.entries(data).map(([k, v]) => [k, BigInt(v)]))),
    txHash: `tx-${id}`,
    ledgerClosedAt: "2026-01-01T00:00:00Z",
  };
}

describe("activity indexer", () => {
  beforeEach(() => {
    resetMemoryDb();
    resetKv();
    resetRpc();
  });

  it("advances the stored cursor after a page", async () => {
    const cursor = cursorFor(100);
    rpc.eventPages = [
      {
        events: [event("e1", "deposit", { assets: "10", shares: "9" })],
        cursor,
        latestLedger: 100,
      },
    ];
    const { indexEvents } = await import("./activity");
    await indexEvents();
    assert.deepEqual(await kv.get("activity"), { cursor });
    assert.equal(rowsOf("vault_events").length, 1);
  });

  it("ignores duplicate events by id", async () => {
    const deposit = event("dup", "deposit", { assets: "10", shares: "9" });
    rpc.eventPages = [
      { events: [deposit, deposit], cursor: cursorFor(100), latestLedger: 100 },
    ];
    const { indexEvents } = await import("./activity");
    await indexEvents();
    await kv.set("activity", { cursor: undefined });
    rpc.eventPages = [{ events: [deposit], cursor: cursorFor(101), latestLedger: 101 }];
    await indexEvents();
    assert.equal(rowsOf("vault_events").length, 1);
  });

  it("skips unknown event kinds", async () => {
    rpc.eventPages = [
      {
        events: [
          event("ok", "deposit", { assets: "5", shares: "5" }),
          event("skip", "transfer", { assets: "1", shares: "1" }),
        ],
        cursor: cursorFor(100),
        latestLedger: 100,
      },
    ];
    const { indexEvents } = await import("./activity");
    await indexEvents();
    assert.deepEqual(
      rowsOf("vault_events").map((row) => row.kind),
      ["deposit"],
    );
  });

  it("summarizes a wallet's deposits and withdrawals", async () => {
    seed("vault_events", [
      {
        id: "1",
        vault: VAULT,
        kind: "deposit",
        account: ACCOUNT,
        data: { assets: "100", shares: "90" },
        tx_hash: "a",
        at: "2026-01-01T00:00:00Z",
      },
      {
        id: "2",
        vault: VAULT,
        kind: "withdraw",
        account: ACCOUNT,
        data: { assets: "40", shares: "30" },
        tx_hash: "b",
        at: "2026-01-02T00:00:00Z",
      },
      {
        id: "3",
        vault: VAULT,
        kind: "harvest",
        account: ACCOUNT,
        data: { assets: "1", shares: "1" },
        tx_hash: "c",
        at: "2026-01-03T00:00:00Z",
      },
    ]);
    const { positionSummary } = await import("./activity");
    const summary = await positionSummary(ACCOUNT);
    assert.equal(summary.deposited, "100");
    assert.equal(summary.withdrawn, "40");
    assert.equal(summary.sharesIn, "90");
    assert.equal(summary.sharesOut, "30");
    assert.equal(summary.firstAt, "2026-01-01T00:00:00Z");
    assert.equal(summary.events.length, 2);
  });
});
