# sorak - Workflows

Behavioral spec for the website and the services behind it. Requirements IDs refer to [product](product.md). Screen names refer to [the release](release.md). What each feature uses is in [features](features.md).

The buyer never has to know that an NFT changed hands. Each workflow below says what the person does, what the system decides, and what is written down.

## Actors

| Actor | What they do here |
| --- | --- |
| Organizer | Creates the event, the allotment, and the rules |
| Buyer | Verifies, buys, holds, resells |
| Door staff | Scans and admits |
| Screening | Scores an attempt and returns allow, step-up, or limit |
| Payments | Charges IDR and reports success or failure |
| Ticket record | Solana program (Anchor), called only by the API. Mints one Token-2022 NFT per ticket into a frozen program-derived account, moves that NFT on primary sale and on capped resale, marks redeemed. The current build runs it in-process; the target public cluster is in [onchain](onchain.md) |

## Runtime

Three pieces share every flow. The buyer and the door staff only touch the first one.

| Piece | Stack | What it does in these flows |
| --- | --- | --- |
| Website | Next.js, React, TypeScript, Tailwind | Pages, forms, the ticket QR, the scanner camera. Sends HTTPS requests to the API. |
| API | Rust, Axum | Sessions, one-time codes, screening, IDR payment, holds, door-code issue and check. Holds the hot key that submits transactions. That key is not the token owner and not the upgrade authority. |
| Ticket program | Rust, Anchor on Solana. Specified in [contracts](contracts.md) | One frozen Token-2022 NFT per ticket, ownership history, resale price check, single redeem. Moves only on primary sale and capped resale. |

The API calls the program through a Rust client generated from the Anchor IDL (Codama). When a workflow below says “the ticket record,” that write is a transaction the API submits after its own checks pass. The checkout page may also ask for a signature of the rupiah transfer on the in-process ledger. That signature is not the NFT move and is not a gas prompt. The rules for where the NFT sits are in [contracts](contracts.md). The request gates are in [guards](guards.md). Records are in [data](data.md). In the target build the same write goes to a public cluster and the API waits for the indexer before it calls the ticket final. That target is in [onchain](onchain.md).

```mermaid
flowchart LR
  fan[Buyer or door staff] --> web[Next.js]
  web --> api[Axum API]
  api --> pay[IDR gateway]
  api --> chain[Anchor program on Solana]
```

## Ticket lifecycle

```mermaid
stateDiagram-v2
  [*] --> Issued: event published
  Issued --> Held: checkout started
  Held --> Issued: hold expires or payment fails
  Held --> Owned: primary payment succeeds
  Owned --> Listed: owner lists at or below cap
  Listed --> Owned: owner cancels listing
  Listed --> Held: resale checkout started
  Held --> Listed: resale hold expires or payment fails
  Held --> Owned: resale payment succeeds
  Owned --> Redeemed: valid door scan
  Redeemed --> [*]
```

A resale does not create a new ticket. The same ticket number changes holder. `Redeemed` cannot return to `Owned` or `Listed`.

Rules that apply in every flow:

- Held plus owned plus listed plus redeemed for a class never exceeds the issued quantity.
- A listed ticket has no live door code.
- Only primary sale or a platform resale can change the holder in the first release. Both are program instructions. The token account is frozen again before that transaction ends.

## Fan path across the flows

```mermaid
flowchart TD
  register[WF-3 Log in and verify] --> sale[WF-4 AI screens the attempt]
  sale --> checkout[WF-5 Pay in IDR]
  checkout --> wallet[Ticket in the wallet]
  wallet --> resale[WF-6 Resale at or below the cap]
  wallet --> door[WF-7 Rotating code at the door]
  resale --> wallet
```

Publish (WF-1 and WF-2) happens before this path. The organizer reads WF-8 from the event overview at any time after attempts exist. Royalty (WF-9) is a later split on the resale payment.

---

## WF-1. Organizer creates an event

**Purpose.** Publish a fixed allotment and the rules buyers will see.

**Starts when.** An organizer opens Create event.

**Ends when.** The event is published and every ticket number exists exactly once, or the organizer leaves it as a draft.

