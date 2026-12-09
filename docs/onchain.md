# On-chain trust

The target design for the parts of sorak that need a public, shared record. The current program rules are in [contracts](contracts.md). The current runtime is in [deployment](deployment.md). Tables are in [data](data.md). Buyer and door behavior is in [workflows](workflows.md).

This file owns eight things: the trust boundary, the program accounts and state, resale settlement, gate proof, cancellation refunds, chain operations, rollout and operations, and the audits that keep the claims true.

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

The current runtime is still the only one that ships. This file is the design that must be built before the public-chain claim is true. The phases and their acceptance tests are in section 15.

## 3. Trust boundary

| Data | Owner | Why |
| --- | --- | --- |
| Seat uniqueness, current holder, ticket state, listing price, cap | Program | Two parties must read the same answer without trusting the API |
| Per-person purchase cap, bot score, step-up, eligibility | MySQL and API | The chain has no identity. The API screens before it submits; the program enforces one holder, the class allotment, and the price cap |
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
- Resale money sits in a program escrow after funding. The API cannot take it without a valid settlement, and a buyer can force a refund after the deadline.
- Ticket ownership history is public and append-only.
- The program upgrade authority is a multisig with a timelock, not the API key.

A later mode may add self-custody for fans who want the token in their own wallet. It is not required for the first public deployment and it is not a reason to delay the escrow and gate work.

Limits of custodial mode:

- The buyer's stablecoin sits in a platform-managed wallet before funding and after a refund. The program guarantees the ticket or the return of the stablecoin to that wallet, not a rupiah withdrawal.
- The operator's fiat obligation stays off-chain and regulated. The escrow removes the delivery risk, not the operator's obligation to convert.
- Before funding, the fiat leg is still a platform promise. The escrow protects the stablecoin after it reaches the order account; it does not protect money the platform has not yet converted.
- Self-custody in phase 4 removes the last platform dependency. Until then, the claim is "the ticket and the escrow are enforceable on-chain", not "the platform cannot touch your money".

## 5. Accounts, ownership, and state

The program account is the owner of ticket state. MySQL is a read model, and the rebuilder in section 9.4 repairs it from program accounts and indexed events.

The account names and seeds below are the proposed target. The exact seeds, discriminator bytes, field order, and account sizes must be frozen in the IDL before phase 0 and covered by the audit. A changed seed after tickets exist is a migration, not a rename.

### 5.1 Program accounts

| Account | Seeds (proposed) | Written by | Purpose |
| --- | --- | --- | --- |
| Config | `["config"]` | `initialize`, admin instructions | Program admin, hot key, stablecoin mint, treasury, pause flags |
| Event | `["event", event_id]` | `create_event`, `cancel_event` | Organizer authority, door window, cancelled flag |
| Class | `["class", event, class_key]` | `create_class`, `tighten_cap`, admin rate change | Face price in IDR, cap, resale flag, fee and royalty, stablecoin rate |
| Ticket | `["ticket", mint]` | `issue_ticket`, holds, resales, redeem | State, class, holder, listing price, rate snapshot, history |
| Holder | `["holder", holder_hash]` | Derived by the program | Token-account authority. No personal data |
| Ticket token account | `["tokens", ticket]` | Program only | Frozen Token-2022 account that holds the one mint |
| Resale order | `["resale", ticket]` | Resale instructions | Buyer, seller, both amounts, fee, royalty, deadline, stage |
| Escrow token account | `["escrow", ticket]` | Resale instructions, token program | SPL stablecoin held while the order is funded |
| Gate key | `["gate", event, key_id]` | `register_gate_key`, `retire_gate_key` | Public key, active window, retired or compromised status |
| Scan record | `["scan", ticket, scan_id]` | `redeem_with_scan` | One unique admit, gate key, slice, result |

Rules for the accounts:

- Every account is rent-exempt and versioned. A version byte at the start of the data lets a later program migrate accounts without guessing.
- Seed material is fixed-width. Use a 16-byte hash of the event id, an 8-byte class key, an 8-byte gate key id, and a 16-byte scan id. A seed over the Solana limit is an implementation error, not a runtime input.
- A ticket token account is owned by the holder PDA or by the program, never by the API hot key or a browser.
- There is at most one open resale order per ticket. The order PDA is `["resale", ticket]`; it is closed on a terminal state so a later resale can create it again.
- The escrow token account authority is the order PDA. The order account stores the mint, amount, and the fixed fee and royalty terms.
- The platform pays rent. The order close returns its rent to the payer. Scan records are kept for audit unless the retention decision in section 18 says otherwise.
- No account stores a name, email, phone, national id, bank account, or rupiah payment token.

### 5.2 Holder identity

`holder_hash = HMAC-SHA256(holder_secret_version || person_id)`, truncated to 32 bytes and base58-encoded. The person id is opaque and is never written to the chain.

- The API can compute the holder address from a person id and the current secret. The public cannot enumerate holders from the chain alone.
- Keep old secret versions in KMS or HSM. A ticket stores the `holder_version` it used. Rotation stops new tickets from using an old version; it does not move existing tickets.
- A leaked holder secret lets someone compute hashes for known person ids. It does not let them sign, move a ticket, or redeem. Rotate the secret and monitor.
- Do not derive the hash from email, phone, or a guessable number. Use the database person id.

