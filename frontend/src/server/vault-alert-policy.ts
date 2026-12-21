import { Keypair } from "@stellar/stellar-sdk";

export function alertChallenge(origin: string, vault: string, address: string, email: string, id: string, expiresAt: string) {
  return [
    "Nema vault alerts: subscribe to email notifications",
    `Site: ${origin}`,
    `Vault: ${vault}`,
    `Wallet: ${address}`,
    `Email: ${email}`,
    `Challenge: ${id}`,
    `Expires: ${expiresAt}`,
  ].join("\n");
}

export function verifyAlertSignature(address: string, message: string, signature: string) {
  try {
    return /^[A-Za-z0-9+/]{86}==$/.test(signature) &&
      Keypair.fromPublicKey(address).verifyMessage(message, Buffer.from(signature, "base64"));
  } catch {
    return false;
  }
}

export type AlertState = {
  paused: boolean;
  guard: string;
  impaired: string[];
  price: string | null;
};

export function alertTransition(previous: AlertState | null, current: AlertState, dropBps: number) {
  const messages: string[] = [];
  let price = current.price ?? previous?.price ?? null;
  if (previous) {
    if (previous.paused !== current.paused) messages.push(current.paused ? "The vault was paused." : "The vault was unpaused.");
    if (previous.guard !== current.guard) messages.push(`The peg guard changed from ${previous.guard} to ${current.guard}.`);
    for (const address of current.impaired) {
      if (!previous.impaired.includes(address)) messages.push(`Strategy ${address} was marked impaired.`);
    }
    if (previous.price !== null && current.price !== null) {
      const baseline = BigInt(previous.price);
      const latest = BigInt(current.price);
      if (baseline > 0n && (baseline - latest) * 10_000n >= baseline * BigInt(dropBps)) {
        messages.push(`The share price fell from ${baseline} to ${latest} stroops.`);
      } else if (latest < baseline) {
        // Preserve the baseline across small drops so their cumulative effect can alert.
        price = previous.price;
      }
    }
  }
  return { state: { ...current, price }, message: messages.join("\n") };
}
