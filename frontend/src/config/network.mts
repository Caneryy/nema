export type NemaNetwork = "testnet" | "mainnet";

const passphrases: Record<NemaNetwork, string> = {
  testnet: "Test SDF Network ; September 2015",
  mainnet: "Public Global Stellar Network ; September 2015",
};

export function parseNetwork(value: string | undefined): NemaNetwork {
  if (value === undefined || value === "testnet") return "testnet";
  if (value === "mainnet") return "mainnet";
  throw new Error("NEMA_NETWORK must be testnet or mainnet.");
}

type Deployment = {
  network: string;
  networkPassphrase: string;
  deployedAt: string;
  rpcUrl: string;
  horizonUrl: string;
  admin: string;
  assets: {
    usdt0: { code: string; issuer: string; contract: string; mock: boolean };
    nusdt0: { code: string; issuer: string; contract: string };
  };
  contracts: {
    vault: string;
    strategyXoxno: string;
    lending: string;
    oracle: string;
    strategyAquarius?: string;
    aquariusPool?: string;
  };
  lending: { mock: boolean; hubId: number; spokeId: number; aprBps: number };
  vault: { feeBps: number; bufferBps: number; targetBps: number; aquariusTargetBps?: number };
};

export type { Deployment };

type StellarValidation = {
  isValidContract(id: string): boolean;
  isValidAccount(id: string): boolean;
  assetContract(code: string, issuer: string, passphrase: string): string;
};

export function verifyDeployment(deployment: Deployment, network: NemaNetwork, stellar: StellarValidation): Deployment {
  if (deployment.network !== network || deployment.networkPassphrase !== passphrases[network]) {
    throw new Error(`Deployment and passphrase must match NEMA_NETWORK=${network}.`);
  }
  for (const [label, url] of [["Horizon", deployment.horizonUrl], ["RPC", deployment.rpcUrl]] as const) {
    if (new URL(url).protocol !== "https:") throw new Error(`${label} URL must use HTTPS.`);
  }
  if (!deployment.admin || !stellar.isValidAccount(deployment.admin)) throw new Error("Invalid deployment admin.");
  for (const key of ["vault", "strategyXoxno", "lending", "oracle"] as const) {
    if (!stellar.isValidContract(deployment.contracts[key])) throw new Error(`Invalid ${key} contract ID.`);
  }
  for (const key of ["strategyAquarius", "aquariusPool"] as const) {
    const id = deployment.contracts[key];
    if (id && !stellar.isValidContract(id)) throw new Error(`Invalid ${key} contract ID.`);
  }
  for (const asset of [deployment.assets.usdt0, deployment.assets.nusdt0]) {
    if (!stellar.isValidAccount(asset.issuer) || asset.contract !== stellar.assetContract(asset.code, asset.issuer, passphrases[network])) {
      throw new Error(`The ${asset.code} contract ID does not match its issuer and the ${network} passphrase.`);
    }
  }
  if (network === "mainnet" && (deployment.assets.usdt0.mock !== false || deployment.lending.mock !== false)) {
    throw new Error("Mainnet requires live assets and lending.");
  }
  return deployment;
}

export function allowsMockControls(deployment: Pick<Deployment, "network" | "assets">): boolean {
  return deployment.network === "testnet" && deployment.assets.usdt0.mock === true;
}

export async function verifyMainnetLedger(
  deployment: Deployment,
  readNetwork: () => Promise<string>,
  readContract: (id: string) => Promise<unknown>,
) {
  if (deployment.network !== "mainnet") return;
  if (await readNetwork() !== deployment.networkPassphrase) throw new Error("RPC reports a different network.");
  const contracts = [...Object.entries(deployment.contracts).filter((entry): entry is [string, string] => Boolean(entry[1])),
    ["USDT0", deployment.assets.usdt0.contract],
    ["nUSDT0", deployment.assets.nusdt0.contract],
  ] as [string, string][];
  await Promise.all(contracts.map(async ([label, address]) => {
    try {
      await readContract(address);
    } catch (cause) {
      throw new Error(`Cannot verify ${label} contract on mainnet.`, { cause });
    }
  }));
}
