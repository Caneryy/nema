"use client";

import { useEffect, useState, type FormEvent } from "react";
import { useWallet } from "@/components/wallet/WalletProvider";
import { config } from "@/lib/config";

async function post<T>(path: string, data: unknown): Promise<T> {
  const response = await fetch(`${config.apiUrl}/api/alerts/${path}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(data),
  });
  const body = await response.json();
  if (!response.ok) throw new Error(body.error ?? "Alerts are unavailable. Please try again.");
  return body;
}

export function VaultAlerts() {
  const { address, signMessage } = useWallet();
  const [enabled, setEnabled] = useState(false);
  const [pending, setPending] = useState(false);
  const [status, setStatus] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    void fetch(`${config.apiUrl}/api/alerts/status`, { signal: controller.signal })
      .then(response => response.ok ? response.json() : null)
      .then(body => setEnabled(body?.enabled === true))
      .catch(() => undefined);
    return () => controller.abort();
  }, []);

  if (!enabled || !address) return null;

  async function subscribe(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const email = new FormData(event.currentTarget).get("email");
    setPending(true);
    setStatus("");
    try {
      const { id, message } = await post<{ id: string; message: string }>("challenge", { address, email });
      const signature = await signMessage(message);
      await post("subscribe", { id, signature });
      setStatus("Check your email to confirm. Every alert includes an unsubscribe link.");
    } catch (error) {
      setStatus(error instanceof Error ? error.message : "Could not subscribe.");
    } finally {
      setPending(false);
    }
  }

  return (
    <section className="mx-auto w-full max-w-6xl px-6 pb-10">
      <h2 className="font-display text-2xl uppercase">Vault alerts</h2>
      <form onSubmit={subscribe} className="mt-3 flex flex-wrap items-end gap-3">
        <label className="grid gap-1 text-sm">
          Email address
          <input className="rounded border border-current px-3 py-2" name="email" type="email" autoComplete="email" maxLength={254} required />
        </label>
        <button className="rounded bg-brand px-4 py-2 text-white disabled:opacity-60" disabled={pending}>
          {pending ? "Verifying…" : "Subscribe"}
        </button>
      </form>
      {status && <p role="status" className="mt-2 text-sm">{status}</p>}
    </section>
  );
}
