# @nema/earn-sdk

Embed the Nema USDT0 vault ("Earn") in a wallet or dapp: a small TypeScript SDK plus a ready-made `<nema-earn>` widget.

- **SDK** (`NemaEarn`): deposit, withdraw, position and APY reads, plus account setup (trustlines) and, on testnet, the mock-USDT0 faucet. ESM, typed, one peer dependency (`@stellar/stellar-sdk`).
- **Widget** (`<nema-earn>`): a web component with a deposit/withdraw card, themable with CSS custom properties.
- **Signing is yours.** You pass a `signer`; the SDK and the widget never see a private key.

Status: testnet. USDT0 on testnet is a mock asset (real USDT0 only exists on mainnet), and the contracts are unaudited.

## Quick start: widget

```html
<nema-earn id="earn" api-url="https://YOUR-NEMA-APP"></nema-earn>

<script type="module">
  import "@nema/earn-sdk/widget";            // or: <script type="module" src=".../dist/nema-earn.js">

  document.getElementById("earn").signer = {
    getAddress: async () => (await StellarWalletsKit.authModal()).address,
    signTransaction: async (xdr, { networkPassphrase, address }) =>
      (await StellarWalletsKit.signTransaction(xdr, { networkPassphrase, address })).signedTxXdr,
  };
</script>
```

`dist/nema-earn.js` is a single self-contained file (Stellar SDK included) that registers the element when loaded. With a bundler, import `@nema/earn-sdk/widget` instead and share your own copy of `@stellar/stellar-sdk`.

A full page is in [`example/index.html`](example/index.html) (Stellar Wallets Kit as the signer, a custom theme, an event log).

### Properties, attributes, events

| | |
|---|---|
| `signer` (property) | A `NemaSigner`. Required before the user can connect. |
| `config` (property) | A `NemaConfig`. Defaults to the testnet deployment. |
| `client` (property) | Your own `NemaEarn` instance (shared RPC server, custom `fetch`). Overrides `signer`/`config`/`apiUrl` for network calls; still set `signer` so the widget can read the address. |
| `api-url` (attribute) / `apiUrl` | Origin of a Nema app (serves `/api/vault` for APY and `/api/faucet`). Without it the widget hides APY and the faucet button. |
| `mode` (attribute) | `deposit` (default) or `withdraw`. |
| `nema-connect` | `detail: { address }` |
| `nema-deposit`, `nema-withdraw` | `detail: { hash, address, amount }` (`amount` in stroops, as a string) |
| `nema-error` | `detail: { message, code }` |

Events bubble and cross the shadow boundary. `el.refresh()` reloads balances, position and APY.

### Theming

Set custom properties on the element or any ancestor:

| Property | Default | |
|---|---|---|
| `--nema-bg` | `#ffffff` | card background |
| `--nema-fg` | `#14213d` | text |
| `--nema-muted` | `#5c6b84` | secondary text |
| `--nema-accent` | `#0a7cff` | buttons, APY, active tab |
| `--nema-accent-fg` | `#ffffff` | text on accent |
| `--nema-border` | `#d9dee8` | borders |
| `--nema-radius` | `12px` | corner radius |
| `--nema-padding` | `1.25rem` | card padding |
| `--nema-font` | system UI | font family |
| `--nema-error` / `--nema-success` | red / green | status text |

For anything else use `::part()`: `card`, `apy`, `address`, `position`, `tabs`, `input`, `preview`, `button`, `status`.

```css
nema-earn { --nema-accent: #7c3aed; --nema-radius: 8px; }
nema-earn::part(card) { box-shadow: 0 4px 24px rgb(0 0 0 / 0.08); }
```

## Quick start: SDK

```ts
import { NemaEarn, parseAmount, fromWalletsKit } from "@nema/earn-sdk";

const signer = fromWalletsKit(StellarWalletsKit);   // any NemaSigner
const earn = new NemaEarn({
  signer,
  apiUrl: "https://YOUR-NEMA-APP",              // optional: APY + faucet
});

const address = await signer.getAddress();
await earn.setupAccount();                      // trustlines, once; null if already set up
const { hash } = await earn.deposit(parseAmount("25")!);   // signs via your signer, submits, waits

const { shares, value } = await earn.getPosition(address);  // stroops
const { net, realized } = await earn.getApy();              // fractions: 0.0068 = 0.68%
await earn.withdraw(shares);
```

