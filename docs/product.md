# Product

**Product:** sorak
**Working title:** sorak: Anti-Scalper Event Ticketing with AI and Blockchain
**Tagline:** Tickets for fans, not for scalpers.
**Status:** Draft for build
**Audience:** Product, design, and engineering
**Primary market:** Indonesia
**Payment currency:** Indonesian rupiah (IDR)

This file owns why sorak exists, the decisions, and the requirements. The map of every document is in [the docs index](README.md). Behavior over time is in [workflows](workflows.md). The first release is in [release](release.md). What each feature uses is in [features](features.md). Records are in [data](data.md).

---

## 1. Why this product exists

Fans who join a ticket drop often watch the allotment disappear in minutes. Soon after, the same tickets show up on social media at several times face value.

Four failures sit underneath that pattern:

1. **Bots and multi-accounting.** Scalpers run scripts and many accounts, and they finish checkout before a real fan can.
2. **Uncapped resale.** A ticket with a face price of Rp500,000 is resold for millions of rupiah. The organizer and the artist never see that gap. The fan pays it.
3. **Fake and double-sold tickets.** One ticket is promised to several people, or the “ticket” is a screenshot of a QR code. The buyer learns the truth at the door, when staff turn them away.
4. **No protection on the secondary market.** Buying from a stranger is a private bet. There is no record of who actually holds the ticket, and no rule that stops the price.

Organizers, artists, and campus communities carry the reputational damage. The markup is captured by scalpers.

## 2. Product summary

sorak is a ticketing platform where each ticket is one NFT. It cannot be copied into a second valid ticket. AI sits in front of checkout and looks for bots and scalper clusters. A smart contract refuses a resale above the organizer’s price cap.

The buyer’s experience is an ordinary ticket app: browse an event, pay in rupiah, open a wallet, show a code at the door. Keys, gas, and chain vocabulary stay behind the interface.

**Status.** The first release runs those program rules in-process. It does not send them to a public Solana cluster, and the fan has no wallet key. The public program, resale escrow, gate proof, and cancellation proof are specified in [onchain](onchain.md). Until that ships, the product may say a ticket is unique and capped by the program, but it may not say the ticket is on a public chain.

What “solved” means in this product:

- A ticket number exists once. Ownership has a history a buyer can check.
- A purchase limit is tied to a verified person, not to how many logins someone can create.
- Resale on sorak cannot exceed the published cap.
- A photo of a QR code is not a ticket. The code rotates, and a successful scan retires the ticket.

What this product does not claim:

- It cannot stop a private side payment on another app. It can make that deal a bad one: the recorded price is capped, the QR cannot be forwarded as a screenshot, and entry is tied to the verified holder.
- It cannot promise the AI never inconveniences a real fan. It can promise a suspicious score leads to an extra check or a lower quantity, not a silent ban.
- It does not claim a fully trustless primary sale. Primary money stays with the gateway and personal data stays in MySQL. In the target design, the public chain owns uniqueness, ownership, the resale cap, resale escrow, and the gate record, as specified in [onchain](onchain.md). Until that ships, the current build owns those rules in-process.

## 3. A drop without a stampede

The market line is **war tiket tanpa war**: a ticket drop without a stampede.

Two problems sit under a drop. A traffic spike hits the site when the sale opens. Many buyers then contest the same stock.

Four layers answer that. The first release already runs the timed reservation and shows the remaining count on the event page. The waiting room, the draw, a queue position, and a waitlist are specified here and stay off that release. The first-release non-goals below still include waitlists.

### Waiting room

A buyer joins a queue. They see a queue number and a time estimate. The site releases them to checkout in batches sized to what the server can hold. Traffic is filtered in front of the API, at the edge, so the API never takes the full spike. This layer is specified for later. Redis in the current compose counts rate limits. It does not hold a queue.

### Pre-registration and a draw

For a large event, verified fans register across several days. Purchase slots are drawn at random. A faster connection does not decide the slot. This layer is optional and is specified for later.

### Timed reservation

