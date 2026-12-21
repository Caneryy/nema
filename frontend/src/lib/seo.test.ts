import assert from "node:assert/strict";
import { test } from "node:test";
import { OG_IMAGE_PATH, pages, siteUrl } from "./seo";

test("siteUrl prefers NEXT_PUBLIC_SITE_URL and keeps only the origin", () => {
  assert.equal(siteUrl({ NEXT_PUBLIC_SITE_URL: "https://nema.example/some/path?x=1" }).href, "https://nema.example/");
});

test("siteUrl falls back to the Vercel host, then localhost", () => {
  assert.equal(siteUrl({ VERCEL_PROJECT_PRODUCTION_URL: "nema.vercel.app" }).href, "https://nema.vercel.app/");
  assert.equal(siteUrl({}).href, "http://localhost:3000/");
});

test("siteUrl ignores unusable values", () => {
  assert.equal(siteUrl({ NEXT_PUBLIC_SITE_URL: "javascript:alert(1)" }).href, "http://localhost:3000/");
  assert.equal(siteUrl({ NEXT_PUBLIC_SITE_URL: "   " }).href, "http://localhost:3000/");
  assert.equal(siteUrl({ NEXT_PUBLIC_SITE_URL: "ftp://x.test" }).href, "http://localhost:3000/");
});

const expected = { home: "/", vault: "/app", transparency: "/transparency" } as const;

for (const [key, path] of Object.entries(expected) as [keyof typeof expected, string][]) {
  test(`metadata for ${path} is complete`, () => {
    const m = pages[key];
    assert.ok(typeof m.title === "string" && m.title.length > 0);
    assert.ok(m.description && m.description.length > 20 && m.description.length <= 200);
    assert.equal(m.alternates?.canonical, path);
    const og = m.openGraph as { type?: string; url?: string; title?: string; description?: string; images?: { url: string; width: number; height: number }[] };
    assert.equal(og.url, path);
    assert.equal(og.title, m.title);
    assert.equal(og.description, m.description);
    assert.equal(og.type, "website");
    assert.deepEqual(
      og.images?.map((i) => [i.url, i.width, i.height]),
      [[OG_IMAGE_PATH, 1200, 630]],
    );
    const tw = m.twitter as { card?: string; title?: string; images?: { url: string }[] };
    assert.equal(tw.card, "summary_large_image");
    assert.equal(tw.title, m.title);
    assert.equal(tw.images?.[0]?.url, OG_IMAGE_PATH);
  });
}

test("each page has a distinct title", () => {
  assert.equal(new Set(Object.values(pages).map((p) => p.title)).size, 3);
});