### 5.3 Resale order state

The ticket states stay the ones in [contracts](contracts.md). The order has its own states.

```mermaid
stateDiagram-v2
  [*] --> Listed: seller lists at or below cap
  Listed --> Open: buyer starts resale checkout; order created; ticket Held
  Open --> Funded: buyer funds escrow
  Open --> Expired: funding deadline passes; anyone expires
  Open --> Cancelled: seller cancels before funding
  Funded --> Settled: atomic ticket and money swap
  Funded --> Refunded: settlement deadline or event cancelled
  Expired --> Listed: ticket returns to the seller listing when live
  Cancelled --> Listed: ticket returns to the seller listing when live
  Refunded --> Listed: ticket returns to the seller listing when live
  Expired --> Owned: event cancelled
  Cancelled --> Owned: event cancelled
  Refunded --> Owned: event cancelled
  Settled --> [*]
```

| Order state | Ticket | Money | Allowed next |
| --- | --- | --- | --- |
| `Open` | `Held` for the buyer | None | Fund, cancel by seller, expire |
| `Funded` | `Held` for the buyer | In escrow | Settle, refund after deadline or event cancel |
| `Settled` | `Owned` by the buyer | Split to seller, royalty, treasury | Terminal |
| `Refunded` | Back to `Listed` when the event is live, or `Owned` when the event is cancelled | Returned to the buyer | Terminal; seller may relist or cancel when the event is live |
| `Cancelled` | Back to `Listed` when the event is live, or `Owned` when the event is cancelled | None | Terminal; seller may relist or cancel when the event is live |
| `Expired` | Back to `Listed` when the event is live, or `Owned` when the event is cancelled | None | Terminal; seller may relist or cancel when the event is live |

The funding deadline is the same short hold the checkout uses today (default 10 minutes). The settlement deadline starts when the order becomes `Funded` and is a separate configurable window. The exact values are in section 18.

### 5.4 Ticket state under cancellation

An event is not copied into every ticket. The event account has `cancelled`, `cancelled_at`, and `reason_hash`. `cancel_event` sets them once; no instruction clears the flag. A replacement is a new event.

- `redeem` and `redeem_with_scan` refuse when the event is cancelled.
- `issue_ticket`, `hold_ticket`, `complete_primary`, `list_ticket`, `init_resale_order`, and `fund_resale` refuse when the event is cancelled.
- `settle_resale` refuses when the event is cancelled. `refund_resale` is allowed immediately, without waiting for the settlement deadline. An unfunded order can be expired immediately.
- A ticket held for a resale returns to `Owned`, not `Listed`, when the event is cancelled. A ticket that was `Listed` with no order stays `Listed` but cannot be bought; the seller cancels it to return it to `Owned`.
- An `Owned` ticket stays `Owned` but is not redeemable. The program does not burn it. The proof and the ownership history stay readable.
- MySQL adds a `refund_status` on the ticket and a cancellation row. The chain record proves the cancellation; the gateway record proves a rupiah refund.
- The refund beneficiary is the current holder at cancellation, not the original payer. A resold ticket must not be refunded twice. This rule needs legal review and a gateway path that can pay a third party; see section 18.

## 6. Resale settlement

### 6.1 What changes

The current resale takes IDR through the gateway and then has the API move the ticket. The target resale uses an on-chain escrow for the stablecoin and keeps the existing program rules for the ticket.

1. The seller lists the ticket. The ticket is `Listed`; there is no order yet.
2. A buyer starts the resale checkout. `init_resale_order` creates the order, snapshots the price, fee, royalty, and stablecoin amount, and holds the ticket for that buyer.
3. `fund_resale` moves the buyer's stablecoin into the escrow.
4. `settle_resale` swaps the ticket for the money in one transaction.
5. If funding does not arrive, anyone can expire the order. If settlement does not land, anyone can refund after the deadline.

The ticket still uses the states in [contracts](contracts.md). Escrow states live in a separate resale order account. The two must agree before a settlement lands.

### 6.2 Accepted asset

The escrow holds one SPL stablecoin selected by the operator. The design does not hard-code a symbol. The requirements are:

- A regulated issuer and a liquid secondary market.
- A Solana SPL token with 6 or 9 decimals.
- A written policy for depegging, frozen accounts, and issuer failure.
- A program configuration entry for the mint and its decimals. A second mint is not accepted by the same order.

Primary sale stays in rupiah through the current gateway. Resale in a stablecoin is a separate rail and needs its own terms, KYC threshold, and accounting. If the operator cannot accept a stablecoin, resale stays on the current fiat path and the escrow design waits.

### 6.3 New program instructions

These are target instructions, not part of the current build. They extend the program in [contracts](contracts.md).

