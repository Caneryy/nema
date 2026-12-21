import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { DailyAggregate } from "./aggregate";
import { CSV_COLUMNS, csvCell, stroops, toCsv } from "./csv";

const day = (over: Partial<DailyAggregate> = {}): DailyAggregate => ({
  date: "2026-03-01",
  tvl: "1235000000",
  totalShares: "1200000000",
  sharePrice: "10300000",
  snapshotAt: 0,
  tvlSource: "snapshot",
  depositors: 2,
  deposits: "1000000000",
  withdrawals: "0",
  netFlow: "1000000000",
  depositCount: 2,
  withdrawCount: 0,
  feesAccruedShares: "5",
  feesClaimedShares: "0",
  feesAccrued: "5",
  feesClaimed: "0",
  ...over,
});

describe("csv", () => {
  it("formats stroops exactly", () => {
    assert.equal(stroops("0"), "0.0000000");
    assert.equal(stroops("1"), "0.0000001");
    assert.equal(stroops("1235000000"), "123.5000000");
    assert.equal(stroops("-5"), "-0.0000005");
    assert.equal(stroops(null), "");
  });

  it("escapes commas, quotes and newlines", () => {
    assert.equal(csvCell('a,b'), '"a,b"');
    assert.equal(csvCell('say "hi"'), '"say ""hi"""');
    assert.equal(csvCell("a\nb"), '"a\nb"');
    assert.equal(csvCell(null), "");
  });

  it("neutralises spreadsheet formulas but leaves negative numbers alone", () => {
    assert.equal(csvCell("=1+1"), "'=1+1");
    assert.equal(csvCell("@SUM(A1)"), "'@SUM(A1)");
    assert.equal(csvCell("-5.0000000"), "-5.0000000");
  });

  it("writes a stable header, UTC dates and CRLF rows", () => {
    const out = toCsv([day(), day({ date: "2026-03-02", tvl: null, totalShares: null, sharePrice: null, tvlSource: "none", feesAccrued: null, feesClaimed: null })]);
    const lines = out.split("\r\n");
    assert.equal(
      lines[0],
      "date_utc,tvl_usdt0,total_shares,share_price,tvl_source,depositors,deposits_usdt0,withdrawals_usdt0,net_flow_usdt0,deposit_count,withdraw_count,fees_accrued_shares,fees_claimed_shares,fees_accrued_usdt0,fees_claimed_usdt0",
    );
    assert.equal(lines[1], "2026-03-01,123.5000000,120.0000000,1.0300000,snapshot,2,100.0000000,0.0000000,100.0000000,2,0,0.0000005,0.0000000,0.0000005,0.0000000");
    assert.equal(lines[2]!.startsWith("2026-03-02,,,,none,"), true);
    assert.equal(lines[3], "");
    assert.equal(lines[1]!.split(",").length, CSV_COLUMNS.length);
  });

  it("emits only the header for no days", () => {
    assert.equal(toCsv([]).split("\r\n").length, 2);
  });
});
