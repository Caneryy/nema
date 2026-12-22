import { createHash, randomBytes } from "node:crypto";
import { nativeToScVal, StrKey } from "@stellar/stellar-sdk";
import { Hono } from "hono";
import { z } from "zod";
import { config } from "./config";
import { db, must, VAULT } from "./db";
import { kv } from "./store";
import { read } from "./soroban";
import { alertChallenge, alertTransition, verifyAlertSignature, type AlertState } from "./vault-alert-policy";

const enabled = Boolean(config.ALERTS_ORIGIN && config.ALERTS_FROM_EMAIL && config.RESEND_API_KEY);
const digest = (value: string) => createHash("sha256").update(value).digest("hex");

async function sendMail(to: string, subject: string, text: string, key: string, unsubscribe?: string) {
  const response = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      authorization: `Bearer ${config.RESEND_API_KEY}`,
      "content-type": "application/json",
      "idempotency-key": key,
    },
    body: JSON.stringify({
      from: config.ALERTS_FROM_EMAIL, to: [to], subject, text,
      ...(unsubscribe ? { headers: {
        "List-Unsubscribe": `<${unsubscribe}>`,
        "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
      } } : {}),
    }),
    signal: AbortSignal.timeout(5_000),
  });
  if (!response.ok) throw new Error(`Alert email delivery failed (${response.status}).`);
}

const issueChallenge = z.object({ address: z.string().refine(StrKey.isValidEd25519PublicKey), email: z.email().max(254) });
const completeChallenge = z.object({ id: z.uuid(), signature: z.string().max(88) });
const confirmToken = z.string().regex(/^[0-9a-f]{64}$/);
const credentials = (challenge: { id: string; address: string; email: string; expires_at: string }) =>
  alertChallenge(config.ALERTS_ORIGIN!, VAULT, challenge.address, challenge.email, challenge.id, challenge.expires_at);

export const vaultAlerts = new Hono();
vaultAlerts.get("/status", c => c.json({ enabled }, 200, { "cache-control": "no-store" }));
vaultAlerts.post("/challenge", async c => {
  if (!enabled) return c.json({ error: "Alerts are disabled." }, 503);
  const body = issueChallenge.safeParse(await c.req.json().catch(() => null));
  if (!body.success) return c.json({ error: "Enter a valid account and email address." }, 400);
  const { address } = body.data;
  const email = body.data.email.toLowerCase();
  // Vercel overwrites x-vercel-forwarded-for. Keep the fallback bucket shared.
  const ip = c.req.header("x-vercel-forwarded-for")?.split(",")[0]?.trim() || "unknown";
  if (!(await kv.lease(`alert-challenge-ip:${digest(ip)}`, 10_000))) {
    return c.json({ error: "Wait a few seconds before trying again." }, 429);
  }
  const row = must(await db().from("vault_alert_challenges").insert({ vault: VAULT, address, email })
    .select("id,address,email,expires_at").single());
  if (!row) throw new Error("Could not create alert challenge.");
  return c.json({ id: row.id, message: credentials(row) }, 200, { "cache-control": "no-store" });
});

vaultAlerts.post("/subscribe", async c => {
  if (!enabled) return c.json({ error: "Alerts are disabled." }, 503);
  const body = completeChallenge.safeParse(await c.req.json().catch(() => null));
  if (!body.success) return c.json({ error: "Invalid verification request." }, 400);
  const { id, signature } = body.data;
  const challenge = must(await db().from("vault_alert_challenges").select("id,address,email,expires_at")
    .eq("vault", VAULT).eq("id", id).gt("expires_at", new Date().toISOString()).is("confirmation_hash", null).maybeSingle());
  if (!challenge || !verifyAlertSignature(challenge.address, credentials(challenge), signature)) {
    return c.json({ error: "The wallet signature was invalid or expired." }, 403);
  }
  const shares = await read<bigint>(config.deployment.assets.nusdt0.contract, "balance", [
    nativeToScVal(challenge.address, { type: "address" }),
  ]);
  if (shares <= 0n) return c.json({ error: "Alerts are available to current vault depositors." }, 403);

  const lease = 60 * 60_000;
  if (!(await kv.lease(`alert-subscribe-wallet:${challenge.address}`, lease)) ||
      !(await kv.lease(`alert-subscribe-email:${digest(challenge.email)}`, lease))) {
    return c.json({ error: "Wait an hour before requesting another confirmation." }, 429);
  }
  const token = randomBytes(32).toString("hex");
  const confirmationHash = digest(token);
  const confirmation = must(await db().from("vault_alert_challenges").update({
    confirmation_hash: confirmationHash,
    expires_at: new Date(Date.now() + 24 * lease).toISOString(),
  }).eq("vault", VAULT).eq("id", id).gt("expires_at", new Date().toISOString()).is("confirmation_hash", null).select("id").maybeSingle());
  if (!confirmation) return c.json({ error: "The challenge was already used or expired." }, 409);
  const link = `${config.ALERTS_ORIGIN}/api/alerts/confirm/${token}`;
  await sendMail(challenge.email, "Confirm Nema vault alerts", `Confirm your subscription: ${link}\n\nThis link expires in 24 hours.`, `nema-alert-confirm-${id}`);
  return c.json({ ok: true });
});