| Instruction | Signer | Accounts that matter | What it does |
| --- | --- | --- | --- |
| `init_resale_order` | Buyer authority (hot key in custodial mode) | Order, ticket, class, event, seller holder, buyer holder, system | Creates the order, snapshots terms, moves `Listed` to `Held` |
| `fund_resale` | Buyer authority (hot key in custodial mode) | Order, ticket, buyer token account, escrow token account, token program | Moves the stablecoin into escrow; `Open` to `Funded` |
| `settle_resale` | Permissionless | Order, ticket, class, event, seller holder, buyer holder, escrow, seller/royalty/treasury token accounts, token program | Moves the ticket to the buyer and splits the money; `Funded` to `Settled` |
| `refund_resale` | Permissionless | Order, ticket, class, event, buyer holder, escrow, buyer token account, token program | Returns the money and the ticket; `Funded` to `Refunded` |
| `cancel_resale` | Seller authority | Order, ticket, seller holder | Closes an unfunded order; `Open` to `Cancelled` |
| `expire_resale` | Permissionless | Order, ticket, seller holder | Closes an unfunded order after the funding deadline; `Open` to `Expired` |
| `register_gate_key` | Organizer or admin authority | Event, gate key, config, system | Stores a gate public key and active window |
| `retire_gate_key` | Organizer or admin authority | Event, gate key, config | Sets retirement time; a compromised flag invalidates every slice |
| `redeem_with_scan` | Fee payer; gate signature verified | Ticket, event, gate key, scan record, instructions sysvar, payer | Redeems with a unique scan id; replay-safe |
| `admin_redeem` | Admin authority | Ticket, event, config | Manual override with a reason hash; not the normal door path |
| `cancel_event` | Organizer or admin authority | Event, config | Sets the event cancelled flag; no mass ticket write |

`settle_resale`, `refund_resale`, and `expire_resale` are permissionless. Anyone with the right accounts can submit them. This is what makes the escrow stronger than a database row.

Additional rules:

- `init_resale_order` refuses the seller as the buyer and refuses a buyer holder that the program did not derive.
- `fund_resale` checks the funding deadline. A late fund fails even if `expire_resale` has not landed.
- Settlement creates missing associated token accounts for the seller, royalty, and treasury. The relayer pays that rent; the order close returns only the order and escrow rent.
- A seller receives stablecoin in a platform-managed token account in custodial mode. Converting it to rupiah is an operator obligation, not a program guarantee.
- The program cannot check a person cap or a bot score. A compromised API can bypass the off-chain screen. That is a known limit, not something the ticket rules can fix.

On-chain authority is a public key, not a role name. The program stores `event.organizer_authority`, `config.admin_authority`, and `config.hot_key`. The API maps website roles to those keys. An organizer cannot sign a cancellation unless the API holds an organizer key or delegates through the admin key; that is an operational policy, not a program rule.

### 6.4 Units and conversion

The listing price and the cap stay in rupiah integer units, as today. The escrow is a stablecoin, so the order needs two amounts.

- `price_idr`: the listing price copied from the ticket. The cap check uses this amount.
- `escrow_amount`: the stablecoin base units the buyer must fund.
- `idr_per_token`: a fixed rate on the class, set by the admin authority before the sale. Example: `16200` means 1 whole stablecoin is 16,200 IDR.
- `rate_version`: increments when the rate changes. An open order keeps the rate it snapshotted.

`escrow_amount = ceil(price_idr * 10^decimals / idr_per_token)`. Rounding up protects the seller; the buyer sees the exact amount before funding. The program rejects a zero rate or a rate outside the configured bound. Do not use a live oracle in phase 2. A fixed rate is simple, auditable, and cannot be manipulated between quote and funding. If the operator later wants a floating rate, that is an oracle and risk decision, not a silent change to this design.

The rate is a class or event setting, not a per-buyer quote. The listing copies the rate and `rate_version` onto the ticket. The order uses that snapshot, so a later rate change applies only to new listings. A quote from the API is a display and accounting aid; it cannot change the on-chain amount. The seller sees the stablecoin proceeds after the rate, fee, and royalty before confirming the listing.

### 6.5 Price, fee, and royalty

Let `P` be `escrow_amount` in base units. Let `f` be the platform fee in basis points and `r` the royalty in basis points. All values are integers.

```
fee     = floor(P * f / 10000)
royalty = floor(P * r / 10000)
seller  = P - fee - royalty
```

- `f + r` must be at most 10,000. A larger total is refused at `init_resale_order`.
- Rounding goes to the seller. The program never mints extra tokens to cover rounding.
- The terms are fixed when the order is created. A later fee change does not move an open order.
- The program checks `price_idr` against the current cap at order creation and again at settlement. If an admin tightened the cap below the stored listing price, settlement fails and the buyer is refunded.
- Example with 6-decimal stablecoin: `P = 100_000_000` (100.00), `f = 250` (2.5%), `r = 500` (5%). `fee = 2_500_000`, `royalty = 5_000_000`, `seller = 92_500_000`.
- The platform fee cap and the royalty cap are governance settings. The values still need product and legal sign-off; section 18 lists them.

### 6.6 Concurrency and idempotency

The program serializes writes to the same ticket and order account. That makes the following races deterministic:

| Race | Rule | Loser |
| --- | --- | --- |
| Cancel listing vs start order | `cancel_listing` requires no open order; `init_resale_order` requires `Listed` | The second fails; the ticket stays in one state |
| Fund vs cancel | Both require `Open`; the first transaction wins | The second fails; no money moves on a failed fund |
| Fund vs expire | Funding before the deadline wins; expiry after the deadline wins | The other fails |
| Settle vs refund after deadline | Both require `Funded`; the first transaction wins | The other fails; the buyer gets the ticket or the money |
| Event cancel vs settle | Cancellation blocks settlement | Settle fails; refund is allowed immediately |
| Ticket redeem vs list or fund | Redeem requires `Owned`; list and fund require not redeemed | The later action fails |
| Duplicate settle or refund | The order state is terminal | A second call fails and does not move money |