```mermaid
flowchart TD
  form[Fill event, classes, and sale window] --> preview[Preview face price and resale cap in IDR]
  preview --> action{Save draft or publish?}
  action -->|Save draft| draft[Draft saved and nothing issued]
  action -->|Publish| valid{Quantity, price, window, and cap valid?}
  valid -->|No| form
  valid -->|Yes| issued{This class was already issued?}
  issued -->|Yes| same[Issued count stays the same]
  issued -->|No| mint[Mint one NFT per seat]
  mint --> doneNode[Tickets are Issued]
```

### Steps

1. The organizer enters name, description, venue, start, end, door time, and an optional cover image.
2. The organizer adds at least one ticket class:
   - class name
   - quantity
   - face price in IDR
   - maximum tickets per verified person
   - resale allowed or not
   - if resale is allowed, cap percent of face price (the form suggests 110%)
3. The organizer sets sale open and sale close.
4. The event page preview shows the same facts a fan will see, including the cap in rupiah as well as percent. Example: face price Rp500,000, cap 110%, maximum resale Rp550,000.
5. Save draft stores the event and issues nothing.
6. Publish checks that quantity, price, window, and cap are valid, then issues tickets.
7. Issuance mints `quantity` Token-2022 NFTs in state `Issued`, each with supply 1, its own ticket number, and a binding to that class and event.
8. A second publish click does not mint again. The organizer sees issued counts equal to the quantities they set.

### System rejects publish when

- quantity is below 1, or face price is below 1 rupiah
- resale is on and the cap percent is missing or below 100 (a cap under face price is out of scope; the organizer can turn resale off instead)
- sale close is not after sale open
- door time is after event end

### After publish

The organizer can edit the description and the cover image. They cannot raise quantity, change face price, or loosen the cap on a class that has already been issued. Tightening a cap or turning resale off applies to listings created after the change; an already listed legal price is left alone until that listing ends.

---

## WF-2. Tickets are issued as NFTs

**Purpose.** Make “one ticket” a property of the system, not a promise on a PDF.

This is the system half of publish (WF-1, steps 6–8).

```mermaid
sequenceDiagram
  actor Organizer
  participant Web as Next.js
  participant API as Axum API
  participant Chain as Solana program

  Organizer->>Web: Publish
  Web->>API: Publish event
  API->>API: Reject a second issuance for the same class
  API->>Chain: Mint one NFT per seat
  Chain-->>API: Mint addresses
  API-->>Web: Public ticket numbers and Issued count
```

1. For each class, the program mints exactly `quantity` Token-2022 NFTs. Each mint has supply 1 and decimals 0. Mint authority is revoked in that same transaction. Freeze authority and the permanent delegate stay with the program.
2. Each mint has one ticket account. A second publish does not create another mint for the same seat.
3. The public ticket number is generated for humans. The mint address is stored beside it and shown only in the details disclosure.
4. Until sale, the NFT sits in the event’s program-derived account, frozen, in state `Issued`. History line: issued at publish time.
5. Copying the QR payload, the ticket number, or the mint address does not create a second NFT or a second admit. Admit depends on a live code plus state `Owned` plus a single redeem.
6. Outside a sale, the token account stays frozen. Token-2022 rejects a transfer from a frozen account, even one signed by the permanent delegate, so the move instruction thaws the source, transfers the mint, and freezes both accounts before the transaction ends. There is no thaw instruction a caller can submit on its own. Every destination is program-derived. A direct wallet transfer fails. The NonTransferable extension is not used.

---

## WF-3. Buyer logs in and verifies

**Purpose.** Tie a purchase cap to a person before the drop.

**Starts when.** A visitor chooses Login, or tries to buy while logged out.

**Ends when.** The account has a session, or the buyer stops.

```mermaid
flowchart TD
  start[Log in or buy while logged out] --> password[Enter email and password]
  password --> session{Password matches?}
  session -->|No| password
  session -->|Yes| otp{One-time codes required?}
  otp -->|No| ready[May enter a sale and the cap starts at zero]
  otp -->|Yes| code[Verify email, then phone]
  code --> ready
```

