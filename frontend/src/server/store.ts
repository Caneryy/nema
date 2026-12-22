/** Persistence used by the keeper, indexer and faucet. */

export interface Snapshot {
  t: number;
  sharePrice: string;
  totalAssets: string;
  totalShares: string;
}

export interface VaultEvent {
  id: string;
  kind: "deposit" | "withdraw" | "rebalance" | "harvest" | "fees_claimed";
  account?: string;
  data: Record<string, string>;
  txHash: string;
  at: string;
}

export interface KvStore {
  get<T>(key: string): Promise<T | undefined>;
  set(key: string, value: unknown): Promise<void>;
  /** Takes a lease on `key` if nobody took it in the last `ttlMs`. */
  lease(key: string, ttlMs: number): Promise<boolean>;
}

export interface SnapshotStore {
  insert(snapshot: Snapshot): Promise<void>;
  list(sinceMs: number): Promise<Snapshot[]>;
  first(): Promise<Snapshot | undefined>;
  last(): Promise<Snapshot | undefined>;
}

export interface EventStore {
  getCursor(): Promise<string | undefined>;
  setCursor(cursor: string | undefined): Promise<void>;
  upsert(events: VaultEvent[]): Promise<void>;
  recent(limit: number, kinds: VaultEvent["kind"][], account?: string): Promise<VaultEvent[]>;
  forAccount(account: string, kinds: VaultEvent["kind"][], limit: number): Promise<VaultEvent[]>;
}

export interface FaucetStore {
  /**
   * Claims the cooldown slot for `key`. Returns null on success, otherwise a
   * wait message. Succeeds only if the last drip is older than `cooldownMs`.
   */
  claim(key: string, now: Date, cooldownMs: number): Promise<string | null>;
  release(keys: string[]): Promise<void>;
}

export interface ServerStore {
  kv: KvStore;
  snapshots: SnapshotStore;
  events: EventStore;
  faucet: FaucetStore;
}

let current: ServerStore | undefined;

export function initStore(store: ServerStore) {
  current = store;
}

export function getStore(): ServerStore {
  if (!current) throw new Error("Server store is not initialized");
  return current;
}

export function isStoreReady() {
  return current !== undefined;
}

/** Shared key/value state: keeper timestamps, indexer cursor, tick lock. */
export const kv: KvStore = {
  get: (key) => getStore().kv.get(key),
  set: (key, value) => getStore().kv.set(key, value),
  lease: (key, ttlMs) => getStore().kv.lease(key, ttlMs),
};