- `init_resale_order` uses the ticket PDA and the order PDA as natural keys. A second start for the same ticket reuses the existing order or fails; it never creates two orders.
- `settle_resale` and `refund_resale` are safe to retry because the terminal state blocks a second value movement.
- `redeem_with_scan` is idempotent by `scan_id`; the scan record PDA exists after the first admit.
- The API still uses a unique chain operation id, so a retry does not create a second transaction or a second ticket.

### 6.7 What the buyer and seller see

The fan still sees rupiah in the marketplace. The listing shows the IDR price and the stablecoin amount, with the fixed rate and the quote time. A quote with a short display window is fine, but it does not gate funding; the amount is deterministic from the class rate.

A buyer who funds escrow sees `Payment held` until settlement. A settlement that has not landed within the deadline can be refunded by anyone, including the buyer from their own wallet. If the buyer is custodial, the refund lands in the platform-managed wallet and the operator still owes the fiat conversion; the UI must not say "money back in your bank" until the gateway confirms it.

The seller sees the gross amount, fee, royalty, and net proceeds before listing. After funding, the seller sees `Escrow funded` and cannot cancel. After settlement, the seller sees the net stablecoin amount and the conversion status.

The listing and checkout must disclose, before money moves:

- the fixed rate and the exact stablecoin amount;
- the settlement deadline and the refund rule after it;
- the fee and royalty, and who receives them;
- that a cancellation refund follows the current-holder policy and does not guarantee a resale premium;
- that converting stablecoin to rupiah depends on the operator, not the program.

## 7. Gate proof

### 7.1 Rotating signed payload

The current code rotates every 30 seconds and the server checks it. The target payload is signed so the scanner can verify it without trusting the API response.

```
SRK2.<cluster>.<program>.<event>.<ticket>.<scan_id>.<slice>.<key_id>.<signature>
```

- All fields are base58 except the literal prefix.
- `cluster` and `program` prevent a devnet payload from being replayed on mainnet, or against another program.
- `event` and `ticket` are program addresses, not the human ticket number.
- `scan_id` is 16 random bytes, generated by the API for this code. It is single-use on-chain.
- `slice` is the 30-second window, as today.
- `key_id` selects a registered gate key for that event.
- `signature` is Ed25519 over the canonical message below.

```
sorak-gate-v1
cluster:<cluster>
program:<program>
event:<event>
ticket:<ticket>
scan:<scan_id>
slice:<slice>
key:<key_id>
```

The API signs it with the gate key; the gate key is separate from the hot key. A scanner caches the active gate public key for the event and verifies the signature locally. A key id that is not in the cached registry is rejected, even if the signature is valid.

### 7.2 Key rotation and clock rules

- One active gate key per event, with an optional overlap window for rotation.
- A new key is registered before the old one is retired. The overlap is at least one rotation window, configurable per event.
- The program accepts a scan if the key was active for the time slice, including the overlap. A retired key resolves for audit but cannot admit after its retirement time.
- The scanner accepts the current slice plus a short boundary grace (start with 5 seconds). It does not accept the previous full slice. An older payload is `Code expired`.
- The scanner syncs its clock when it fetches keys and warns staff if the drift is over 2 seconds. The cached registry includes the active window, so an offline scanner can reject a key after it expires.
- The API does not sign a second payload with the same `(ticket, scan_id)`. If it cannot prove the scan id is fresh, it refuses.

### 7.3 Redemption

`redeem_with_scan` accepts the ticket account, the event, the gate key, the scan id, and the time slice. The transaction includes the Ed25519 precompile instruction; the program checks it through the instructions sysvar. The program:

1. Checks the event is not cancelled and the gate key is active for that event and slice.
2. Checks the canonical message matches the accounts, including the scan id.
3. Checks the ticket is `Owned` and not redeemed.
4. Creates the scan record PDA with the scan id, gate key id, slice, and result.
5. Marks the ticket `Redeemed`.

A replay with the same scan id fails because the scan record exists. A second gate device with a different scan id still fails because the ticket is already redeemed.

The current server-side `redeem` becomes `admin_redeem`, an admin-only manual override with a reason hash, or it is retired after the gate proof ships. It is never the normal door path. Section 18 records the decision.

### 7.4 Offline at the door

A venue with no network cannot have a perfect shared record. The design is explicit:

- **Online:** signature plus on-chain redeem. The scanner waits for `confirmed` before showing `Admit`. If confirmation is slower than the venue's target (start with 2 seconds p95), the scanner switches to offline mode and tells staff.
- **Offline:** the scanner verifies the signature from a cached key and records the scan in a local journal with the scan id. It admits once per device. On reconnect it submits every journal entry. The chain accepts the first one; later entries show `Already used`.
- **Conflict:** an offline admit that loses the race is reported to staff and the organizer. The design does not pretend an offline scan can be globally unique without a network.
- **Limit:** offline admits are allowed only for a configurable window per venue. After that window, the scanner requires a network or a supervisor override.