A ticket that enters checkout is held for 10 minutes. If it is not paid, it returns to stock. `POST /api/checkout/holds` takes that hold inside one MySQL transaction. Cancel, a failed payment, or expiry returns a primary ticket to `Issued`. Completing the same hold again does not take a second charge and does not create a second ticket. This layer is shipped.

### Honest stock

The event page shows how many tickets remain. A queue position is specified with the waiting room and is not on the page yet. When the allotment is gone, the shipped path is resale on sorak at or below the cap. A waitlist is specified with this drop and stays on the later list in [features](features.md).

## 4. Who it is for

| User | Need | Success for them |
| --- | --- | --- |
| Fan | A real ticket at a sane price, and a code that works at the door | Gets in with the ticket they paid for |
| Organizer (concert, festival, seminar, tournament, campus event) | A sale that fans can actually win, and a door that rejects fakes | Allotment reaches fans; door rejects duplicates and screenshots |
| Artist or community | Their show is not defined by scalper prices | Resale stays near face value; later, a royalty on recorded resale |
| Door staff | A fast, unambiguous scan | Clear result: admit, already used, or reject |
| Platform operator | Trust in identity, payments, and issuance | Limits and ownership hold under a ticket drop |

Buyers are the primary user of the public website. Organizers are the primary user of the event console. Door staff use a scan view, not the full console.

## 5. Product principles

1. **Fans first.** A limit, a delay, or a step-up check is there to protect the allotment. It is not a puzzle for its own sake.
2. **Suspicion is not a ban.** In the first release, a risk score never silently rejects a buyer. It asks for a stronger check or lowers the quantity.
3. **Ordinary on the surface.** Prices are in rupiah. The wallet looks like tickets. Chain details are available, not required.
4. **One person, one allotment.** Caps apply to a verified identity. Extra accounts do not create extra allowance.
5. **One ticket, one holder, one entry.** The NFT changes holder only through primary sale or a capped resale. A redeemed ticket stays redeemed.
6. **The cap is a rule, not a warning.** If the price is above the cap, the sale does not complete. The contract is the backstop for the server.
7. **Say what is true.** The interface may call a ticket verified and unique. It may not say scalping is impossible.

## 6. Goals and non-goals

### Goals

- Let an organizer publish an event, a fixed allotment, a face price, a per-person cap, and a resale cap.
- Issue each seat in that allotment as a unique ticket with a recorded owner.
- Require a registered account before purchase. The registration name is the door name.
- Score every purchase attempt and route it to checkout, step-up, or a reduced quantity. The fan-facing step is Quick check. The score still detects bots and scalper clusters: automated timing, shared device or network, repeated buys, and registration details that cluster. It does not close the account, and the interface does not call the person a scalper.
- Take payment in IDR and place the ticket in the buyer’s wallet.
- Allow resale only on sorak, at or below the cap, with ownership moving to the new buyer.
- Admit the holder with a rotating QR and reject screenshots, wrong events, and second scans.
- Show the organizer a plain-language risk summary after a sale.

### Non-goals for the first release

- Royalty splits to organizers or artists (designed for, not shipped).
- Face match at the door.
- Seat maps, reserved seating, or waitlists.
- A public blockchain wallet the fan must install.
- Open transfers, gifts, or exports of the ticket to an outside wallet.
- Detecting or taking down listings on other social apps.
- Hard bans driven only by a model score.
- Multi-currency checkout.

## 7. Assumptions that shape the build

These are product decisions for the first release. Change them in this document before building the opposite behavior.

