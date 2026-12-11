# Release

The first release of the website. If a behavior is not listed here, it waits. Requirements and principles live in [product](product.md). Step-by-step behavior lives in [workflows](workflows.md). What each feature uses is in [features](features.md).

## 1. Release intent

Ship a full loop a single organizer can run for one real event:

create the event → fans verify and buy in rupiah → tickets sit in a wallet → a fan can resell under the cap → door staff admit each ticket once with a rotating code.

The loop is successful when a screenshot cannot enter, a second scan cannot enter, and a listing above the cap cannot be purchased.

## 2. Stack

Locked in the product requirements as D3 and D11–D13.

| Piece | Build it with |
| --- | --- |
| Website | Next.js (React, TypeScript) and Tailwind |
| API | Rust, Axum |
| On-chain program | Rust, Anchor, Solana. One Token-2022 NFT per ticket, frozen in a program-derived account between transactions. Moves only on primary sale and capped resale. |
| Program client | Codama-generated Rust client, linked from the API |

The website calls the API. In the target, the API signs and sends Solana transactions. Buyer pages do not include a connect-wallet step. The current release runs the program in-process.

## 3. In scope

- Organizer accounts and a door-staff role
- Draft and publish event, with one or more ticket classes
- NFT issuance at publish: one Token-2022 mint per ticket
- Buyer register, phone one-time code, display name
- Primary purchase with screening outcomes: allow, step-up, limit quantity
- IDR payment and custodial wallet
- In-platform resale at or below the cap, no other transfers
- Rotating QR plus fallback code during the check-in window
- Scanner with admit and the reject reasons in WF-7
- Organizer overview: inventory counts and the risk summary counts

## 4. Out of scope

- Royalty split (WF-9)
- Face match at the door
- Bans, appeals, and a manual review queue
- Gifts, wallet export, and buyer-managed keys
- Seat maps, promo codes, waitlists, and refunds self-serve
- Native mobile apps (the site must work in a phone browser, because the door code is on the fan’s phone)
- Detection of listings on other platforms
- Editing allotment or face price after publish

The public program, resale escrow, gate proof, and cancellation proof are later phases, not part of this release. They are specified in [onchain](onchain.md). The current release runs the program in-process and keeps the fan custodial.

## 5. Roles

| Role | Can | Cannot |
| --- | --- | --- |
| Visitor | Read public event pages | Buy, scan |
| Buyer | Verify, buy, hold, list, show a door code | Open the scanner or edit events |
| Organizer | Create and publish their events, read their overview | Scan, unless they also have a door role; see biometrics or phone numbers |
| Door staff | Scan one selected event | Change price, cap, or allotment |
| Admin | Open the admin layout: paged users, in-place site settings, and paged roles | Buy or scan unless that account also has the buyer or door permission |

A person may hold more than one role. Pages follow the permission, and the permission's `surface` chooses the layout: `client` or `admin`. There is no separate layout for buyer, organizer, or door. The screen contracts are [ui-client](ui-client.md) and [ui-admin](ui-admin.md).

## 6. User stories and acceptance criteria

### Event setup

**US-1.** As an organizer, I publish an event with a fixed number of tickets and a resale cap, so fans can see the rules before they buy.

Acceptance:

- Given a draft with name, schedule, venue, artwork, sale window, and a class of 100 tickets at Rp500,000, per-person limit 4, resale on, cap 110%, when I publish, then 100 Token-2022 NFTs exist, each with its own ticket number, and the public page shows face price Rp500,000 and maximum resale Rp550,000.
- Given the event is published, when I publish again, then the count stays 100.
- Given I leave resale on and clear the cap, when I try to publish, then publish does not happen and the form explains that the cap is required.

**US-2.** As an organizer, I watch the drop, so I know what sold and what looked coordinated.

Acceptance:

- The overview shows issued, available, sold, held, listed, and redeemed per class.
- After screened attempts, the overview can state a sentence of the form “{n} suspicious purchase attempts from {g} groups,” plus allowed / stepped up / limited counts.
- The overview has no phone number and no biometric.

