/** Vault error codes (contracts/vault/src/errors.rs) in plain words. */
const VAULT_ERRORS: Record<number, string> = {
  2: "Enter an amount greater than zero.",
  4: "Deposits are paused. Withdrawals stay open.",
  5: "Deposits are on hold: the USDT0 price guard is tripped.",
  6: "Price moved beyond your slippage limit. Try again.",
  7: "Amount too small to mint a share.",
  8: "The first deposit must be larger.",
  9: "You don't have that many nUSDT0.",
  10: "Not enough liquidity right now. Try a smaller amount.",
  23: "A strategy isn't answering. It will be reported shortly; try again in a few minutes.",
  24: "Deposits are closed while a strategy isn't answering. Withdrawals stay open.",
};

export type NemaErrorCode = "contract" | "trustline" | "network" | "balance" | "rejected" | "no_signer" | "invalid_amount" | "unavailable" | "unknown";

export class NemaError extends Error {
  constructor(
    message: string,
    readonly code: NemaErrorCode,
    readonly cause?: unknown,
  ) {
    super(message);
    this.name = "NemaError";
  }
}

/** Maps any thrown value (RPC, wallet or contract) to a NemaError with a message fit for end users. */
export function toNemaError(err: unknown): NemaError {
  if (err instanceof NemaError) return err;
  const text = typeof err === "string" ? err : err instanceof Error ? err.message : JSON.stringify(err);
  const contractCode = text.match(/Error\(Contract, #(\d+)\)/)?.[1];
  if (contractCode && VAULT_ERRORS[Number(contractCode)]) {
    return new NemaError(VAULT_ERRORS[Number(contractCode)]!, "contract", err);
  }
  if (/trustline|TrustLine/i.test(text)) return new NemaError("A trustline is missing. Complete the account setup first.", "trustline", err);
  if (/passphrase|wrong network|network mismatch|different network/i.test(text)) {
    return new NemaError("Your wallet is on a different network. Switch it to the network this widget uses and try again.", "network", err);
  }
  if (/balance|underfunded/i.test(text)) return new NemaError("Insufficient balance.", "balance", err);
  if (/reject|declin|denied|cancel/i.test(text)) return new NemaError("Request cancelled in your wallet.", "rejected", err);
  return new NemaError("Something went wrong. Please try again.", "unknown", err);
}
