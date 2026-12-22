import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { EventStore, FaucetStore, KvStore, ServerStore, Snapshot, SnapshotStore, VaultEvent } from "./store";

const MAX_SNAPSHOTS = 10_000;
const MAX_EVENTS = 500;

function jsonFile<T>(file: string, fallback: T) {
  return {
    load(): T {
      try {
        return JSON.parse(readFileSync(file, "utf8")) as T;
      } catch {
        return fallback;
      }
    },
    save(value: T) {
      writeFileSync(`${file}.tmp`, JSON.stringify(value));
      renameSync(`${file}.tmp`, file);
    },
  };
}

function createKv(): KvStore {
  const values = new Map<string, unknown>();
  const leases = new Map<string, number>();
  return {
    async get<T>(key: string) {
      return values.get(key) as T | undefined;
    },
    async set(key: string, value: unknown) {
      values.set(key, value);
    },
    async lease(key: string, ttlMs: number) {
      const now = Date.now();
      const prev = leases.get(key) ?? 0;
      if (now - prev < ttlMs) return false;
      leases.set(key, now);
      return true;
    },
  };
}

function createSnapshots(file?: string): SnapshotStore {
  const persist = file ? jsonFile<Snapshot[]>(file, []) : undefined;
  let points = persist?.load() ?? [];
  return {
    async insert(snapshot) {
      points.push(snapshot);
      if (points.length > MAX_SNAPSHOTS) points = points.slice(-MAX_SNAPSHOTS);
      persist?.save(points);
    },
    async list(sinceMs) {
      return points.filter((p) => p.t >= sinceMs);
    },
    async first() {
      return points[0];
    },
    async last() {
      return points.at(-1);
    },
  };
}

function createEvents(file?: string): EventStore {
  const persist = file ? jsonFile<{ cursor?: string; events: VaultEvent[] }>(file, { events: [] }) : undefined;
  const state = persist?.load() ?? { events: [] as VaultEvent[] };
  const save = () => persist?.save(state);

  return {
    async getCursor() {
      return state.cursor;
    },
    async setCursor(cursor) {
      state.cursor = cursor;
      save();
    },
    async upsert(rows) {
      const seen = new Set(state.events.map((e) => e.id));
      for (const row of rows) {
        if (seen.has(row.id)) continue;
        state.events.push(row);
        seen.add(row.id);
      }
      state.events = state.events.slice(-MAX_EVENTS);
      save();
    },
    async recent(limit, kinds, account) {
      const list = state.events.filter((e) => kinds.includes(e.kind) && (!account || e.account === account));
      return list.slice(-limit).reverse();
    },
    async forAccount(account, kinds, limit) {
      return state.events.filter((e) => e.account === account && kinds.includes(e.kind)).slice(0, limit);
    },
  };
}

function createFaucet(): FaucetStore {
  const last = new Map<string, number>();
  return {
    async claim(key, now, cooldownMs) {
      const prev = last.get(key) ?? 0;
      if (now.getTime() - prev < cooldownMs) {
        const minutes = Math.ceil((prev + cooldownMs - now.getTime()) / 60_000);
        return `Try again in ${Math.max(1, minutes)} min`;
      }
      last.set(key, now.getTime());
      return null;
    },
    async release(keys) {
      for (const key of keys) last.set(key, 0);
    },
  };
}

/** In-process store. Pass `dataDir` to persist snapshots and events as JSON files. */
export function createMemoryStore(opts: { vault: string; dataDir?: string }): ServerStore {
  if (opts.dataDir) mkdirSync(opts.dataDir, { recursive: true });
  const snapshotFile = opts.dataDir ? join(opts.dataDir, `snapshots-${opts.vault}.json`) : undefined;
  const activityFile = opts.dataDir ? join(opts.dataDir, `activity-${opts.vault}.json`) : undefined;
  return {
    kv: createKv(),
    snapshots: createSnapshots(snapshotFile),
    events: createEvents(activityFile),
    faucet: createFaucet(),
  };
}
