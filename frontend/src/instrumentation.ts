export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const { loadServerDeployment } = await import("./config/server-deployment");
  const deployment = loadServerDeployment();
  if (deployment.network !== "mainnet" || process.env.NEXT_PHASE === "phase-production-build") return;

  const [{ rpc, xdr }, { verifyMainnetLedger }] = await Promise.all([
    import("@stellar/stellar-sdk"),
    import("./config/network.mts"),
  ]);
  const server = new rpc.Server(deployment.rpcUrl, { timeout: 8_000 });
  await verifyMainnetLedger(
    deployment,
    async () => (await server.getNetwork()).passphrase,
    id => server.getContractData(id, xdr.ScVal.scvLedgerKeyContractInstance()),
  );
}
