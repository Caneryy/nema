import { ImageResponse } from "next/og";
import { formatApy, formatTvl } from "@/lib/og-format";
import { OG_SIZE } from "@/lib/seo";

/**
 * Cache window of the preview image (CDN). Numbers on a card are therefore at
 * most CACHE_SECONDS old, plus the 10 s in-process vault cache, plus
 * STALE_SECONDS while a stale copy is revalidated in the background.
 * The fallback card is cached briefly so a recovered backend shows figures soon.
 */
export const CACHE_SECONDS = 300;
export const STALE_SECONDS = 60;
export const FALLBACK_CACHE_SECONDS = 30;

/** How long the card waits for the chain before giving up on figures. */
export const LOAD_TIMEOUT_MS = 4_000;

export const cacheControl = (live: boolean) =>
  live
    ? `public, s-maxage=${CACHE_SECONDS}, stale-while-revalidate=${STALE_SECONDS}`
    : `public, s-maxage=${FALLBACK_CACHE_SECONDS}`;

/** Raw vault figures; `netAprBps` is basis points, `totalAssets` is stroops (7 decimals). */
export interface OgStats {
  netAprBps: number;
  totalAssets: bigint | string;
}

const NAVY = "#0b1e4a";
const OCEAN = "#2160ff";
const CLOWN = "#ff7a1a";
const PAPER = "#fff4e0";

function Figure({ label, value, accent }: { label: string; value: string; accent?: boolean }) {
  return (
    <div style={{ display: "flex", flexDirection: "column", marginRight: 72 }}>
      <div style={{ display: "flex", fontSize: 34, color: "#b9c6ea", letterSpacing: 4, textTransform: "uppercase" }}>
        {label}
      </div>
      <div style={{ display: "flex", fontSize: 140, fontWeight: 800, marginTop: 8, color: accent ? CLOWN : PAPER }}>
        {value}
      </div>
    </div>
  );
}

/** Pure view: figures are optional and never invented. */
export function OgCard({ apy, tvl }: { apy: string | null; tvl: string | null }) {
  const hasFigures = apy !== null || tvl !== null;
  return (
    <div
      style={{
        width: "100%",
        height: "100%",
        display: "flex",
        flexDirection: "column",
        justifyContent: "space-between",
        padding: 72,
        background: NAVY,
        color: PAPER,
        borderTop: `18px solid ${OCEAN}`,
      }}
    >
      <div style={{ display: "flex", alignItems: "baseline" }}>
        <div style={{ display: "flex", fontSize: 84, fontWeight: 800 }}>Nema</div>
        <div style={{ display: "flex", fontSize: 36, color: "#b9c6ea", marginLeft: 28 }}>USDT0 yield vault on Stellar</div>
      </div>

      {hasFigures ? (
        <div style={{ display: "flex" }}>
          {apy !== null ? <Figure label="Net APY" value={apy} accent /> : null}
          {tvl !== null ? <Figure label="Vault total, USDT0" value={tvl} /> : null}
        </div>
      ) : (
        <div style={{ display: "flex", fontSize: 72, fontWeight: 800, lineHeight: 1.1 }}>
          Deposit USDT0. Hold nUSDT0. Earn while you chill.
        </div>
      )}

      <div style={{ display: "flex", fontSize: 30, color: "#b9c6ea" }}>
        Non-custodial. Withdrawals are never paused.
      </div>
    </div>
  );
}

/** Rejects after `ms` so a hung RPC node cannot hold the image request open. */
function withTimeout<T>(work: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout>;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error("og stats timed out")), ms);
  });
  return Promise.race([work, timeout]).finally(() => clearTimeout(timer));
}

/**
 * Renders the 1200x630 preview. Any failure to load, or any figure that does
 * not format as a sane value, drops that figure; with none left the card is
 * the neutral one. It always answers 200 with a PNG, never an error image.
 */
export async function renderOg(load: () => Promise<OgStats>): Promise<ImageResponse> {
  let apy: string | null = null;
  let tvl: string | null = null;
  try {
    const stats = await withTimeout(load(), LOAD_TIMEOUT_MS);
    apy = formatApy(stats.netAprBps);
    tvl = formatTvl(stats.totalAssets);
  } catch {
    // Neutral card; details stay out of the response.
  }
  const live = apy !== null || tvl !== null;
  return new ImageResponse(<OgCard apy={apy} tvl={tvl} />, {
    ...OG_SIZE,
    headers: { "cache-control": cacheControl(live) },
  });
}
