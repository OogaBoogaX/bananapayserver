# 0027. Keep prepaid membership invoices in a separate service

**Status** proposed, pending two maintainers' agreement under [0008](0008-limited-contributions.md).

## Decision

Use a separate deployment for [Ooga+ invoices](../membership.md), with its own outbound
relay, store, Worker and private storage per environment. Keep the [existing boundary](../architecture.md#the-boundary)
for each deployment. Each relay has one key, scoped to creating and viewing invoices in
one store. No running donation component receives another credential.

## Alternatives

- Share the donation store and filter invoices using order metadata. One missed filter
  could credit membership payments to the public pile or reveal a private purchase.
- Connect OBL directly to the store. That gives the game access to the payment provider
  and removes the separation between player identity and payment verification.
- Defer prepaid membership. This remains the default without agreement.

## Why

The store determines which payments belong to which service. The relay can verify a
payment without learning who is buying. OBL can attribute a verified order to an account
without seeing provider credentials. Each service can be stopped independently.

## Consequences

There is another deployment to operate and test. The service needs its own recovery cursor
and store-scoped replay checks. No component can spend, control a node or open a path
from the Worker into a node. No donation totals, receipts, feed records or payer details
cross this boundary. Acceptance of this proposal would still require separate review of
relay and service changes, test-store evidence and authorization before deployment.
