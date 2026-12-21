import { readFileSync } from "node:fs";
import { join } from "node:path";
import { TransactionBuilder, type Operation, type Transaction } from "@stellar/stellar-sdk";
import { describe, expect, it } from "vitest";
import { NemaEarn, NemaError, formatAmount, fromWalletsKit, parseAmount, testnetConfig, type TxPhase } from "../src";
import { config, hashHex, invocation, makeClient, makeSigner } from "./fakes";

const ONE = 10_000_000n;

describe("amounts", () => {
  it("parses and formats 7-decimal amounts", () => {
    expect(parseAmount("12.5")).toBe(125_000_000n);
    expect(parseAmount("0,25")).toBe(2_500_000n);
    expect(parseAmount("1.00000001")).toBeNull();
    expect(parseAmount("abc")).toBeNull();
    expect(formatAmount(125_000_000n)).toBe("12.5");
    expect(formatAmount(1_234_567n * ONE)).toBe("1,234,567");
  });
});

describe("config", () => {
  it("matches deployments/testnet.json", () => {
    const d = JSON.parse(readFileSync(join(import.meta.dirname, "../../deployments/testnet.json"), "utf8"));
    expect(testnetConfig.contracts.vault).toBe(d.contracts.vault);
    expect(testnetConfig.assets.usdt0).toEqual({ code: d.assets.usdt0.code, issuer: d.assets.usdt0.issuer, contract: d.assets.usdt0.contract });
    expect(testnetConfig.assets.nusdt0).toEqual({ code: d.assets.nusdt0.code, issuer: d.assets.nusdt0.issuer, contract: d.assets.nusdt0.contract });
    expect(testnetConfig.networkPassphrase).toBe(d.networkPassphrase);
    expect(testnetConfig.rpcUrl).toBe(d.rpcUrl);
    expect(testnetConfig.horizonUrl).toBe(d.horizonUrl);
    expect(testnetConfig.readAccount).toBe(d.admin);
  });
});

describe("reads", () => {
  it("reads previews, position and account status", async () => {
    const { client } = makeClient({ usdt0: 50n * ONE, nusdt0: 10n * ONE });
    expect(await client.previewDeposit(5n * ONE)).toBe(5n * ONE);
    const { signer } = makeSigner();
    const address = await signer.getAddress();
    expect(await client.getPosition(address)).toEqual({ address, shares: 10n * ONE, value: 10n * ONE, assetBalance: 50n * ONE });
    expect(await client.getAccountStatus(address)).toEqual({
      exists: true,
      hasUsdt0Trustline: true,
      hasNusdt0Trustline: true,
      usdt0: 50n * ONE,
      nusdt0: 10n * ONE,
    });
  });

  it("reads APY from the API and needs apiUrl", async () => {
    const calls: string[] = [];
    const fakeFetch = (async (url: string) => {
      calls.push(url);
      return new Response(JSON.stringify({ netAprBps: 68, realizedApy: 0.0071, updatedAt: "2026-01-01T00:00:00Z" }), { status: 200 });
    }) as unknown as typeof fetch;
    const { client } = makeClient({}, { apiUrl: "https://nema.example/", fetch: fakeFetch });
    expect(await client.getApy()).toEqual({ net: 0.0068, realized: 0.0071, updatedAt: "2026-01-01T00:00:00Z" });
    expect(calls).toEqual(["https://nema.example/api/vault"]);
    await expect(makeClient().client.getApy()).rejects.toMatchObject({ code: "unavailable" });
  });
});

