/**
 * The only thing the SDK needs from a wallet. The SDK never sees a private key: it builds an
 * unsigned transaction, hands the XDR to the signer and submits whatever comes back.
 */
export interface NemaSigner {
  /** Public key (G...) of the account that signs and owns the position. */
  getAddress(): Promise<string>;
  /** Signs a transaction envelope XDR and returns the signed envelope XDR. */
  signTransaction(xdr: string, opts: { networkPassphrase: string; address: string }): Promise<string>;
}

/** The slice of Stellar Wallets Kit's static API that `fromWalletsKit` uses. */
export interface WalletsKitLike {
  getAddress(): Promise<{ address: string }>;
  signTransaction(xdr: string, opts?: { networkPassphrase?: string; address?: string }): Promise<{ signedTxXdr: string }>;
}

/** Adapts Stellar Wallets Kit (`StellarWalletsKit`) to a NemaSigner. */
export function fromWalletsKit(kit: WalletsKitLike): NemaSigner {
  return {
    getAddress: async () => (await kit.getAddress()).address,
    signTransaction: async (xdr, { networkPassphrase, address }) =>
      (await kit.signTransaction(xdr, { networkPassphrase, address })).signedTxXdr,
  };
}
