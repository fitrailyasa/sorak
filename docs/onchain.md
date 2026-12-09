# On-chain trust

The target design for the parts of sorak that need a public, shared record. The current program rules are in [contracts](contracts.md). The current runtime is in [deployment](deployment.md). Tables are in [data](data.md). Buyer and door behavior is in [workflows](workflows.md).

This file owns five things: the trust boundary, resale settlement, gate proof, cancellation refunds, and the chain operations that keep the API and the program in agreement.

## 1. The problem worth solving on-chain

sorak already has a server that can decide who owns a ticket. A public chain adds value only where two parties do not trust that server, or do not trust each other.

Four failures need a shared record:

1. **Fake and double-sold tickets.** A screenshot, a copied ticket number, or a second promise of the same seat is only discovered at the door.
2. **Uncapped resale.** A private sale between strangers has no price rule and no delivery guarantee. The cap lives only in the seller's screen unless a program enforces it.
3. **Secondary-market delivery risk.** The buyer pays first, or the seller sends first. Someone has to hold the ticket and the money at the same time.
4. **Refund and cancellation disputes.** When an event is called off, the record of what was sold, at what price, and to whom should not depend on one database.

A public chain does not fix bots, identity, or primary payment. Those stay off-chain. It fixes uniqueness, ownership history, the resale cap, the swap, and the redemption record.

## 2. Current status and target status

| Area | Current | Target |
| --- | --- | --- |
| Program | Anchor rules run in-process through `solana-program-test` | The same rules deployed to a public Solana cluster |
| Ticket record | The in-process ledger, rebuilt on every API start | Program accounts on the cluster, durable across restarts |
| API role | Only writer of ticket state | Relayer and read model, with a separate gate key |
| Fan wallet | Custodial. The fan has no key | Custodial by default, with an optional self-custody mode later |
| Resale payment | IDR to the platform, then the API moves the ticket | SPL stablecoin escrow, with the ticket and the money swapped in one transaction |
| Door proof | Server-issued rotating code, server-side redeem | Rotating code signed by a gate key, checked against the program state, redeemed on-chain |
| Primary refund | Gateway refund, no chain change | Gateway refund plus an on-chain event cancellation record |
| Privacy | No chain deployment | No personal data on-chain. Holder PDAs use a keyed hash |

The current runtime is still the only one that ships. This file is the design that must be built before the public-chain claim is true.

## 3. Trust boundary

| Data | Owner | Why |
| --- | --- | --- |
| Seat uniqueness, current holder, ticket state, listing price, cap | Program | Two parties must read the same answer without trusting the API |
| Resale money while an order is open | Escrow program account | The swap is atomic, and a refund does not need the platform's permission |
| Primary payment in rupiah, payer identity, refund bank details | Gateway and MySQL | Regulated fiat rails and personal data stay off-chain |
| Who a person is, email, phone, risk score | MySQL | Personal data, and the chain must not carry it |
| Sessions, permissions, admin screens, reports | MySQL | Operational state, not a shared public fact |
| Gate key registry, redemption record | Program | The door needs a durable, auditable record |
| Event copy, cover image, schedule | MySQL | Public but mutable, and not part of ownership |

The chain does not know a person, an email, or a rupiah amount. A holder is a program-derived address from a keyed hash of the person id. The API can map that address back; the public cannot enumerate it.

## 4. Custody decision

The first public deployment keeps the fan custodial. The fan still has no seed phrase and no gas prompt. That is a product decision, not a chain limitation.

The guarantees are still real:

- The cap, the allotment, and the single redeem are program rules. A compromised API cannot exceed them.
- Resale money sits in a program escrow. The API cannot take it without a valid settlement, and a buyer can force a refund after the deadline.
- Ticket ownership history is public and append-only.
- The program upgrade authority is a multisig with a timelock, not the API key.

A later mode may add self-custody for fans who want the token in their own wallet. It is not required for the first public deployment and it is not a reason to delay the escrow and gate work.

Limits of custodial mode:

- The buyer's stablecoin sits in a platform-managed wallet before funding and after a refund. The program guarantees the ticket or the return of the stablecoin to that wallet, not a rupiah withdrawal.
- The operator's fiat obligation stays off-chain and regulated. The escrow removes the delivery risk, not the operator's obligation to convert.
- Self-custody in phase 4 removes the last platform dependency. Until then, the claim is "the ticket and the escrow are enforceable on-chain", not "the platform cannot touch your money".

## 5. Resale settlement

### 5.1 What changes

The current resale takes IDR through the gateway and then has the API move the ticket. The target resale uses an on-chain escrow for the money and keeps the existing program rules for the ticket.

