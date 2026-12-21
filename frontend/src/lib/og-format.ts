import { DECIMALS } from "./config";

/** Anything above this is treated as bad data rather than shown (1,000%). */
const MAX_APY_BPS = 100_000;
/** Hundredths of a USDT0 in 1,000T; beyond it the card shows "999T+" instead of overflowing. */
const MAX_UNITS = 10n ** 17n;

/** Net APY in basis points -> "0.76%". Null when the input is not a sane rate. */
export function formatApy(bps: unknown): string | null {
  if (typeof bps !== "number" || !Number.isFinite(bps) || bps < 0 || bps > MAX_APY_BPS) return null;
  return `${(bps / 100).toFixed(2)}%`;
}

/** Total assets in stroops -> "1.23M", "12,345" or "0.50". Null for invalid or negative input. */
export function formatTvl(stroops: unknown): string | null {
  let value: bigint;
  try {
    if (typeof stroops !== "bigint" && typeof stroops !== "string") return null;
    value = BigInt(stroops);
  } catch {
    return null;
  }
  if (value < 0n) return null;
  const units = value / 10n ** BigInt(DECIMALS - 2); // hundredths of a USDT0
  if (units >= MAX_UNITS) return "999T+";
  const steps: [bigint, string][] = [
    [10n ** 14n, "T"],
    [10n ** 11n, "B"],
    [10n ** 8n, "M"],
    [10n ** 5n, "K"],
  ];
  for (const [size, suffix] of steps) {
    if (units >= size) {
      const tenths = (units * 10n) / size; // one decimal, truncated: never overstates
      return `${tenths / 10n}${tenths % 10n ? `.${tenths % 10n}` : ""}${suffix}`;
    }
  }
  const whole = units / 100n;
  const cents = (units % 100n).toString().padStart(2, "0");
  return `${whole.toLocaleString("en-US")}.${cents}`;
}
