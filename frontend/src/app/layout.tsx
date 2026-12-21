import { connection } from "next/server";
import { loadServerDeployment } from "@/config/server-deployment";
import type { Metadata, Viewport } from "next";
import { Barlow_Condensed, Bowlby_One, Inter } from "next/font/google";
import { Footer } from "@/components/layout/Footer";
import { Nav } from "@/components/layout/Nav";
import { WalletProvider } from "@/components/wallet/WalletProvider";
import { pages, siteUrl } from "@/lib/seo";
import "./globals.css";

const inter = Inter({ variable: "--font-inter", subsets: ["latin"] });
const comic = Bowlby_One({ variable: "--font-comic", weight: "400", subsets: ["latin"] });
const barlow = Barlow_Condensed({ variable: "--font-barlow", weight: ["600", "700", "800"], subsets: ["latin"] });

export const metadata: Metadata = {
  metadataBase: siteUrl(),
  ...pages.home,
};

export const viewport: Viewport = {
  themeColor: "#2160ff",
};

// The network selection belongs to the running deployment.
export const instant = false;

export default async function RootLayout({ children }: LayoutProps<"/">) {
  await connection();
  const deployment = loadServerDeployment();
  const publicJson = JSON.stringify(deployment).replaceAll("<", "\\u003c");
  return (
    <html lang="en" data-scroll-behavior="smooth" className={`${inter.variable} ${comic.variable} ${barlow.variable}`}>
      <head><script id="nema-deployment" type="application/json" dangerouslySetInnerHTML={{ __html: publicJson }} /></head>
      <body className="flex min-h-dvh flex-col">
        <WalletProvider>
          <Nav network={deployment.network} />
          <main className="flex-1">{children}</main>
          <Footer />
        </WalletProvider>
      </body>
    </html>
  );
}
