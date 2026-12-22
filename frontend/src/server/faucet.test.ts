import "./test/env";
import "./test/install-mocks";
import assert from "node:assert/strict";
import { Account, Horizon, Keypair } from "@stellar/stellar-sdk";
import { afterEach, beforeEach, describe, it, mock } from "node:test";
import { resetKv, resetMemoryDb } from "./test/memory-db";
import { horizon, resetRpc } from "./test/rpc";

const USER = "GB2QPSBXVEV6IMNORJAWKE4YW4RXJLRMNNSLXF32MF3YDLRF6BTNPVGB";
const USER2 = "GDXSWQSVJRIZC7VX4LSRF232GW2GLFEIRYHX3E7WUHOTN4QAFVD567MT";
const USDT0_ISSUER = "GB3CRPHKNHORDM5JUOINSEWSW5KG523HBTU3QVN27QDPFFDIZSITQDXI";
const ISSUER = Keypair.fromSecret(process.env.FAUCET_ISSUER_SECRET!).publicKey();

function recipient(address: string, trustline: boolean) {
  const account = new Account(address, "100") as Account & { balances: Array<Record<string, string>> };
  account.balances = trustline
    ? [{ asset_code: "USDT0", asset_issuer: USDT0_ISSUER, balance: "0" }]
    : [{ asset_type: "native", balance: "10" }];
  return account;
}

describe("faucet", () => {
  beforeEach(() => {
    resetMemoryDb();
    resetKv();
    resetRpc();
    mock.method(Horizon.Server.prototype, "loadAccount", async (address: string) => {
      if (address === ISSUER) return new Account(ISSUER, "200");
      const found = horizon.accounts.get(address);
      if (!found) throw new Error("not found");
      return found;
    });
    mock.method(Horizon.Server.prototype, "submitTransaction", async () => {
      horizon.submitted += 1;
      if (horizon.submitImpl) return horizon.submitImpl();
      return { hash: "drip-hash" };
    });
    horizon.accounts.set(USER, recipient(USER, true));
    horizon.accounts.set(USER2, recipient(USER2, true));
  });

  afterEach(() => {
    mock.restoreAll();
  });

  it("enforces a cooldown per address", async () => {
    const { drip, FaucetError } = await import("./faucet");
    const first = await drip(USER, "1.1.1.1");
    assert.equal(first.hash, "drip-hash");
    await assert.rejects(() => drip(USER, "8.8.8.8"), (err: unknown) => {
      assert.ok(err instanceof FaucetError);
      assert.equal(err.code, "cooldown");
      return true;
    });
  });

  it("enforces a cooldown per IP", async () => {
    const { drip, FaucetError } = await import("./faucet");
    await drip(USER, "9.9.9.9");
    await assert.rejects(() => drip(USER2, "9.9.9.9"), (err: unknown) => {
      assert.ok(err instanceof FaucetError);
      assert.equal(err.code, "cooldown");
      return true;
    });
  });

  it("rejects an invalid Stellar address", async () => {
    const { drip, FaucetError } = await import("./faucet");
    await assert.rejects(() => drip("not-an-address", "1.1.1.1"), (err: unknown) => {
      assert.ok(err instanceof FaucetError);
      assert.equal(err.code, "invalid_address");
      return true;
    });
  });

  it("releases the cooldown when the issuer payment fails", async () => {
    const { drip } = await import("./faucet");
    horizon.submitImpl = async () => {
      throw new Error("issuer down");
    };
    await assert.rejects(() => drip(USER, "1.1.1.1"), /issuer down/);
    horizon.submitImpl = null;
    const retry = await drip(USER, "1.1.1.1");
    assert.equal(retry.hash, "drip-hash");
  });
});
