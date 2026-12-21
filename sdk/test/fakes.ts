import {
  Account,
  Address,
  Keypair,
  SorobanDataBuilder,
  TransactionBuilder,
  nativeToScVal,
  scValToNative,
  type Transaction,
  type xdr,
} from "@stellar/stellar-sdk";
import { NemaEarn, testnetConfig, type HorizonLike, type NemaSigner, type RpcLike } from "../src";

export const config = testnetConfig;

export const hashHex = (tx: Transaction) => Buffer.from(tx.hash()).toString("hex");

export interface World {
  usdt0: bigint;
  nusdt0: bigint;
  hasUsdt0Line: boolean;
  hasNusdt0Line: boolean;
  /** When set, simulating `deposit`/`withdraw` fails with this message. */
  simulationError?: string;
  simulated: string[];
  sent: Transaction[];
  submittedClassic: Transaction[];
}

export function invocation(tx: Transaction) {
  const { func } = tx.operations[0] as unknown as { func: xdr.HostFunction };
  if (func.type !== "hostFunctionTypeInvokeContract") throw new Error("not a contract call");
  const call = func.invokeContract;
  return {
    contract: Address.fromScAddress(call.contractAddress).toString(),
    fn: call.functionName.toString(),
    args: call.args.map((a) => scValToNative(a) as unknown),
  };
}

const stroops = (n: bigint) => `${n / 10_000_000n}.${(n % 10_000_000n).toString().padStart(7, "0")}`;

/** An in-memory stand-in for Soroban RPC and Horizon that tracks balances like the vault would (1 USDT0 = 1 nUSDT0). */
export function makeWorld(initial: Partial<World> = {}) {
  const world: World = {
    usdt0: 100n * 10_000_000n,
    nusdt0: 0n,
    hasUsdt0Line: true,
    hasNusdt0Line: true,
    simulated: [],
    sent: [],
    submittedClassic: [],
    ...initial,
  };

  const success = (retval: xdr.ScVal) => ({
    _parsed: true,
    id: "1",
    latestLedger: 1,
    events: [],
    result: { auth: [], retval },
    transactionData: new SorobanDataBuilder(),
    minResourceFee: "5000",
    cost: { cpuInsns: "0", memBytes: "0" },
  });

  const rpc = {
    getAccount: async (address: string) => new Account(address, "100"),
    simulateTransaction: async (tx: Transaction) => {
      const { contract, fn, args } = invocation(tx);
      world.simulated.push(fn);
      const i128 = (v: bigint) => nativeToScVal(v, { type: "i128" });
      switch (fn) {
        case "preview_deposit":
        case "preview_withdraw":
          return success(i128(args[0] as bigint));
        case "balance":
          return success(i128(contract === config.assets.nusdt0.contract ? world.nusdt0 : world.usdt0));
        default:
          if (world.simulationError) return { _parsed: true, id: "1", latestLedger: 1, events: [], error: world.simulationError };
          return success(i128(args[1] as bigint));
      }
    },
    sendTransaction: async (tx: Transaction) => {
      world.sent.push(tx);
      const { fn, args } = invocation(tx);
      const amount = args[1] as bigint;
      if (fn === "deposit") {
        world.usdt0 -= amount;
        world.nusdt0 += amount;
      } else {
        world.nusdt0 -= amount;
        world.usdt0 += amount;
      }
      return { status: "PENDING", hash: hashHex(tx) };
    },
    pollTransaction: async () => ({ status: "SUCCESS" }),
  } as unknown as RpcLike;

  const horizon = {
    loadAccount: async (address: string) => ({
      ...new Account(address, "7"),
      balances: [
        ...(world.hasUsdt0Line
          ? [{ asset_code: "USDT0", asset_issuer: config.assets.usdt0.issuer, balance: stroops(world.usdt0) }]
          : []),
        ...(world.hasNusdt0Line
          ? [{ asset_code: "nUSDT0", asset_issuer: config.assets.nusdt0.issuer, balance: stroops(world.nusdt0) }]
          : []),
      ],
      accountId: () => address,
      sequenceNumber: () => "7",
      incrementSequenceNumber() {},
    }),
    submitTransaction: async (tx: Transaction) => {
      world.submittedClassic.push(tx);
      return { hash: hashHex(tx) };
    },
  } as unknown as HorizonLike;

  return { world, rpc, horizon };
}

/** A signer backed by a throwaway in-memory key. Records every signing request. */
export function makeSigner(opts: { reject?: boolean } = {}) {
  const keypair = Keypair.random();
  const requests: { xdr: string; networkPassphrase: string; address: string }[] = [];
  const signer: NemaSigner = {
    getAddress: async () => keypair.publicKey(),
    signTransaction: async (xdr, o) => {
      requests.push({ xdr, ...o });
      if (opts.reject) throw new Error("User declined access");
      const tx = TransactionBuilder.fromXDR(xdr, o.networkPassphrase);
      tx.sign(keypair);
      return tx.toXDR();
    },
  };
  return { signer, keypair, requests };
}

export function makeClient(
  initial: Partial<World> = {},
  extra: { signer?: NemaSigner; fetch?: typeof fetch; apiUrl?: string } = {},
) {
  const w = makeWorld(initial);
  const client = new NemaEarn({ rpc: w.rpc, horizon: w.horizon, ...extra });
  return { ...w, client };
}