function actionPage(action: string) {
  return new Response(
    `<!doctype html><html lang="en"><meta charset="utf-8"><title>Nema vault alerts</title><h1>Nema vault alerts</h1><form method="post"><button>${action}</button></form></html>`,
    { headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "referrer-policy": "no-referrer", "content-security-policy": "default-src 'none'; form-action 'self'; frame-ancestors 'none'" } },
  );
}

vaultAlerts.get("/confirm/:token", () => actionPage("Confirm vault alerts"));
vaultAlerts.get("/unsubscribe/:token", () => actionPage("Unsubscribe from vault alerts"));
vaultAlerts.post("/confirm/:token", async c => {
  const token = confirmToken.safeParse(c.req.param("token"));
  if (!token.success) return c.text("The confirmation link is invalid or expired.", 400);
  const confirmed = must(await db().rpc("confirm_vault_alert", { p_vault: VAULT, p_hash: digest(token.data) }));
  return confirmed ? c.text("Vault alerts are active.") : c.text("The confirmation link is invalid or expired.", 410);
});

vaultAlerts.post("/unsubscribe/:token", async c => {
  const token = z.uuid().safeParse(c.req.param("token"));
  if (!token.success) return c.text("Invalid unsubscribe link.", 400);
  must(await db().from("vault_alert_subscriptions").delete().eq("vault", VAULT).eq("unsubscribe_token", token.data));
  return c.text("Unsubscribed from Nema vault alerts.");
});

export async function deliverVaultAlerts() {
  if (!enabled || !(await kv.lease("vault-alert-tick", 8 * 60_000))) return;
  const [paused, rawGuard, impaired, price] = await Promise.all([
    read<boolean>(VAULT, "is_paused"),
    read<string | [string]>(VAULT, "guard_status"),
    read<string[]>(VAULT, "impaired_strategies").catch(() => undefined),
    read<bigint>(VAULT, "share_price").catch(() => null),
  ]);
  const previous = must(await db().from("vault_alert_state").select("state,revision").eq("vault", VAULT).maybeSingle());
  const current: AlertState = {
    paused,
    guard: Array.isArray(rawGuard) ? rawGuard[0] : rawGuard,
    impaired: impaired ?? previous?.state?.impaired ?? [],
    price: price?.toString() ?? null,
  };
  const { state, message } = alertTransition(previous?.state ?? null, current, config.ALERTS_SHARE_DROP_BPS);
  must(await db().rpc("record_vault_alert_state", { p_vault: VAULT, p_revision: previous?.revision ?? null, p_state: state, p_message: message }));

  const now = new Date().toISOString();
  // The provider retains its delivery idempotency keys for 24 hours.
  const cutoff = new Date(Date.now() - 23 * 60 * 60_000).toISOString();
  must(await db().from("vault_alert_challenges").delete().lt("expires_at", now));
  const deliveries = must(await db().from("vault_alert_deliveries").select("id,message,subscription:vault_alert_subscriptions!inner(vault,email,unsubscribe_token)")
    .eq("subscription.vault", VAULT).is("sent_at", null).lte("next_attempt", now).gte("created_at", cutoff).order("created_at").limit(10));
  type Delivery = { id: string; message: string; subscription: { email: string; unsubscribe_token: string } };
  for (const entry of (deliveries ?? []) as unknown as Delivery[]) {
    const unsubscribe = `${config.ALERTS_ORIGIN}/api/alerts/unsubscribe/${entry.subscription.unsubscribe_token}`;
    try {
      await sendMail(entry.subscription.email, "Nema vault update", `${entry.message}\n\nUnsubscribe: ${unsubscribe}`, entry.id, unsubscribe);
      must(await db().from("vault_alert_deliveries").update({ sent_at: now }).eq("id", entry.id));
    } catch {
      must(await db().from("vault_alert_deliveries").update({ next_attempt: new Date(Date.now() + 60 * 60_000).toISOString() }).eq("id", entry.id));
    }
    // The default provider limit is two requests per second.
    await new Promise(resolve => setTimeout(resolve, 510));
  }
  must(await db().from("vault_alert_deliveries").delete().lt("created_at", new Date(Date.now() - 7 * 24 * 60 * 60_000).toISOString()));
}
