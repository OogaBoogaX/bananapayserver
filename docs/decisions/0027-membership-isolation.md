# 0027. Keep prepaid membership invoices in a separate service

**Status** proposed, pending two maintainers' agreement under [0008](0008-limited-contributions.md).

## Decision

This proposal would amend [0001](0001-separate-repository.md) and the
[permanent boundary](../architecture.md#the-boundary) in two respects. It adds prepaid
membership sales to the repository's purposes and changes the one-store, one-key rule
to apply per isolated deployment. Approval of the offline contract alone does **not**
accept this decision. Require two maintainers' explicit acceptance and update the
architecture and agent rules together before integrating the relay or service.

Use a separate deployment for [Ooga+ invoices](../membership.md), with its own outbound
relay, BTCPay server, store, node, wallet, Worker and private storage per environment.
Separate stores alone would still share funds and failure modes. Each relay has one
key, scoped to creating and viewing invoices in one store. No running donation
component receives another credential.

## Responsibilities and launch conditions

The proposed seller is the Ooga Booga Land operator. The seller receives the proceeds
in its own dedicated wallet, keeps the sales records and is accountable for customer
support, disputes and refunds. The seller appoints a service operator responsible for
the dedicated infrastructure, monitoring, maintenance and recovery. These are proposed
roles. Require written acceptance by the actual parties and record the designated
seller, payee, bookkeeper, refund owner and service operator privately before sales.
Publish the seller's identity, buyer terms and contact route without disclosing node
operators or infrastructure.

Keep sales off until production infrastructure can recover unattended after a restart.
Require operational alerts with a responsible responder, tested backups and restore
drills, scheduled security updates and a rehearsal of payment recovery after downtime.
These launch conditions allow isolated simulation and regtest work after design approval.
No deployment or expenditure is authorized by this proposal.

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
