import type { DailyAggregate } from "./aggregate";

/** Stroops to a fixed 7-decimal string ("12.5000000"); keeps full precision, no floats. */
export function stroops(value: string | null): string {
  if (value === null) return "";
  const n = BigInt(value);
  const abs = n < 0n ? -n : n;
  const s = abs.toString().padStart(8, "0");
  return `${n < 0n ? "-" : ""}${s.slice(0, -7)}.${s.slice(-7)}`;
}

/**
 * RFC 4180 quoting: cells containing a comma, quote, CR or LF are wrapped in
 * quotes with inner quotes doubled. Text starting with = + - @ (or a control
 * character) is prefixed with an apostrophe so spreadsheets never evaluate it;
 * plain numbers such as "-5.0000000" are left alone.
 */
export function csvCell(cell: string | number | null): string {
  let text = cell === null ? "" : String(cell);
  if (/^[=+\-@\t\r]/.test(text) && !/^-?\d+(\.\d+)?$/.test(text)) text = `'${text}`;
  return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

/** Column order is part of the contract: append new columns at the end only. */
export const CSV_COLUMNS: readonly { header: string; get: (d: DailyAggregate) => string | number | null }[] = [
  { header: "date_utc", get: (d) => d.date },
  { header: "tvl_usdt0", get: (d) => stroops(d.tvl) },
  { header: "total_shares", get: (d) => stroops(d.totalShares) },
  { header: "share_price", get: (d) => stroops(d.sharePrice) },
  { header: "tvl_source", get: (d) => d.tvlSource },
  { header: "depositors", get: (d) => d.depositors },
  { header: "deposits_usdt0", get: (d) => stroops(d.deposits) },
  { header: "withdrawals_usdt0", get: (d) => stroops(d.withdrawals) },
  { header: "net_flow_usdt0", get: (d) => stroops(d.netFlow) },
  { header: "deposit_count", get: (d) => d.depositCount },
  { header: "withdraw_count", get: (d) => d.withdrawCount },
  { header: "fees_accrued_shares", get: (d) => stroops(d.feesAccruedShares) },
  { header: "fees_claimed_shares", get: (d) => stroops(d.feesClaimedShares) },
  { header: "fees_accrued_usdt0", get: (d) => stroops(d.feesAccrued) },
  { header: "fees_claimed_usdt0", get: (d) => stroops(d.feesClaimed) },
];

/** CRLF-separated, header first, trailing newline. Dates are UTC; amounts are in whole USDT0 / shares. */
export function toCsv(days: readonly DailyAggregate[]): string {
  const lines = [CSV_COLUMNS.map((c) => csvCell(c.header)).join(",")];
  for (const d of days) lines.push(CSV_COLUMNS.map((c) => csvCell(c.get(d))).join(","));
  return `${lines.join("\r\n")}\r\n`;
}
