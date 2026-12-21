import type { Metadata } from "next";

const FALLBACK_SITE_URL = "http://localhost:3000";

/**
 * Public origin used to build absolute URLs in link-preview tags.
 * `NEXT_PUBLIC_SITE_URL` wins, then Vercel's production host, then localhost.
 * Anything that is not a plain http(s) origin is ignored, so a bad value can
 * never break the build.
 */
export function siteUrl(env: Record<string, string | undefined> = process.env): URL {
  const candidates = [env.NEXT_PUBLIC_SITE_URL, env.VERCEL_PROJECT_PRODUCTION_URL];
  for (const raw of candidates) {
    const value = raw?.trim();
    if (!value) continue;
    try {
      const url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(value) ? value : `https://${value}`);
      if (url.protocol === "http:" || url.protocol === "https:") return new URL(url.origin);
    } catch {
      // try the next candidate
    }
  }
  return new URL(FALLBACK_SITE_URL);
}

export const SITE_NAME = "Nema";
export const OG_IMAGE_PATH = "/og";
export const OG_SIZE = { width: 1200, height: 630 } as const;
export const OG_ALT = "Nema USDT0 yield vault on Stellar";

const OG_IMAGES = [{ url: OG_IMAGE_PATH, ...OG_SIZE, alt: OG_ALT }];

interface Page {
  title: string;
  description: string;
  path: string;
}

/**
 * Next replaces (not merges) `openGraph` and `twitter` per segment, so each
 * page spells out the full set instead of relying on the layout.
 */
export function pageMetadata({ title, description, path }: Page): Metadata {
  return {
    title,
    description,
    alternates: { canonical: path },
    openGraph: { type: "website", siteName: SITE_NAME, title, description, url: path, images: OG_IMAGES },
    twitter: { card: "summary_large_image", title, description, images: [{ url: OG_IMAGE_PATH, alt: OG_ALT }] },
  };
}

export const pages = {
  home: pageMetadata({
    title: "Nema · USDT0 Yield Vault",
    description: "Deposit USDT0, hold nUSDT0, earn while you chill. The first USDT0 yield vault on Stellar.",
    path: "/",
  }),
  vault: pageMetadata({
    title: "Vault · Nema",
    description: "Deposit USDT0 and earn yield with nUSDT0.",
    path: "/app",
  }),
  transparency: pageMetadata({
    title: "Transparency · Nema",
    description: "Contracts, admin powers and safety parameters of the Nema vault.",
    path: "/transparency",
  }),
} as const;
