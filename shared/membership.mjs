// Private Ooga+ binding v1. These are wire checks, never proof of payment.
// No donation message, account or provider-specific locator crosses this boundary.
import { invoiceMatches, isNetwork } from "./bolt11.mjs";
import { MAX_SATS } from "./protocol.mjs";

const exact = (value, fields) => value !== null && typeof value === "object" && !Array.isArray(value)
  && Object.keys(value).length === fields.length && fields.every(key => Object.hasOwn(value, key));
const ref = value => typeof value === "string" && /^[0-9a-f]{32}$/.test(value);
const time = value => Number.isSafeInteger(value) && value > 0 && value <= 8640000000000000;
const offset = value => Number.isSafeInteger(value) && value >= 0;
const scope = ["v", "product", "network", "store"];
const order = ["order", "offer", "usdCents"];
const quote = [...order, "invoice", "sats", "issuedAt", "expiresAt", "status"];
const receipt = [...quote, "settlement", "settledAt"];
const errors = new Set(["invalid", "closed", "unavailable", "unknown", "conflict"]);

function scoped(value) {
  return value?.v === 1 && value.product === "ooga-plus" && ref(value.store)
    && typeof value.network === "string" && isNetwork(value.network);
}

function priced(value) {
  return ref(value.order) && (value.offer === "monthly-v1" && value.usdCents === 900
    || value.offer === "annual-v1" && value.usdCents === 9000);
}

// The host must also match the configured store and network. Recognising
// an older or future offer here never opens sales for that offer.
export function membershipRequest(value) {
  if (!scoped(value)) return false;
  const base = [...scope, "action"];
  switch (value.action) {
    case "create":
      return exact(value, [...base, ...order]) && priced(value);
    case "lookup":
      return exact(value, [...base, ...order, "invoice"]) && priced(value)
        && (value.invoice === null || ref(value.invoice));
    case "reconcile":
      return exact(value, [...base, "after"]) && offset(value.after);
    default:
      return false;
  }
}

function validQuote(value) {
  return value != null && priced(value) && ref(value.invoice)
    && Number.isSafeInteger(value.sats) && value.sats > 0 && value.sats <= MAX_SATS
    && time(value.issuedAt) && time(value.expiresAt) && value.issuedAt < value.expiresAt;
}

function decided(value) {
  if (!ref(value.settlement) || !time(value.settledAt)
      || value.settledAt < value.issuedAt || value.settledAt >= value.expiresAt) return false;
  if (value.status === "settled") return exact(value, receipt);
  return value.status === "reversed" && exact(value, [...receipt, "reversedAt"])
    && time(value.reversedAt) && value.reversedAt >= value.settledAt;
}

function resultFor(request, result) {
  if (!validQuote(result) || !order.every(field => result[field] === request[field])
      || request.invoice != null && request.invoice !== result.invoice) return false;
  switch (result.status) {
    case "pending":
      return exact(result, [...quote, "bolt11"]) && typeof result.bolt11 === "string"
        && /^ln[a-z0-9]{1,90}1[02-9ac-hj-np-z]{100,6000}$/.test(result.bolt11)
        && invoiceMatches(result.bolt11, request.network, result.sats);
    case "expired":
    case "unresolved":
      return exact(result, quote);
    default:
      return decided(result);
  }
}

// Page size is configuration. A consumer advances only after durably
// handling every row, including a reversal of an earlier settlement.
export function membershipReply(request, reply, pageSize) {
  if (!membershipRequest(request) || !scope.every(field => reply?.[field] === request[field])) return false;
  if (exact(reply, [...scope, "error"])) return errors.has(reply.error);
  if (request.action !== "reconcile") {
    return exact(reply, [...scope, "result"]) && resultFor(request, reply.result);
  }
  if (!exact(reply, [...scope, "after", "events", "next"]) || reply.after !== request.after
      || !Number.isSafeInteger(pageSize) || pageSize <= 0 || !Array.isArray(reply.events)
      || reply.events.length > pageSize) return false;
  let last = request.after;
  for (const event of reply.events) {
    if (!exact(event, ["sequence", "result"]) || !offset(event.sequence) || event.sequence <= last
        || !validQuote(event.result) || !decided(event.result)) return false;
    last = event.sequence;
  }
  return reply.next === last;
}
