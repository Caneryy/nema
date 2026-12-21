export interface NemaAsset {
  code: string;
  issuer: string;
  /** Stellar Asset Contract id. */
  contract: string;
}

export interface NemaConfig {
  network: "testnet" | "mainnet";
  rpcUrl: string;
  horizonUrl: string;
  networkPassphrase: string;
  /** Any funded account; used only as the source of read-only simulations. */
  readAccount: string;
  assets: { usdt0: NemaAsset; nusdt0: NemaAsset };
  contracts: { vault: string };
}

/**
 * The public testnet deployment (mirrors `deployments/testnet.json`; a test keeps the two in
 * sync). USDT0 here is a mock asset: real USDT0 only exists on mainnet.
 */
export const testnetConfig: NemaConfig = {
  network: "testnet",
  rpcUrl: "https://soroban-testnet.stellar.org",
  horizonUrl: "https://horizon-testnet.stellar.org",
  networkPassphrase: "Test SDF Network ; September 2015",
  readAccount: "GA44WBPB5A7BVCQI6P7YTFU46HZ5EO2VURYJBB3HTC3KQUHA3QX25PZP",
  assets: {
    usdt0: {
      code: "USDT0",
      issuer: "GB3CRPHKNHORDM5JUOINSEWSW5KG523HBTU3QVN27QDPFFDIZSITQDXI",
      contract: "CDF5YTD2L5NC2FMZDEAHNSZHNTQPJDMG4JGDNWS625JB4PDLR5UF4SLC",
    },
    nusdt0: {
      code: "nUSDT0",
      issuer: "GD4TUYJKZ37PUCLWUQXHCMTFJCKHIIAU5QDOFS7SIPHXYGZSY7T4JHCJ",
      contract: "CD3VOXPH5F2MHIPH6F4IJ6U7GQDAO7BPCRNAMXPZUGHL3CIFD4MGIXXP",
    },
  },
  contracts: { vault: "CBL625ONM5QCDPYCZXNWSAWUCECTMUT5HH2HRHZWC6INBJHQYU6PR7KJ" },
};

export const DECIMALS = 7;
/** Slippage tolerance applied to previews (0.5%), same as the Nema app. */
export const SLIPPAGE_BPS = 50n;
