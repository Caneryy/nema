import {
  Account,
  Asset,
  BASE_FEE,
  Contract,
  Operation,
  TransactionBuilder,
  nativeToScVal,
  Horizon,
  rpc,
  scValToNative,
  type xdr,
} from "@stellar/stellar-sdk";
import { SLIPPAGE_BPS, testnetConfig, type NemaConfig } from "./config.js";
import { NemaError, toNemaError } from "./errors.js";
import type { NemaSigner } from "./signer.js";

/** The slice of `rpc.Server` the client uses; pass your own to share a server or to mock it. */
export type RpcLike = Pick<rpc.Server, "simulateTransaction" | "getAccount" | "sendTransaction" | "pollTransaction">;
/** The slice of `Horizon.Server` the client uses. */
export type HorizonLike = Pick<Horizon.Server, "loadAccount" | "submitTransaction">;

export interface NemaEarnOptions {
  /** Deployment to talk to. Defaults to the public testnet deployment. */
  config?: NemaConfig;
  /** Wallet that signs. Optional for read-only use. */
  signer?: NemaSigner;
  /** Origin of a Nema app that serves `/api/vault` (APY) and, on testnet, `/api/faucet`. */
  apiUrl?: string;
  rpc?: RpcLike;
  horizon?: HorizonLike;
  fetch?: typeof fetch;
}

export interface AccountStatus {
  exists: boolean;
  hasUsdt0Trustline: boolean;
  hasNusdt0Trustline: boolean;
  /** USDT0 balance in stroops (7 decimals). */
  usdt0: bigint;
  /** nUSDT0 balance in stroops. */
  nusdt0: bigint;
}

export interface Position {
  address: string;
  /** nUSDT0 held, in stroops. */
  shares: bigint;
  /** What those shares redeem for in USDT0 right now, in stroops. */
  value: bigint;
  /** Wallet USDT0 balance, in stroops. */
  assetBalance: bigint;
}

export interface Apy {
  /** Strategy yield after the performance fee, as a fraction (0.0076 = 0.76%). */
  net: number;
  /** Realized from share-price history; null while there is not enough history. */
  realized: number | null;
  updatedAt: string;
}

export type TxPhase = "building" | "signing" | "submitting";

export interface TxOptions {
  onPhase?: (phase: TxPhase) => void;
}

export interface TxResult {
  hash: string;
  address: string;
}

/**
 * Soroban simulates before the user signs and state can move meanwhile (keeper rebalances,
 * interest accrual); a withdrawal that unwinds a strategy also needs more than simulated.
 * Unused fee is refunded.
 */
const RESOURCE_MARGIN = 1.3;
const FEE_HEADROOM_STROOPS = 100_000;

const i128 = (v: bigint) => nativeToScVal(v, { type: "i128" });
const addressVal = (a: string) => nativeToScVal(a, { type: "address" });
const withSlippage = (amount: bigint) => (amount * (10_000n - SLIPPAGE_BPS)) / 10_000n;

const toStroops = (balance: string) => {
  const [whole = "0", fraction = ""] = balance.split(".");
  return BigInt(whole) * 10_000_000n + BigInt(fraction.padEnd(7, "0").slice(0, 7));
};

function withHeadroom(sim: rpc.Api.SimulateTransactionSuccessResponse) {
  const up = (n: number) => Math.ceil(n * RESOURCE_MARGIN);
  const { resources } = sim.transactionData.build();
  const fee = up(Number(sim.minResourceFee)) + FEE_HEADROOM_STROOPS;
  sim.transactionData
    .setResources(up(Number(resources.instructions)), up(Number(resources.diskReadBytes)), up(Number(resources.writeBytes)))
    .setResourceFee(fee);
  sim.minResourceFee = String(fee);
  return sim;
}

export class NemaEarn {
  readonly config: NemaConfig;
  private readonly signer?: NemaSigner;
  private readonly apiUrl?: string;
  private readonly rpc: RpcLike;
  private readonly horizon: HorizonLike;
  private readonly fetchFn: typeof fetch;
  private readonly vault: Contract;

  constructor(options: NemaEarnOptions = {}) {
    this.config = options.config ?? testnetConfig;
    this.signer = options.signer;
    this.apiUrl = options.apiUrl?.replace(/\/+$/, "");
    this.rpc = options.rpc ?? new rpc.Server(this.config.rpcUrl, { allowHttp: this.config.rpcUrl.startsWith("http://") });
    this.horizon = options.horizon ?? new Horizon.Server(this.config.horizonUrl);
    this.fetchFn = options.fetch ?? ((...args) => globalThis.fetch(...args));
    this.vault = new Contract(this.config.contracts.vault);
  }

  get usdt0() {
    return new Asset(this.config.assets.usdt0.code, this.config.assets.usdt0.issuer);
  }
  get nusdt0() {
    return new Asset(this.config.assets.nusdt0.code, this.config.assets.nusdt0.issuer);
  }

  // --- Reads ---------------------------------------------------------------