```mermaid
stateDiagram-v2
  [*] --> Listed: owner lists at or below cap
  Listed --> EscrowFunded: buyer funds escrow
  EscrowFunded --> Settled: settle in one transaction
  EscrowFunded --> Refunded: deadline passes, anyone refunds
  EscrowFunded --> Cancelled: seller cancels before funding
  Listed --> Owned: seller cancels listing
  Settled --> Owned: new holder
  Refunded --> Listed: ticket returns to the seller listing
```

The ticket still uses the states in [contracts](contracts.md). Escrow states live in a separate resale order account. The two must agree before a settlement lands.

### 5.2 Accepted asset

The escrow holds one SPL stablecoin selected by the operator. The design does not hard-code a symbol. The requirements are:

- A regulated issuer and a liquid secondary market.
- A Solana SPL token with 6 or 9 decimals.
- A written policy for depegging, frozen accounts, and issuer failure.

Primary sale stays in rupiah through the current gateway. Resale in a stablecoin is a separate rail and needs its own terms, KYC threshold, and accounting. If the operator cannot accept a stablecoin, resale stays on the current fiat path and the escrow design waits.

### 5.3 New program instructions

These are target instructions, not part of the current build. They extend the program in [contracts](contracts.md).

| Instruction | What it does |
| --- | --- |
| `init_resale_order` | Creates the order account for one listed ticket, with buyer, seller, price, fee, royalty, deadline, and mint |
| `fund_resale` | Moves the buyer's stablecoin into the order escrow, then holds the ticket for that buyer |
| `settle_resale` | In one transaction: moves the ticket to the buyer, splits escrow to seller, royalty, and treasury, closes the order. Idempotent by order key |
| `refund_resale` | After the deadline, any signer returns the escrow to the buyer and the ticket to `Listed`. No platform approval |
| `cancel_resale` | Before funding, the seller closes the order and the listing stays or is cancelled by the existing instruction |
| `register_gate_key` | Stores a gate public key for one event, with an active window. Signed by the organizer or admin authority |
| `redeem_with_scan` | Redeems a ticket with a gate signature and a unique scan id. Idempotent and replay-safe |

`settle_resale` and `refund_resale` are permissionless. Anyone with the right accounts can submit them. This is what makes the escrow stronger than a database row.

### 5.4 Price, fee, and royalty

The price is the one stored at listing time, as today. The program checks it against the class cap at settlement. The order account stores:

- `price`: the recorded resale price.
- `platform_fee_bps`: taken by the treasury.
- `royalty_bps`: paid to the organizer or artist.
- `seller_amount`: the remainder.

All four are fixed when the order is funded, so a later fee change does not move an open order. Fees and royalties are integers; rounding goes to the seller. A fee or royalty that would make the seller amount negative is refused at funding.

### 5.5 What the buyer and seller see

The fan still sees rupiah in the marketplace. The API converts the stablecoin amount to a rupiah quote with a short expiry and writes that quote to the order. If the quote expires, funding is refused and the buyer gets a fresh quote. The on-chain amount is the stablecoin amount; the rupiah line is a display and accounting aid.

A buyer who funds escrow sees `Payment held` until settlement. A settlement that has not landed within the deadline can be refunded by anyone, including the buyer from their own wallet.

## 6. Gate proof

### 6.1 Rotating signed payload

The current code rotates every 30 seconds and the server checks it. The target payload is signed so the scanner can verify it without trusting the API response:

```
SRK2.<ticket-id>.<time-slice>.<gate-key-id>.<ed25519-signature>
```

- `ticket-id` is the on-chain ticket account, not the human ticket number.
- `time-slice` is the 30-second window, as today.
- `gate-key-id` selects a registered gate key for that event.
- The signature covers the event, ticket, slice, and a single-use `scan-id`.

The server may sign it; the gate key is separate from the hot key. A scanner caches the active gate public key and verifies the signature locally.

### 6.2 Redemption

`redeem_with_scan` accepts the ticket account, the gate key, the scan id, and the time slice. The program:

1. Checks the gate key is active for that event and the slice is inside the ticket's door window.
2. Checks the ticket is `Owned` and not redeemed.
3. Stores the scan id and the gate key on the ticket or in a scan record account.
4. Marks the ticket `Redeemed`.

A replay with the same scan id fails. A second gate device with a different scan id still fails because the ticket is already redeemed.

### 6.3 Offline at the door

A venue with no network cannot have a perfect shared record. The design is explicit:

