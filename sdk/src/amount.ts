import { DECIMALS } from "./config.js";

/** "12.5" -> 125000000n. Returns null for anything that is not a valid amount. */
export function parseAmount(input: string): bigint | null {
  const value = input.trim().replace(",", ".");
  if (!/^\d+(\.\d*)?$|^\.\d+$/.test(value)) return null;
  const [whole = "0", fraction = ""] = value.split(".");
  if (fraction.length > DECIMALS) return null;
  return BigInt(whole || "0") * 10n ** BigInt(DECIMALS) + BigInt(fraction.padEnd(DECIMALS, "0") || "0");
}

/** 125000000n -> "12.5" (trailing zeros trimmed). */
export function formatAmount(stroops: bigint, maxDecimals = 4): string {
  const negative = stroops < 0n;
  const abs = negative ? -stroops : stroops;
  const base = 10n ** BigInt(DECIMALS);
  const fraction = (abs % base).toString().padStart(DECIMALS, "0").slice(0, maxDecimals).replace(/0+$/, "");
  const whole = (abs / base).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return `${negative ? "-" : ""}${whole}${fraction ? `.${fraction}` : ""}`;
}
