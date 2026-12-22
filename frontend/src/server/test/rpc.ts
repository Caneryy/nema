/** Mutable RPC/Horizon doubles. Tests rewrite these between cases. */

export const rpc = {
  reads: {} as Record<string, unknown>,
  readImpl: null as null | ((contractId: string, method: string, args?: unknown[]) => Promise<unknown>),
  invokes: [] as { contractId: string; method: string }[],
  invokeImpl: null as null | ((method: string) => Promise<{ hash: string; result: unknown }>),
  eventPages: [] as Array<{ events: unknown[]; cursor: string; latestLedger: number }>,
  latestLedger: 100,
  oldestLedger: 1,
  eventsError: null as Error | null,
};

export const horizon = {
  accounts: new Map<string, { balances: Array<Record<string, string>> }>(),
  submitImpl: null as null | (() => Promise<{ hash: string }>),
  submitted: 0,
};

export function resetRpc() {
  rpc.reads = {
    share_price: 10_000_000n,
    total_assets: 1_000_000_000n,
    total_shares: 1_000_000_000n,
  };
  rpc.readImpl = null;
  rpc.invokes = [];
  rpc.invokeImpl = null;
  rpc.eventPages = [];
  rpc.latestLedger = 100;
  rpc.oldestLedger = 1;
  rpc.eventsError = null;
  horizon.accounts = new Map();
  horizon.submitImpl = null;
  horizon.submitted = 0;
}

export async function read(contractId: string, method: string, args: unknown[] = []) {
  if (rpc.readImpl) return rpc.readImpl(contractId, method, args);
  if (method in rpc.reads) return rpc.reads[method];
  throw new Error(`unmocked read ${method}`);
}

export async function invoke(_signer: unknown, contractId: string, method: string) {
  rpc.invokes.push({ contractId, method });
  if (rpc.invokeImpl) return rpc.invokeImpl(method);
  return { hash: "tx", result: 1n };
}

export const server = {
  async getLatestLedger() {
    return { sequence: rpc.latestLedger };
  },
  async getHealth() {
    return { oldestLedger: rpc.oldestLedger };
  },
  async getEvents() {
    if (rpc.eventsError) throw rpc.eventsError;
    return rpc.eventPages.shift() ?? { events: [], cursor: cursorFor(rpc.latestLedger), latestLedger: rpc.latestLedger };
  },
};

export function cursorFor(ledger: number) {
  return `${BigInt(ledger) << 32n}-0`;
}

export function serialize<T>(value: T): unknown {
  return JSON.parse(JSON.stringify(value, (_, v) => (typeof v === "bigint" ? v.toString() : v)));
}
