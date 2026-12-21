import assert from "node:assert/strict";
import { test } from "node:test";
import { formatApy, formatTvl } from "./og-format";

const usdt0 = (n: bigint) => n * 10_000_000n;

test("formatApy renders basis points as a percentage", () => {
  assert.equal(formatApy(76), "0.76%");
  assert.equal(formatApy(0), "0.00%");
  assert.equal(formatApy(1234), "12.34%");
  assert.equal(formatApy(100_000), "1000.00%");
});

test("formatApy rejects values that are not a sane rate", () => {
  for (const bad of [NaN, Infinity, -1, 100_001, "76", null, undefined, {}]) assert.equal(formatApy(bad), null);
});

test("formatTvl formats small, thousand, million, billion and trillion amounts", () => {
  assert.equal(formatTvl(0n), "0.00");
  assert.equal(formatTvl(5_000_000n), "0.50");
  assert.equal(formatTvl(usdt0(12_345n)), "12.3K");
  assert.equal(formatTvl(usdt0(999n)), "999.00");
  assert.equal(formatTvl(usdt0(1_000n)), "1K");
  assert.equal(formatTvl(usdt0(1_234_567n)), "1.2M");
  assert.equal(formatTvl(usdt0(2_500_000_000n)), "2.5B");
  assert.equal(formatTvl(usdt0(3_000_000_000_000n)), "3T");
});

test("formatTvl truncates instead of rounding up", () => {
  assert.equal(formatTvl(usdt0(999_999n)), "999.9K");
  assert.equal(formatTvl(usdt0(1_999_999n)), "1.9M");
});

test("formatTvl accepts strings (JSON) and bounds absurd values", () => {
  assert.equal(formatTvl("12500000000000"), "1.2M");
  assert.equal(formatTvl(usdt0(10n ** 15n)), "999T+");
  assert.equal(formatTvl(10n ** 40n), "999T+");
});

test("formatTvl rejects invalid input", () => {
  for (const bad of [-1n, "-5", "abc", "1.5", 12, NaN, null, undefined]) assert.equal(formatTvl(bad), null);
});