### Identity

**US-3.** As a fan, I verify once, so the purchase limit applies to me and not to every inbox I can open.

Acceptance:

- Given an unverified phone, when I try to check out, then I am sent to verification and no charge starts.
- Given this person already holds 4 tickets in a class whose limit is 4, when any account tied to that person requests another, then the purchase is refused before payment.

### Screening and primary sale

**US-4.** As a fan who looks like a normal buyer, I pay in rupiah and find the tickets in my wallet, without learning how the chain works.

Acceptance:

- Given a low-risk verified buyer and available stock, when they choose 2 tickets, then checkout shows the IDR total and, after a successful test payment, the wallet shows 2 upcoming tickets with distinct ticket numbers.
- The purchase screens do not require a seed phrase or a gas prompt, and they do not ask the fan to sign the NFT move. A local-ledger payment may ask for a signature of the hold amount only. Ownership is written by the API.
- Given payment fails, when the hold expires, then those tickets are available again and the wallet does not show them as owned.

**US-5.** As a fan who was flagged, I get another chance to prove I am real, rather than a silent rejection.

Acceptance:

- Given screening returns step-up, when the page renders, then it asks for the extra check and does not say the account is banned.
- Given the extra check passes, when stock and the personal cap allow, then checkout opens.
- Given the extra check fails, when the flow ends, then there is no charge and no ticket.
- Given screening returns a limit of 1, when the buyer wanted 4 and accepts 1, then checkout is for 1 ticket.

**US-6.** As a fan, I can see that my ticket is the only one with that number.

Acceptance:

- Ticket detail shows event, class, ticket number, holder name, and a plain authenticity line.
- History shows issued and purchased. After a resale, it shows the resale. After entry, it shows redeemed.
- A technical reference is behind a disclosure, not in the page title.

### Resale

**US-7.** As a fan who cannot attend, I resell on sorak at or below the cap, and I no longer hold a working ticket.

Acceptance:

- Given face price Rp500,000 and cap 110%, when the seller enters Rp550,000, then the listing is accepted.
- When the seller enters Rp550,001 or above, then the listing is rejected and no state change occurs.
- Given a listing, when the seller opens the ticket, then no QR is shown.
- Given a verified buyer completes resale payment, when ownership updates, then the buyer’s wallet contains that same ticket number and the seller’s wallet does not.
- Given a tampered client submits a price above the cap, when the contract runs, then ownership does not change.

**US-8.** As a fan, I buy a resale listing through the same checks as a new ticket.

Acceptance:

- An unverified visitor cannot pay for a listing.
- A buyer already at their personal cap cannot add the listing.
- A stepped-up resale buyer who fails the extra check does not take ownership, and the listing returns to available.

### Door

**US-9.** As a holder, I show a live code at the door, and a screenshot I sent earlier does not work.

Acceptance:

- Before door time, the ticket still shows a QR, locked, and says when the doors open. That picture does not admit.
- During the window, a code is visible and changes on the rotation interval.
- A payload from the previous interval does not admit.
- After a successful admit, the ticket is redeemed and a second scan shows already used, even if the phone still has the last image on screen.

**US-10.** As door staff, I get one clear decision and the holder’s name.

Acceptance:

- A valid first scan shows Admit, the display name, and the class.
- Expired, wrong event, unknown, listed, and already used each show their own result from WF-7.
- A door account cannot edit the cap or the allotment.

## 7. Screens

Public and buyer:

