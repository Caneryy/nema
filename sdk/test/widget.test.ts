import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import "../src/widget";
import type { NemaEarnElement } from "../src/widget";
import { hashHex, invocation, makeClient, makeSigner } from "./fakes";

const ONE = 10_000_000n;

const mount = () => {
  document.body.innerHTML = '<nema-earn api-url="https://nema.example"></nema-earn>';
  return document.querySelector("nema-earn") as NemaEarnElement;
};
const q = <T extends HTMLElement>(host: NemaEarnElement, sel: string) => host.shadowRoot!.querySelector(sel) as T;
const buttons = (host: NemaEarnElement) => [...host.shadowRoot!.querySelectorAll("button")];
const byText = (host: NemaEarnElement, text: string) => buttons(host).find((b) => b.textContent === text && !b.hidden)!;
const type = (host: NemaEarnElement, value: string) => {
  const input = q<HTMLInputElement>(host, "input");
  input.value = value;
  input.dispatchEvent(new Event("input"));
};

const apiFetch = (async (url: string) => {
  if (String(url).endsWith("/api/vault")) {
    return new Response(JSON.stringify({ netAprBps: 68, realizedApy: null, updatedAt: "2026-01-01T00:00:00Z" }), { status: 200 });
  }
  return new Response("{}", { status: 200 });
}) as unknown as typeof fetch;

beforeEach(() => {
  document.body.innerHTML = "";
});

