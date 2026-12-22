import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { config } from "./config";
import type { EventStore, FaucetStore, KvStore, ServerStore, Snapshot, SnapshotStore, VaultEvent } from "./store";

let client: SupabaseClient | undefined;

/** Server-side Supabase client (service role). Never imported by client code. */
export function db(): SupabaseClient {
  if (!client) {
    if (!config.supabaseUrl || !config.SUPABASE_SERVICE_ROLE_KEY) {
      throw new Error("Supabase is not configured (SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY)");
    }
    client = createClient(config.supabaseUrl, config.SUPABASE_SERVICE_ROLE_KEY, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
  }
  return client;
}

/** Every row is namespaced by vault so a fresh deployment starts clean. */
export const VAULT = config.deployment.contracts.vault;

/** Throws on a Supabase error, otherwise returns the data. */
export function must<T>({ data, error }: { data: T; error: { message: string } | null }): T {
  if (error) throw new Error(`supabase: ${error.message}`);
  return data;
}

interface SnapshotRow {
  t: number;
  share_price: string;
  total_assets: string;
  total_shares: string;
}

interface EventRow {
  id: string;
  kind: VaultEvent["kind"];
  account: string | null;
  data: Record<string, string>;
  tx_hash: string;
  at: string;
}

const toSnapshot = (r: SnapshotRow): Snapshot => ({
  t: Number(r.t),
  sharePrice: r.share_price,
  totalAssets: r.total_assets,
  totalShares: r.total_shares,
});

const toEvent = (r: EventRow): VaultEvent => ({
  id: r.id,
  kind: r.kind,
  account: r.account ?? undefined,
  data: r.data,
  txHash: r.tx_hash,
  at: r.at,
});

function createKv(): KvStore {
  return {
    async get<T>(key: string) {
      const row = must(await db().from("kv").select("value").eq("key", `${VAULT}:${key}`).maybeSingle());
      return (row?.value as T | undefined) ?? undefined;
    },
    async set(key: string, value: unknown) {
      must(await db().from("kv").upsert({ key: `${VAULT}:${key}`, value, updated_at: new Date().toISOString() }));
    },
    /**
     * Takes a lease on `key` if nobody took it in the last `ttlMs`. Atomic in
     * Postgres, so concurrent serverless instances never both get it.
     */
    async lease(key: string, ttlMs: number) {
      const id = `${VAULT}:${key}`;
      const now = new Date();
      const cutoff = new Date(now.getTime() - ttlMs).toISOString();
      await db().from("kv").upsert({ key: id, value: {}, updated_at: new Date(0).toISOString() }, { ignoreDuplicates: true });
      const taken = must(
        await db().from("kv").update({ updated_at: now.toISOString() }).eq("key", id).lt("updated_at", cutoff).select("key"),
      );
      return (taken ?? []).length > 0;
    },
  };
}

function createSnapshots(): SnapshotStore {
  const pick = async (ascending: boolean) =>
    must(
      await db()
        .from("snapshots")
        .select("t, share_price, total_assets, total_shares")
        .eq("vault", VAULT)
        .order("t", { ascending })
        .limit(1)
        .maybeSingle(),
    ) as SnapshotRow | null;

  return {
    async insert(snapshot) {
      must(
        await db().from("snapshots").insert({
          vault: VAULT,
          t: snapshot.t,
          share_price: snapshot.sharePrice,
          total_assets: snapshot.totalAssets,
          total_shares: snapshot.totalShares,
        }),
      );
    },
    async list(sinceMs) {
      const rows: SnapshotRow[] = [];
      for (let from = 0; ; from += 1000) {
        const page = must(
          await db()
            .from("snapshots")
            .select("t, share_price, total_assets, total_shares")
            .eq("vault", VAULT)
            .gte("t", sinceMs)
            .order("t")
            .range(from, from + 999),
        ) as SnapshotRow[];
        rows.push(...page);
        if (page.length < 1000) break;
      }
      return rows.map(toSnapshot);
    },
    async first() {
      const row = await pick(true);
      return row ? toSnapshot(row) : undefined;
    },
    async last() {
      const row = await pick(false);
      return row ? toSnapshot(row) : undefined;
    },
  };
}

function createEvents(kv: KvStore): EventStore {
  return {
    async getCursor() {
      return (await kv.get<{ cursor?: string }>("activity"))?.cursor;
    },
    async setCursor(cursor) {
      await kv.set("activity", { cursor });
    },
    async upsert(events) {
      if (!events.length) return;
      must(
        await db().from("vault_events").upsert(
          events.map((e) => ({
            id: e.id,
            vault: VAULT,
            kind: e.kind,
            account: e.account ?? null,
            data: e.data,
            tx_hash: e.txHash,
            at: e.at,
          })),
          { ignoreDuplicates: true },
        ),
      );
    },
    async recent(limit, kinds, account) {
      let query = db()
        .from("vault_events")
        .select("id, kind, account, data, tx_hash, at")
        .eq("vault", VAULT)
        .in("kind", kinds)
        .order("at", { ascending: false })
        .order("id", { ascending: false })
        .limit(limit);
      if (account) query = query.eq("account", account);
      return (must(await query) as EventRow[]).map(toEvent);
    },
    async forAccount(account, kinds, limit) {
      const rows = must(
        await db()
          .from("vault_events")
          .select("id, kind, account, data, tx_hash, at")
          .eq("vault", VAULT)
          .eq("account", account)
          .in("kind", kinds)
          .order("at", { ascending: true })
          .order("id", { ascending: true })
          .limit(limit),
      ) as EventRow[];
      return rows.map(toEvent);
    },
  };
}

function createFaucet(): FaucetStore {
  return {
    async claim(key, now, cooldownMs) {
      const cutoff = new Date(now.getTime() - cooldownMs).toISOString();
      await db().from("faucet_drips").upsert({ key, last_at: new Date(0).toISOString() }, { ignoreDuplicates: true });
      const before = must(await db().from("faucet_drips").select("last_at").eq("key", key).single()) as { last_at: string };
      const taken = must(
        await db().from("faucet_drips").update({ last_at: now.toISOString() }).eq("key", key).lt("last_at", cutoff).select("key"),
      );
      if ((taken ?? []).length > 0) return null;
      const minutes = Math.ceil((new Date(before.last_at).getTime() + cooldownMs - now.getTime()) / 60_000);
      return `Try again in ${Math.max(1, minutes)} min`;
    },
    async release(keys) {
      await db().from("faucet_drips").update({ last_at: new Date(0).toISOString() }).in("key", keys);
    },
  };
}

/** Supabase-backed store used by the Vercel runtime. */
export function createSupabaseStore(): ServerStore {
  const kv = createKv();
  return {
    kv,
    snapshots: createSnapshots(),
    events: createEvents(kv),
    faucet: createFaucet(),
  };
}
