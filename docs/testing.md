# Tests

The checks that prove a ticket can be ordered, resold under the cap, and admitted once. Behavior is in [workflows](workflows.md). Limits are in [guards](guards.md). The program is in [contracts](contracts.md). Running the processes is in [deployment](deployment.md). Screens are in [ui-client](ui-client.md) and [ui-admin](ui-admin.md).

A change is done when the layer it touches is green and the sale loop below still holds. A test that only renders a page is not enough. The ticket state, the permission, and the error text have to match.

## How they are run

| Layer | Command | What it is allowed to touch |
| --- | --- | --- |
| Program rules | `cargo test` in `contracts/` | The state machine. No network, no MySQL, no browser |
| API rules | `cargo test` in `server/` | MySQL and the in-process ledger. The same process environment as a local API run. `CHAIN_MODE=memory` |
| Site | `npm test` in `web/` with the API on port 8080 and the site on port 3000 | Playwright drives Chromium through the browser pass below, wide and narrow |
| Server boot | `docker compose up -d --build`, then the smoke list in this file | The compose network. `SIM_ALLOW_RESET` stays `false` |

API tests on this Windows host use the same OpenSSL setup as `cargo run` in `server/`. `OPENSSL_NO_VENDOR=1`. The suite does not vendor OpenSSL and does not call `cargo-build-sbf`.

The site suite is Playwright in `web/e2e`. It signs in as the seeded accounts, and it records one new buyer so a Konser Utara ticket can be paid with the test settlement and scanned.

## What already runs

These exist in the tree. The catalog after them is the full set. A row that is not in this list still has to be covered before that area is called done.

| Test | Crate | Proves |
| --- | --- | --- |
| `issues_each_seat_once` | `contracts` | One issue per seat |
| `primary_sale_is_once_and_retry_safe` | `contracts` | The same hold and buyer can complete again. A second holder cannot |
| `resale_uses_the_stored_price_against_the_current_cap` | `contracts` | The stored asking price is checked against the cap |
| `cap_can_tighten_and_resale_cannot_return` | `contracts` | The cap only moves down. Resale off stays off |
| `redeem_is_terminal` | `contracts` | Redeem once. No later list or move |
| `release_restores_the_previous_state` | `contracts` | Primary release returns to Issued. Resale release returns to Listed |
| `configure_rejects_a_cap_under_face` | `contracts` | Cap percent below 100 is refused |
| `code_is_six_digits_and_hash_hides_it` | `server` | A code is 6 digits. The stored hash is not the code. `0811…` becomes `+62811…` |
| `otp_code_works_once` | `server` | Email then phone. A wrong code fails. A used code fails |
| `sale_resale_and_door_follow_the_ticket_rules` | `server` | Publish, pay, list, resale, admit, second scan |
| `seeded_demo_matches_the_route_map` | `server` | The demo events and the route-map states. Reset clears the session |
| `publish_mints_a_frozen_nft` | `server` | Publish mints a frozen token. A direct transfer does not change the holder |
| `list_bounds_escape_wildcards_and_reject_a_huge_page` | `server` | `%` is escaped. Page size and a huge offset are refused |
| `register_and_login_follow_the_password_rules` | `server` | A short password and a role other than buyer or organizer are refused. Login does not say which field was wrong. Public settings hide secrets |
| `permissions_follow_the_surface` | `server` | A buyer or door account cannot publish. An organizer cannot scan. `/api/me` carries `surface` |
| `publish_keeps_the_cap_and_the_owner` | `server` | A bad window or a missing cap is refused. The cap cannot rise and resale cannot turn back on. Another organizer cannot publish it |
| `holds_resale_and_the_door_follow_each_refusal` | `server` | Identity, step-up, cancel, fail, confirming, a second payer, the seller's own listing, an old slice, and the wrong event |
| `a_drop_returns_stock_and_a_second_payment_is_the_same_ticket` | `server` | A 10-minute hold lowers the remaining count. Cancel, failure, and expiry put that ticket back to `Issued`. Paying the same hold again does not add a charge or a ticket |
| `two_buyers_cannot_hold_the_last_ticket` | `server` | Two buyers request the last ticket at the same time. One hold succeeds. The other is told it is gone |
| `admin_lists_roles_settings_and_impersonation` | `server` | Admin search, roles, a fixed issued category, settings without a public secret, and stop impersonation |
| `memory_limiter_counts_until_the_cap` | `server` | One process counts. The next call past the cap is refused |
| `client_ip_uses_the_first_forwarded_address` | `server` | The limiter key uses the first forwarded address |
| `midtrans_notice_checks_the_signature_and_the_amount` | `server` | A bad SHA-512 signature is refused. Pending is not paid |
| `paymenku_notice_checks_the_hmac_and_the_clock` | `server` | A bad HMAC or a stale timestamp is refused |
| `only_one_gateway_is_active_and_empty_keys_are_not_ready` | `server` | Crypto is not a gateway. Empty keys are not ready |
| `numbered_placeholders_bind_in_order` | `server` | SQL placeholders stay numbered and bound in order |
| `a_seller_cannot_hold_their_own_listing` | `contracts` | The seller cannot buy their own listing |
| `e2e/site.spec.ts` | `web` | The browser pass: register, sale states, the events gallery (Grid and List, detail drawer), test-settlement pay with the `Rp` total and the 10-minute hold timer, publish once, users, theme (dark by default), impersonation, door admit |
| `e2e/narrow.spec.ts` | `web` | The same buyer header, opened from the menu button, and the sold-out listing at 390px |

