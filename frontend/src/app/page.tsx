import { pages } from "@/lib/seo";
import { config } from "@/lib/config";
import { Hero } from "@/components/landing/Hero";
import { HowItWorks } from "@/components/landing/HowItWorks";
import { IdleStats } from "@/components/landing/IdleStats";
import { FinalCta, Safety } from "@/components/landing/Safety";
import { YieldSources } from "@/components/landing/YieldSources";

export const metadata = pages.home;

export default function Home() {
  return (
    <>
      <Hero />
      <IdleStats />
      <HowItWorks />
      <YieldSources />
      <Safety />
      <FinalCta testnet={config.network === "testnet"} />
    </>
  );
}