- **Online:** signature plus on-chain redeem. This is the target.
- **Offline:** the scanner verifies the signature from a cached key and records the scan in a local journal with the scan id. It admits once per device. On reconnect it submits every journal entry. The chain accepts the first one; later entries show `Already used`.
- **Conflict:** an offline admit that loses the race is reported to staff and the organizer. The design does not pretend an offline scan can be globally unique without a network.

The door screen shows `Verified offline` when that mode is active, so staff know the admit was local.

### 6.4 Gate key operations

- One active gate key per event, with a short rotation window.
- The organizer or an admin can rotate it. An organizer uses `events.manage` for an event they own; an admin uses `admin.catalog`. The API holds the key in a KMS or HSM.
- A compromised gate key can be retired on-chain. Retired keys still resolve for audit, but new scans with them fail.
- The program upgrade authority is separate and is a multisig with a timelock.

## 7. Refunds and cancellation

Primary money is fiat and stays with the gateway. A fully trustless primary refund is not possible without holding fiat in a program, which the design does not do.

The target process:

1. The organizer or admin cancels an event.
2. The API writes a cancellation row and calls `cancel_event` on-chain. The program marks every ticket for that event non-redeemable and records the event cancellation.
3. The API submits refunds to the gateway for paid primary tickets. The gateway is the source of truth for the money.
4. Open resale orders are refunded by `refund_resale`, permissionlessly.
5. The public proof page shows the cancellation transaction and the ticket state.

The chain guarantees that a cancelled ticket cannot be admitted and that the cancellation happened at a known time. It does not guarantee a fiat refund arrived; the gateway record does that. The UI must say which record it is showing.

## 8. Chain operations

### 8.1 Modes

| `CHAIN_MODE` | Use |
| --- | --- |
| `memory` | Current tests and local demo. In-process ledger. No public transactions |
| `devnet` | Integration and rehearsals. Real transactions, no real money |
| `mainnet-beta` | Production. Real transactions, real fees |

The current build exits on anything other than `memory`. The target build accepts all three and refuses to start `mainnet-beta` without the production key set and the multisig upgrade authority.

### 8.2 Keys

| Key | Holds | Can do |
| --- | --- | --- |
| Upgrade authority | Multisig with timelock | Program upgrades only |
| Hot key | API relayer | Issue, hold, complete primary, list, complete resale, rotate |
| Gate key | Door signing | Sign scan payloads; `redeem_with_scan` |
| Treasury | Fee recipient | Receive platform fees; not a program signer |
| Stablecoin issuer | External | Mint and freeze the accepted stablecoin |

The hot key and the gate key are different. A leaked hot key can still request a legal sale; it cannot sign a door scan and it cannot upgrade the program. A leaked gate key can sign scans but not move tickets.

### 8.3 Outbox and indexer

Every write follows the same path:

1. The API writes a `chain_operations` row in the same MySQL transaction as the business change.
2. A worker signs and submits the transaction.
3. The worker stores the signature and status.
4. An indexer reads program events and writes `chain_events`.
5. A reconciler compares `tickets.state` and `tickets.holder_id` with the chain. The chain wins. A mismatch opens an admin alert and does not silently overwrite the chain.

Reading and retrying chain operations requires `admin.settings`. The list is an operator tool, not a buyer or organizer surface.

The API never treats a sent transaction as final. A ticket is `confirming` until the indexer sees the event or the reconciler reads the account.

### 8.4 RPC and fees

- Use two RPC providers with a health check and failover.
- Use `confirmed` commitment for user-facing writes and `finalized` for reconciliation.
- The platform pays SOL fees from a relayer account. The fan never needs SOL.
- Alert on low relayer balance, failed transactions, and confirmation latency.
- Cap retries and keep one signature per operation. A retry must not create a second ticket.

## 9. Data additions

These tables and columns are planned. They do not exist in the current schema in [data](data.md).

| Table | Purpose |
| --- | --- |
| `chain_operations` | One row per intended transaction: kind, ticket or order, payload hash, signature, status, attempts, slot, error |
| `chain_events` | Indexed program events: signature, slot, kind, ticket, order, payload, time |
| `resale_orders` | One open resale: ticket, seller, buyer, price, fee, royalty, escrow account, deadline, status |
| `gate_keys` | Event, public key, active window, rotated by, retirement signature |
| `scan_events` | Ticket, event, gate key, time slice, scan id, result, offline flag, signature |
| `cancellations` | Event, reason, decided by, decided at, chain signature, refund batch |

New columns on `tickets`: `chain_state`, `chain_slot`, `last_signature`, `holder_pda`, `redeemed_scan_id`.

New columns on `classes`: `platform_fee_bps`, `royalty_bps`, `royalty_account`.

The MySQL ticket row remains the read model. The program account is the owner of the state.