The door screen shows `Verified offline` when that mode is active, so staff know the admit was local.

### 7.5 Gate key operations

- One active gate key per event, with a rotation overlap.
- The organizer or an admin can register or rotate it. An organizer uses `events.manage` for an event they own; an admin uses `admin.catalog`. The API holds the private key in a KMS or HSM, never in an environment string.
- Normal rotation retires the old key. Retired keys still resolve for audit, but new scans with them fail. A journal entry is judged by the key window at its slice, not at submission, so an admit made before a normal retirement can still settle after reconnecting.
- A compromised key is marked compromised, not merely retired. Every slice signed by a compromised key is invalid, and offline journal entries from it go to manual review instead of automatic settlement. This is the safe choice when the key may have leaked; it is not the normal rotation path.
- A leaked gate key can sign admits, but it cannot move tickets or money. The program still requires `Owned` and an open door window, and it still records a unique scan id. Retire the key, audit the scan records, and reissue codes.
- The program upgrade authority is separate and is a multisig with a timelock.

## 8. Refunds and cancellation

Primary money is fiat and stays with the gateway. A fully trustless primary refund is not possible without holding fiat in a program, which the design does not do.

The target process:

1. The organizer or admin cancels an event.
2. The API writes a cancellation row and calls `cancel_event` on-chain. The program marks the event cancelled and records the time. It does not write every ticket.
3. The API waits for the cancellation to be confirmed, then submits refunds to the gateway for eligible primary tickets.
4. Open resale orders are refunded by `refund_resale`, permissionlessly. A funded order refunds the stablecoin to the resale buyer and returns the ticket to the seller; a settled order has no escrow left, and the current holder is handled by the primary refund policy.
5. The public proof page shows the cancellation transaction and the ticket state.

The chain guarantees that a cancelled ticket cannot be admitted and that the cancellation happened at a known time. It does not guarantee a fiat refund arrived; the gateway record does that. The UI must say which record it is showing.

Refund beneficiary rule:

- Refund the current holder at cancellation, not necessarily the original payer. A ticket that was resold must not produce two refunds.
- If the gateway can only refund the original payment instrument, record a manual credit for the current holder and do not auto-refund the original payer. This needs legal and finance approval before phase 3.
- If the current holder is custodial and has no bank details on file, the cancellation flow must collect them before the refund batch is marked paid.
- A buyer who acquired the ticket through resale after settlement receives the primary refund policy applicable to the current holder, not automatically the resale price. The listing terms must disclose that a cancellation refund does not guarantee the resale premium.
- Fees: an order that is still `Funded` refunds the full escrow; no fee was taken. A `Settled` order has already split the fee, so the operator reverses its fee as part of the refund policy and the treasury does not keep a fee for a cancelled event. Royalty reversal follows the same policy.

## 9. Chain operations

### 9.1 Modes

| `CHAIN_MODE` | Use |
| --- | --- |
| `memory` | Current tests and local demo. In-process ledger. No public transactions |
| `devnet` | Integration and rehearsals. Real transactions, no real money |
| `mainnet-beta` | Production. Real transactions, real fees |

The current build exits on anything other than `memory`. The target build accepts all three and refuses to start `mainnet-beta` without the production key set, the stablecoin mint, the treasury account, and the multisig upgrade authority.

### 9.2 Keys and authority

| Key | Holds | Can do |
| --- | --- | --- |
| Upgrade authority | Multisig with timelock | Program upgrades only |
| Admin authority | Config key, KMS/HSM | Fee, rate, pause, hot-key rotation, gate-key registration for any event |
| Organizer authority | Per-event key or delegated key | Cancel its event, register its gate key |
| Hot key | API relayer | Issue, hold, complete primary, list, settle with a valid order |
| Gate key | Door signing | Sign scan payloads; the program verifies the signature |
| Treasury | Fee recipient | Receive platform fees; not a program signer |
| Stablecoin issuer | External | Mint and freeze the accepted stablecoin |

The hot key and the gate key are different. A leaked hot key can still request a legal sale; it cannot sign a door scan and it cannot upgrade the program. A leaked gate key can sign scans but not move tickets. The admin authority is not the upgrade authority.

### 9.3 Operation state machine

| State | Meaning | Allowed business state |
| --- | --- | --- |
| `pending` | Row written in the same MySQL transaction as the business change | The change is not visible as final |
| `signing` | A worker holds a lease and is building the transaction | Still not final |
| `submitted` | Signature sent to an RPC | Show `confirming` |
| `confirmed` | RPC commitment `confirmed` | Show a reversible success |
| `finalized` | Commitment `finalized` and indexed | Write the read model; resale and redeem may rely on it |
| `failed` | Retryable error | Retry with the same operation id |
| `dead` | Max attempts or a permanent error | Admin must inspect and decide |
| `reconciled` | Chain account and read model agree | Terminal |

Rules:

- A ticket is not listable or resellable until its issue or completion is `finalized`.
- A door admit online waits for `confirmed`. If that is too slow, the scanner uses the offline journal and marks the admit `Verified offline`.
- A resale order does not become `Funded`, `Settled`, or `Refunded` in MySQL until the corresponding chain write is confirmed.
- A cancellation waits for confirmation before the gateway refund batch starts. A failed cancellation does not refund.
- One operation id per intended write. Retries reuse it. The unique key is `(kind, subject_type, subject_id, idempotency_key)`.
- An operation that is `dead` is never silently dropped. It opens an admin alert and a reconciler row.

