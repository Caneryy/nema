import assert from "node:assert/strict";
import { test } from "node:test";
import { cacheControl, CACHE_SECONDS, LOAD_TIMEOUT_MS, renderOg } from "./og";

async function png(res: Response) {
  const bytes = new Uint8Array(await res.arrayBuffer());
  const view = new DataView(bytes.buffer);
  const signature = Array.from(bytes.slice(0, 8));
  return { signature, width: view.getUint32(16), height: view.getUint32(20), size: bytes.length };
}

const PNG_SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10];

test("renders a 1200x630 PNG with the live cache window", async () => {
  const res = await renderOg(async () => ({ netAprBps: 76, totalAssets: 12_500_000_000_000n }));
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("content-type"), "image/png");
  assert.equal(res.headers.get("cache-control"), cacheControl(true));
  assert.match(res.headers.get("cache-control") ?? "", new RegExp(`s-maxage=${CACHE_SECONDS}, stale-while-revalidate=`));
  const img = await png(res);
  assert.deepEqual(img.signature, PNG_SIGNATURE);
  assert.equal(img.width, 1200);
  assert.equal(img.height, 630);
});

test("falls back to a neutral 200 PNG when the backend fails", async () => {
  const res = await renderOg(async () => {
    throw new Error("rpc down");
  });
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("content-type"), "image/png");
  assert.equal(res.headers.get("cache-control"), cacheControl(false));
  assert.doesNotMatch(res.headers.get("cache-control") ?? "", /stale-while-revalidate/);
  const img = await png(res);
  assert.deepEqual([img.width, img.height], [1200, 630]);
});

test("falls back when figures are not sane, without throwing", async () => {
  const res = await renderOg(async () => ({ netAprBps: NaN, totalAssets: "garbage" }));
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("cache-control"), cacheControl(false));
});

test("a hung backend does not hold the image request open", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const pending = renderOg(() => new Promise(() => {}));
  t.mock.timers.tick(LOAD_TIMEOUT_MS);
  t.mock.timers.reset();
  const res = await pending;
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("cache-control"), cacheControl(false));
});

test("the neutral card differs from the live card", async () => {
  const live = await renderOg(async () => ({ netAprBps: 76, totalAssets: 12_500_000_000_000n }));
  const neutral = await renderOg(async () => {
    throw new Error("down");
  });
  assert.notDeepEqual(await live.arrayBuffer(), await neutral.arrayBuffer());
});