## Fixtures

Seeded logins, password `password`, inserted only when the email is missing:

| Email | Permission to exercise |
| --- | --- |
| `admin@admin.com` | `admin.users`, `admin.settings`, `admin.roles`, `admin.catalog`, and every action permission (`create-event`, `edit-ticket`, and the rest) |
| `organizer@admin.com` | `events.manage`. Catalog events belong to this account |
| `door@admin.com` | `door.scan` |
| `user@user.com` | `tickets.buy` |

Catalog people who are not those four are not a login. They exist so these states are visible without writing new rows:

| State | Fixture |
| --- | --- |
| Sale not open | Seminar Pagi |
| Sold out, a listing remains | Festival Selatan |
| Door open, sale closed | Turnamen Kampus, `SRK-5001` |
| Over the personal cap | Dewi, Konser Utara, Regular |
| Step-up | Wira, a class that still has stock. The stand-in rule is a phone ending in `99` |
| Quantity limited | Sari asks for 4 Regular. She already holds 3 |
| Confirming | Sari, `SRK-1007` |
| Code hidden, too early | Sari's Konser Utara ticket |
| Own listing, no code | `SRK-1006` |
| Already used | Pameran Lama, `SRK-6001` |

`POST /api/sim/reset` rebuilds that catalog when `SIM_ALLOW_RESET` is not `false`. It does not delete the `site` row and does not clear the ledger.

## Sale loop

Each case is one assertion. Error text is English on client routes and on admin routes.

### Sign in