  private async simulateRead<T>(op: xdr.Operation): Promise<T> {
    const source = new Account(this.config.readAccount, "0");
    const tx = new TransactionBuilder(source, { fee: BASE_FEE, networkPassphrase: this.config.networkPassphrase })
      .addOperation(op)
      .setTimeout(30)
      .build();
    try {
      const sim = await this.rpc.simulateTransaction(tx);
      if (rpc.Api.isSimulationError(sim)) throw new Error(sim.error);
      if (!sim.result) throw new Error("Simulation returned no result");
      return scValToNative(sim.result.retval) as T;
    } catch (err) {
      throw toNemaError(err);
    }
  }

  /** nUSDT0 minted for `assets` USDT0 (stroops), before slippage. */
  previewDeposit(assets: bigint) {
    return this.simulateRead<bigint>(this.vault.call("preview_deposit", i128(assets)));
  }

  /** USDT0 returned for `shares` nUSDT0 (stroops), before slippage. */
  previewWithdraw(shares: bigint) {
    return this.simulateRead<bigint>(this.vault.call("preview_withdraw", i128(shares)));
  }

  /** On-chain position of `address`: shares, their current USDT0 value, and the wallet's USDT0. */
  async getPosition(address: string): Promise<Position> {
    const balanceOf = (contract: string) =>
      this.simulateRead<bigint>(new Contract(contract).call("balance", addressVal(address))).catch(() => 0n);
    const [shares, assetBalance] = await Promise.all([
      balanceOf(this.config.assets.nusdt0.contract),
      balanceOf(this.config.assets.usdt0.contract),
    ]);
    const value = shares > 0n ? await this.previewWithdraw(shares) : 0n;
    return { address, shares, value, assetBalance };
  }

  /** Classic account state from Horizon: existence, trustlines and balances. */
  async getAccountStatus(address: string): Promise<AccountStatus> {
    const account = await this.horizon.loadAccount(address).catch(() => null);
    if (!account) return { exists: false, hasUsdt0Trustline: false, hasNusdt0Trustline: false, usdt0: 0n, nusdt0: 0n };
    const line = (asset: Asset) =>
      account.balances.find((b) => "asset_code" in b && b.asset_code === asset.code && b.asset_issuer === asset.issuer);
    const usdt0Line = line(this.usdt0);
    const nusdt0Line = line(this.nusdt0);
    return {
      exists: true,
      hasUsdt0Trustline: !!usdt0Line,
      hasNusdt0Trustline: !!nusdt0Line,
      usdt0: usdt0Line ? toStroops(usdt0Line.balance) : 0n,
      nusdt0: nusdt0Line ? toStroops(nusdt0Line.balance) : 0n,
    };
  }

  /** Vault APY from the Nema API. Needs `apiUrl`. */
  async getApy(): Promise<Apy> {
    const body = await this.api<{ netAprBps: number; realizedApy: number | null; updatedAt: string }>("/api/vault");
    return { net: body.netAprBps / 10_000, realized: body.realizedApy, updatedAt: body.updatedAt };
  }

  /** Testnet only: asks the Nema faucet for mock USDT0. Needs `apiUrl` and a USDT0 trustline. */
  async requestTestFunds(address: string): Promise<void> {
    if (this.config.network !== "testnet") throw new NemaError("The faucet only exists on testnet.", "unavailable");
    await this.api("/api/faucet", { method: "POST", body: JSON.stringify({ address }) });
  }

  private async api<T>(path: string, init?: RequestInit): Promise<T> {
    if (!this.apiUrl) throw new NemaError("Set apiUrl to read APY or use the faucet.", "unavailable");
    const res = await this.fetchFn(`${this.apiUrl}${path}`, {
      ...init,
      headers: { "content-type": "application/json", ...init?.headers },
    });
    const body = (await res.json().catch(() => ({}))) as { message?: string };
    if (!res.ok) throw new NemaError(body.message ?? `Request failed (${res.status})`, "unavailable");
    return body as T;
  }

  // --- Transaction building (unsigned XDR) ----------------------------------

  private async prepare(source: string, op: xdr.Operation): Promise<string> {
    const account = await this.rpc.getAccount(source);
    const tx = new TransactionBuilder(account, { fee: BASE_FEE, networkPassphrase: this.config.networkPassphrase })
      .addOperation(op)
      .setTimeout(120)
      .build();
    try {
      const sim = await this.rpc.simulateTransaction(tx);
      if (!rpc.Api.isSimulationSuccess(sim)) throw new Error(rpc.Api.isSimulationError(sim) ? sim.error : "Simulation failed");
      return rpc.assembleTransaction(tx, withHeadroom(sim)).build().toXDR();
    } catch (err) {
      throw toNemaError(err);
    }
  }

