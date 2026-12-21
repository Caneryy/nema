import assert from "node:assert/strict";
import test from "node:test";
import { Keypair } from "@stellar/stellar-sdk";
import { alertChallenge, alertTransition, verifyAlertSignature } from "../src/server/vault-alert-policy.ts";

test("only the named wallet can authorize this email, vault and challenge", () => {
  const wallet = Keypair.random();
  const address = wallet.publicKey();
  const payload = alertChallenge("https://nema.example", "VAULT", address, "depositor@example.com", "challenge", "2026-12-23");
  const signature = Buffer.from(wallet.signMessage(payload)).toString("base64");
  assert.equal(verifyAlertSignature(address, payload, signature), true);
  assert.equal(verifyAlertSignature(Keypair.random().publicKey(), payload, signature), false);
  assert.equal(verifyAlertSignature(address, payload.replace("depositor@", "someone-else@"), signature), false);
  assert.equal(verifyAlertSignature(address, payload.replace("challenge", "different challenge"), signature), false);
});

test("each transition alerts once, including a cumulative drop and a recovery", () => {
  const start = { paused: false, guard: "Healthy", impaired: [], price: "10000000" };
  assert.equal(alertTransition(null, start, 100).message, "");
  const first = alertTransition(start, { ...start, paused: true, guard: "Stale", impaired: ["strategy"], price: "9950000" }, 100);
  assert.match(first.message, /paused/);
  assert.match(first.message, /Healthy to Stale/);
  assert.match(first.message, /marked impaired/);
  assert.doesNotMatch(first.message, /share price fell/);
  const second = alertTransition(first.state, { ...first.state, price: "9900000" }, 100);
  assert.match(second.message, /share price fell/);
  assert.equal(alertTransition(second.state, second.state, 100).message, "");
  assert.match(alertTransition(second.state, { ...second.state, paused: false }, 100).message, /unpaused/);
});
