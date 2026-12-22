import { mock } from "node:test";
import { kv, memoryDb, must, VAULT } from "./memory-db";
import { invoke, read, serialize, server } from "./rpc";

mock.module("../db.ts", { namedExports: { db: memoryDb, must, VAULT, kv } });
mock.module("../soroban.ts", { namedExports: { read, invoke, server, serialize } });
mock.module("next/server", {
  namedExports: {
    after: (_fn: () => unknown) => {},
  },
});