| ID | Decision |
| --- | --- |
| D1 | Buyers use a custodial ticket wallet. The NFT sits in a program-derived token account. The fan and the browser cannot sign for that NFT, and they do not pay gas for it. A checkout signature, when that path is used, only pays the hold on the in-process ledger. |
| D2 | Checkout charges IDR through a local payment gateway. The chain records ownership; it is not how the fan pays. |
| D3 | The chain is Solana. Each ticket is one Token-2022 NFT (one mint, supply 1, decimals 0) plus a ticket account owned by the program. Mint authority is revoked once that single token exists. Freeze authority and the permanent delegate stay with the program. The program is written in Rust with Anchor. Fans do not need to know which chain it is, or that the ticket is an NFT. Holding and move rules are in [contracts](contracts.md). |
| D4 | The NFT changes holder only through two kinds of instruction: primary sale, and a resale at or below the cap. A ticket may be resold more than once before it is redeemed. Every move takes the same mint between program-derived accounts. That instruction thaws the source, transfers, and freezes both accounts before the transaction ends. Gifts, exports, a standalone thaw, and outside wallets are not instructions. The NonTransferable extension is not used, because those sales have to move this mint. |
| D5 | A risk score can force step-up verification or cut quantity. It cannot, by itself, close the account. |
| D6 | There is no face check before purchase. A failed step-up stops that attempt. That is a failed check, not an AI ban. |
| D7 | The human-facing identifier is a ticket number. Raw token identifiers stay in a details disclosure. |
| D8 | The rotating QR is shown only inside the check-in window, then rotates on a short interval. |
| D9 | Resale royalty is a later phase. Issuance and resale must leave room for a percentage to be paid to the organizer without redesigning the ticket. |
| D10 | Client and admin copy are English, including alerts and the page code. These reference documents stay in English. The impersonation return on the client header is `Back to admin`. |
| D11 | The website is Next.js (React, TypeScript) with Tailwind. It talks to the sorak API over HTTPS. It does not hold the ticket key and does not submit program transactions. The local-ledger payment may ask the browser to sign a transfer of the hold amount. Guards on every call are in [guards](guards.md). |
| D12 | The API is a Rust service using Axum. It holds the hot key that submits transactions, talks to the payment gateway, orchestrates screening, and issues door codes. That hot key is not the token owner and not the program upgrade authority. |
| D13 | The API calls the program with a Rust client generated from the Anchor IDL (Codama). A proof link may read the local ledger. The buyer UI does not submit program transactions. |
| D14 | Site title, description, Google client settings, and Twilio settings are one database row, edited from an admin screen. They are not environment variables. The phone-code switch on that row defaults to off. Manual registration still verifies email. Login for an account whose email is verified is email and password. The password is stored as a hash and is never returned. |
| D15 | There are two layouts, client and admin, and no layout per role. Each permission has a `surface` of `client` (is-client) or `admin` (is-admin). That column chooses the layout. Buyer, organizer, and door pages live in the client layout. The client layout stays English. Its skin is the sorak "concert stage" look: white paper (`#FFFFFF`, `#F8FAFC`), electric blue `#0055FF` for accents and contrast blocks, and night `#090D16` for stage moments. Anton sets poster titles, Inter Tight sets the interface and body copy, and DM Mono with tabular figures sets ticket numbers, rupiah, and timers. Motion comes from `motion/react`: a page transition, sliding pills for tabs and filters (`layoutId`), card hover and press, and a floating cursor badge on concert photos. Every animation respects reduced motion. The client screen contract is [ui-client](ui-client.md). The admin layout is English in both the visible copy and the page code, and its screen contract is [ui-admin](ui-admin.md). It uses shadcn/ui (`base-nova`) restyled with the same palette and fonts: night `#090D16` with electric blue in dark mode, white paper with electric blue in light mode. Dark is the default mode. A control switches dark and light and stores that choice in `localStorage` under `admin-theme` (`dark` or `light`). A missing or unknown value is dark. The choice is not a site setting and does not change the client site. The admin shell does not reuse the client header. |

### Technical stack

| Layer | Choice | Responsibility |
| --- | --- | --- |
| Web | Next.js, React, TypeScript, Tailwind | Event pages, checkout, ticket wallet, rotating QR, door scanner camera |
| API | Rust (Axum) | Accounts, one-time codes, screening orchestration, IDR payment, holds, door codes, transaction submission. MySQL is the record. Redis counts rate limits when more than one API runs. See [deployment](deployment.md) |
| Chain | Rust + Anchor on Solana | One frozen Token-2022 NFT per ticket. Moves only on primary sale and capped resale. Single redeem. |

The browser sends HTTPS requests to the API and renders what the API returns. The API is the only component that submits transactions. After a payment webhook succeeds, Axum submits the ownership transaction and retries it if the write fails. The website shows that ticket as confirming until the write lands.