| Screen | Must include |
| --- | --- |
| Home | Tagline, short explanation, link to events |
| Event list | Name, date, venue, lowest face price, sold-out state |
| Event detail | Schedule, venue, each class with face price, remaining count, per-person limit, resale cap in percent and rupiah, sale window, primary action to buy, resale listings at or below the cap |
| Login | Email and password, with an eye control and Remember me. Google, when configured, is below Login and uses the Google mark. No email code on this page. A link to verify appears only after a login attempt for an account that is not verified yet. `view-dashboard` opens `/admin` when no `next` path was requested |
| Identity | The shipped check (face and/or linked account) and the display name |
| Step-up | Why a check is needed, in calm language, and the check itself |
| Checkout | Class, quantity, IDR total, pay, cancel. A local-ledger signature pays the hold and does not move the NFT |
| Wallet | Upcoming and past tickets; confirming state if ownership is still writing |
| Ticket detail | Number, class, holder, authenticity line, history, QR only inside the check-in window, Sell if resale is allowed and state is Owned |
| List for resale | Price field, computed maximum, confirm, validation error above the cap |

Organizer:

| Screen | Must include |
| --- | --- |
| Organizer home | Their events and create. The sale-path row is specified in [dashboards](dashboards.md) |
| Create / edit draft | Fields from WF-1, preview of the public price and cap |
| Event overview | Inventory counts, risk summary, sale window, no private identity fields |

Door:

| Screen | Must include |
| --- | --- |
| Scanner | Selected event, camera or manual code entry, full-width result, holder name and class on admit |

Admin, in its own layout. The shell is shadcn/ui, English, dark unless the browser has stored `light` for this admin. Lists on Users and Roles ask the API for one page at a time. Settings does not.

| Screen | Must include |
| --- | --- |
| Dashboard | Totals for users and published events, whether one-time codes are required, whether Google is configured. Totals are not limited to the current page. The sale-path home is specified in [dashboards](dashboards.md) |
| Users | Server search (name, email, phone), a multi-select role filter, page size 10 / 50 / 100, and pagination. An account is listed when it has any selected role. No selection lists every account. Create, edit, and delete each open a modal. Impersonate opens the site as that account. The row itself is not a form. The last admin cannot be deleted or cleared |
| Settings | Edited on the page, not in a modal. Title, description, phone-code switch defaulting off, Google client id, secret, and redirect URI, Twilio account SID, token, and sender. Manual registration still verifies email. An account with the admin role skips the phone code while that switch is on |
| Roles | Server search, permission filter, the same page sizes, and pagination. Each permission shows its key and its surface, Client or Admin. Create, edit, and delete each open a modal. Edit sets the permissions for that role. The admin role cannot be deleted |

## 8. Key interface states

Every screen above should handle loading and failure. These states are easy to miss and must be designed:

| State | Where | What the person sees |
| --- | --- | --- |
| Sold out | Event detail | No primary buy. Resale list remains if any listings exist. |
| Sale not open yet | Event detail | Opening time. No checkout. |
| Sale ended | Event detail | Closed. Resale may still be open if the class allows it and the event has not redeemed everything. |
| Over personal cap | Event detail or checkout | How many they already hold and the limit. |
| Step-up | Between event and checkout | A check, not an accusation. |
| Quantity limited | Between event and checkout | The new quantity and a way to accept or leave. |
| Payment failed | Checkout | Tickets were not assigned. They can retry. |
| Confirming | Wallet | Paid, ownership write still finishing. No second pay button for that hold. |
| Code not yet available | Ticket detail | Door time. |
| Listed by me | Ticket detail | Asking price, cancel, no QR. |
| Admit / reject | Scanner | One of the WF-7 results. |

Resale closes for a ticket when it is redeemed. The event-level choice to keep buying listings after the primary sale ends is allowed until event end, because a fan may still be outside the venue. Listings are not sold after the ticket is redeemed.

## 9. Data the interface needs

Minimum fields. Names can change in the API; meanings should not.

**Event:** id, organizer id, name, description, venue, start, end, door time, artwork, sale open, sale close, status (draft or published).

**Ticket class:** id, event id, name, quantity, face price, per-person limit, resale allowed, cap percent, issued count.

**Ticket:** id, ticket number, class id, state (issued, held, owned, listed, redeemed), holder id if any, mint address, listing price if listed. The token account is program-derived. It is not an external wallet address.

**Person:** id, display name, phone verified, identity verified. Phone and biometric references stay on a private record, not on the organizer payload.

