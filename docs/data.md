# Data

What is stored, and where. Validation ranges are in [guards](guards.md). The program account is in [contracts](contracts.md). Which process holds which store is in [deployment](deployment.md).

MySQL is the source of truth in the current build. Redis holds rate-limit counters only when `REDIS_URL` is set. The in-process ledger holds the Token-2022 accounts and is new whenever the API process starts. A browser signature does not write a ticket row.

The target build splits that ownership. The program account owns ticket uniqueness, holder, state, listing price, and the cap; MySQL becomes the read model and keeps the operational rows. The target tables and fields are in [onchain](onchain.md). They do not exist in the current schema.

## People and access

`people.roles` is a comma-separated list with no spaces, so `FIND_IN_SET` matches a role key.

| Column | Contents |
| --- | --- |
| `id` | 1–80 letters, digits, and hyphens |
| `phone` | Digits, unique, nullable |
| `display_name` | The name door staff read |
| `identity_verified` | Stored `0` or `1`. Purchase does not read it |
| `step_up` | `0` or `1`. Set when the extra check has passed |
| `roles` | Role keys, comma-separated, no spaces |
| `email` | Unique, nullable |
| `email_verified`, `phone_verified` | `0` or `1` |
| `google_sub` | Unique, nullable |
| `password_hash` | `salt$hash`. Never selected into a JSON person |

`sessions` is `id`, `person_id`, `expires_at`. The cookie stores `id`, which is a random token, not a person id. An expired row is deleted when it is read.

`pending` is the same shape. It marks a registration that still needs a phone code.

`otps` is keyed by `channel` and `target`. `code_hash` is not the six digits. `attempts` counts failures. `expires_at` is five minutes from the request.

`permissions` is `role_name`, `permission`, and `surface`. The primary key is `(role_name, permission)`. `surface` is `client` or `admin`. The same permission key always has the same surface. Seeded rows:

| Permission | Surface | Seeded role |
| --- | --- | --- |
| `admin.users` | `admin` | `admin` |
| `admin.settings` | `admin` | `admin` |
| `admin.roles` | `admin` | `admin` |
| `admin.catalog` | `admin` | `admin` |
| `events.manage` | `client` | `organizer` |
| `door.scan` | `client` | `door` |
| `tickets.buy` | `client` | `buyer` |

An existing database does not gain `surface` from `CREATE TABLE IF NOT EXISTS`. The open path adds the column when it is missing, the same way `password_hash` was added, and ignores a duplicate-column error.

## Catalog

`events`: `id`, `organizer_id`, `name`, `description`, `venue`, `start_at`, `end_at`, `door_time`, `artwork`, `sale_open`, `sale_close`, `status` (`draft` or `published`). `venue` must accept 160 characters, the width the validator allows. `artwork` is either a short note or an image marker (`image/jpeg`, `image/png`, `image/webp`, `image/gif`). The bytes live at `{DATA_DIR}/artwork/{event_id}`. A JPEG, PNG, or WebP upload is resized so the longer side is at most 1600 pixels and stored as WebP (`image/webp`). GIF stays `image/gif`. JPEG and PNG covers already on disk are converted the same way when the API starts.

`classes` is the ticket category. The organizer screen calls the same row a class. There is no second category table. Columns: `id`, `event_id`, `name`, `quantity`, `face_price`, `per_person_limit`, `resale_allowed`, `cap_percent`, `issued_count`. `cap_percent` is null when resale is off. Prices are integer rupiah. An event has 1 to 8 categories before it can be published. Admin reads and edits these rows under `admin.catalog`. The organizer still publishes and mints.

`tickets`:

| Column | Contents |
| --- | --- |
| `id`, `ticket_number` | The row id, and the number a fan sees |
| `class_id`, `event_id`, `seat` | Which allotment and which seat |
| `state` | `issued`, `held`, `owned`, `listed`, or `redeemed` |
| `holder_id` | Current owner. Empty when unsold |
| `held_for_id` | The buyer a live hold is reserved for |
| `mint_address`, `escrow_address`, `token_account` | Program-derived addresses. Not a fan's wallet |
| `chain_address` | Ticket account address, derived from the event, category, and seat. Written when the ticket is issued. The door scan looks it up. Indexes that serve the hot reads are in [performance](performance.md) |
| `listing_price` | Set while `listed` |
| `hold_id`, `settled_hold` | The live hold, and the hold that already completed |
| `hold_origin` | `0` when no hold is active, `1` primary, `2` resale |
| `primary_done` | `1` after the primary sale has completed |

`holds`: `id`, `person_id`, `class_id`, `amount`, `status`, `kind` (`primary` or `resale`), `expires_at`, `ticket_ids`, `mode` (`sandbox` or `production`), `platform_fee`. One hold lasts 10 minutes. `mode` is the active gateway's environment at the moment the checkout starts, and it stays on that hold. `amount` is the ticket price. `platform_fee` is `floor(amount * platformFeeBps / 10000)` copied from the payment setting when the hold starts. The buyer pays `amount + platform_fee`. `payments` has one row per hold (`hold_id` is unique): `amount`, `status`, `created_at`, `mode`. That row keeps the latest payment status and the same environment as the hold. Its `amount` stays the ticket price.

`transaction_history` appends one row each time a checkout changes status: `hold_id`, `person_id`, `amount`, `status` (`open`, `confirming`, `paid`, `failed`, `cancelled`, `expired`), `kind`, `provider_ref`, `time`, `summary`, `mode`. `mode` is copied from the hold, so a later switch of the gateway environment does not move that checkout into the other total. The same status and summary are not written twice in a row. A checkout that already exists when the table is added gets one row for its current status. The admin list is `GET /api/admin/transactions`. Sandbox and production counts are separate.