Next.js is the buyer and organizer interface because event pages need to be shareable, the door code has to work in a phone browser, and Indonesian payment widgets are JavaScript. The buyer page does not submit program transactions. The local-ledger payment may build a transfer in the browser and return the signed bytes to the API. The Rust client generated from the Anchor IDL lives in the API.

## 8. Scope at a glance

**First release**

- Event creation and unique ticket issuance
- Buyer registration and phone verification. The registration name is the door name
- Purchase with AI screening
- IDR checkout and a simple wallet
- In-platform resale with a price cap
- Rotating QR and door scan
- A short risk summary for the organizer

**Next**

- Automatic royalty on recorded resale
- Stronger binding of the person at the door to the verified holder
- Appeals and a manual review queue
- Richer investigation of scalper clusters
- Seat maps, promo codes, and waitlists

Story-level scope and screens are in [release](release.md).

## 9. Functional requirements

Priority `Release` is required for the first release. `Next` is specified so the design does not block it.

### 8.1 Accounts and identity

| ID | Requirement | Priority |
| --- | --- | --- |
| FR-I1 | A person creates an account before any purchase and chooses buyer or organizer. Manual registration always verifies email before a session exists. While the one-time-code switch is on, a non-admin account then verifies phone, and Google registration verifies phone only. An account with the admin role opens a session without that phone code. While the switch is off, the email code opens the session. | Release |
| FR-I2 | The name saved at registration is the door name. There is no face check and no linked-account check before purchase. | Release |
| FR-I3 | Purchase caps are counted against the verified person. A second account tied to the same verified identity does not reset the cap. | Release |
| FR-I4 | Organizers and door staff have separate roles. A door account can scan and cannot change prices, caps, or allotments. | Release |
| FR-I5 | Phone numbers and face data are not shown to the organizer. The organizer sees verification status and risk outcomes, not the biometric. | Release |
| FR-I6 | A buyer can see and correct the name that door staff will read on a scan. | Release |
| FR-I7 | An admin account can list, create, update, and delete users and roles, and can edit site settings. User and role lists are paged, searched, and filtered by the API, with a page size of 10, 50, or 100. The user role filter accepts several roles at once and keeps an account that has any of them. Create, update, and delete for users and roles open a modal. Settings is an in-place form on its page. The last admin cannot be deleted or lose the admin role, and the admin role itself cannot be deleted. Secrets in those settings are not on the public settings response. Admin errors are English. | Release |
| FR-I8 | An admin with `admin.users` can impersonate an account. The browser then uses that account's session, and the admin session is kept in the `impersonator` cookie so the admin can return. Stopping impersonation restores the admin session and deletes the temporary one. Logout ends both. | Release |
| FR-I9 | Every permission row stores `surface` as `client` or `admin`. The client header and the admin shell follow that column, not the role key. A role may hold permissions of both surfaces. | Release |

### 8.2 Events and tickets

| ID | Requirement | Priority |
| --- | --- | --- |
| FR-E1 | An organizer creates a draft event with name, description, venue, start, end, door time, and an optional cover image. | Release |
| FR-E2 | An organizer adds one or more ticket classes. Each class has a name, quantity, face price in IDR, per-person limit, whether resale is allowed, and a resale cap as a percent of face price. | Release |
| FR-E3 | The resale cap is required when resale is allowed. The product example is 110% of face price. The organizer sets the actual percent. | Release |
| FR-E4 | The organizer sets sale open and sale close. Tickets cannot be bought outside that window. | Release |
| FR-E5 | Publishing the event mints exactly `quantity` Token-2022 NFTs for each class, one mint per ticket. Publishing twice does not mint a second set. | Release |
| FR-E6 | Each NFT has supply 1, decimals 0, and one ticket number. Mint authority is revoked in the issuance transaction. The system has no operation that mints a second valid copy. | Release |
| FR-E7 | The organizer sees, per class: issued, available, sold, in checkout hold, listed for resale, and redeemed. | Release |
| FR-E8 | Unpublishing or editing allotment upward after sale has started is not allowed in the first release. Quantity can be wrong; the fix is a new class or a support process, not a silent remint. | Release |
| FR-E9 | The NFT is held in a frozen program-derived token account whenever a transaction is not in progress. The program moves it only into another program-derived account. The thaw, transfer, and freeze happen in that one instruction, so both accounts are frozen again before the transaction ends. | Release |

