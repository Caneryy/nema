import "./bootstrap";
import { vaultState } from "./vault";
import type { OgStats } from "./og";

/** Public vault figures only; no wallet or user data is read. */
export async function loadOgStats(): Promise<OgStats> {
  const { netAprBps, totalAssets } = await vaultState();
  return { netAprBps, totalAssets };
}
