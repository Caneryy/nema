import { NemaEarn, type AccountStatus, type Position, type TxPhase } from "./client.js";
import { formatAmount, parseAmount } from "./amount.js";
import { testnetConfig, type NemaConfig } from "./config.js";
import { NemaError, toNemaError } from "./errors.js";
import type { NemaSigner } from "./signer.js";

/**
 * <nema-earn>: an Earn card (APY, position, deposit, withdraw) for wallets and dapps.
 *
 * It is a web component, not an iframe, on purpose: browser wallets inject themselves into the
 * page that embeds them, so the signer has to live in the host page. The widget never touches
 * keys; the host hands it a `signer` and it only ever asks that object to sign.
 *
 * Theming: CSS custom properties (`--nema-*`) and `::part()` selectors; see README.
 *
 * Properties:  signer, config, apiUrl, client (use your own NemaEarn)
 * Attributes:  api-url, mode ("deposit" | "withdraw")
 * Events (bubbling, composed): nema-connect, nema-deposit, nema-withdraw, nema-error
 */

const STYLE = `
:host {
  display: block;
  max-width: 24rem;
  font-family: var(--nema-font, system-ui, -apple-system, "Segoe UI", sans-serif);
  color: var(--nema-fg, #14213d);
}
* { box-sizing: border-box; }
.card {
  background: var(--nema-bg, #ffffff);
  border: 1px solid var(--nema-border, #d9dee8);
  border-radius: var(--nema-radius, 12px);
  padding: var(--nema-padding, 1.25rem);
}
.head { display: flex; align-items: center; justify-content: space-between; margin-bottom: 1rem; }
.title { font-weight: 700; font-size: 1.1rem; }
.apy { color: var(--nema-accent, #0a7cff); font-weight: 600; font-size: 0.9rem; }
.muted { color: var(--nema-muted, #5c6b84); font-size: 0.85rem; }
.row { display: flex; justify-content: space-between; align-items: baseline; gap: 0.5rem; margin: 0.25rem 0; }
.tabs { display: grid; grid-template-columns: 1fr 1fr; border: 1px solid var(--nema-border, #d9dee8); border-radius: var(--nema-radius, 12px); overflow: hidden; margin: 1rem 0; }
.tab { padding: 0.55rem; border: 0; background: transparent; color: var(--nema-muted, #5c6b84); font: inherit; font-weight: 600; cursor: pointer; text-transform: capitalize; }
.tab[aria-selected="true"] { background: var(--nema-accent, #0a7cff); color: var(--nema-accent-fg, #ffffff); }
.field { display: flex; align-items: center; gap: 0.5rem; border: 1px solid var(--nema-border, #d9dee8); border-radius: var(--nema-radius, 12px); padding: 0.6rem 0.75rem; }
.field:focus-within { border-color: var(--nema-accent, #0a7cff); }
input { flex: 1; min-width: 0; border: 0; outline: 0; background: transparent; color: inherit; font: inherit; font-size: 1.25rem; }
.max { border: 0; background: transparent; color: var(--nema-accent, #0a7cff); font: inherit; font-weight: 600; cursor: pointer; }
.btn { width: 100%; margin-top: 1rem; padding: 0.75rem; border: 0; border-radius: var(--nema-radius, 12px); background: var(--nema-accent, #0a7cff); color: var(--nema-accent-fg, #ffffff); font: inherit; font-weight: 700; cursor: pointer; }
.btn.secondary { background: transparent; color: var(--nema-accent, #0a7cff); border: 1px solid var(--nema-accent, #0a7cff); margin-top: 0.5rem; }
.btn:disabled { opacity: 0.5; cursor: not-allowed; }
.status { margin-top: 0.75rem; min-height: 1.2em; font-size: 0.85rem; }
.status.error { color: var(--nema-error, #c62828); }
.status.ok { color: var(--nema-success, #2e7d32); }
a { color: var(--nema-accent, #0a7cff); }
[hidden] { display: none !important; }
`;

type Mode = "deposit" | "withdraw";

