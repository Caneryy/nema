/** In-memory stand-in for the Supabase query builder used by the server modules. */

type Row = Record<string, unknown>;

export const VAULT = "CBL625ONM5QCDPYCZXNWSAWUCECTMUT5HH2HRHZWC6INBJHQYU6PR7KJ";

const tables = new Map<string, Row[]>();

const table = (name: string) => {
  if (!tables.has(name)) tables.set(name, []);
  return tables.get(name)!;
};

const conflictKey = (row: Row) => (row.id != null ? "id" : row.key != null ? "key" : null);

const cmp = (a: unknown, b: unknown) => {
  if (typeof a === "number" || typeof b === "number" || typeof a === "bigint" || typeof b === "bigint") {
    return Number(a) - Number(b);
  }
  const left = String(a ?? "");
  const right = String(b ?? "");
  return left < right ? -1 : left > right ? 1 : 0;
};

const same = (a: unknown, b: unknown) => a === b || String(a) === String(b);

export function resetMemoryDb() {
  tables.clear();
}

export function seed(name: string, rows: Row[]) {
  table(name).push(...rows.map((row) => ({ ...row })));
}

export function rowsOf(name: string) {
  return table(name).map((row) => ({ ...row }));
}

export function must<T>({ data, error }: { data: T; error: { message: string } | null }): T {
  if (error) throw new Error(`supabase: ${error.message}`);
  return data;
}

export function memoryDb() {
  return { from };
}

function from(name: string) {
  const state: {
    op: "select" | "insert" | "upsert" | "update";
    payload: Row | Row[] | null;
    ignoreDuplicates: boolean;
    filters: Array<(row: Row) => boolean>;
    orders: Array<{ col: string; asc: boolean }>;
    range: [number, number] | null;
    limit: number | null;
    returning: boolean;
  } = {
    op: "select",
    payload: null,
    ignoreDuplicates: false,
    filters: [],
    orders: [],
    range: null,
    limit: null,
    returning: false,
  };

  const matched = () => table(name).filter((row) => state.filters.every((filter) => filter(row)));

  const project = (rows: Row[]) => {
    let out = rows.map((row) => ({ ...row }));
    for (const order of [...state.orders].reverse()) {
      out.sort((a, b) => (order.asc ? cmp(a[order.col], b[order.col]) : cmp(b[order.col], a[order.col])));
    }
    if (state.range) out = out.slice(state.range[0], state.range[1] + 1);
    if (state.limit != null) out = out.slice(0, state.limit);
    return out;
  };

  const exec = async () => {
    if (state.op === "insert") {
      const incoming = (Array.isArray(state.payload) ? state.payload : [state.payload!]).map((row) => ({ ...row }));
      table(name).push(...incoming);
      return { data: state.returning ? incoming : null, error: null };
    }
    if (state.op === "upsert") {
      const incoming = (Array.isArray(state.payload) ? state.payload : [state.payload!]).map((row) => ({ ...row }));
      for (const row of incoming) {
        const key = conflictKey(row);
        const existing = key ? table(name).find((item) => same(item[key], row[key])) : undefined;
        if (existing) {
          if (!state.ignoreDuplicates) Object.assign(existing, row);
        } else {
          table(name).push(row);
        }
      }
      return { data: state.returning ? incoming : null, error: null };
    }
    if (state.op === "update") {
      const hit = matched();
      for (const row of hit) Object.assign(row, state.payload);
      return { data: state.returning ? hit.map((row) => ({ ...row })) : null, error: null };
    }
    return { data: project(matched()), error: null };
  };

  const api = {
    select() {
      state.returning = true;
      return api;
    },
    insert(payload: Row | Row[]) {
      state.op = "insert";
      state.payload = payload;
      return api;
    },
    upsert(payload: Row | Row[], opts?: { ignoreDuplicates?: boolean }) {
      state.op = "upsert";
      state.payload = payload;
      state.ignoreDuplicates = Boolean(opts?.ignoreDuplicates);
      return api;
    },
    update(payload: Row) {
      state.op = "update";
      state.payload = payload;
      return api;
    },
    eq(col: string, value: unknown) {
      state.filters.push((row) => same(row[col], value));
      return api;
    },
    gte(col: string, value: unknown) {
      state.filters.push((row) => cmp(row[col], value) >= 0);
      return api;
    },
    lt(col: string, value: unknown) {
      state.filters.push((row) => cmp(row[col], value) < 0);
      return api;
    },
    in(col: string, values: unknown[]) {
      state.filters.push((row) => values.some((value) => same(row[col], value)));
      return api;
    },
    order(col: string, opts?: { ascending?: boolean }) {
      state.orders.push({ col, asc: opts?.ascending !== false });
      return api;
    },
    range(from: number, to: number) {
      state.range = [from, to];
      return api;
    },
    limit(n: number) {
      state.limit = n;
      return api;
    },
    async maybeSingle() {
      const { data, error } = await exec();
      const rows = (data ?? []) as Row[];
      return { data: rows[0] ?? null, error };
    },
    async single() {
      const { data, error } = await exec();
      const rows = (data ?? []) as Row[];
      if (rows.length !== 1) return { data: null, error: { message: "expected one row" } };
      return { data: rows[0], error: null };
    },
    then<T>(resolve: (value: { data: unknown; error: null }) => T, reject?: (reason: unknown) => T) {
      return exec().then(resolve, reject);
    },
  };

  return api;
}

const kvStore = new Map<string, unknown>();
const leases = new Map<string, number>();

export function resetKv() {
  kvStore.clear();
  leases.clear();
}

export const kv = {
  async get<T>(key: string): Promise<T | undefined> {
    return kvStore.get(key) as T | undefined;
  },
  async set(key: string, value: unknown) {
    kvStore.set(key, value);
  },
  async lease(key: string, ttlMs: number): Promise<boolean> {
    const now = Date.now();
    const last = leases.get(key);
    if (last != null && now - last < ttlMs) return false;
    leases.set(key, now);
    return true;
  },
};

export function holdLease(key: string) {
  leases.set(key, Date.now());
}