Amounts are `bigint` stroops (7 decimals); `parseAmount` / `formatAmount` convert. Reads are on-chain simulations; failures throw `NemaError` with a user-readable `message` and a `code` (`contract`, `trustline`, `network`, `balance`, `rejected`, `no_signer`, `invalid_amount`, `unavailable`, `unknown`).

| Method | |
|---|---|
| `previewDeposit(assets)`, `previewWithdraw(shares)` | Quote before slippage |
| `getPosition(address)` | `{ shares, value, assetBalance }` |
| `getAccountStatus(address)` | Existence, trustlines, balances (Horizon) |
| `getApy()` | Net APY from the API (needs `apiUrl`) |
| `buildDeposit(from, assets)`, `buildWithdraw(from, shares)`, `buildTrustlines(address)` | Unsigned XDR, if you want to sign and submit yourself |
| `deposit(assets)`, `withdraw(shares)`, `setupAccount()` | Build, sign through the signer, submit. `onPhase` reports `building`, `signing`, `submitting`. |
| `requestTestFunds(address)` | Testnet faucet (mock USDT0; needs a USDT0 trustline) |

Deposits and withdrawals carry 0.5% slippage protection and 30% resource headroom, the same as the Nema app. The SDK builds transactions directly with `@stellar/stellar-sdk` (the repository does not ship generated contract bindings; the frontend does the same).

### The signer

```ts
interface NemaSigner {
  getAddress(): Promise<string>;
  signTransaction(xdr: string, opts: { networkPassphrase: string; address: string }): Promise<string>;
}
```

`fromWalletsKit(kit)` adapts Stellar Wallets Kit. For a wallet's own keystore, implement the two methods on top of its signing UI. The SDK passes the network passphrase so your signer can refuse a mismatch.

## Why a web component and not an iframe

Browser wallet extensions (Freighter, xBull, Lobstr) inject into the page that embeds them, and the wallet connection belongs to the host page. A cross-origin iframe would not see the wallet, so it would need a postMessage bridge that relays every signing request to the host, which adds an attack surface (message origin checks, transaction display, replay) without removing any trust: the host page has to approve each signature anyway. A web component runs in the host page with Shadow DOM style isolation, so the host's `signer` is called directly. If you need strict isolation from an untrusted host, build on the SDK with your own signer instead of embedding the widget.

## Security notes

- **No keys.** Nothing in this package reads, stores or generates secret keys. A transaction is built unsigned, handed to `signer.signTransaction`, and the returned envelope is submitted. Show the user what they sign: the vault call is `deposit(from, assets, min_shares)` / `withdraw(from, shares, min_assets)`.
- **The host page is trusted.** The widget runs with the page's privileges, and whoever controls the page controls `signer`. Only load `@nema/earn-sdk` from your own build or a pinned, integrity-checked URL (`<script integrity=...>`). Do not load it from an origin you do not control.
- **Network check.** Every signing request includes the network passphrase from the configuration; wallets reject mismatches, and the widget maps that error to a clear message. Do not reuse a testnet signer configuration for mainnet.
- **API is read-only and untrusted for money.** `apiUrl` is used for display (APY) and the testnet faucet only; transaction amounts and minimums come from on-chain simulation, never from the API. The API must allow your origin via CORS for GET `/api/vault` (and POST `/api/faucet`); until then APY and the faucet button are simply absent.
- **No injected markup.** The widget builds its DOM with `textContent`/attributes; amounts, addresses and hashes are never parsed as HTML. The explorer link uses `rel="noopener noreferrer"`.
- **Not an iframe, so no postMessage.** There is no cross-window messaging to validate. If you wrap the widget in your own iframe, validate `event.origin` and `event.source` on every message and never accept a transaction XDR from a message.
- **Testnet asset.** Testnet USDT0 is a mock with no value. The vault contracts are unaudited.

## Development

```bash
cd sdk
npm install
npm run typecheck
npm test            # unit tests (mocked RPC/Horizon) and the widget flow
npm run build       # dist/*.js + .d.ts, and the single-file dist/nema-earn.js
```

The tests mock Soroban RPC and Horizon and sign with a throwaway in-memory key. They exercise the same code paths as a live deposit, but they are not a live testnet transaction; to try one, serve the `sdk` folder over HTTP after `npm run build` (for example `npx serve .`), open `/example/`, and connect a funded testnet wallet.