`payout_accounts` is one row per person: `bank` (2–40), `account_name` (2–80), `account_number` (6–20 digits). `payouts` is one row per settled resale: `person_id` of the previous holder, `hold_id`, `ticket_id`, `amount` (the listing price, integer rupiah), `mode` (the hold's `sandbox` or `production`), `status` (`owed` or `sent`), `reference`, `time`, `sent_at`. `(ticket_id, hold_id)` is unique, so settling the same checkout twice does not create a second payout. The seller list and the admin list show only the active gateway mode. Sandbox and production are not added. Marking a payout sent requires a saved account, a reference, status `owed`, and a mode that matches the active gateway. The transfer is recorded here. No disbursement call is made. A resale that settled before this table existed has no payout row.

`history`: `ticket_id`, `type` (`issued`, `purchased`, `listed`, `resale`, `redeemed`), `time`, `summary`. The summary is the plain sentence on the ticket. A settled resale adds a second `resale` line with the listing price owed to the previous holder. That holder reads the ticket as `sold` in Past, with `payoutStatus` `owed` or `sent`. The current holder still reads `owned`.

`attempts`: `person_id`, `class_id`, `requested_quantity`, `outcome` (`allow`, `step-up`, `limit`), `allowed_quantity`, `group_id`, `time`. This feeds the organizer summary. It is not shown to other buyers.

## Planned chain tables

These rows are designed in [onchain](onchain.md) and do not exist yet. They keep the API and the program in agreement without putting personal data on-chain.

| Table | Contents |
| --- | --- |
| `chain_operations` | One intended transaction: id, kind, subject, payload hash, idempotency key, signature, status, attempts, slot, error, timestamps |
| `chain_events` | Indexed program events: signature, slot, block time, kind, ticket, order, payload, processed time |
| `chain_conflicts` | Reconciler mismatches: subject, MySQL state, chain state, detected time, resolution |
| `resale_orders` | One order: ticket, seller and buyer holder, `price_idr`, `escrow_amount`, mint, escrow account, fee, royalty, funding and settlement deadlines, stage, signature |
| `gate_keys` | Event, key id, public key, active window, retired time, compromised flag, signature |
| `scan_events` | Ticket, event, gate key, slice, scan id, result, offline flag, signature, submitted time |
| `cancellations` | Event, reason, decided by, decided at, chain signature, refund batch, status |

Planned `tickets` columns: `chain_state`, `chain_slot`, `last_signature`, `holder_pda`, `holder_version`, `redeemed_scan_id`, `refund_status`, `rate_version`, `idr_per_token`. Planned `classes` columns: `stablecoin_mint`, `stablecoin_decimals`, `idr_per_token`, `rate_version`, `platform_fee_bps`, `royalty_bps`, `royalty_account`. Planned `events` columns: `chain_cancelled_at`, `chain_cancel_signature`.

The current `tickets` and `holds` rows stay. A resale order points at the same ticket and the existing `holds.kind = resale`, so a resale does not create a second ticket or a second mint.

## Site

One row, `id = site`.

| Column | Contents |
| --- | --- |
| `title` | At most 80. Default `sorak` |
| `description` | At most 400. Default `Tickets for the audience, not for scalpers.` |
| `google_json` | `clientId`, `clientSecret`, `redirectUri` |
| `twilio_json` | `accountSid`, `authToken`, `from` |
| `otp_enabled` | `0` or `1`. Default `0` |
| `payment_json` | `active` is `midtrans` or `paymenku`. `platformFeeBps` is an integer from 0 to 1000. A missing value is 250, which is 2.5% of the ticket price. Midtrans keeps `serverKey`, `clientKey`, `isProduction`, `isSanitized`, `is3ds`, `integration` (`snap` or `api`), `paymentType`, and `apiChannel`. Paymenku keeps `baseUrl`, `token`, `webhookSecret`, `paymentChannel`, and `isProduction`. The `active` gateway is used at checkout; for Midtrans, `integration` chooses Snap or API, and API uses `paymentType` and `apiChannel`. `isProduction` on that gateway chooses `production` or `sandbox` for new checkouts |
| `download_url` | Optional `http` or `https` link, at most 300 characters. Empty keeps the header Download button, and that button opens the install prompt |
| `social_json` | Optional links for `instagram`, `tiktok`, `youtube`, `github`, `x`, and `facebook`. Each is empty or an `http` or `https` link of at most 300 characters. An empty value hides that footer icon |
| `smtp_json` | Outgoing mail: `host`, `port`, `username`, `password`, `from`, and `encryption` (`none`, `starttls`, or `tls`). Defaults to port `587` and `starttls` |
| `updated_at` | When the row was last saved |

The public read returns title, description, `otpEnabled`, `googleEnabled`, `paymentProvider`, `paymentReady`, `hasLogo`, `hasFavicon`, `downloadUrl`, and `social`. Gateway secrets stay on the admin read. `paymentReady` is true only when the active gateway has the keys it needs.

## What is not a table

| Item | Where it lives |
| --- | --- |
| Session cookie, impersonator cookie, pending cookie, OAuth state | Browser. The server row is `sessions` or `pending` |
| Admin theme | `localStorage` key `admin-theme` |
| Sidebar open or closed | Cookie `sidebar_state` |
| Rate-limit counts | Memory, or Redis when `REDIS_URL` is set |
| The mint and the frozen token account | The in-process ledger today; a public Solana cluster in the target build |
| One-time code plaintext when Twilio is empty | API log and `DATA_DIR/otp-outbox.log` |
| Site logo and favicon | `DATA_DIR/brand/logo.webp` and `DATA_DIR/brand/favicon.ico` |