**Attempt:** id, person id, class id, requested quantity, outcome (allow, step-up, limit), allowed quantity, group id if any, time.

**Payment:** id, hold id, amount IDR, status, provider reference.

**History entry:** ticket id, type (issued, purchased, listed, resale, redeemed), time, plain-language summary.

**Door code:** ticket id, expiry, payload. Never stored in the organizer overview.

## 10. Notifications

First release, in product, not via a separate marketing tool:

- Buyer: payment succeeded, listing sold, listing bought, (optional) door window opens.
- Seller: listing sold, including the recorded price.
- Organizer: event published, sale opened. The risk summary is pull, not a push alert, in the first release.

SMS or email delivery can be thin. The wallet is the source of truth if a message is late.

## 11. Suggested build order

Stand up the three pieces first: an Anchor program, an Axum API that can submit a transaction with the generated Rust client, and a Next.js app that talks only to that API.

1. **Accounts and roles.** Buyer, organizer, door. Phone verification on the API. Login screens in Next.js.
2. **Events and issuance.** Draft, publish, one NFT per ticket, public event page.
3. **Checkout holds and IDR payment.** Wallet shows owned tickets. Fake the screening outcome as “allow” behind the same interface.
4. **Screening.** Replace the fake allow with allow / step-up / limit, and write the organizer counts.
5. **Personal cap.** Enforce the cap on the account. The registration name is the door name.
6. **Resale.** List, price check in the app, price check in the contract, ownership move.
7. **Door codes and scanner.** Rotation, reject reasons, single redeem.
8. **Pilot a small event.** Tune step-up friction before a large on-sale.

Do not start with a decorative wallet and add uniqueness later. Issuance and the single-redeem rule are the product.

## 12. Pilot checklist

The full case list is in [testing](testing.md). Use this shorter list on a small real door before a public drop.

- Publish a class, confirm issued count, confirm a second publish does not increase it.
- Two test buyers race the last ticket. One pays. The other does not get a ticket.
- A buyer at the personal cap cannot buy one more.
- A listing Rp1 above the cap fails in the UI and fails if the API is called directly. The NFT does not move.
- A normal token transfer of a sold ticket fails. The holder does not change.
- After resale, the seller’s phone has no live code and the buyer’s phone does. The mint address is unchanged.
- A photographed QR from the previous interval is rejected.
- The first scan admits and shows the right name. The second scan does not admit.
- The organizer summary shows attempt counts and does not show phone numbers.
- A buyer can finish a low-risk purchase without seeing chain jargon or a wallet prompt. The browser does not submit the Solana transaction itself.

## 13. Phase 2 backlog

Ordered by how directly they extend the first release:

1. Royalty percent on the recorded resale price, with seller-facing proceeds before confirm (WF-9).
2. Live face match at the door against the identity already on file, aimed at people who sell the account.
3. Appeal when a fan is stepped up repeatedly on one drop.
4. Operator review of a group, still without a one-click public ban.
5. Refunds and event cancellation, including how `Owned` tickets return to a non-redeemable state.
6. Seat map and reserved seating.
7. Waitlist when a class is sold out.
8. Organizer export of sales totals. Exports exclude biometrics and phone numbers.

## 14. Trace to the original idea

| Idea | Where it is specified |
| --- | --- |
| Unique ticket that cannot be duplicated | FR-E5, FR-E6, WF-2, US-1 |
| AI on bots and scalper patterns | FR-A1–A6, WF-4, US-5 |
| Extra check or lower quantity, not an instant ban | D5, FR-A4, US-5 |
| Resale cap in the contract | FR-R2, WF-6, US-7 |
| Rupiah in front, chain behind | D1, D2, D11–D13, FR-W4, US-4 |
| Rotating QR and single use at the door | FR-D1–D5, WF-7, US-9 |
| Organizer summary of suspicious groups | FR-A6, WF-8, US-2 |
| Royalty to organizer or artist | D9, WF-9, phase 2 |
| Selling accounts is still a threat | Risks in the product requirements, FR-D6, phase 2 item 2 |