const PHASE_LABEL: Record<TxPhase, string> = {
  building: "Preparing…",
  signing: "Confirm in your wallet…",
  submitting: "Sending…",
};

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: Partial<{ className: string; textContent: string; part: string; type: string; hidden: boolean }> = {},
  attrs: Record<string, string> = {},
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  const { part, ...rest } = props;
  Object.assign(node, rest);
  if (part) node.setAttribute("part", part);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  return node;
}

export class NemaEarnElement extends HTMLElement {
  static observedAttributes = ["api-url", "mode"];

  private _signer?: NemaSigner;
  private _config: NemaConfig = testnetConfig;
  private _apiUrl?: string;
  private _client?: NemaEarn;
  private derived?: NemaEarn;

  private address: string | null = null;
  private status: AccountStatus | null = null;
  private position: Position | null = null;
  private mode: Mode = "deposit";
  private busy = false;
  private quote: { key: string; value: bigint } | null = null;
  private quoteTimer?: ReturnType<typeof setTimeout>;
  private message: { text: string; kind: "error" | "ok" | "" } = { text: "", kind: "" };
  private txHash: string | null = null;
  private apyText = "";

  private readonly ui = {
    apy: el("span", { className: "apy", part: "apy" }),
    connectView: el("div"),
    connectBtn: el("button", { className: "btn", part: "button", textContent: "Connect wallet", type: "button" }),
    mainView: el("div"),
    address: el("span", { className: "muted", part: "address" }),
    positionValue: el("span", { part: "position" }),
    positionShares: el("span", { className: "muted" }),
    tabs: el("div", { className: "tabs", part: "tabs" }, { role: "tablist" }),
    input: el("input", { part: "input" }, { inputmode: "decimal", placeholder: "0.00", "aria-label": "Amount", autocomplete: "off" }),
    max: el("button", { className: "max", textContent: "Max", type: "button" }),
    balance: el("span", { className: "muted" }),
    preview: el("div", { className: "muted", part: "preview" }),
    setupBtn: el("button", { className: "btn secondary", part: "button", type: "button" }),
    actionBtn: el("button", { className: "btn", part: "button", type: "button" }),
    status: el("div", { className: "status", part: "status" }, { role: "status", "aria-live": "polite" }),
  };
  private tabButtons = new Map<Mode, HTMLButtonElement>();

  constructor() {
    super();
    const root = this.attachShadow({ mode: "open" });
    const style = el("style", { textContent: STYLE });
    const card = el("div", { className: "card", part: "card" });
    const head = el("div", { className: "head" });
    head.append(el("span", { className: "title", textContent: "Earn with Nema" }), this.ui.apy);

    const u = this.ui;
    u.connectView.append(
      el("p", { className: "muted", textContent: "Deposit USDT0 and earn yield. You stay in control: your wallet signs every transaction." }),
      u.connectBtn,
    );

    const addrRow = el("div", { className: "row" });
    addrRow.append(el("span", { className: "muted", textContent: "Account" }), u.address);
    const posRow = el("div", { className: "row" });
    posRow.append(el("span", { textContent: "Your position" }), u.positionValue);
    const shareRow = el("div", { className: "row" });
    shareRow.append(u.positionShares);

    for (const m of ["deposit", "withdraw"] as const) {
      const tab = el("button", { className: "tab", textContent: m, type: "button" }, { role: "tab" });
      tab.addEventListener("click", () => this.setMode(m));
      this.tabButtons.set(m, tab);
      u.tabs.append(tab);
    }
    const field = el("div", { className: "field" });
    field.append(u.input, u.max);
    const balRow = el("div", { className: "row" });
    balRow.append(el("span", { className: "muted", textContent: "Available" }), u.balance);

    u.mainView.append(addrRow, posRow, shareRow, u.tabs, field, balRow, u.preview, u.setupBtn, u.actionBtn);
    card.append(head, u.connectView, u.mainView, u.status);
    root.append(style, card);

    u.connectBtn.addEventListener("click", () => void this.connect());
    u.input.addEventListener("input", () => this.onInput());
    u.max.addEventListener("click", () => this.useMax());
    u.setupBtn.addEventListener("click", () => void this.setup());
    u.actionBtn.addEventListener("click", () => void this.submit());
  }

  // --- Public properties -----------------------------------------------------