  /** Unsigned deposit transaction for `from`. `assets` is in stroops. */
  async buildDeposit(from: string, assets: bigint): Promise<string> {
    if (assets <= 0n) throw new NemaError("Enter an amount greater than zero.", "invalid_amount");
    const minShares = withSlippage(await this.previewDeposit(assets));
    return this.prepare(from, this.vault.call("deposit", addressVal(from), i128(assets), i128(minShares)));
  }

  /** Unsigned withdrawal transaction for `from`. `shares` is in stroops of nUSDT0. */
  async buildWithdraw(from: string, shares: bigint): Promise<string> {
    if (shares <= 0n) throw new NemaError("Enter an amount greater than zero.", "invalid_amount");
    const minAssets = withSlippage(await this.previewWithdraw(shares));
    return this.prepare(from, this.vault.call("withdraw", addressVal(from), i128(shares), i128(minAssets)));
  }

  /** Unsigned classic transaction adding the missing trustlines, or null when none are missing. */
  async buildTrustlines(address: string, status?: AccountStatus): Promise<string | null> {
    const current = status ?? (await this.getAccountStatus(address));
    if (current.hasUsdt0Trustline && current.hasNusdt0Trustline) return null;
    const account = await this.horizon.loadAccount(address);
    const builder = new TransactionBuilder(account, { fee: BASE_FEE, networkPassphrase: this.config.networkPassphrase }).setTimeout(120);
    if (!current.hasUsdt0Trustline) builder.addOperation(Operation.changeTrust({ asset: this.usdt0 }));
    if (!current.hasNusdt0Trustline) builder.addOperation(Operation.changeTrust({ asset: this.nusdt0 }));
    return builder.build().toXDR();
  }

  // --- Sign and submit ---------------------------------------------------------

  private requireSigner(signer?: NemaSigner): NemaSigner {
    const s = signer ?? this.signer;
    if (!s) throw new NemaError("Connect a wallet first.", "no_signer");
    return s;
  }

  private async sign(signer: NemaSigner, xdr: string, address: string): Promise<string> {
    try {
      return await signer.signTransaction(xdr, { networkPassphrase: this.config.networkPassphrase, address });
    } catch (err) {
      throw toNemaError(err);
    }
  }

  /** Sends a signed Soroban transaction and waits until it lands. Returns the hash. */
  async submitSoroban(signedXdr: string): Promise<string> {
    try {
      const tx = TransactionBuilder.fromXDR(signedXdr, this.config.networkPassphrase);
      const sent = await this.rpc.sendTransaction(tx);
      if (sent.status === "ERROR" || sent.status === "TRY_AGAIN_LATER") throw new Error("The network rejected the transaction");
      const final = await this.rpc.pollTransaction(sent.hash, { attempts: 30 });
      if (final.status !== rpc.Api.GetTransactionStatus.SUCCESS) throw new Error(`Transaction ${final.status.toLowerCase()}`);
      return sent.hash;
    } catch (err) {
      throw toNemaError(err);
    }
  }

  private async run(
    build: (address: string) => Promise<string>,
    submit: (signed: string) => Promise<string>,
    opts: TxOptions & { signer?: NemaSigner },
  ): Promise<TxResult> {
    const signer = this.requireSigner(opts.signer);
    try {
      opts.onPhase?.("building");
      const address = await signer.getAddress();
      const xdr = await build(address);
      opts.onPhase?.("signing");
      const signed = await this.sign(signer, xdr, address);
      opts.onPhase?.("submitting");
      return { hash: await submit(signed), address };
    } catch (err) {
      throw toNemaError(err);
    }
  }

  /** Builds, signs (through the signer) and submits a deposit of `assets` stroops of USDT0. */
  deposit(assets: bigint, opts: TxOptions & { signer?: NemaSigner } = {}): Promise<TxResult> {
    return this.run((a) => this.buildDeposit(a, assets), (s) => this.submitSoroban(s), opts);
  }

  /** Builds, signs and submits a withdrawal of `shares` stroops of nUSDT0. */
  withdraw(shares: bigint, opts: TxOptions & { signer?: NemaSigner } = {}): Promise<TxResult> {
    return this.run((a) => this.buildWithdraw(a, shares), (s) => this.submitSoroban(s), opts);
  }

  /**
   * Adds the missing USDT0 / nUSDT0 trustlines (one classic transaction). Soroban calls must be
   * alone in their transaction, so this runs once, before the first deposit. Resolves to null
   * when nothing was missing.
   */
  async setupAccount(opts: TxOptions & { signer?: NemaSigner } = {}): Promise<TxResult | null> {
    const signer = this.requireSigner(opts.signer);
    try {
      opts.onPhase?.("building");
      const address = await signer.getAddress();
      const xdr = await this.buildTrustlines(address);
      if (!xdr) return null;
      opts.onPhase?.("signing");
      const signed = await this.sign(signer, xdr, address);
      opts.onPhase?.("submitting");
      const sent = await this.horizon.submitTransaction(TransactionBuilder.fromXDR(signed, this.config.networkPassphrase));
      return { hash: sent.hash, address };
    } catch (err) {
      throw toNemaError(err);
    }
  }
}
