import { rpc, xdr } from "@stellar/stellar-sdk";
import { serve } from "@hono/node-server";
import { verifyMainnetLedger } from "../../frontend/src/config/network.mts";
import { startActivity } from "../../frontend/src/server/activity.ts";
import { startKeeper } from "../../frontend/src/server/keeper.ts";
import { logger } from "../../frontend/src/server/log.ts";
import { startSnapshots } from "../../frontend/src/server/snapshots.ts";
import { app } from "./api/routes.ts";
import { config } from "./config.ts";
import { initNodeRuntime } from "./runtime.ts";

initNodeRuntime();

const log = logger("nema");

const rpcServer = new rpc.Server(config.deployment.rpcUrl, { timeout: 8_000 });
await verifyMainnetLedger(
  config.deployment,
  async () => (await rpcServer.getNetwork()).passphrase,
  id => rpcServer.getContractData(id, xdr.ScVal.scvLedgerKeyContractInstance()),
);

const timers = [startSnapshots(config.SNAPSHOT_INTERVAL_SECONDS), startActivity()];
if (config.KEEPER_ENABLED) timers.push(startKeeper(config.KEEPER_INTERVAL_SECONDS));

const server = serve({ fetch: app.fetch, port: config.PORT }, ({ port }) => {
  log.info(`API on http://localhost:${port} · vault ${config.deployment.contracts.vault} (${config.deployment.network})`);
});

const shutdown = () => {
  timers.forEach(clearInterval);
  server.close(() => process.exit(0));
};
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