### 8.3 Screening

| ID | Requirement | Priority |
| --- | --- | --- |
| FR-A1 | Every attempt to buy on the primary sale or the resale market is scored before payment starts. | Release |
| FR-A2 | The score may use: interaction timing that is not human, many accounts from the same device or network, repeated purchase patterns across a group, and registration data that clusters. | Release |
| FR-A3 | A low-risk attempt continues to checkout at the requested quantity, still subject to the per-person cap and remaining stock. | Release |
| FR-A4 | A suspicious attempt is either sent to step-up verification, limited to a lower quantity, or both. The buyer is told what is being asked, in plain language. | Release |
| FR-A5 | Step-up is an additional identity check. Passing it continues the purchase within the allowed quantity. Failing it or abandoning it cancels the attempt and releases any hold. | Release |
| FR-A6 | The organizer event page shows a summary with counts, for example: suspicious purchase attempts, and how many groups those attempts clustered into. It does not list private identity fields. | Release |
| FR-A7 | A manual review queue and account appeals are available to operators. | Next |

### 8.4 Checkout and wallet

| ID | Requirement | Priority |
| --- | --- | --- |
| FR-C1 | A cleared buyer pays the face price in IDR. Fees, if any, are shown before confirm. | Release |
| FR-C2 | Starting checkout holds specific tickets for a short time (default 10 minutes). Timeout, failure, or cancel returns them to available. | Release |
| FR-C3 | Successful payment records the payment and moves those NFTs from the event’s unsold account into the buyer’s program-derived token account. The account is frozen before and after the move. The buyer’s wallet shows them as the current owner. | Release |
| FR-C4 | The buyer cannot complete a purchase that would exceed the per-person limit for that class, including tickets they already own or have listed. | Release |
| FR-W1 | The wallet lists upcoming and past tickets for the signed-in buyer. | Release |
| FR-W2 | Ticket detail shows event, class, ticket number, face price, holder name, and a plain statement that the ticket is unique and ownership is recorded. | Release |
| FR-W3 | A disclosure on the ticket shows the ownership history in plain language (issued, purchased, resold, redeemed) and the mint address for someone who wants to verify it. | Release |
| FR-W4 | The buyer does not see gas fees, a seed phrase, or a request to sign the NFT move. A local-ledger payment may ask for a signature of the hold amount only. | Release |

### 8.5 Resale

| ID | Requirement | Priority |
| --- | --- | --- |
| FR-R1 | If the class allows resale, the current owner may list that ticket on sorak at a price in IDR less than or equal to the cap. | Release |
| FR-R2 | A price above the cap is rejected in the interface and rejected again by the smart contract. The sale cannot complete. | Release |
| FR-R3 | There is no gift, no export, and no transfer to an outside wallet. The program has no thaw instruction and no instruction that accepts an arbitrary address. A standard token transfer fails. | Release |
| FR-R4 | A listed ticket cannot be shown as a usable door code for the seller. | Release |
| FR-R5 | The resale buyer must be verified and screened the same way as a primary buyer. | Release |
| FR-R6 | Successful resale payment moves that same NFT from the seller’s program-derived account to the buyer’s. The program uses the asking price stored when the ticket was listed, and refuses the move when that price is above the cap. The seller’s account no longer holds it. The mint and the ticket number stay the same. | Release |
| FR-R7 | Cancelling a listing returns the ticket to the seller’s wallet if it has not sold. | Release |
| FR-R8 | A percentage of the recorded resale price can be split to the organizer or artist automatically. | Next |

### 8.6 Door