### Steps

1. The buyer enters an email and a password. The API compares the password with the stored hash. A match creates a session. Seeded test accounts all use the password `password`.
2. A new manual registration always verifies email on `/verify-email` before the session is finished. Login stays email and password, with no code on that page, and links to `/verify-email` only after an unverified account tries to sign in. When the site setting requires one-time codes, a phone code follows, except for an account with the admin role. That account opens a session after the email code. Google registration verifies the phone only when the switch is on and the account is not an admin, because Google already verified the email. Codes are 6 digits, stored as a hash, and last 5 minutes. Twilio credentials come from the settings row. If they are empty, the code is printed in the API log and appended to `data/otp-outbox.log`.
3. When that switch is off, verifying the email opens the session. The form still collects name, email, phone, password, and buyer or organizer. That name is the one door staff read.
4. The account may enter a sale. The cap ledger for this person starts at zero tickets.

### Rules

- Buying, listing, and receiving a resale use the signed-in account. There is no separate identity check.
- The cap belongs to that account. A second account does not reset it.
- Organizers never receive the biometric or the phone number.

---

## WF-4. Sale opens and AI screens the attempt

**Purpose.** Decide whether this attempt may pay, must prove itself further, or must buy fewer tickets. The fan-facing step is titled Quick check. The system still analyzes the attempt for bots and scalper clusters.

**Starts when.** A verified buyer chooses a class and a quantity on an event whose sale window is open.

**Ends when.** The attempt is allowed into checkout, sent to step-up, cut to a lower quantity, or refused for a non-AI reason (sold out, over cap, sale closed).

### What screening looks at

The check still detects scalpers. It scores the attempt, it does not label the person, and it never closes the account. A matching pattern becomes step-up, a lower quantity, or both. The group id is stored for the organizer summary in WF-8. Other buyers do not see that record.

- Timing of the session that is far from human behavior, including automated checkout speed
- Several accounts sharing a device or a network
- Repeated buy patterns from accounts that cluster, the usual shape of a scalper ring
- Registration details that cluster with those accounts

### Outcomes

| Outcome | What the buyer gets | What is held |
| --- | --- | --- |
| Allow | Continues to checkout at the requested quantity, after stock and per-person checks | Nothing yet; hold starts at checkout |
| Step-up | A short explanation and an extra identity check | Nothing until the check passes |
| Limit | The allowed quantity is lowered (minimum path is 1, if they are still under their personal cap) and they may also be stepped up | Nothing until they accept the lower quantity and pass any step-up |

There is no outcome called “banned” in the first release.

```mermaid
flowchart TD
  submit[Buyer submits a quantity] --> window{Sale window open?}
  window -->|No| closed[Show that the sale is closed]
  window -->|Yes| verified{Buyer verified?}
  verified -->|No| verify[Send them to verification]
  verified -->|Yes| rules{Within the personal cap and stock?}
  rules -->|No| failedRule[Show which rule failed]
  rules -->|Yes| score[AI scores the attempt]
  score --> allow[Allow the requested quantity]
  score --> stepUp[Ask for step-up]
  score --> limit[Lower the quantity]
  allow --> checkout[Continue to checkout]
  stepUp --> extra{Extra identity check passed?}
  extra -->|Yes| checkout
  extra -->|No| stopNode[Stop with no charge]
  limit --> accept{Buyer accepts the lower quantity?}
  accept -->|No| stopNode
  accept -->|Yes| alsoStep{Step-up also required?}
  alsoStep -->|No| checkout
  alsoStep -->|Yes| extra
```

### Steps

1. The event page shows remaining tickets, face price, per-person limit, and resale cap.
2. The buyer submits quantity.
3. The system checks, in order:
   1. sale window open
   2. buyer verified
   3. requested quantity is at least 1 and not above the personal limit, counting tickets this person already holds or lists in that class
   4. enough `Issued` tickets remain
4. If those checks fail, say which rule failed. Do not call it a risk result.
5. If those checks pass, screening scores the attempt.
6. Allow: go to WF-5 with the requested quantity.
7. Step-up: run the extra check.
   - Pass: go to WF-5 with the allowed quantity.
   - Fail or leave: stop. No charge.