describe("<nema-earn>", () => {
  it("lets a third-party page complete a deposit with its own signer", async () => {
    // What the embedding page does: place the tag, hand over a signer.
    const host = mount();
    const { signer, keypair, requests } = makeSigner();
    const { client, world } = makeClient({}, { signer, apiUrl: "https://nema.example", fetch: apiFetch });
    host.signer = signer;
    host.client = client;
    const deposits: CustomEvent[] = [];
    host.addEventListener("nema-deposit", (e) => deposits.push(e as CustomEvent));

    expect(byText(host, "Connect wallet")).toBeTruthy();
    byText(host, "Connect wallet").click();
    await vi.waitFor(() => expect(q(host, '[part="position"]').textContent).toBe("0 USDT0"));
    expect(q(host, '[part="apy"]').textContent).toBe("0.68% APY");

    const deposit = byText(host, "Deposit") as HTMLButtonElement;
    expect(deposit.disabled).toBe(true);
    type(host, "25");
    await vi.waitFor(() => expect(q(host, '[part="preview"]').textContent).toBe("You receive about 25 nUSDT0"));
    expect(deposit.disabled).toBe(false);

    deposit.click();
    await vi.waitFor(() => expect(deposits).toHaveLength(1));

    expect(deposits[0]!.detail).toMatchObject({ address: keypair.publicKey(), amount: String(25n * ONE) });
    expect(requests).toHaveLength(1);
    expect(invocation(world.sent[0]!).fn).toBe("deposit");
    expect(hashHex(world.sent[0]!)).toBe(deposits[0]!.detail.hash);
    // The card reflects the new on-chain position.
    await vi.waitFor(() => expect(q(host, '[part="position"]').textContent).toBe("25 USDT0"));
    expect(q(host, '[part="status"]').textContent).toContain("Deposit complete.");
    expect(q<HTMLAnchorElement>(host, '[part="status"] a').href).toContain(`/tx/${deposits[0]!.detail.hash}`);
  });

  it("blocks amounts above the balance and surfaces wallet rejections as events", async () => {
    const host = mount();
    const { signer } = makeSigner({ reject: true });
    const { client } = makeClient({ usdt0: 5n * ONE }, { signer });
    host.signer = signer;
    host.client = client;
    const errors: CustomEvent[] = [];
    host.addEventListener("nema-error", (e) => errors.push(e as CustomEvent));

    byText(host, "Connect wallet").click();
    await vi.waitFor(() => expect(q(host, '[part="position"]').textContent).toBe("0 USDT0"));
    await vi.waitFor(() => expect(host.shadowRoot!.textContent).toContain("5 USDT0"));

    type(host, "50");
    expect(q(host, '[part="status"]').textContent).toBe("Not enough USDT0");
    expect((byText(host, "Deposit") as HTMLButtonElement).disabled).toBe(true);

    type(host, "1");
    (byText(host, "Deposit") as HTMLButtonElement).click();
    await vi.waitFor(() => expect(errors).toHaveLength(1));
    expect(errors[0]!.detail).toMatchObject({ code: "rejected" });
    expect(q(host, '[part="status"]').textContent).toBe("Request cancelled in your wallet.");
  });

  it("withdraws from the withdraw tab", async () => {
    const host = mount();
    const { signer } = makeSigner();
    const { client, world } = makeClient({ usdt0: 0n, nusdt0: 30n * ONE }, { signer });
    host.signer = signer;
    host.client = client;
    const done: CustomEvent[] = [];
    host.addEventListener("nema-withdraw", (e) => done.push(e as CustomEvent));

    byText(host, "Connect wallet").click();
    await vi.waitFor(() => expect(q(host, '[part="position"]').textContent).toBe("30 USDT0"));
    byText(host, "withdraw").click();
    q<HTMLButtonElement>(host, ".max").click();
    expect(q<HTMLInputElement>(host, "input").value).toBe("30");
    (byText(host, "Withdraw") as HTMLButtonElement).click();
    await vi.waitFor(() => expect(done).toHaveLength(1));
    expect(world.usdt0).toBe(30n * ONE);
  });

  it("offers account setup when trustlines are missing", async () => {
    const host = mount();
    const { signer } = makeSigner();
    const { client, world } = makeClient({ hasUsdt0Line: false, hasNusdt0Line: false }, { signer });
    host.signer = signer;
    host.client = client;
    byText(host, "Connect wallet").click();
    await vi.waitFor(() => expect(byText(host, "Set up account")).toBeTruthy());
    expect((byText(host, "Deposit") as HTMLButtonElement).disabled).toBe(true);
    byText(host, "Set up account").click();
    await vi.waitFor(() => expect(world.submittedClassic).toHaveLength(1));
  });

  it("is themed through CSS custom properties and exposes parts", () => {
    const host = mount();
    const css = host.shadowRoot!.querySelector("style")!.textContent!;
    for (const prop of ["--nema-bg", "--nema-fg", "--nema-muted", "--nema-accent", "--nema-accent-fg", "--nema-border", "--nema-radius", "--nema-font", "--nema-error", "--nema-success"]) {
      expect(css).toContain(`var(${prop},`);
    }
    for (const part of ["card", "button", "input", "apy", "position", "status"]) {
      expect(host.shadowRoot!.querySelector(`[part~="${part}"]`)).not.toBeNull();
    }
  });

  it("does not turn data into markup", async () => {
    const host = mount();
    const { signer } = makeSigner();
    const { client } = makeClient({}, { signer });
    host.signer = signer;
    host.client = client;
    byText(host, "Connect wallet").click();
    await vi.waitFor(() => expect(q(host, '[part="position"]').textContent).toBe("0 USDT0"));
    type(host, "<img src=x onerror=alert(1)>");
    expect(host.shadowRoot!.querySelector("img")).toBeNull();
    expect(q(host, '[part="status"]').textContent).toBe("Enter a valid amount");
  });
});

describe("example page", () => {
  const html = readFileSync(join(import.meta.dirname, "../example/index.html"), "utf8");

  it("embeds the widget with a signer and loads the bundle that registers it", () => {
    expect(html).toContain("<nema-earn");
    expect(html).toContain("nema-earn.js");
    expect(html).toMatch(/\.signer\s*=/);
    expect(html).toContain("--nema-accent");
  });
});
