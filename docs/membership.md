# Private Ooga+ invoice contract v1

This is the service boundary proposed for [Ooga+ P19–P24](https://github.com/OogaBoogaX/oogaboogaland/issues/2155).
The [wire checks](../shared/membership.mjs) and [examples](../tests/fixtures/membership-v1.json) run
offline. They install no endpoint or binding. No invoice can be issued here yet.
The [isolation decision](decisions/0027-membership-isolation.md) needs agreement
from two maintainers before integrating the relay or service.

A dedicated private binding serves the OBL Worker. OBL associates a random order with one
authenticated account before calling. Only OBL knows the account and grants membership.
BananaPayServer checks payment facts in a separate membership store. It never receives an
account ID, login, public handle, message, session or wallet identity. Neither side interprets a
browser return, a webhook, a valid message shape or an order ID as evidence of payment.

Use separate store credentials, private storage and service bindings for test and production.
The provider store, relay and network must match the local configuration at both ends.
A store reference is a random alias pinned to that exact configuration. Never reuse it for a
different store. The membership relay can only create and view invoices on its own store.
It dials out. No deployment adds an inbound listener, spending rights or another credential
to an existing donation process. Keep membership out of the donation routes, webhooks,
relay messages, receipts, accounting, leaderboards, public events and pile.

## Service operations

Each request carries `v` equal to 1, `product` equal to `ooga-plus`, `store`, `network` and an
`action`. A reply echoes those first four fields. The network uses the [BOLT11 reader's
names](../shared/bolt11.mjs). All private references use 32 lowercase hexadecimal characters
from independent random identifiers. Times are integer UTC milliseconds. Provider IDs,
addresses and raw provider responses stay behind the service boundary. Reject unknown fields.

| Action | Additional request fields | Successful reply |
| --- | --- | --- |
| `create` | `order`, `offer`, `usdCents` | `result` for the same order |
| `lookup` | Same fields plus `invoice`, null only when recovering an unknown reference | `result` for the same order and any supplied invoice |
| `reconcile` | `after`, initially zero | `after`, `events`, `next` for one store and network |

Use OBL's [immutable offers](https://github.com/OogaBoogaX/oogaboogaland/blob/rock/docs/ooga-plus.md).
`monthly-v1` costs 900 USD cents for one calendar month. `annual-v1` costs 9000 for twelve.
Knowing an offer lets the consumer read historical orders. Sales require separate enablement.
A renewal is another prepaid invoice that the member approves in their wallet. There is no
automatic debit or provider-managed subscription.

Reserve the order before requesting a quote. Serialize creation for each order.
A retry with matching terms resumes the existing order, even after expiry. A new term or a
fresh quote needs a new order. On an ambiguous create, search the dedicated store using
the exact order metadata before doing anything else. A missing response or an inconclusive
search never authorizes another create. Multiple matches require investigation. An unavailable
provider cannot cancel a grant, imply nonpayment or start a downgrade.

Each result includes the original order fields, an immutable `invoice` reference, positive
integer `sats`, `issuedAt`, `expiresAt` and `status`. Keep this first quote immutable on both
sides. A conflicting amount, reference or deadline stops automatic processing.

| Status | Additional result fields | Consumer behavior |
| --- | --- | --- |
| `pending` | `bolt11` | Show only before expiry with the matching network and exact amount |
| `expired` | None | Retire the QR. Continue recovery for delayed notifications |
| `unresolved` | None | Retire the QR, show a private hold and schedule recovery |
| `settled` | `settlement`, `settledAt` | Apply the verified term once at the original settlement time |

Instead of a result or page, return only the common scope and one `error`. Reject bad input
with `invalid`. An incompatible retry is `conflict`. A missing order is `unknown`. Return
`closed` when new sales are off and `unavailable` on temporary failure. Preserve lookup and
reconciliation independently of new sales. Never return a diagnostic string from the provider.

## Verification and recovery

For the [Greenfield API](https://docs.btcpayserver.org/API/Greenfield/v1/), the reference
deployment pins BTCPay 2.4.7. Consult that version's
[invoice model](https://github.com/btcpayserver/btcpayserver/blob/v2.4.7/BTCPayServer.Client/Models/InvoiceData.cs),
[payment records](https://github.com/btcpayserver/btcpayserver/blob/v2.4.7/BTCPayServer.Client/Models/InvoicePaymentMethodDataModel.cs)
and [order search](https://github.com/btcpayserver/btcpayserver/blob/v2.4.7/BTCPayServer.Client/BTCPayServerClient.Invoices.cs).
Rehearse the installed version on a test network before any rollout.

Re-read the invoice and payments from the configured store after an authenticated notification
or recovery scan. Match the provider invoice, exact product, order, offer, USD amount and
currency, Lightning method, network, expiry and quoted sat amount. Check actual settled payment
evidence and time. Read all three timestamps from BTCPay. Use the invoice's creation and
expiration for `issuedAt` and `expiresAt`, and the confirmed Lightning payment's recorded
receipt time for `settledAt`. Local clocks and notification times never determine timeliness.
A genuine payment of **at least** the quoted amount within [issuedAt, expiresAt) with no
conflicting facts earns exactly one quoted term. Keep `sats` at the original quote even
for an overpayment. Preserve an on-time payment discovered late.

Hold partial, late, manually marked, duplicate-provider and ambiguous cases without credit.
Before assigning a sequence, check the decision against the reserved quote and run
`membershipDecision` on it. Quarantine a rejected decision separately. Use the original
valid quote to publish one checked `unresolved` event for that order instead. If even
the quote cannot be verified, alert the operator, retain the unsequenced exception and
return `unavailable` on lookup. Continue processing unrelated orders.

OBL privately tells the buyer “We’re checking this payment. Please don’t pay again.”
Keep existing coverage intact. Recheck held orders automatically with bounded backoff.
Fresh evidence of a qualifying payment appends a new settlement for the same quote.
A hold never replaces a settlement, even on replay. An unpaid hold can close as expired
on authoritative lookup after expiry. Keep disputed funds on hold and surface a private
support route under the seller's published exception policy. The seller handles disputes
and refunds separately. V1 has no reversal message or refund authority. Never infer a
refund from an invoice change or outage. Agree the refund process, any independently
verified grant adjustments and retention rules before sales.

Persist each decision before delivery. Each event has a strictly increasing safe integer
`sequence` and a complete settled or unresolved `result`. Assign numbers in commit order.
Gaps are permanent. Never publish a new decision at or below any sequence already delivered,
even for an older payment discovered later. A consumer supplies its own configured
page bound to the reply checker. The service's page size must fit every deployed consumer's
bound. Raise consumer bounds first and lower the producer's size first. Test a full page
before rollout. Keep the cursor with the same service, network and store.
The next cursor is the last sequence returned or the input cursor for an empty page. Commit
it only after durably handling all events. Process replay by immutable order, invoice and
settlement identities. A crash or lost acknowledgment may repeat a page. Never rebind
a deleted account's order. If the consumer rejects a page, keep the cursor unchanged,
alert on the affected stream, pause that replay and continue independent order lookups.
Repair the producer or reader and resume at the saved cursor. Never skip a row or loop
on a refused page.

Use private, uncached responses. Discard retired payment requests. Keep invoice strings,
underlying identifiers, node details and payer information out of logs and metrics. Health
checks report aggregate backlog. Keep the [donation contract](protocol.md) independently
operable.

Before activation, pin the same fixture vectors in the OBL consumer and exercise both
checkers. Each entry under `reject` replaces fields at the named level in an otherwise
valid example. Apply the scope changes to a settled reply, the quote changes to a pending
lookup result, the decision changes to a settlement and the page changes to a recovery page starting at zero with events one
and three. Both readers must reject each change separately.

In the isolated test store, reserve two orders at the same price concurrently.
Match each payment request to its own provider invoice, settle one and verify the other
remains pending across recovery. Matching amounts and networks alone cannot identify
the order.