8. Limit: show the allowed quantity. If the buyer accepts, continue (with step-up if required). If they decline, stop.
9. Record the attempt as allowed, stepped up, or limited, and attach the group id if the attempt joined a cluster. This record feeds WF-8. It is not shown to other buyers.

A low-risk buyer should see the sale page and then payment, with no paragraph about bots.

---

## WF-5. Checkout and wallet delivery

**Purpose.** Take rupiah once and make the buyer the holder.

**Starts when.** WF-4 returns an allowed quantity.

**Ends when.** The tickets are `Owned` by the buyer, or the hold is released.

```mermaid
sequenceDiagram
  actor Fan
  participant Web as Next.js
  participant API as Axum API
  participant Pay as IDR gateway
  participant Chain as Solana program

  Fan->>Web: Confirm checkout
  Web->>API: Start checkout
  API->>API: Move tickets from Issued to Held
  API-->>Web: IDR total
  Fan->>Pay: Pay rupiah
  Pay-->>API: Payment result
  alt Payment fails, is cancelled, or the hold expires
    API->>API: Return tickets to Issued
  else Payment succeeds and the ownership write succeeds
    API->>Chain: Record this holder
    Chain-->>API: Confirmed
    API-->>Web: Tickets Owned
  else Payment succeeds and the ownership write fails
    API-->>Web: Show confirming
    API->>Chain: Retry the same write without a second charge
  end
```

### Steps

1. The system moves that many tickets from `Issued` to `Held` for this buyer. Default hold: 10 minutes.
2. Checkout shows class, quantity, face price, Sorak's platform fee, and the IDR total. The fee is a percent of the ticket price from the payment setting, copied onto the hold. The default is 2.5%. The buyer pays the total. Collected on the organizer home stays the ticket price. The fee is Sorak's profit on the admin home.
3. The buyer pays through the payment gateway.
4. On success:
   - payment is stored once for this hold
   - the program moves the NFT from the event’s frozen account to the buyer’s program-derived account, which is also frozen
   - tickets move from `Held` to `Owned`
   - history appends: purchased by this holder, at face price, at this time
   - the wallet lists the tickets
5. On failure, cancel, or timeout:
   - no ownership change
   - tickets return to `Issued`
   - the buyer can try again if the sale is still open and the cap allows
6. If this completion is retried for the same hold and the same buyer, the holder stays that buyer. If another holder already owns the ticket, the instruction fails and the extra payment is refunded.

### Failure: money taken, ownership not written

1. Do not start a second charge for the same hold.
2. The wallet shows the tickets as confirming.
3. The system retries the ownership write until it succeeds or an operator intervenes.
4. When the write succeeds, the tickets show as normal upcoming tickets.

### Per-person cap

The cap counts tickets in `Owned` or `Listed` for that person and class, plus tickets in a live `Held` checkout. Redeemed tickets from that person still count, so redeeming early does not unlock another purchase.

---

## WF-6. Resale under the cap

**Purpose.** Let a fan who cannot attend recover the ticket without letting the price float.

**Starts when.** A holder chooses Sell on a ticket in state `Owned`, and that class allows resale.

**Ends when.** A new holder owns the same ticket number, the listing is cancelled, or the ticket is redeemed instead (only if it was not listed).

```mermaid
flowchart TD
  sell[Holder chooses Sell] --> price{Price at or below the cap?}
  price -->|No| refuse[Listing refused in the form and in the program]
  price -->|Yes| listed[Ticket becomes Listed and the door code is hidden]
  listed --> next{What happens next?}
  next -->|Seller cancels| ownedAgain[Back to Owned]
  next -->|Another fan buys| screen[Same screening as a primary sale]
  screen --> held[Ticket Held for that buyer]
  held --> paid{IDR payment succeeds?}
  paid -->|No| listed
  paid -->|Yes| moved[Same ticket number, new holder, state Owned]
```

### List