| Case | Expect |
| --- | --- |
| Email and the right password | 200, `Set-Cookie` for the session, `HttpOnly`, `SameSite=Lax`. The body has `person` and no hash |
| Wrong password | 401 `Email atau kata sandi salah.` The message does not say which field was wrong |
| Password shorter than 8 or longer than 80 | 400 |
| Register | Opens `/verify-email`. Name, email, phone, and password are stored. Login before the code stays on `/login` and links to `/verify-email` |
| Register while one-time codes are on | Email code, then phone code, except an admin, who opens a session after the email code. Each code works once, expires in 5 minutes, and locks after 5 failures |
| Twilio empty | The code is in the API log and `DATA_DIR/otp-outbox.log`. It is not in the JSON |
| Google id or secret empty | `/login?error=google` |
| `next` is `//evil` or contains `:` or `\` | The browser stays on `/events` |
| Logout while impersonating | Both sessions are deleted. Both cookies are cleared |

### Permission

| Case | Expect |
| --- | --- |
| No cookie on a buyer route | 401 `Sign in first.` |
| Buyer opens an organizer write | 403 `You do not have permission.` |
| Door account calls publish | 403 |
| Organizer calls scan | 403 |
| Account with only `tickets.buy` opens `/admin` | Sent home |
| Account with an admin-surface permission opens `/admin` | The admin shell. The client header is absent |
| `/api/me` | `permissions` is `{ key, surface }[]`. The header links follow `surface`, not the role key |
| Client page after leaving admin | `html` has no `dark` class. The client canvas is the sorak stage skin (white paper, electric blue, night blocks). Copy is English |

### Publish

| Case | Expect |
| --- | --- |
| Draft saved | No mint. Public event list does not show it |
| Publish a class of 100 | 100 mints, supply 1, decimals 0, mint authority revoked, token account frozen |
| Publish again | Issued count stays 100 |
| Resale on and cap missing, or cap under 100 | Publish refused |
| Sale close not after sale open, or door time after event end | Publish refused |
| After publish, raise quantity or face price or the cap | Refused |
| After publish, lower the cap | Accepted. A later listing uses the new cap |
| After publish, turn resale off, then on again | The second change is refused |
| Someone else's event | The organizer payload is refused |

### Screen and pay

| Case | Expect |
| --- | --- |
| Over stock or over the personal cap | `limit`. Checkout does not open for the extra quantity |
| Phone ending in `99`, step-up not passed | `step-up`. A hold is refused until it passes |
| Step-up fail | No charge, no ticket |
| Allow | Hold of 10 minutes. Those tickets are `Held` |
| Two buyers, one ticket left, at the same time | One hold succeeds. The other is told it is gone |
| Cancel or timeout of a primary hold | Tickets return to `Issued` |
| `{ "result": "success" }` | One payment row. The mint moves to the buyer's program-derived account. State `Owned` |
| `{ "result": "fail" }` | No ownership change |
| `{ "result": "confirming" }` | Wallet shows confirming. Retry does not create a second payment |
| Same hold and same buyer paid twice | Still one owner and one payment. The second success returns the paid hold |
| A second payer for a ticket already owned | The instruction fails. That payment is refunded. No second mint |
| Rupiah payment then ticket record | The gateway amount matches the hold. The NFT moves only in the program instruction after that. The mint is not in a browser wallet |
| `signAndSendTransaction` | Not used |
| Low-risk purchase screens | No seed phrase, no gas line, no request to sign the NFT |

### Resale

| Case | Expect |
| --- | --- |
| Price at the cap | Listing stored. Door code hidden |
| Price one rupiah over the cap | Refused in the API and in the program. State stays `Owned` |
| Seller buys their own listing | Refused |
| Resale buyer pays | Same mint, same ticket number, new holder. Seller has no live code |
| Resale payment fails | Ticket returns to `Listed` |
| Cancel while not held | `Owned`. The rotating code returns only inside the door window. Outside that window the QR stays locked |
| Direct token transfer of a sold ticket | Fails. Holder unchanged. Account still frozen |

### Door

| Case | Expect |
| --- | --- |
| Before door time | No payload |
| Inside the window, state `Owned` | Payload `SRK.[ticket-number].[slice]`, rotating every 30 seconds |
| Listed or held | No code |
| First scan of a live code | `admit`, event name, holder name, class, state `Redeemed`. The word on the client screen is `Admit`. The scanner page does not have to be that event |
| Same code again | `already_used` |
| Previous slice | `expired` |
| Outside the window, or unknown | `not_valid` |
| Buyer calls scan | 403 |
| Organizer overview | Counts and the risk sentence. No phone number and no biometric |

### Admin

| Case | Expect |
| --- | --- |
| Users `q` | Matches name, email, or phone. `q` of `%` does not return every row |
| Users `role=buyer,door` | An account with either role. An unknown key is 400 `Unknown role.` More than 20 keys is 400 |
| `pageSize` other than 10, 50, 100 | 400 |
| `page` below 1 | 400 |
| Offset above 1,000,000 | 400 `Page is too large.` |
| Page past the end | Empty list, real `total` |
| Create user without a password | 400 |
| Edit with a blank password | The old hash remains |
| Delete the last admin, or remove the admin role from them | Refused |
| Delete a user who still has a ticket, an open checkout, or an event | Refused |
| Delete a user whose tickets are gone and whose checkout is paid, failed, cancelled, or expired | The account, that hold, and its payment row are removed |
| Delete the `admin` role, or a role that is still assigned | Refused |
| Role with no permission | Refused |
| Permission outside the known set | 400 |
| The same permission key | Always the same `surface` |
| Settings save | The `site` row changes. Each settings tab sends only that tab's fields plus the last saved values of the others. `GET /api/settings/public` has no Google secret and no Twilio secret |
| Events list | One page. `q` matches name or venue. `status` is empty, `draft`, or `published` |
| Category list | One page of `classes` rows. `q` matches the category name. `event` is empty or one event id |
| Ticket list | One page. `q` matches the ticket number. `state` is empty or one of `issued`, `held`, `owned`, `listed`, `redeemed` |
| Transaction history | One page. Needs `view-dashboard`. A checkout writes `open`, then `expired`, `failed`, `cancelled`, `confirming`, or `paid`. Paying the same hold again does not add a second `paid` row. `mode` is `sandbox` or `production`, copied from the checkout. `sandbox` and `production` counts stay separate. An unknown environment is 400 `Unknown environment.`. Delete removes a sandbox row. A production row is 409 `A production transaction stays.` |
| Edit a published category | Name can change. Quantity, face price, and a higher cap are refused. Resale can turn off and cannot turn back on |
| Add or delete a category | Only while that event is still a draft, and only when the category has no tickets |
| Ticket row | Create, edit, and delete from the admin list. Create on a draft is refused. `issued` is refused for a seat that was not minted. A held ticket cancels its checkout on edit, delete, or disable: lapsed holds become expired and live holds become cancelled, so the row can always be changed |
| Impersonate | Session becomes the target. `impersonator` keeps the admin session. JSON has no token |
| Impersonate again while that cookie is set | The actor stays the original admin. No nested session |
| Stop | Admin session restored. Temporary session deleted. Client button is `Back to admin`. Admin button is `Stop impersonating` |
| Admin list | 600 per 10 minutes, then English `Too many attempts. Try again shortly.` |
| Admin write, including impersonate | 30 per 10 minutes |
| Icons | Theme, create, edit, delete, save, cancel, back, impersonate, sidebar, previous, next, and badges only. Filters and column titles are text. The name is text. Role names are text badges |
| Dialog in dark and in light | The portaled dialog uses the same mode as the shell |

### Guards

| Case | Expect |
| --- | --- |
| Body over 20,000 bytes, or not a JSON object | Treated as `{}`, then field validation fails |
| Response headers | `X-Content-Type-Options: nosniff`, `Referrer-Policy: same-origin`, `X-Frame-Options: DENY`, camera only for this origin. No `X-Powered-By` |
| Login 11 times in 10 minutes from one address | 429 and `Retry-After: 60` |
| `REDIS_URL` empty, one API | The memory limiter counts. A restart clears it |
| Two APIs, `REDIS_URL` set | The 11th login is refused even if it hits the other process |
| Redis stopped | A new counted call fails closed. A ticket is not redeemed and a session row is not deleted |
| `CHAIN_MODE` other than `memory` | The process exits |
| Public settings | Title, description, `otpEnabled`, `googleEnabled` only |

## Browser pass

Do these in the running site after the API cases, on a wide window and on a narrow one.

1. Sign in as `user@user.com`. The header shows `Events` and `My tickets`. It does not show `Organizer` or `Door`.
2. Open the Konser Utara ticket that is before door time. No QR.
3. Open a sold-out event. No primary buy. A listing under the cap is still shown.
4. Sign in as `organizer@admin.com`. Create a draft, publish, and confirm a second publish does not add tickets.
5. Sign in as `admin@admin.com` or `door@admin.com`. On Konser Utara, choose `Open doors now`. Reload the buyer's ticket. The QR and the current code are shown.
6. As `door@admin.com`, point the Konser Utara scanner at that QR. The result is `Admit`, and the name is readable without a second click. Scan it again. The result is `Already used`.
7. Sign in as `admin@admin.com`. Users load a page of 10. Select two roles. The list matches either role. Open the edit dialog in dark, then in light. The dialog follows. Filters have no icons.
8. Impersonate the organizer. The client header shows `Back to admin`. Stop returns to `/admin` as the admin.
9. Open `/events` after that. The page is English. `html` is not `dark`.
10. On `/events` with a mouse, hover a cover. The blue `VIEW DETAILS` badge follows the pointer; on a phone it never appears. Switch to List and back to Grid; the pill slides. Open a tile; the drawer shows the schedule, venue, and lowest price in `Rp`, and Escape closes it.
11. On a live ticket, switch to another tab and back. The QR blurs while the tab is away and is sharp again on return. On `/wallet/[ticketId]/sell`, a price above the cap turns the panel red and keeps `List` off.
12. Turn on reduced motion in the operating system. Pages still work; the ribbon, marquee, laser lines, and row staggers hold still.

## Deploy smoke

After `docker compose up -d --build`:

| Check | Expect |
| --- | --- |
| The published port | The site answers. Port 8080 is not published |
| `GET /api/events` through the site | 200 from the API on the Docker network |
| MySQL and Redis | Not published on a public server |
| `SIM_ALLOW_RESET` | `false`. Reset is absent |
| Restart the web container | Ticket rows are unchanged |
| Restart the API | The in-process ledger is new. Existing minted seats are not minted again. MySQL sessions remain until they expire |

## Planned on-chain checks

These wait for the phases in [onchain](onchain.md). They are listed here so the acceptance criteria do not get lost.

| Area | Check |
| --- | --- |
| Public program | A ticket issued on `devnet` still reads the same state after the API restarts. A second API process sees the same holder |
| Reconciliation | A MySQL row changed behind the API is repaired from the program account, and a mismatch opens a `chain_conflicts` row and an alert |
| Outbox | A dropped submission retries with the same operation id and does not create a second ticket. A `dead` operation opens an alert |
| Indexer | A restart backfills from the stored cursor. A reorg drops a `confirmed` event, and the reconciler repairs the read model from `finalized` data |
| Gate proof | A payload from the previous slice is rejected; a replay of the same scan id is rejected; a second device gets `already_used`; a retired key stops admitting |
| Gate offline | A cached-key admit records a journal entry and reports `Verified offline`; on reconnect the chain accepts the first entry; a losing offline admit is reported |
| Gate latency | Online redeem meets the venue target (start with 2 seconds p95); when it does not, the scanner switches to offline mode explicitly |
| Resale escrow | A seller cannot fund or settle above the cap; a funded buyer receives the ticket or a refund without an admin action; the fiat conversion is not described as complete until the gateway confirms |
| Resale races | Fund vs cancel, fund vs expire, settle vs refund, settle vs event cancel, and redeem vs list each resolve to one winner with no second money movement |
| Resale math | The fixed rate, fee, royalty, and seller amount match the formula and rounding rule; a fee plus royalty above 10,000 bps is refused |
| Resale refund | After the deadline, any signer can refund; the seller cannot take the money and keep the ticket; an event cancellation refunds immediately |
| Cancellation | A cancelled event marks every ticket non-redeemable and records the cancellation signature; a resold ticket is not refunded twice; the current-holder rule is applied |
| Capacity and cost | A load test at three times the expected door peak measures confirmation latency, rent, and fee spend; the ticket rent is priced into the fee or explicitly absorbed |
| Upgrade and IDL | The deployed program hash and IDL hash match the CI artifact; an account version migration is rehearsed on devnet |
| Privacy | No name, email, phone, or rupiah amount is present in any program account or event; a deleted account does not leave a new on-chain identifier |

## Not in this release

Royalty, face match at the door, appeals, refunds, seat maps, promo codes, a waiting room, a draw, and waitlists have no passing test yet. A test that needs them waits until that feature leaves the later list in [features](features.md). The same applies to the public-chain phases in [onchain](onchain.md); the current release only runs the in-process ledger.
