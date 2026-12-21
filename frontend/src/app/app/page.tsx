import { pages } from "@/lib/seo";
import { VaultAlerts } from "@/components/vault/VaultAlerts";
import { VaultApp } from "@/components/vault/VaultApp";

export const metadata = pages.vault;

export default function VaultPage() {
  return <><VaultApp /><VaultAlerts /></>;
}