1. The seller enters a price in IDR.
2. The system computes the maximum: face price times cap percent.
3. If the price is above the maximum, the form refuses to submit. Example: face Rp500,000 and cap 110% cannot list at Rp550,001 or at “a few million”.
4. If the price is at or below the maximum, the program stores that asking price on the ticket account and the ticket moves to `Listed`.
5. The seller’s live door code for that ticket is removed while listed.
6. The public event page shows the listing at the asking price, never above the cap.

The program stores the cap on the class and the asking price on the ticket. The resale instruction uses those stored values. A client that skips the form, or substitutes a higher price at the last step, still cannot complete the sale.

### Buy a listing

1. A verified buyer opens the listing. They cannot buy their own listing.
2. WF-4 screening runs for the resale attempt, including personal caps. A resale purchase counts toward the buyer’s cap.
3. On allow (and after any step-up), the ticket moves from `Listed` to `Held` for the resale buyer. The hold timer starts.
4. Checkout shows the listing price, Sorak's platform fee, and the total. The listing price is already within the cap. The fee is not part of the cap.
5. On payment success, the program moves the same NFT from the seller’s frozen account to the buyer’s program-derived account. State returns to `Owned`. History appends a resale line: previous holder, new holder, the stored asking price, time. The seller’s account no longer holds the token.
6. The previous holder no longer has a usable ticket. In Past on My tickets the same ticket reads Sold, with the listing price owed or already transferred. Opening it shows that amount and a link to Payouts. The door code stays with the new holder.
7. That same listing price is owed to the previous holder. The row keeps the payment mode of the checkout (`sandbox` or `production`). The buyer pays that price plus Sorak's platform fee through the active gateway into the merchant account. The fee stays with Sorak and is not part of the payout. Until WF-9, the full recorded price is owed. There is no second charge and no disbursement call.
8. The seller saves one bank account. An admin transfers the owed amount and records a reference. The row then reads `sent`. A payout already sent is not sent again. The same ticket and checkout cannot create a second payout. Sandbox uses the same record and does not move money at a bank. The seller and the admin each see only the active gateway mode.
9. On payment failure or timeout, the ticket returns to `Listed` if the seller has not cancelled. No payout is written.

### Cancel

If the ticket is `Listed` and not `Held`, the seller may cancel. State returns to `Owned`, and door codes become available again only inside the check-in window.

### What resale does not do

- It does not mint a second NFT. The same mint moves to the new holder.
- It does not leave the token account thawed, and it does not send the NFT to an outside wallet.
- It does not leave the seller with a working copy of the code.
- It does not accept a side contract. Off-platform extra payments are outside sorak. The recorded price is the stored listing price, and only that price can later feed a royalty.
- It does not pay the seller through the gateway. The gateway collects the listing price. The seller is paid by the recorded bank transfer above.

**Target.** Resale money moves into a program escrow and settlement is atomic with the ticket move. The buyer's checkout creates the order and holds the ticket; funding moves the stablecoin; anyone can settle, expire an unfunded order, or refund after the deadline without platform approval. The order states, races, fixed rate, and new instructions are in [onchain](onchain.md). The current flow in this section stays as the fallback while escrow is not shipped.

---

## WF-7. Door scan with a rotating code

**Purpose.** Admit the holder once, and make a screenshot useless.

**Starts when.** Door time arrives for an event, or staff open the scanner early and try a code.

**Ends when.** The ticket is `Redeemed`, or the scan is rejected.

```mermaid
flowchart TD
  openTicket[Holder opens the ticket] --> inWindow{Inside the check-in window?}
  inWindow -->|No| waiting[Show a locked QR and the door time]
  inWindow -->|Yes| owned{State is Owned?}
  owned -->|No| hidden[No code while listed or held]
  owned -->|Yes| live[Show QR and fallback code]
  live --> rotate[Replace both on the next interval]
  rotate --> live
```

```mermaid
flowchart TD
  scan[Staff scan the QR or enter the fallback code] --> slice{Signature and time slice valid?}
  slice -->|No| expired[Code expired]
  slice -->|Yes| which{Ticket state for its own event}
  which -->|Owned, first scan| admit[Admit, mark Redeemed, show name and class]
  which -->|Redeemed| used[Already used]
  which -->|Listed, held, or unknown| invalid[Not valid for entry]
```

