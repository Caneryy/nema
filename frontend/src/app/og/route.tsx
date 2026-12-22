import "@/server/bootstrap";
import { loadOgStats } from "@/server/og-data";
import { renderOg } from "@/server/og";

/** Link-preview image used by the openGraph and twitter tags of every page. */
export async function GET(request: Request) {
  // Reading the request keeps this handler out of build-time prerendering,
  // so the figures are fetched when the image is requested, not frozen at build.
  void request.url;
  return renderOg(loadOgStats);
}
