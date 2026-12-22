/** Indexes vault contract events (deposits, withdrawals, rebalances, harvests, fee claims). */
import { type rpc, scValToNative } from "@stellar/stellar-sdk";
import { logger } from "./log";
import { getConfig } from "./runtime";
import { getRpc } from "./soroban";
import { getStore, type VaultEvent } from "./store";

export type { VaultEvent };

const KINDS = new Set<VaultEvent["kind"]>(["deposit", "withdraw", "rebalance", "harvest", "fees_claimed"]);
const LOOKBACK_LEDGERS = 100_000; // ~5.8 days, about what testnet RPC retains
const PAGE_SIZE = 200;
const MAX_PAGES = 30;
const POLL_MS = 15_000;
const FRESH_MS = 15_000;
const log = logger("activity");

function stringify(value: unknown): Record<string, string> {
  if (value === null || typeof value !== "object") return { value: String(value) };
  return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, String(v)]));
}

/** Ledger sequence encoded in the high 32 bits of an event cursor. */
const cursorLedger = (cursor: string) => Number(BigInt(cursor.split("-")[0] ?? "0") >> 32n);

async function fetchPage(cursor: string | undefined) {
  const vault = getConfig().deployment.contracts.vault;
  const filters = [{ type: "contract" as const, contractIds: [vault] }];
  const server = getRpc();
  if (cursor) return server.getEvents({ filters, cursor, limit: PAGE_SIZE });

  const [latest, health] = await Promise.all([server.getLatestLedger(), server.getHealth()]);
  const startLedger = Math.max(health.oldestLedger ?? 0, latest.sequence - LOOKBACK_LEDGERS);
  return server.getEvents({ filters, startLedger, limit: PAGE_SIZE });
}

function toEvents(events: rpc.Api.EventResponse[]): VaultEvent[] {
  return events.flatMap((ev) => {
    const [head, second] = ev.topic.map((t) => scValToNative(t));
    if (!KINDS.has(head)) return [];
    return [
      {
        id: ev.id,
        kind: head,
        account: typeof second === "string" ? second : undefined,
        data: stringify(scValToNative(ev.value)),
        txHash: ev.txHash,
        at: ev.ledgerClosedAt,
      },
    ];
  });
}

/** Pulls new events since the stored cursor. Idempotent: rows upsert by event id. */
export async function indexEvents() {
  const store = getStore().events;
  let cursor = await store.getCursor();
  try {
    for (let page = 0; page < MAX_PAGES; page++) {
      const res = await fetchPage(cursor);
      await store.upsert(toEvents(res.events));
      cursor = res.cursor;
      if (res.events.length < PAGE_SIZE && cursorLedger(res.cursor) >= res.latestLedger) break;
    }
  } catch (err) {
    // An expired cursor falls back to the lookback window on the next run.
    if (String(err).includes("cursor")) cursor = undefined;
    else throw err;
  } finally {
    await store.setCursor(cursor);
  }
}

let lastIndexed = 0;
let indexing: Promise<void> | undefined;

/**
 * Catches up on new events before a read, at most every 15s per instance,
 * so a user's deposit shows up right away instead of at the next cron round.
 */
export async function indexIfStale() {
  if (Date.now() - lastIndexed < FRESH_MS) return indexing;
  lastIndexed = Date.now();
  indexing = indexEvents().finally(() => (indexing = undefined));
  return indexing;
}

export async function recentActivity(limit: number, kinds: VaultEvent["kind"][], account?: string) {
  return getStore().events.recent(limit, kinds, account);
}

export interface PositionSummary {
  /** All-time USDT0 deposited / withdrawn, in stroops. */
  deposited: string;
  withdrawn: string;
  /** All-time nUSDT0 received / returned, in stroops. */
  sharesIn: string;
  sharesOut: string;
  firstAt: string | null;
  /** Every deposit and withdrawal, oldest first (for the earnings chart). */
  events: VaultEvent[];
}

/** A wallet's lifetime totals with the vault, from its indexed events. */
export async function positionSummary(account: string): Promise<PositionSummary> {
  const events = await getStore().events.forAccount(account, ["deposit", "withdraw"], 1000);
  const sum = (kind: VaultEvent["kind"], field: "assets" | "shares") =>
    events.filter((e) => e.kind === kind).reduce((total, e) => total + BigInt(e.data[field] ?? "0"), 0n).toString();
  return {
    deposited: sum("deposit", "assets"),
    withdrawn: sum("withdraw", "assets"),
    sharesIn: sum("deposit", "shares"),
    sharesOut: sum("withdraw", "shares"),
    firstAt: events[0]?.at ?? null,
    events,
  };
}

export function startActivity() {
  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      await indexEvents();
    } catch (err) {
      log.warn("poll failed", String(err));
    } finally {
      running = false;
    }
  };
  tick();
  return setInterval(tick, POLL_MS);
}