| ID | Requirement | Priority |
| --- | --- | --- |
| FR-D1 | Inside the check-in window (default: from door time until event end), the holder’s device shows a QR that rotates on a short interval (default: 30 seconds). | Release |
| FR-D2 | A code is valid only for that ticket, that event, and that time slice. A screenshot of an older code fails. | Release |
| FR-D3 | Staff scan with a sorak scan view. The result is one of: admit, already used, expired or unknown code, wrong event, or ticket not eligible (listed or unpaid). | Release |
| FR-D4 | The admit result shows the holder’s verified name and ticket class so staff can match the person in front of them. | Release |
| FR-D5 | The first successful admit marks the ticket redeemed on its ticket account. The NFT is not burned and does not move. A second redeem fails, and a later transfer or listing fails. | Release |
| FR-D6 | Live face match at the door, compared to the identity check, is a later hardening against selling the account itself. | Next |

## 10. What AI is responsible for

AI is a gate in front of payment, plus a summary for the organizer. It is not the system of record for who owns a ticket.

It must:

- Score bots and fake or coordinated accounts when a sale is open.
- Cluster related attempts (shared device, shared network, similar registration, similar timing and quantity).
- Return an outcome the product can act on: allow, step-up, or limit quantity.
- Leave a reason code that support can explain later without exposing a raw model dump to the buyer.
- Feed organizer counts: suspicious attempts and distinct groups.

It must not:

- Move ownership.
- Set or override the resale cap.
- Permanently close an account from a score alone in the first release.
- Show biometric or phone data in the organizer summary.

A buyer who is limited sees copy equivalent to: we need a quick extra check, or this account can buy up to N tickets for this drop. A buyer who is allowed sees no risk language at all.

## 11. What the chain is responsible for

In the target design, Solana records uniqueness, ownership, the resale cap, the resale escrow, and the gate record. The API enforces the person, the phone check, and the per-person cap. The program enforces the ticket. Rupiah is settled off the chain, and the ownership write follows a successful payment. If that write fails, the wallet shows the ticket as confirming and the same write is retried. It is not a second charge.

The instruction list, the freeze and move rules, the keys, and how this machine runs the program are in [contracts](contracts.md). Fans can ignore that document. A buyer who wants proof opens the ticket history and sees that the number was issued once and lists them as the holder.

## 12. Experience requirements

- Event page shows face price, per-person limit, resale cap, and sale time before the buyer commits.
- Checkout shows the rupiah total before payment.
- No screen in the buyer path requires understanding tokens, wallets in the crypto sense, or gas.
- Empty wallet, sold-out event, failed payment, failed step-up, and expired QR each have a specific message and a next step.
- Door results are readable at arm’s length: one word for the decision, then the name and class.
- The product speaks about buyers as fans and about the cap as a resale limit. It does not label a person “scalper” in the interface.

## 13. Non-functional requirements

| Area | Requirement |
| --- | --- |
| Integrity | A ticket has one current owner. Redeemed is terminal. Two admits cannot succeed. A standard token transfer cannot change the holder. |
| Integrity | Allotment issued equals the published quantity. Holds cannot push sold-plus-held above quantity. |
| Latency | A door scan returns a decision in under two seconds on ordinary event connectivity, excluding camera time. |
| Latency | A low-risk buyer is not held on a screening spinner longer than a short budget (target under two seconds) before checkout. |
| Privacy | Face samples and phone numbers are access-controlled. Organizer and door roles do not receive the biometric. Door staff receive the display name. |
| Privacy | Risk summaries are aggregated. They are not a public list of accused people. |
| Availability | The scan view and the already-issued QR validation path are the priority if the public sale site is under load. |
| Audit | Payment, ownership change, listing price, scan, and redeem are logged with time and actor. |
| Abuse | OTP, login, checkout, scans, and admin writes are rate-limited. The buckets, the validation rules, and the response headers are in [guards](guards.md). |
| Accessibility | Buyer pages and the scan result meet ordinary contrast and keyboard use for the public site. The QR screen also shows a short numeric fallback code that rotates with the QR, for cameras that fail. |

## 14. Ticket lifecycle

States the website and the contract share:

| State | Meaning |
| --- | --- |
| Issued | Created for the event, not held and not sold |
| Held | Reserved for a checkout that has not finished |
| Owned | In a buyer’s wallet |
| Listed | Offered for resale at a legal price; not a live door ticket |
| Redeemed | Admitted once; cannot be sold or scanned in again |