### 9.4 Outbox and indexer

Every write follows the same path:

1. The API writes a `chain_operations` row in the same MySQL transaction as the business change.
2. A worker leases a row with `SELECT ... FOR UPDATE SKIP LOCKED`, signs, and submits.
3. The worker stores the signature and status.
4. An indexer reads program events and writes `chain_events`. It also polls signatures for the program and backfills from a stored cursor.
5. A reconciler compares `tickets` and `resale_orders` with the chain. The chain wins. A mismatch opens a `chain_conflicts` row and an admin alert; the read model is repaired, the chain is not overwritten.

Reading and retrying chain operations requires `admin.settings`. The list is an operator tool, not a buyer or organizer surface.

The API never treats a sent transaction as final. A ticket is `confirming` until the indexer sees the event or the reconciler reads the account. Only `finalized` data is written as durable.

Indexer rules:

- Keep a cursor per program. Backfill from the program deployment slot on first start.
- Only `finalized` events update durable rows. `confirmed` events may update a reversible view.
- A reorg can drop a `confirmed` event. The reconciler must be able to undo the read-model change.
- An indexer gap pauses resale and redeem writes until caught up; reads continue.

### 9.5 RPC, fees, and confirmation

- Use two RPC providers with a health check and failover.
- Use `confirmed` commitment for user-facing writes and `finalized` for reconciliation.
- The platform pays SOL fees from a relayer account. The fan never needs SOL.
- Set a maximum priority fee per operation. A fee above the cap becomes `dead` and alerts an operator; it is not retried forever.
- Cap retries and keep one signature per operation. A retry must not create a second ticket.
- Alert on low relayer balance, failed transactions, confirmation latency, and a rising `dead` count.

### 9.6 Capacity and cost

- Measure rent on devnet before setting a ticket price. A ticket mint and token account stay for the life of the ticket; that rent is a permanent cost, not a refundable deposit.
- A resale order and escrow account return their rent when the order closes. A scan record is kept for audit unless the retention decision says to close it.
- A single transaction has a size and compute limit. Batch issuance only after measuring the real account count; do not assume a batch size.
- Load-test at three times the expected door peak. The online redeem target is 2 seconds p95; if the chain cannot meet it, the scanner uses the offline journal.
- Track cost per ticket, per resale, and per admit. Put the numbers next to the fee revenue in the operator report.

### 9.7 Migration and cutover

- The in-process memory ledger is not migrated. It resets on every API start and is not a durable source. Existing demo data stays a demo.
- New events are created in one mode only. Do not dual-write an event to memory and a public cluster; two writers create two truths.
- Phase 0 rehearses on devnet with a synthetic event: create, issue, hold, settle, refund, cancel, restart the API, rebuild the indexer, and reconcile.
- A per-event feature flag enables the chain path. Old events stay read-only in the old mode; they are not switched mid-sale.
- Before cutover, back up MySQL, fund the relayer, set the config, register the program id, and smoke-test a ticket through every state.
- Rollback does not move an on-chain event back to memory. It pauses new listings and funding, keeps redeem and refund available, and uses the upgrade multisig for a program fix. A new event can run in memory only in a local or demo environment, never in production.

### 9.8 Event-day runbook

Before the event:

- Audit report closed, program hash published, upgrade multisig tested.
- Relayer balance and fee cap checked; two RPC providers healthy.
- Gate keys registered, overlap window set, scanners have the cached registry and a synced clock.
- Offline journal tested on every scanner model; staff know the `Verified offline` label.
- Reconciliation is clean; no `dead` operations; indexer cursor is current.

At doors:

- Watch confirmation latency, double scans, offline rate, and relayer balance.
- If RPC is degraded, switch scanners to offline, tell staff, and submit the journal later.
- If a gate key is compromised, retire it, register a new key, reissue codes, and audit scan records.
- If the indexer lags, do not enable new resale or redeem writes until it catches up.

After the event:

- Reconcile tickets and orders; settle or refund every open order.
- Close order accounts; apply the scan-record retention policy.
- Publish the cancellation or refund record if an event was called off.

## 10. Data additions

These tables and columns are planned. They do not exist in the current schema in [data](data.md).

| Table | Purpose |
| --- | --- |
| `chain_operations` | One intended transaction: id, kind, subject, payload hash, idempotency key, signature, status, attempts, slot, error, timestamps |
| `chain_events` | Indexed program events: signature, slot, block time, kind, ticket, order, payload, processed time |
| `chain_conflicts` | Reconciler mismatches: subject, MySQL state, chain state, detected time, resolution |
| `resale_orders` | One order: ticket, seller and buyer holder, `price_idr`, `escrow_amount`, mint, escrow account, fee, royalty, deadline, stage, signature |
| `gate_keys` | Event, key id, public key, active window, retired time, signature |
| `scan_events` | Ticket, event, gate key, slice, scan id, result, offline flag, signature, submitted time |
| `cancellations` | Event, reason, decided by, decided at, chain signature, refund batch, status |

New columns:

