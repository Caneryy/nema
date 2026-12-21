import testnet from "@/config/testnet.json";
import type { Deployment } from "@/config/network.mts";

let browserDeployment: Deployment | undefined;

const profile = (): Deployment => {
  if (typeof document !== "undefined") {
    if (browserDeployment) return browserDeployment;
    const node = document.getElementById("nema-deployment");
    if (!node?.textContent) throw new Error("The server did not publish a deployment configuration.");
    browserDeployment = JSON.parse(node.textContent) as Deployment;
    return browserDeployment;
  }
  // Client components pre-render with the same server-selected settings.
  const network = process.env.NEMA_NETWORK;
  const override = network === "mainnet" ? process.env.NEMA_MAINNET_DEPLOYMENT_JSON : process.env.NEMA_TESTNET_DEPLOYMENT_JSON;
  return override ? JSON.parse(override) as Deployment : testnet;
};

export const config = {
  /** Same origin by default: the API lives in this Next.js app under /api. */
  apiUrl: process.env.NEXT_PUBLIC_API_URL ?? "",
  get network() { return profile().network; },
  get networkPassphrase() { return profile().networkPassphrase; },
  get horizonUrl() { return profile().horizonUrl; },
  get admin() { return profile().admin; },
  get vault() { return profile().vault; },
  get rpcUrl() { return profile().rpcUrl; },
  get assets() { return profile().assets; },
  get contracts() { return profile().contracts; },
};

export const DECIMALS = 7;
export const ONE = 10n ** BigInt(DECIMALS);

/** Slippage tolerance applied to deposit/withdraw previews (0.5%). */
export const SLIPPAGE_BPS = 50n;

export const explorer = {
  contract: (id: string) => `https://stellar.expert/explorer/${config.network === "mainnet" ? "public" : "testnet"}/contract/${id}`,
  account: (id: string) => `https://stellar.expert/explorer/${config.network === "mainnet" ? "public" : "testnet"}/account/${id}`,
  tx: (hash: string) => `https://stellar.expert/explorer/${config.network === "mainnet" ? "public" : "testnet"}/tx/${hash}`,
};