`Redeemed` is terminal for the first release. A primary hold expires back to `Issued`. A resale hold expires back to `Listed`. Cancelling a listing that is not held returns it to `Owned`.

## 15. Risks and how the product responds

| Risk | Response in the product |
| --- | --- |
| A real fan is scored as a bot | Step-up or a lower quantity. No score-only ban. Copy explains the check. Track how often low-intent fans are stepped up, and tune. |
| Fans do not understand blockchain | Rupiah checkout, ticket wallet, ticket numbers. Chain words stay in an optional disclosure. |
| Scalpers sell the account instead of the ticket | Identity is required to buy. The QR rotates and only appears near door time. Staff see the holder name. Selling the account remains possible; live face match at the door is the planned strengthening. |
| Scalpers pay the cap on sorak and take the rest off platform | State this limit in organizer-facing help. The cap still bounds the official price and the royalty base later. Off-platform premium is not collected and is not pretended away. |
| Screenshot of a QR | Short-lived codes, shown only in the check-in window, rejected after redeem. |
| Payment captured but ownership write fails | Wallet shows confirming. Retry the write. Do not capture a second charge for the same hold. |
| A second payer captures money for a ticket already owned | The completion instruction fails. Refund that payment. Do not mint or assign a second ticket. |
| Someone transfers or thaws the NFT directly | The token account is program-derived and is frozen at the end of every transaction. A direct transfer or thaw fails, and the holder does not change. |
| The API hot key leaks | It still cannot mint another ticket, raise the cap, upgrade the program, or withdraw the NFT to an outside wallet. Rotate the key. It can submit a legal sale for a registered holder, which is why it is not the upgrade authority. |
| Organizer sets a cap so high it does nothing | The field is explicit on the public event page. A suggested default of 110% is shown in the form. The organizer can still choose another percent. |
| Biometric data becomes a new harm | Collect the minimum the check needs. Do not show it to organizers or staff. Define retention in the build’s privacy notes before launch. |

## 16. Success measures

Initial measures for the first real events. Targets get locked after a pilot, not before there is data.

| Measure | What good looks like |
| --- | --- |
| Cap integrity | Zero completed resales above the class cap |
| Uniqueness | Zero double admits for one ticket number |
| Fake entry | Screenshot and unknown-code scans are rejected |
| Fan completion | Most buyers who score as low risk finish payment without step-up |
| False friction | Step-up rate is visible, and fans who pass step-up are not looped into it again on the same drop without a new signal |
| Allotment quality | Share of primary tickets that land on verified identities under the per-person cap |
| Organizer clarity | The risk summary is understandable without reading a model card: attempts, groups, allowed, stepped up, limited |
| Trust at the door | Admit / reject is unambiguous to staff in a live test before the first public event |

## 17. Open questions

1. Which identity provider performs the face check, and what is retained.
2. Which payment methods are in the first gateway integration. Recommendation: QRIS and virtual account at minimum.
3. Whether the first identity path is face, a linked account, or both (FR-I2).
4. The check-in window and QR interval if an organizer needs them to differ from the defaults (door time, 30 seconds).
5. What the buyer-facing language is at launch.

## 18. Glossary

| Term | Meaning in sorak |
| --- | --- |
| Face price | The organizer’s original price for that ticket class |
| Resale cap | The maximum resale price, a percent of face price |
| Ticket number | The human-readable id of one ticket NFT |
| Ticket NFT | One Token-2022 mint with supply 1 and decimals 0, plus the program ticket account that stores its state. Mint authority is revoked at issuance. The token account is program-derived and frozen whenever a transaction is not in progress. The program moves it on primary sale and on capped resale by thawing, transferring, and freezing again inside that instruction. The NonTransferable extension is not used. The fan-facing name is the ticket number. The mint address appears only in the details disclosure. |
| Holder | The verified person who currently owns the ticket |
| Step-up | An extra identity check asked because an attempt looked risky |
| Check-in window | The time range when a live door code may be shown and scanned |
| Custodial wallet | The fan sees tickets, not keys. The NFT is held by the program. The API hot key submits transactions and is not the token’s owner. |
| Group | A cluster of attempts the model treats as related |