  get signer() {
    return this._signer;
  }
  /** The wallet adapter. Set before the user clicks Connect. */
  set signer(value: NemaSigner | undefined) {
    this._signer = value;
    this.derived = undefined;
    this.render();
  }

  get config() {
    return this._config;
  }
  set config(value: NemaConfig) {
    this._config = value;
    this.derived = undefined;
    this.render();
  }

  get apiUrl() {
    return this._apiUrl;
  }
  set apiUrl(value: string | undefined) {
    this._apiUrl = value;
    this.derived = undefined;
    this.render();
  }

  get client(): NemaEarn {
    return this._client ?? (this.derived ??= new NemaEarn({ config: this._config, signer: this._signer, apiUrl: this._apiUrl }));
  }
  /** Use your own client (shared RPC server, custom fetch). Overrides signer, config and apiUrl. */
  set client(value: NemaEarn) {
    this._client = value;
    this.render();
  }

  attributeChangedCallback(name: string, _old: string | null, value: string | null) {
    if (name === "api-url") this.apiUrl = value ?? undefined;
    if (name === "mode" && (value === "deposit" || value === "withdraw")) this.setMode(value);
  }

  connectedCallback() {
    this.render();
  }

  disconnectedCallback() {
    clearTimeout(this.quoteTimer);
  }

  // --- Behaviour ---------------------------------------------------------------

  private emit(name: string, detail: unknown) {
    this.dispatchEvent(new CustomEvent(name, { detail, bubbles: true, composed: true }));
  }

  private fail(err: unknown) {
    const e = err instanceof NemaError ? err : toNemaError(err);
    this.message = { text: e.message, kind: "error" };
    this.emit("nema-error", { message: e.message, code: e.code });
    this.render();
  }

  private setMode(mode: Mode) {
    if (mode === this.mode) return;
    this.mode = mode;
    this.ui.input.value = "";
    this.quote = null;
    this.message = { text: "", kind: "" };
    this.txHash = null;
    this.render();
  }

  private get amount() {
    return parseAmount(this.ui.input.value);
  }

  private get balance() {
    return (this.mode === "deposit" ? this.status?.usdt0 : this.status?.nusdt0) ?? 0n;
  }

  private onInput() {
    this.message = { text: "", kind: "" };
    this.quote = null;
    clearTimeout(this.quoteTimer);
    const amount = this.amount;
    if (amount && amount > 0n) {
      const mode = this.mode;
      this.quoteTimer = setTimeout(() => {
        const read = mode === "deposit" ? this.client.previewDeposit(amount) : this.client.previewWithdraw(amount);
        read.then(
          (value) => {
            this.quote = { key: `${mode}:${amount}`, value };
            this.render();
          },
          () => undefined,
        );
      }, 250);
    }
    this.render();
  }

  private useMax() {
    this.ui.input.value = formatAmount(this.balance, 7).replace(/,/g, "");
    this.onInput();
  }

  private async connect() {
    try {
      if (!this._signer) throw new NemaError("Connect a wallet first.", "no_signer");
      this.address = await this._signer.getAddress();
      this.emit("nema-connect", { address: this.address });
      this.render();
      await this.refresh();
    } catch (err) {
      this.fail(err);
    }
  }

  /** Reloads balances, position and APY. Call it after anything else moved the user's funds. */
  async refresh() {
    if (!this.address) return;
    const address = this.address;
    const [status, position, apy] = await Promise.all([
      this.client.getAccountStatus(address).catch(() => null),
      this.client.getPosition(address).catch(() => null),
      this._apiUrl || this._client ? this.client.getApy().catch(() => null) : Promise.resolve(null),
    ]);
    if (address !== this.address) return;
    this.status = status;
    this.position = position;
    this.apyText = apy ? `${(apy.net * 100).toFixed(2)}% APY` : "";
    this.render();
  }

  private async setup() {
    if (!this.address || this.busy) return;
    this.busy = true;
    try {
      const needsTrustline = !(this.status?.hasUsdt0Trustline && this.status.hasNusdt0Trustline);
      if (needsTrustline) await this.client.setupAccount({ onPhase: (p) => this.phase(p) });
      else await this.client.requestTestFunds(this.address);
      this.message = { text: needsTrustline ? "Account ready." : "Test USDT0 sent.", kind: "ok" };
    } catch (err) {
      this.busy = false;
      this.fail(err);
      return;
    }
    this.busy = false;
    this.render();
    await this.refresh();
  }