### On the holder’s phone

1. Before the check-in window, the ticket shows event, class, ticket number, and the time the code will appear. It does not show a QR.
2. From door time until event end, the wallet requests a fresh code on a short interval (default 30 seconds).
3. The screen shows the QR and a short fallback code. Both represent the same time slice.
4. When the slice expires, the previous payload no longer validates, even if someone photographed it.
5. If the ticket is `Listed` or `Held` for resale, the wallet does not show a code.

### On the scanner

1. Staff log in with a door role and open a scanner.
2. Staff scan the QR.
3. The ticket record checks the payload against the event named on the ticket:
   - time slice is valid
   - state is `Owned`
   - the ticket's own door window is open
   - ticket is not already redeemed
4. If all of that is true, state becomes `Redeemed` on the ticket account in the same decision that returns admit. The NFT stays where it is. It is not burned. History appends redeemed at this time. A later list or transfer of this ticket fails.
5. The scanner shows **Admit**, the event, the holder name, and the class.
6. Any later scan of that ticket, including a still-unexpired visual code, returns **Already used** and does not admit.

### Reject reasons shown to staff

| Result | When |
| --- | --- |
| Admit | Live code, `Owned`, first scan, inside that ticket's door window |
| Already used | Ticket is `Redeemed` |
| Code expired | Payload is old or forged |
| Not valid for entry | Listed, held, unpaid, outside the ticket's door window, or unknown |

Staff do not see a risk score at the door.

**Target.** The payload is signed by a gate key that is separate from the hot key, and `redeem_with_scan` records a unique scan id on-chain. A scanner can verify the signature from a cached key when the network is down and submit a local journal on reconnect. Offline admits are best-effort and are reported as such. The payload, keys, and redemption rules are in [onchain](onchain.md).

---

## WF-8. Organizer reads the risk summary

**Purpose.** Tell the organizer what happened during the drop without turning the console into a surveillance tool.

**Starts when.** The organizer opens an event that has purchase attempts.

### What the page shows

- tickets issued, sold, held, listed, redeemed, by class
- suspicious attempts (stepped up or limited)
- how many groups those attempts formed
- counts of allowed, stepped up, and limited attempts

Example the page must be able to express: “240 suspicious purchase attempts from 12 groups.”

### What the page does not show

- phone numbers
- face data
- a named public list of accused fans
- a button that bans a group in one click (that action does not exist in the first release)

---

## WF-9. Resale royalty (later phase)

Not part of the first release. Documented so resale payments are shaped for it.

```mermaid
flowchart TD
  setCap[Organizer sets a royalty percent of the recorded resale price] --> list[Seller sees proceeds after royalty before confirming]
  list --> pay[Buyer pays the one listing price]
  pay --> split[Program sends the royalty share to the organizer or artist]
  split --> seller[Seller receives the remainder]
```

1. The organizer sets a royalty percent of the recorded resale price when resale is enabled.
2. On a successful resale, the contract splits that percent to the organizer or artist payout destination.
3. The buyer still pays one listing price. The split happens inside settlement.
4. The split base is the on-platform price only. A premium paid on another app is not visible and is not royalty-bearing.
5. The seller sees the estimate of proceeds after royalty before they confirm the listing.

Until this ships, the full recorded resale price is owed to the seller. Sorak's platform fee is paid by the buyer on top of that price and is not deducted from the seller. The seller payout in WF-6 records that amount and the admin transfer. It does not split a royalty.

---

## WF-11. Event cancellation (target)

Not part of the current release. Documented so the refund and door behavior has one owner. The program and data design are in [onchain](onchain.md).

