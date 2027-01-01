import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { membershipDecision, membershipRequest, membershipReply } from "../shared/membership.mjs";
import { parseDown, parseUp } from "../shared/protocol.mjs";

const examples = JSON.parse(readFileSync(new URL("fixtures/membership-v1.json", import.meta.url)));
const { scope, order, quote } = examples;
const create = { ...scope, action: "create", ...order };
const lookup = { ...create, action: "lookup", invoice: quote.invoice };
const reconcile = { ...scope, action: "reconcile", after: 0 };
const result = name => ({ ...quote, ...examples[name] });
const response = (name, patch) => ({ ...scope, result: { ...result(name), ...patch } });

test("create and resume carry an immutable prepaid offer, never an account or a client quote", () => {
  for (const request of [create, lookup, { ...lookup, invoice: null }]) {
    assert.equal(membershipRequest(request), true);
    for (const name of ["pending", "expired", "unresolved", "settled"]) {
      assert.equal(membershipReply(request, response(name)), true);
    }
    for (const error of examples.errors) {
      assert.equal(membershipReply(request, { ...scope, error }), true);
    }
  }
  const annual = { offer: "annual-v1", usdCents: 9000 };
  assert.equal(membershipReply({ ...create, ...annual }, response("pending", annual)), true);
  assert.equal(membershipReply(create, response("settled", annual)), false);
  for (const patch of [
    { v: 2 }, { action: "pay" }, { store: "test" }, { network: ["regtest"] }, { network: "development" },
    { order: "membership" }, { order: null }, { product: "donation" }, { offer: "annual-v1" },
    { usdCents: "900" }, { usdCents: 9 }, { handle: "example" }, { playerId: 1 }, { sats: 1 },
  ]) assert.equal(membershipRequest({ ...create, ...patch }), false);
});

test("only a pending response can carry a matching Lightning request", () => {
  for (const patch of [
    ...examples.reject.quote,
    { sats: 1.5 }, { sats: Number.MAX_SAFE_INTEGER }, { expiresAt: quote.issuedAt },
    { issuedAt: -1 }, { bolt11: examples.pending.bolt11.replace("bcrt", "tbs") },
    { bolt11: "lnbcrt90u1" }, { address: "synthetic" }, { note: "donate" },
  ]) assert.equal(membershipReply(lookup, response("pending", patch)), false);
  for (const patch of examples.reject.scope) {
    assert.equal(membershipReply(lookup, { ...response("settled"), ...patch }), false);
  }
  for (const patch of [
    { status: "paid" }, { status: "pending" }, { bolt11: examples.pending.bolt11 },
    ...examples.reject.decision, { settlement: null },
  ]) assert.equal(membershipReply(lookup, response("settled", patch)), false);
  assert.equal(membershipReply(lookup, { ...scope, error: "provider detail" }), false);
  assert.equal(membershipReply(lookup, { ...response("pending"), error: "closed" }), false);
});

test("a bad payment can be held before sequencing without blocking the next payer", () => {
  const paid = result("settled");
  const held = result("unresolved");
  const other = n => ({ ...paid, order: n.toString(16).repeat(32), invoice: (n + 1).toString(16).repeat(32),
    settlement: (n + 2).toString(16).repeat(32) });
  const first = { sequence: 1, result: other(5) };
  const last = { sequence: 3, result: other(8) };
  const page = decision => ({ ...scope, after: 0, events: [first, { sequence: 2, result: decision }, last], next: 3 });
  for (const patch of examples.reject.decision) {
    const bad = { ...paid, ...patch };
    assert.equal(membershipDecision(bad), false);
    assert.equal(membershipReply(reconcile, page(bad), 3), false);
  }
  assert.equal(membershipDecision(held), true);
  assert.equal(membershipReply(reconcile, page(held), 3), true);
  assert.equal(membershipDecision(paid), true);
  assert.equal(membershipReply({ ...reconcile, after: 3 }, {
    ...scope, after: 3, events: [{ sequence: 4, result: paid }], next: 4,
  }, 3), true);
});

test("bounded recovery pages advance through durable decisions only", () => {
  const first = { sequence: 1, result: result("unresolved") };
  const second = { sequence: 3, result: result("settled") };
  const page = { ...scope, after: 0, events: [first, second], next: 3 };
  assert.equal(membershipReply(reconcile, page, 2), true);
  assert.equal(membershipReply(reconcile, page, 1), false);
  assert.equal(membershipReply(reconcile, page), false);
  assert.equal(membershipReply({ ...reconcile, after: 3 }, { ...page, after: 3, events: [] }, 1), true);
  for (const patch of [
    ...examples.reject.page, { events: [second, first] },
    { events: [first, first] }, { events: [{ ...first, sequence: 0 }, second] },
    { events: [first, { ...second, result: result("pending") }] },
    { events: [{ ...first, extra: true }, second] }, { network: "testnet" },
  ]) assert.equal(membershipReply(reconcile, { ...page, ...patch }, 2), false);
});

test("neither direction of the donation protocol accepts a membership message", () => {
  for (const message of [create, lookup, reconcile, response("pending"), response("settled")]) {
    const wire = JSON.stringify(message);
    assert.equal(parseDown(wire), null);
    assert.equal(parseUp(wire), null);
  }
  const donation = { type: "invoice", request: order.order, sats: quote.sats };
  assert.ok(parseDown(JSON.stringify(donation)));
  assert.equal(membershipRequest(donation), false);
  assert.equal(membershipReply(create, donation), false);
});