## 10. API additions

Planned routes, owned by [routes](routes.md) once they are built:

| Route | Purpose |
| --- | --- |
| `GET /api/tickets/{id}/proof` | On-chain state, signature, account address, explorer link |
| `GET /api/tickets/{id}/proof/verify` | Re-read the program account and compare with MySQL |
| `POST /api/resale/{id}/quote` | Stablecoin amount and expiry for a rupiah display |
| `POST /api/resale/{id}/fund` | Build or submit the funding transaction |
| `POST /api/resale/{id}/settle` | Permissionless settle, also used by the worker |
| `POST /api/resale/{id}/refund` | Permissionless refund after the deadline |
| `POST /api/admin/gate-keys` | Register or rotate a gate key |
| `GET /api/admin/chain/operations` | Failed and pending chain operations |
| `POST /api/admin/chain/operations/{id}/retry` | Retry one operation |

## 11. Security and threat model

| Threat | Mitigation |
| --- | --- |
| Stolen hot key | Cap and allotment still enforced; separate gate key; rotate; multisig upgrade authority |
| Stolen gate key | Can sign but not move tickets; retire the key on-chain; audit scan records |
| Malicious API | Cannot exceed cap or allotment; cannot take escrow without settlement; refund is permissionless |
| Stolen seller account | Cannot list above cap; cannot settle without a funded order |
| Buyer does not receive ticket | Settlement is atomic; otherwise refund after the deadline |
| Seller does not receive money | Settlement is atomic; escrow holds the money before the ticket moves |
| Replayed door code | Time slice plus scan id plus single redeem |
| Reorg or dropped transaction | Retry with the same operation, reconcile against `finalized` |
| Compromised MySQL | Chain state wins; the reconciler rebuilds the read model |
| PII leak on-chain | No PII on-chain; keyed holder hash; no email, phone, or name |
| Program upgrade abuse | Multisig plus timelock; publish the program hash |

## 12. Privacy and compliance

- No name, email, phone, national id, or payment detail on-chain.
- The holder address is an HMAC of the person id with a server secret. Rotating the secret breaks the mapping, so keep old secrets for replay.
- Resale in a stablecoin may trigger KYC and AML thresholds. Decide the threshold with counsel before launch.
- Keep fiat accounting and tax records in MySQL. The chain is not an accounting ledger for rupiah.
- Offer a data-deletion path for MySQL. Chain records are pseudonymous and are not a place for personal data, so deletion does not require erasing the chain.
- Consumer protection: publish the refund policy before the sale, and keep the gateway record next to the chain proof.

## 13. Phases and acceptance

| Phase | Ships | Accepted when |
| --- | --- | --- |
| 0. Public program | `devnet` and `mainnet-beta` modes, KMS-backed hot key, outbox, indexer, reconciler, proof route | Every ticket has a durable program account; MySQL can be rebuilt from chain events; a mismatch is detected |
| 1. Gate proof | Signed payload, gate keys, `redeem_with_scan`, offline journal | A screenshot from the previous slice is rejected; a second scan on another device is rejected; the proof page shows the redeem |
| 2. Resale escrow | `resale_orders`, stablecoin escrow, permissionless settle and refund, fee and royalty split | A seller cannot list above the cap; a buyer gets the ticket or a refund without platform help |
| 3. Cancellation | `cancel_event`, refund batches, public cancellation proof | A cancelled ticket cannot be admitted; every paid primary ticket has a gateway refund record |
| 4. Optional | Self-custody wallet, compressed tickets for mass drops, membership NFTs | Only after the first three phases are stable |

## 14. Metrics

- Fake or screenshot admits rejected.
- Double-scan rate, online and offline.
- Resale listings above the cap: must be zero.
- Resale settlement success rate and time to settle.
- Refund time after cancellation.
- Chain transaction success rate, confirmation latency, and cost per ticket.
- Reconciler mismatches and unresolved operations.

## 15. Non-goals

- Putting PII or rupiah payment data on-chain.
- Moving primary sale to a stablecoin or a wallet.
- Open transfers, gifts, or exports of a ticket.
- A fully trustless primary refund.
- Forcing every fan to install a wallet.
- Promising that a private side payment outside sorak is impossible.

## 16. Open decisions

| Decision | Needed before |
| --- | --- |
| Stablecoin issuer and legal wrapper | Phase 2 |
| KYC threshold and provider | Phase 2 |
| Royalty recipient per class (organizer, artist, both) | Phase 2 |
| Offline admit policy per venue | Phase 1 |
| RPC providers and fee budget | Phase 0 |
| Program upgrade multisig members and timelock length | Phase 0 |