describe("transactions", () => {
  it("builds an unsigned deposit with slippage protection and fee headroom", async () => {
    const { client } = makeClient();
    const { signer } = makeSigner();
    const from = await signer.getAddress();
    const xdr = await client.buildDeposit(from, 10n * ONE);
    const tx = TransactionBuilder.fromXDR(xdr, config.networkPassphrase);
    expect(tx.signatures).toHaveLength(0);
    expect((tx as Transaction).source).toBe(from);
    const call = invocation(tx as never);
    expect(call.contract).toBe(config.contracts.vault);
    expect(call.fn).toBe("deposit");
    expect(call.args).toEqual([from, 10n * ONE, (10n * ONE * 9_950n) / 10_000n]);
    expect(Number(tx.fee)).toBeGreaterThanOrEqual(100_000);
  });

  it("signs through the signer and submits a deposit", async () => {
    const { signer, keypair, requests } = makeSigner();
    const { client, world } = makeClient({}, { signer });
    const phases: TxPhase[] = [];
    const result = await client.deposit(25n * ONE, { onPhase: (p) => phases.push(p) });

    expect(phases).toEqual(["building", "signing", "submitting"]);
    expect(result.address).toBe(keypair.publicKey());
    expect(requests).toHaveLength(1);
    expect(requests[0]!.networkPassphrase).toBe(config.networkPassphrase);
    // The submitted envelope carries exactly the signature the signer produced.
    const sent = world.sent[0]!;
    const sentHash = Buffer.from(sent.hash());
    expect(sent.signatures).toHaveLength(1);
    expect(hashHex(sent)).toBe(result.hash);
    expect(keypair.verify(sentHash, sent.signatures[0]!.signature.toBytes())).toBe(true);
    expect(invocation(sent).fn).toBe("deposit");
    expect(world.nusdt0).toBe(25n * ONE);
  });

  it("withdraws nUSDT0 back to USDT0", async () => {
    const { signer } = makeSigner();
    const { client, world } = makeClient({ usdt0: 0n, nusdt0: 40n * ONE }, { signer });
    await client.withdraw(15n * ONE);
    expect(invocation(world.sent[0]!).fn).toBe("withdraw");
    expect(world.usdt0).toBe(15n * ONE);
    expect(world.nusdt0).toBe(25n * ONE);
  });

  it("adds missing trustlines in one classic transaction, or does nothing", async () => {
    const { signer } = makeSigner();
    const missing = makeClient({ hasUsdt0Line: false, hasNusdt0Line: false }, { signer });
    const res = await missing.client.setupAccount();
    expect(res).not.toBeNull();
    const ops = missing.world.submittedClassic[0]!.operations as Operation.ChangeTrust[];
    expect(ops.map((o) => o.type)).toEqual(["changeTrust", "changeTrust"]);
    expect(ops.map((o) => (o.line as { code: string }).code)).toEqual(["USDT0", "nUSDT0"]);

    const complete = makeClient({}, { signer });
    expect(await complete.client.setupAccount()).toBeNull();
    expect(complete.world.submittedClassic).toHaveLength(0);
  });
});

describe("errors", () => {
  it("explains vault contract errors", async () => {
    const { signer } = makeSigner();
    const { client, world } = makeClient({ simulationError: "HostError: Error(Contract, #4)" }, { signer });
    await expect(client.deposit(ONE)).rejects.toMatchObject({ code: "contract", message: "Deposits are paused. Withdrawals stay open." });
    expect(world.sent).toHaveLength(0);
  });

  it("reports a wallet rejection and sends nothing", async () => {
    const { signer } = makeSigner({ reject: true });
    const { client, world } = makeClient({}, { signer });
    await expect(client.deposit(ONE)).rejects.toMatchObject({ code: "rejected" });
    expect(world.sent).toHaveLength(0);
  });

  it("requires a signer and a positive amount", async () => {
    const { client } = makeClient();
    await expect(client.deposit(ONE)).rejects.toMatchObject({ code: "no_signer" });
    await expect(client.buildDeposit("G", 0n)).rejects.toBeInstanceOf(NemaError);
  });
});

describe("fromWalletsKit", () => {
  it("adapts the kit's shapes to a signer", async () => {
    const seen: unknown[] = [];
    const signer = fromWalletsKit({
      getAddress: async () => ({ address: "GADDR" }),
      signTransaction: async (xdr, opts) => {
        seen.push([xdr, opts]);
        return { signedTxXdr: `signed:${xdr}` };
      },
    });
    expect(await signer.getAddress()).toBe("GADDR");
    expect(await signer.signTransaction("XDR", { networkPassphrase: "P", address: "GADDR" })).toBe("signed:XDR");
    expect(seen).toEqual([["XDR", { networkPassphrase: "P", address: "GADDR" }]]);
  });
});

it("exports a usable constructor without options", () => {
  expect(new NemaEarn().config).toBe(testnetConfig);
});
