// Builds one self-contained browser file (stellar-sdk included) that a page can load with a
// single <script type="module"> and that registers <nema-earn>.
import { build } from "esbuild";

await build({
  entryPoints: ["src/browser.ts"],
  outfile: "dist/nema-earn.js",
  bundle: true,
  format: "esm",
  platform: "browser",
  target: "es2022",
  minify: true,
  legalComments: "none",
});