- `tickets`: `chain_state`, `chain_slot`, `last_signature`, `holder_pda`, `holder_version`, `redeemed_scan_id`, `refund_status`.
- `classes`: `stablecoin_mint`, `stablecoin_decimals`, `idr_per_token`, `rate_version`, `platform_fee_bps`, `royalty_bps`, `royalty_account`.
- `events`: `chain_cancelled_at`, `chain_cancel_signature`.
- `holds` and `payments`: keep the existing rows; a resale order points at the same ticket and the existing `holds.kind = resale`, so it does not create a second ticket or mint.

The MySQL ticket row remains the read model. The program account is the owner of the state.

## 11. API additions

Planned routes, owned by [routes](routes.md) once they are built:

| Route | Purpose |
| --- | --- |
| `GET /api/wallet/tickets/{id}/proof` | On-chain state, signature, account address, explorer link |
| `GET /api/wallet/tickets/{id}/proof/verify` | Re-read the program account and compare with MySQL |
| `POST /api/tickets/{id}/resale/quote` | Display the fixed rate, fee, royalty, and stablecoin amount |
| `POST /api/tickets/{id}/resale/fund` | Build or submit the funding transaction |
| `POST /api/tickets/{id}/resale/settle` | Permissionless settle, also used by the worker |
| `POST /api/tickets/{id}/resale/refund` | Permissionless refund after the deadline or a cancellation |
| `POST /api/tickets/{id}/resale/cancel` | Seller cancels before funding |
| `POST /api/admin/events/{id}/cancel` | Write the cancellation row and submit `cancel_event` |
| `POST /api/admin/gate-keys` | Register or rotate a gate key |
| `POST /api/admin/gate-keys/{id}/retire` | Retire a key normally, or mark it compromised to invalidate every slice |
| `GET /api/admin/chain/operations` | Failed and pending chain operations |
| `POST /api/admin/chain/operations/{id}/retry` | Retry one operation |
| `GET /api/admin/chain/conflicts` | Reconciler mismatches and their resolution |
| `POST /api/admin/chain/conflicts/{id}/resolve` | Record an admin decision after reviewing a mismatch |

## 12. Security and threat model

| Threat | Mitigation |
| --- | --- |
| Stolen hot key | Cap and allotment still enforced; separate gate key; rotate; multisig upgrade authority |
| Stolen gate key | Can sign but not move tickets; mark it compromised on-chain, invalidate its slices, audit scan records, and review offline admits |
| Malicious API | Cannot exceed cap or allotment; cannot take a funded escrow without a settlement; refund is permissionless; it can bypass the off-chain person cap, so monitor and alert on abnormal volume |
| Stolen seller account | Cannot list above cap; cannot settle without a funded order |
| Buyer does not receive ticket | Settlement is atomic; otherwise refund after the deadline |
| Seller does not receive money | Settlement is atomic; escrow holds the money before the ticket moves |
| Replayed door code | Time slice plus scan id plus single redeem |
| Reorg or dropped transaction | Retry with the same operation, reconcile against `finalized` |
| Compromised MySQL | Chain state wins; the reconciler rebuilds the read model |
| PII leak on-chain | No PII on-chain; keyed holder hash; no email, phone, or name |
| Program upgrade abuse | Multisig plus timelock; publish the program hash |
| Fixed rate set wrong or stale | Admin-only, versioned, event-logged, shown before funding; open orders keep their rate; do not use a live oracle |
| Stablecoin depeg or freeze | Written issuer policy; pause new funding; refund in the same token; legal review |
| Cancel and fund race | Program serializes on the order; one side wins; no money moves on a failed fund |
| Settle and refund race | First valid transaction wins; buyer gets the ticket or the money |
| Rent or account closure abuse | Rent-exempt checks; close only in a terminal state; only the payer receives returned rent |
| Compromised RPC | Two providers; verify signatures locally; use `finalized` for durable writes |
| Indexer lag or gap | Do not finalize reads; pause resale and redeem writes until caught up |
| Program or IDL drift | Account version, program hash, CI check against the IDL, migration instruction |
| Malicious scanner | Verifies only; cannot sign; the real risk is the API gate key, not the device |
| Front-running a settlement | The order fixes the buyer, amounts, and outcome; a third party cannot redirect funds |
| Griefing or denial of service | No unbounded loops; fee cap and retry limit; offline fallback at the door |
| Resale hold griefing | Short funding deadline; permissionless expiry; API screening and rate limits; repeated hold attempts are throttled |
| Refund paid twice | Refund the current holder, not the original payer; one cancellation row per event |
| Holder secret leak | Secret is not a signing key; rotate; keep old versions for existing tickets |
| Treasury key compromise | Multisig or spend limit; treasury is not a program signer |

## 13. Privacy and compliance

- No name, email, phone, national id, or payment detail on-chain.
- The holder address is an HMAC of the person id with a versioned server secret. Rotating the secret breaks the mapping for new tickets, so keep old secrets for replay and store the version on the ticket.
- Resale in a stablecoin may trigger KYC and AML thresholds. Decide the threshold with counsel before launch.
- Keep fiat accounting and tax records in MySQL. The chain is not an accounting ledger for rupiah.
- Stablecoin wallet addresses are public. Use program-derived escrow and token accounts where possible; do not put a person's other wallet activity next to a ticket if it can be avoided.
- Offer a data-deletion path for MySQL. Chain records are pseudonymous and are not a place for personal data. If the person-to-holder mapping is deleted, the proof route must still work from the ticket number for the retention period; otherwise defer deletion until after the event and the refund window.
- Consumer protection: publish the refund policy before the sale, and keep the gateway record next to the chain proof.
- Record retention: cancellation, refund, and tax records stay for the legal period. Scan records are not a marketing dataset.