  private phase(p: TxPhase) {
    this.message = { text: PHASE_LABEL[p], kind: "" };
    this.render();
  }

  private async submit() {
    const amount = this.amount;
    if (!this.address || !amount || amount <= 0n || this.busy) return;
    const mode = this.mode;
    this.busy = true;
    this.txHash = null;
    try {
      const run = mode === "deposit" ? this.client.deposit.bind(this.client) : this.client.withdraw.bind(this.client);
      const { hash } = await run(amount, { onPhase: (p) => this.phase(p) });
      this.txHash = hash;
      this.ui.input.value = "";
      this.quote = null;
      this.message = { text: mode === "deposit" ? "Deposit complete." : "Withdrawal complete.", kind: "ok" };
      this.busy = false;
      this.emit(mode === "deposit" ? "nema-deposit" : "nema-withdraw", { hash, address: this.address, amount: amount.toString() });
      this.render();
      await this.refresh();
    } catch (err) {
      this.busy = false;
      this.fail(err);
    }
  }

  // --- Rendering -----------------------------------------------------------------

  private render() {
    const u = this.ui;
    const connected = !!this.address;
    u.apy.textContent = this.apyText;
    u.connectView.hidden = connected;
    u.mainView.hidden = !connected;
    u.connectBtn.disabled = this.busy;
    if (!connected) return this.renderStatus();

    u.address.textContent = `${this.address!.slice(0, 4)}…${this.address!.slice(-4)}`;
    u.positionValue.textContent = this.position ? `${formatAmount(this.position.value)} USDT0` : "…";
    u.positionShares.textContent = this.position ? `${formatAmount(this.position.shares)} nUSDT0` : "";

    for (const [m, tab] of this.tabButtons) tab.setAttribute("aria-selected", String(m === this.mode));
    const symbols = this.mode === "deposit" ? ["USDT0", "nUSDT0"] : ["nUSDT0", "USDT0"];
    u.balance.textContent = this.status ? `${formatAmount(this.balance)} ${symbols[0]}` : "…";

    const amount = this.amount;
    const quote = this.quote && this.quote.key === `${this.mode}:${amount}` ? this.quote.value : null;
    u.preview.textContent = quote !== null ? `You receive about ${formatAmount(quote)} ${symbols[1]}` : "";

    const ready = !!(this.status?.exists && this.status.hasUsdt0Trustline && this.status.hasNusdt0Trustline);
    const canFaucet = ready && this.config.network === "testnet" && !!(this._apiUrl || this._client) && this.status!.usdt0 === 0n;
    u.setupBtn.hidden = ready ? !canFaucet : !this.status?.exists;
    u.setupBtn.textContent = ready ? "Get test USDT0" : "Set up account";
    u.setupBtn.disabled = this.busy;

    let problem = "";
    if (this.status && !this.status.exists) problem = "This account does not exist on the network yet. Fund it first.";
    else if (this.ui.input.value && amount === null) problem = "Enter a valid amount";
    else if (amount && amount > this.balance) problem = `Not enough ${symbols[0]}`;
    u.actionBtn.textContent = this.busy ? "Working…" : this.mode === "deposit" ? "Deposit" : "Withdraw";
    u.actionBtn.disabled = this.busy || !ready || !amount || amount <= 0n || problem !== "";
    this.renderStatus(problem);
  }

  private renderStatus(problem = "") {
    const s = this.ui.status;
    s.className = `status ${problem ? "error" : this.message.kind}`;
    s.textContent = problem || this.message.text;
    if (this.txHash) {
      const base = `https://stellar.expert/explorer/${this.config.network}/tx/${encodeURIComponent(this.txHash)}`;
      const link = el("a", { textContent: "View transaction" }, { href: base, target: "_blank", rel: "noopener noreferrer" });
      s.append(" ", link);
    }
  }
}

export function defineNemaEarn(tag = "nema-earn") {
  if (!customElements.get(tag)) customElements.define(tag, NemaEarnElement);
}

defineNemaEarn();