1. The organizer or an admin cancels the event with a reason. The API writes a cancellation row.
2. The API submits `cancel_event` on-chain. The event account is marked cancelled; the program does not write every ticket.
3. After the cancellation is confirmed, the API stops new listings, resale funding, and settlement for that event.
4. Every ticket for the event becomes non-redeemable, including tickets already `Owned`. The ticket is not burned.
5. A funded resale order is refunded by anyone with `refund_resale`; the stablecoin returns to the resale buyer and the ticket returns to the seller. A settled resale has no escrow left.
6. The API submits gateway refunds to the current holder at cancellation, not automatically to the original payer. A resold ticket is not refunded twice. If the gateway cannot pay a third party, the flow uses a recorded manual credit.
7. The public proof page shows the cancellation transaction and the ticket state. The gateway record shows the rupiah refund separately.
8. A cancelled event cannot be reopened. A replacement event is a new event.

## Edge cases

| Situation | Required behavior |
| --- | --- |
| Two buyers check out the last ticket | Only one hold succeeds. The other sees that the ticket is no longer available. |
| Buyer over the personal cap | Checkout never opens for the extra quantity. |
| Step-up abandoned with a hold | No hold exists before step-up passes. Nothing to release. |
| Seller lists, then the check-in window starts | The listing stays without a door code. Cancelling the listing restores the holder’s code if the window is still open and the ticket is `Owned`. |
| Buyer is mid-payment at sale close | A hold already taken may finish. A new hold may not start after sale close. |
| Staff scan a photo from an hour ago | **Code expired.** No admit. |
| Staff scan a redeemed ticket’s new code | The holder should no longer be able to refresh a code. If a stale payload is presented, **Already used.** |
| Identity provider is down | New purchases that still need a check do not proceed. Existing redeemed state and already issued live codes keep validating. |
| Organizer sets resale off | Sell is absent. Existing listings created while resale was on follow the rule in WF-1 (they remain until they end). |
| Someone submits a normal token transfer, or a thaw on its own | The transfer fails. The account stays frozen. The holder does not change. |
| A client submits a resale above the cap | The listing instruction fails. The NFT does not move. |
| Two payments succeed for one ticket | The first completion moves it. The second instruction fails. The extra payment is refunded. |

---

## WF-10. Admin maintains accounts, roles, and site settings

1. An admin signs in with email and password and opens the admin layout. The shell is shadcn/ui, specified in [ui-admin](ui-admin.md). It opens in dark mode unless `localStorage` key `admin-theme` is `light`. Switching the mode writes that key. The client layout is unchanged. A permission's `surface` is `client` or `admin`, and that value picks the layout. There is not a layout folder per role.
2. The users page and the roles page each request one page from the API. The query carries the search text, the filter, the page, and a page size of 10, 50, or 100. The user role filter may name several roles. The client does not download the full list and slice it.
3. Create, edit, and delete for a user or a role open a modal, then call the admin API. The settings page is the form: title, description, the one-time-code switch, Google, and Twilio are saved from that page. Theme, those actions, impersonate, sidebar destinations, and badges use icons. Filters and table columns do not.
4. The last admin account cannot be deleted and cannot lose the admin role. The admin role cannot be deleted. A role that is still assigned to an account cannot be deleted.
5. Impersonate replaces the browser session with the chosen account and keeps the admin session in `impersonator`. The public header shows "Back to admin". The admin header shows "Stop impersonating". Either call restores the admin session.

Page-level fields and the query contract are in [release](release.md) and [routes](routes.md).

## Website map against the flows

| Flow | Buyer or public | Organizer | Door |
| --- | --- | --- | --- |
| WF-1 | Event page | Create event, event preview | - |
| WF-3 | Login, verify phone, profile name | - | - |
| WF-4 | Event page, quantity, step-up | Risk summary counts update | - |
| WF-5 | Checkout, wallet, ticket detail | Sales counts | - |
| WF-6 | Sell, resale listings, resale checkout | Resale counts | - |
| WF-7 | Ticket code inside the window | Redeemed counts | Scanner |
| WF-8 | - | Event overview | - |

Page-level detail is in [release](release.md). The client console is [ui-client](ui-client.md). The admin console is [ui-admin](ui-admin.md), reached through WF-10. The organizer home and the admin home that show this path as one row are specified in [dashboards](dashboards.md). WF-11 is a target flow; the current release has no cancellation page or on-chain cancellation record.