## 14. Governance and audit

| Action | Who | Constraint |
| --- | --- | --- |
| Upgrade the program | Upgrade multisig | Timelock; published hash; devnet rehearsal; migration instruction if accounts change |
| Set platform fee or royalty | Admin authority | Bounded by config; event-logged; cannot change an open order |
| Set the stablecoin rate | Admin authority | Versioned; event-logged; applies to new orders only |
| Cancel an event | Organizer authority for its event, or admin | Writes the on-chain cancellation; no mass ticket write |
| Register or retire a gate key | Organizer authority or admin | Overlap window; audit entry |
| Pause new risk | Admin authority | Pauses new listings and funding; never blocks settle, refund, or redeem |
| Move treasury funds | Treasury key or multisig | Separate from the program upgrade key |
| Rotate the hot key | Admin authority | Config change; old key stops signing |

Audit and release gates:

- A third-party audit of the program, the client, and the key flow before `mainnet-beta`.
- Property and fuzz tests for caps, fees, rounding, order races, and replay.
- A published program hash and IDL hash for every deployment.
- A bug bounty before phase 2.
- An incident runbook with named roles, a communication channel, and a decision log.

## 15. Phases and acceptance

| Phase | Ships | Accepted when |
| --- | --- | --- |
| 0. Public program | `devnet` and `mainnet-beta` modes, account versioning, KMS-backed hot key, outbox, indexer, reconciler, proof route, audit | Every ticket has a durable program account; the ticket and order read model can be rebuilt from chain events while operational data is restored from backup; a mismatch is detected; a load test and the audit pass |
| 1. Gate proof | Signed payload, gate keys, `redeem_with_scan`, offline journal | A screenshot from the previous slice is rejected; a replay is rejected; an offline journal submits once; online redeem meets the venue latency target |
| 2. Resale escrow | `resale_orders`, fixed-rate stablecoin escrow, permissionless settle, refund, cancel, expire, fee and royalty split | A seller cannot list above the cap; the buyer gets the ticket or the stablecoin refund without platform approval; every race in section 6.6 is tested; the audit passes |
| 3. Cancellation | `cancel_event`, refund beneficiary policy, refund batches, public cancellation proof | A cancelled ticket cannot be admitted; every eligible primary ticket has a gateway refund record; the current-holder rule is approved |
| 4. Optional | Self-custody wallet, compressed tickets for mass drops, membership NFTs | Only after the first three phases are stable |

No phase starts before the previous phase is accepted. Phase 0 and phase 2 do not reach `mainnet-beta` without the audit.

## 16. Metrics

- Fake or screenshot admits rejected.
- Double-scan rate, online and offline.
- Resale listings above the cap: must be zero.
- Resale settlement success rate and time to settle.
- Refund time after cancellation.
- Chain transaction success rate, confirmation latency, and cost per ticket.
- Reconciler mismatches and unresolved operations.
- Order expiry rate and refund rate.
- Offline admit rate and journal reconciliation lag.
- Relayer balance and priority-fee spend.
- Gate key rotations and retired-key scan attempts.

## 17. Non-goals

- Putting PII or rupiah payment data on-chain.
- Moving primary sale to a stablecoin or a wallet.
- Open transfers, gifts, or exports of a ticket.
- A fully trustless primary refund.
- Forcing every fan to install a wallet.
- Promising that a private side payment outside sorak is impossible.
- A general NFT marketplace or an FX oracle.

## 18. Open decisions

| Decision | Needed before |
| --- | --- |
| Stablecoin issuer and legal wrapper | Phase 2 |
| Fixed IDR-per-token rate source, update cadence, and who may change it | Phase 2 |
| Platform fee and royalty caps, and the royalty recipient per class | Phase 2 |
| Resale funding deadline and settlement deadline | Phase 2 |
| Who pays ticket rent and whether it is priced into the fee | Phase 0 |
| Scan-record retention: keep forever or close after the event | Phase 1 |
| Manual `redeem` override: admin-only or retired | Phase 1 |
| Refund beneficiary: current holder or original payer, and the gateway path | Phase 3 |
| Cancellation fee and treasury reversal policy | Phase 3 |
| Cancellation approval: organizer alone or admin co-sign | Phase 3 |
| Pause authority and exact paused instructions | Phase 0 |
| Offline admit window per venue | Phase 1 |
| KYC threshold and provider | Phase 2 |
| RPC providers and fee budget | Phase 0 |
| Program upgrade multisig members and timelock length | Phase 0 |
| Audit vendor and bug bounty scope | Phase 0 |
| Account seed and version freeze | Phase 0 |
| Migration policy for old demo events | Phase 0 |
| Organizer key delegation: per-event key or admin-key-only operations | Phase 1 |
| Whether to close ticket accounts after an event to recover rent, and what proof remains | Phase 3 |
| Holder-secret retention period and rotation schedule | Phase 0 |
