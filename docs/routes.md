# Pages and API

This map is the pages and the API those pages call. It follows the screens in the [release](release.md). Records are in [data](data.md).

Next.js pages proxy `/api` to the Axum API in `server/` (`API_URL`, default `http://127.0.0.1:8080`). Accounts, events, tickets, holds, payments, sessions, and site settings are stored in MySQL. When an event is published, the program mints one Token-2022 NFT per ticket on the in-process ledger. The token account stays frozen. Payment moves that NFT to the buyer, resale moves the same NFT, and door entry marks the ticket used without burning the NFT. Those transactions are not sent to a public Solana cluster.

There are two layouts. The client layout is English. Its skin is the sorak concert-stage look: white, electric blue `#0055FF`, night `#090D16`, Anton for titles, Inter Tight for the interface, and DM Mono for numbers. The admin layout is the shadcn/ui shell in [ui-admin](ui-admin.md), in the same palette and fonts. Which layout a page uses comes from the permission `surface` column: `client` (is-client) or `admin` (is-admin). Role names do not get their own layout or folder. The two shells do not wrap each other. The client screen contract is [ui-client](ui-client.md).

## Running

Start the API first, from `server/`:

```
cargo run
```

Then from `web/`:

```
npm install
npm run dev
```

Open `http://localhost:3000`. The API listens on port 8080. The default database is `mysql://root@127.0.0.1:3306/sorak`.

Site title, description, Google keys, Twilio keys, SMTP, and the one-time-code switch are read from the settings row in MySQL, not from the environment. The environment that remains is connection and process only: `HOST`, `PORT`, `DATABASE_URL`, `DATA_DIR`, `SESSION_COOKIE`, `CHAIN_MODE`, `SIM_ALLOW_RESET`, and `API_URL` in `web/`. `SITE_NAME`, `SITE_TAGLINE`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_REDIRECT_URI`, `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_FROM`, `SMS_WEBHOOK_URL`, `SMS_WEBHOOK_TOKEN`, `ORGANIZER_PHONES`, and `DOOR_PHONES` are no longer used.

From the repository root, for a server:

```
docker compose up -d --build
```

MySQL in compose uses the database `sorak`. Change the host port of the site with `PORT`.

Event times in the seed data are computed when that row is written. If a door or sale window looks wrong, restore the data (see below). Restore does not delete the settings row.

## Folder structure

```
web/src/app
  layout.tsx    html and body only
  (client)      client layout: user header, English, sorak stage skin
                home, events, login, register, verify phone,
                step-up, checkout, my tickets, wallet,
                organizer pages, door pages
  (admin)       admin layout: shadcn sidebar, no client header
    admin       dashboard, users, settings, roles
  api           old files; /api requests are proxied to server/
web/src/components
web/src/lib     types and the API client
```

Names in parentheses do not appear in the URL. There is no `(buyer)`, `(organizer)`, or `(door)` group. Those pages sit in `(client)`, and the header shows a link only when the account has the matching client permission. The admin layout does not render the client header.

## Accounts

Accounts live in MySQL, with the data that is not stored on the chain. Passwords are stored as a hash. The API never returns the hash or the password.

The seeder inserts four test accounts when the email is missing. Every one uses the password `password`:

| Email | Role | What it is for |
| --- | --- | --- |
| `admin@admin.com` | admin | Admin panel |
| `organizer@admin.com` | organizer | Organizer pages. Catalog events belong to this account |
| `door@admin.com` | door | Door scanner |
| `user@user.com` | buyer | Buying and the wallet |

The seeder does not overwrite the password or roles of an account that already exists. People on catalog tickets (Sari, Dewi, and the rest) stay so the states in this route map are visible. They are not a way to log in.

Login is email and password. There is no simulated-account button.

Manual registration collects name, email, phone, password, and a role of `buyer` or `organizer`, then opens `/verify-email`. That page is the only place the registration code is entered. Password login stays email and password, with no email code on that page. An account whose email is not verified yet is `409` with code `verify-email`, and only then does the login page show a link to `/verify-email`. The one-time-code switch lives in settings and defaults to off. While it is on, verifying the email continues to `/verify-phone`, except for an account with the admin role, which opens the session. While it is off, the email code opens the session. Password login still works for an account whose email is already verified, including the four test accounts. Google asks only for the phone when the switch is on, except for an admin, because Google already verified the email. A new Google account uses the role from the register link. An existing account keeps its roles.

A one-time code is a random 6 digits and is stored as a hash. It is valid only after it is requested, for 5 minutes, and 5 failures lock that request. Twilio is read from the settings JSON (`accountSid`, `authToken`, `from`). If any of those is empty, the phone code is written to the API log and to `data/otp-outbox.log`. Email codes are written there too. Google is read from the same kind of JSON (`clientId`, `clientSecret`, `redirectUri`). If the id or the secret is empty, the Google button returns to `/login?error=google`.

The session is the cookie named by `SESSION_COOKIE`. The default is `session`. The value is a random token, not a person id. The cookie is `httpOnly`, `SameSite=Lax`, and `Secure` in production. Remember me, on by default, sets `Max-Age` to 14 days. Turning it off omits `Max-Age`, so the browser drops the cookie when it closes. The server row still lasts 14 days. Google and the later email or phone check use the same choice. Every tab in the browser shares it. Login and register leave for the site when that cookie is already a live session. A second login, registration, email-code sign-in, or phone-code sign-in is `409` `You are already signed in.` Google returns to `/events` instead of starting another account. Logout deletes the token on the server. Signing in or out in one tab reloads the others. The `pending` cookie only marks a phone verification that is not finished.

Roles are stored on the account and in the permissions table. Roles are no longer read from the environment.

`POST /api/sim/reset` restores the event catalog and recreates any of the four test accounts that are missing. The settings row is not deleted. The endpoint exists when `SIM_ALLOW_RESET` is not `false`.

## Site settings

One row, `id = site`.

| Column | Contents |
| --- | --- |
| `title` | Site title. Shown in the user header and the page title |
| `description` | Site description |
| `google_json` | `{"clientId","clientSecret","redirectUri"}` |
| `twilio_json` | `{"accountSid","authToken","from"}` |
| `smtp_json` | `{"host","port","username","password","from","encryption"}` |
| `otp_enabled` | `0` or `1`. Default `0` |
| `payment_json` | `active` is `midtrans` or `paymenku`, plus that gateway's keys. Midtrans and Paymenku each have `isProduction`; Midtrans adds `integration` (`snap` or `api`), `paymentType`, and `apiChannel`. Checkout uses the `active` gateway and, for Midtrans, its `integration` and API fields. A new hold stores `sandbox` or `production` from that gateway |

`GET /api/settings/public` returns the title, the description, `otpEnabled`, `googleEnabled`, `paymentProvider`, `paymentReady`, `hasLogo`, `hasFavicon`, `downloadUrl`, and `social`. Secrets are not included. `GET` and `PUT /api/admin/settings` require `admin.settings` and return the full Google, Twilio, SMTP, and payment objects. `POST /api/admin/settings/logo` and `POST /api/admin/settings/favicon` need `edit-settings` and take a raw JPEG or PNG of at most 2 MB.

## Pages

The user-site top menu always shows Events. My tickets, Organizer, and Door appear only when the account has `tickets.buy`, `events.manage`, or `door.scan`. Admin appears when any permission has surface `admin` and opens the other layout. Opening an address without that permission returns home. `/admin` without an admin-surface permission also returns home. The screen contracts are [ui-client](ui-client.md) and [ui-admin](ui-admin.md).

| Route | Who | Contents |
| --- | --- | --- |
| `/` | Everyone | Title, tagline, three points, a link to events, and up to four coming-up cards |
| `/events` | Everyone | A photo gallery with a Grid or List switch and a sale-state filter. A grid tile is the cover with the name and lowest price under it. A tile or row opens a detail drawer: schedule, venue, lowest face price, and links to choose tickets or open the full page. Four events a page |
| `/events/[eventId]` | Everyone | Cover hero, schedule, sale window, a selectable card per class (remaining, per-person cap, resale cap in percent and rupiah), an order summary with quantity, rupiah total and buy, then resale listings |
| `/login` | Everyone | Email, password with an eye control, Remember me, and Login. Google, when its keys are set, sits below Login as Sign in with Google. No email code on this page. After a refused login, an unverified account links to `/verify-email` |
| `/register` | Everyone | Name, email, phone, password with an eye control, buyer or organizer, and Remember me. Sign up with Google sits below Register. Submit opens `/verify-email` |
| `/verify-email` | A manual registration waiting on the email code | Email and the code. Continue opens the site, or `/verify-phone` while the phone-code switch is on and the account is not an admin |
| `/verify-phone` | A registration still waiting on a phone | Phone number and phone code |
| `/admin` | Any permission with surface `admin` | Sale-path dashboard in [dashboards](dashboards.md). Counts are totals. A band the account cannot open is absent |
| `/admin/events` | `admin.catalog` | One page of events. Search, status filter, the same page sizes. Create and edit open a modal. Delete is beside edit and confirms in SweetAlert. Scheduled times can change after publish |
| `/admin/categories` | `admin.catalog` | One page of ticket categories (`classes`). Search, event filter, the same page sizes. Create and edit open a modal. Delete is beside edit on every row. The API deletes only a draft category that has no tickets |
| `/admin/tickets` | `admin.catalog` | One page of tickets. Search, event, category, and state filters. Create and edit open a modal. Delete is beside edit |
| `/admin/transactions` | `view-dashboard` | One page of checkout history. Search, status filter, the same page sizes. A sandbox row can be deleted. A production row cannot |
| `/admin/users` | `admin.users` | One page of users from the API. Search, multi-select role filter, show 10 / 50 / 100, pagination. Create and edit open a modal. Delete is beside edit and confirms in SweetAlert. The Verified switch activates a manual registration. Impersonate opens the site as that account |
| `/admin/settings` | `admin.settings` | In-place form: title, description, OTP switch, Google, Midtrans, Paymenku, and the one active gateway. Midtrans has Snap or API integration. Twilio and SMTP stay on the same form. No modal |
| `/admin/roles` | `admin.roles` | One page of roles from the API. Search, permission filter, the same page sizes, pagination. Create and edit open a modal. Delete is beside edit and confirms in SweetAlert |
| `/step-up` | `tickets.buy` | Short extra check. Pass continues to pay. Fail does not charge |
| `/checkout?hold=` | `tickets.buy` | Class, quantity, rupiah total, pay, cancel. Pay uses the active gateway, Midtrans or Paymenku. The chain records the ticket only after that rupiah payment is confirmed. A paid or confirming hold opens My tickets |
| `/my-tickets` | `tickets.buy` | Upcoming and past tickets. A pending ticket has no second pay button. `/wallet` opens this page |
| `/wallet/[ticketId]` | Holder with `tickets.buy` | Number, class, name, uniqueness line, history, and a QR that is locked before the doors, rotating inside the window, and crossed out after the event or a successful scan. Sell when allowed. The mint address opens the local ledger at `http://127.0.0.1:8080/rpc` today. The target public proof is in [onchain](onchain.md) |
| `/wallet/[ticketId]/sell` | Holder with `tickets.buy` | Price, maximum, reject above the cap |
| `/organizer` | `events.manage` | Sale path for this account's events, then cover cards with a draft or published filter, and a create button. The path is in [dashboards](dashboards.md) |
| `/organizer/events/new` | `events.manage` | Draft form and publish, with a rupiah cap preview |
| `/organizer/events/[eventId]/edit` | `events.manage` | Edit a draft, or edit the description and tighten the cap after publish |
| `/organizer/events/[eventId]` | `events.manage` | Totals, the per-category stock table with sell-through bars, and an attempt summary. No phone numbers |
| `/door` | `door.scan` | Pick an event. Four cards a page |
| `/door/[eventId]` | `door.scan` | The camera fills the wide column with a viewfinder. A popup says Scan succeeded or Scan failed. A valid ticket is admitted for its own event. The result panel beside it shows Admit, Already used, Code expired, or Not valid |

States that can be seen without changing data:

| State | Where |
| --- | --- |
| Sale not open yet | Seminar Pagi |
| Quota gone, listings remain | Festival Selatan |
| Sale closed, door open | Turnamen Kampus, Sari's ticket `SRK-5001` |
| Over the per-person cap | Dewi at Konser Utara, Regular class |
| Step-up | Wira buying a ticket that is still available |
| Quantity limited | Sari asks for 4 Regular tickets (she already holds 3) |
| Confirming write | Sari's wallet, `SRK-1007` |
| Code not shown yet | Sari's Konser Utara ticket |
| Own listing, no code | `SRK-1006` |
| Already used | Pameran Lama, `SRK-6001` |

## Endpoints

Every response is JSON. Errors: `{ "error": "...", "code": "..." }`. `code` is present only on some refusals (`step-up`, `early`, `hidden`, `redeemed`). A 429 means the attempt limit was hit. `Retry-After` comes with it.

The `next` parameter on the login page is accepted only when it is a path on this site, for example `/wallet`, not an external address.

### Session and person

| Method | Path | Body | Result |
| --- | --- | --- | --- |
| POST | `/api/auth/login` | `{ "email", "password", "remember"? }` | `{ "person" }` and a cookie. `remember` defaults to true and sets `Max-Age` to 14 days. `false` omits `Max-Age`. A wrong password is 401. An existing session is 409. An unverified email is 409 `Verify the email first.` with code `verify-email`. The login page links to `/verify-email`. The page opens `/admin` when the account has `view-dashboard` and the address had no `next` path. A `next` path that was asked for is kept |
| POST | `/api/auth/register` | `{ "displayName", "email", "phone", "password", "role" }` | `{ "sent": true }` and an email code. `role` is `buyer` or `organizer`. Anything else is 400 `Choose buyer or organizer.` |
| POST | `/api/auth/email/otp` | `{ "email" }` | `{ "sent": true }` for an account whose email is already verified. 409 when that email is not verified yet |
| POST | `/api/auth/email/signup` | `{ "email" }` | `{ "sent": true }` for a manual registration that is still unverified. 404 when the email is not registered. 409 when it is already verified |
| POST | `/api/auth/email/verify` | `{ "email", "code", "remember"? }` | A session, or `needPhone` plus the `pending` cookie. `remember` defaults to true |
| POST | `/api/auth/phone/otp` | `{ "phone" }` | `{ "sent": true }`. Requires the pending cookie |
| POST | `/api/auth/phone/verify` | `{ "phone", "code", "remember"? }` | `{ "person" }` and a session cookie. `remember` defaults to true |
| GET | `/api/auth/pending` | - | The email and phone still waiting |
| GET | `/api/auth/google` | `role` and `remember` query, optional | Redirect to Google, or `/login?error=google`. A new account is `organizer` only when `role=organizer`. Otherwise it is `buyer`. `remember=0` makes the later session cookie end when the browser closes |
| GET | `/api/auth/google/callback` | `code`, `state` | A session, or `/verify-phone` when the account is not an admin |
| DELETE | `/api/auth/session` | - | Logout. Body `{ "loggedOut": true }` |
| GET | `/api/me` | - | `{ "person", "permissions", "impersonating" }`. `person` is null when signed out. `permissions` is `{ "key", "surface" }[]` for that account. `surface` is `client` or `admin`. `impersonating` is true while `impersonator` still belongs to an account with an admin-surface permission |
| PATCH | `/api/me` | `{ "displayName", "email", "phone", "password" }` | Updates the signed-in account. An empty password keeps the current hash. Roles do not change |
| GET | `/api/settings/public` | - | Title, description, `otpEnabled`, `googleEnabled`, `paymentProvider`, `paymentReady`, `hasLogo`, `hasFavicon`, `logoVersion`, `faviconVersion`, `downloadUrl`, `social` |
| GET | `/api/brand/logo` | - | The compressed WebP logo, or 404 |
| GET | `/api/brand/favicon` | - | The compressed ICO favicon, or 404 |
| POST | `/api/step-up` | `{ "pass": true \| false }` | `{ "passed" }` |

`person` contains id, email, phone, name, email status, phone status, and roles. It does not contain the password or the hash. The name saved at registration is the name staff read at the door.

### Admin

Every call needs the cookie and the permission named below. Without the permission: 403. Error text on these routes is English.

Users and roles are listed by the server. The client sends the query and renders that page. It does not filter or page a full dump.

Shared query:

| Query | Rule |
| --- | --- |
| `q` | Search text, trimmed, at most 80 characters. Empty matches everything. Match is case-insensitive |
| `page` | Integer, first page is `1`. Default `1`. Below `1` is 400 |
| `pageSize` | `10`, `50`, or `100`. Default `10`. Any other value is 400 |

A page past the end returns an empty list and the real `total`. Changing search, filter, or page size on the client goes back to page 1.

| Method | Path | Body or query | Result |
| --- | --- | --- | --- |
| GET | `/api/admin/settings` | - | Title, description, OTP, `downloadUrl`, `social`, `hasLogo`, `hasFavicon`, Google object, Twilio object, SMTP object, payment object |
| PUT | `/api/admin/settings` | the same fields | The `site` row is saved from the settings page. No modal |
| POST | `/api/admin/settings/logo` | raw JPEG or PNG, at most 2 MB | Stores a compressed WebP and returns `{ "hasLogo": true }` |
| POST | `/api/admin/settings/favicon` | raw JPEG or PNG, at most 2 MB | Stores a compressed ICO and returns `{ "hasFavicon": true }` |
| GET | `/api/admin/users` | `q`, `role`, `page`, `pageSize` | `{ "users", "page", "pageSize", "total" }`. `q` matches name, email, or phone. `role` is empty or a comma-separated list of role keys. An account is kept when it has any listed role. Empty `role` is every account. An unknown key is 400. More than 20 keys is 400. Order is display name, then id. Each user includes `enabled` and `emailVerified` |
| POST | `/api/admin/users` | `{ "displayName", "email", "phone", "password", "roles" }` | Creates the account from the user modal. Password is required and stored as a hash |
| PATCH | `/api/admin/users/[personId]` | `{ "displayName", "email", "phone", "password", "roles" }` | Saves the user modal. An empty or omitted password keeps the current hash. One admin must remain |
| POST | `/api/admin/users/[personId]/active` | `{ "active": true \| false }` | Needs `edit-user`. `true` verifies the email and the phone so a manual registration can sign in. `false` clears the email verification and signs that account out. Your own account stays verified. A missing boolean is 400 |
| DELETE | `/api/admin/users/[personId]` | - | Deletes after confirmation from the row. Refused for the last admin, and when a ticket, an open or confirming checkout, or an event still points at the account. A finished checkout (paid, failed, cancelled, or expired) does not block it. Deleting the account also removes those finished holds, their payment rows, and their transaction history |
| POST | `/api/admin/users/bulk` | `{ "action", "ids" }` | `action` is `delete`, `enable`, or `disable`. `ids` is 1 to 100 user ids. Delete needs `delete-user`. Enable and disable need `edit-user`. Returns `{ "done", "skipped" }`. A skipped row is `{ "id", "error" }`. Disable signs that account out. Your own account and the last enabled admin stay on |
| POST | `/api/admin/users/[personId]/impersonate` | - | Requires `admin.users`. Issues a session for that account, sets `session` to it, and keeps the admin session in `impersonator`. The response is `{ "person", "impersonating": true }` and does not include the token |
| POST | `/api/admin/impersonate/stop` | - | Requires the `impersonator` cookie to still be an admin session. Restores `session` to that admin session, deletes the temporary session, and clears `impersonator` |
| GET | `/api/admin/roles` | `q`, `permission`, `page`, `pageSize` | `{ "roles", "page", "pageSize", "total" }`. Each role is `{ "role", "permissions", "userCount", "enabled" }`. Each permission is `{ "key", "surface" }`. `surface` is `client` or `admin`. `q` matches the role key. `permission` keeps roles that include it. Order is the role key |
| POST | `/api/admin/roles` | `{ "role", "permissions" }` | Creates a role from the role modal. The key is letters, digits, and hyphens, at most 40 characters, and must be new |
| PATCH | `/api/admin/roles/[role]` | `{ "permissions" }` | Replaces that role's permissions from the role modal. The key is not renamed |
| DELETE | `/api/admin/roles/[role]` | - | Deletes after confirmation from the row. Refused for the `admin` role, and when `userCount` is not 0 |
| POST | `/api/admin/roles/bulk` | `{ "action", "ids" }` | Same shape as the user bulk route. Delete needs `delete-role`. Enable and disable need `edit-role`. The `admin` role stays enabled and cannot be deleted. A disabled role grants nothing until it is enabled again |
| GET | `/api/admin/events` | `q`, `status`, `page`, `pageSize` | `{ "events", "organizers", "page", "pageSize", "total" }`. `q` matches name or venue. `status` is empty, `draft`, or `published`. Any other status is 400. Order is name, then id. Each event includes organizer name, category count, ticket count, and `enabled`. `organizers` is `{ "id", "name" }` for accounts with the organizer role |
| POST | `/api/admin/events` | `{ "name", "description", "venue", "artwork", "organizerId", "start", "end", "doorTime", "saleOpen", "saleClose" }` | Creates a draft. `organizerId` must be an account with the organizer role. Does not mint |
| PATCH | `/api/admin/events/[eventId]` | `{ "name", "description", "venue", "artwork", "start", "end", "doorTime", "saleOpen", "saleClose" }` | Saves the event modal, including scheduled times after publish. Status and organizer do not change. Does not mint |
| DELETE | `/api/admin/events/[eventId]` | - | Deletes after confirmation from the row. Refused when a ticket is sold, listed, held, or redeemed, or a hold is open, confirming, or paid |
| POST | `/api/admin/events/bulk` | `{ "action", "ids" }` | Same shape as the user bulk route. Delete needs `delete-event`. Enable and disable need `edit-event`. A disabled event leaves the public list, the event page, and the door list |
| GET | `/api/admin/categories` | `q`, `event`, `page`, `pageSize` | `{ "categories", "page", "pageSize", "total" }`. `q` matches the category name. `event` is empty or one event id. An unknown id is 400. Order is event name, then category name. Each category includes `enabled` |
| POST | `/api/admin/categories` | `{ "eventId", "name", "quantity", "facePrice", "perPersonLimit", "resaleAllowed", "capPercent" }` | Adds a category to a draft event. Refused when the event is published or already has 8 categories |
| PATCH | `/api/admin/categories/[categoryId]` | the same fields except `eventId` | Saves the category modal. After tickets are issued, quantity, face price, and the per-person limit are refused when they differ. A higher cap is refused. Turning resale back on is refused |
| DELETE | `/api/admin/categories/[categoryId]` | - | Deletes after confirmation from the row. Refused unless the event is a draft and the category has no tickets and no holds |
| POST | `/api/admin/categories/bulk` | `{ "action", "ids" }` | Same shape as the user bulk route. Delete needs `delete-category`. Enable and disable need `edit-category`. A disabled category is hidden from the public event and cannot be bought |
| GET | `/api/admin/tickets` | `q`, `event`, `category`, `state`, `page`, `pageSize` | `{ "tickets", "holders", "page", "pageSize", "total" }`. `q` matches the ticket number. `event` and `category` are empty or one id. `state` is empty or `issued`, `held`, `owned`, `listed`, `redeemed`. An unknown value is 400. Order is ticket number. Each ticket includes `id`, `holderId`, and `enabled`. `holders` is `{ "id", "name", "email" }` |
| POST | `/api/admin/tickets` | `{ "categoryId", "state", "holderId", "listingPrice" }` | Adds a ticket to a published category. The new seat is past the minted set, so `issued` is refused. `owned`, `listed`, `held`, and `redeemed` need a holder. A listing needs a price inside the cap, and resale must be on. Does not mint |
| PATCH | `/api/admin/tickets/[ticketId]` | `{ "state", "holderId", "listingPrice" }` | Saves the ticket modal. A held ticket cancels its checkout first: a lapsed one is marked expired, a live one cancelled. Held tickets without a checkout return to `issued`, or `listed` after a resale hold. `issued` is allowed only for a minted seat that has not been sold |
| DELETE | `/api/admin/tickets/[ticketId]` | - | Deletes after confirmation from the row. A held ticket cancels its checkout first, lapsed or live, then the row is removed |
| POST | `/api/admin/tickets/bulk` | `{ "action", "ids" }` | Same shape as the user bulk route. Delete needs `delete-ticket`. Enable and disable need `edit-ticket`. A disabled ticket is not sold and does not scan. Disabling a held ticket cancels its checkout first |
| GET | `/api/admin/dashboard` | - | Needs `view-dashboard`. The sale-path totals in [dashboards](dashboards.md). Keys for a band the session cannot see are omitted. No SMTP password, gateway secret, or chain secret |
| GET | `/api/admin/transactions` | `q`, `status`, `mode`, `page`, `pageSize` | Needs `view-dashboard`. `{ "transactions", "page", "pageSize", "total", "mode", "sandbox", "production" }`. `q` matches the buyer name, email, event, category, checkout id, or summary. `status` is empty or `open`, `confirming`, `paid`, `failed`, `cancelled`, `expired`. `mode` is empty, `sandbox`, or `production`. Empty uses the active gateway's environment. The admin screen leaves `mode` empty, so the list and its total follow the payment setting in use. An unknown status or environment is 400. `total` counts only `mode`. `sandbox` and `production` stay on the JSON for that same search and status, and they are not added together. Order is newest first. Each row is `{ "id", "time", "status", "kind", "amount", "summary", "holdId", "buyerName", "buyerEmail", "eventName", "categoryName", "reference", "mode" }` |
| DELETE | `/api/admin/transactions/[transactionId]` | - | Needs `view-dashboard`. Deletes that sandbox history row. When it was the last line for that checkout, the sandbox hold and its payment row go too, and a ticket still held by it returns to stock. A production row is 409 `A production transaction stays.` |
| GET | `/api/admin/payouts` | `q`, `status`, `page`, `pageSize` | Needs `view-dashboard`. `{ "payouts", "page", "pageSize", "total", "mode", "owed", "sent" }`. The list, `total`, `owed`, and `sent` follow the active gateway mode only. `q` matches the seller name, email, event, ticket number, bank, or reference. `status` is empty, `owed`, or `sent`. An unknown status is 400. Order is newest first. Each row is `{ "id", "time", "status", "amount", "sellerName", "sellerEmail", "eventName", "ticketNumber", "bank", "accountName", "accountNumber", "reference", "sentAt", "mode" }`. The account number is the seller's saved destination, so the admin can transfer it. An empty destination is null |
| POST | `/api/admin/payouts/[payoutId]/send` | `{ "reference" }` | Needs `view-dashboard`. Marks that payout `sent` and stores the reference. Refused when it is already sent, when the seller has no bank account, when the reference is empty, or when the row's mode is not the active gateway mode. It does not call the gateway |

Known permissions, and the `surface` stored on every row of that key:

| Permission | Surface |
| --- | --- |
| `admin.users` | `admin` |
| `admin.settings` | `admin` |
| `admin.roles` | `admin` |
| `admin.catalog` | `admin` |
| `events.manage` | `client` |
| `door.scan` | `client` |
| `tickets.buy` | `client` |
| `view-dashboard` | `admin` |
| `view-event`, `create-event`, `edit-event`, `delete-event`, `open-event` | `admin` |
| `view-category`, `create-category`, `edit-category`, `delete-category` | `admin` |
| `view-ticket`, `create-ticket`, `edit-ticket`, `delete-ticket` | `admin` |
| `view-user`, `create-user`, `edit-user`, `delete-user`, `impersonate-user` | `admin` |
| `view-role`, `create-role`, `edit-role`, `delete-role` | `admin` |
| `view-settings`, `edit-settings` | `admin` |

A permission outside that set is 400. The same key always has the same surface. Seeded roles: `admin`, `organizer`, `door`, `buyer`. Defaults: admin holds the four area permissions and, on the next request, every action permission above. Organizer holds `events.manage`, door holds `door.scan`, buyer holds `tickets.buy`. The `admin` role cannot lose `admin.users`, `admin.settings`, `admin.roles`, or `admin.catalog`. The action checkboxes can be cleared. A list is allowed when the account has any action for that record, and a write requires the matching action (`create-event` for a new event, `edit-ticket` for a ticket change, and the same pattern for the rest). `open-event` opens the doors. A new role may be granted any known permission. The `permissions` table columns are `role_name`, `permission`, and `surface`.

The user modal fields are name, email, phone, password, and roles. The role modal fields are the role key (create only) and the permission checks. Both modals have save, cancel, and, when editing, a confirmed delete. The settings form stays on the page.

### Public events

| Method | Path | Result |
| --- | --- | --- |
| GET | `/api/events` | Cards for published events. Each card includes `hasImage`. `/events` shows four of these cards at a time |
| GET | `/api/events/[eventId]` | Detail, classes (remaining, sold, held, listed, admitted, sale phase), and listings under the cap |
| GET | `/api/events/[eventId]/image` | The cover bytes when `artwork` is `image/jpeg`, `image/png`, `image/webp`, or `image/gif`. Published events are public, send an `ETag`, and answer `304` when `If-None-Match` repeats it. A draft image is returned only to its organizer or someone who can edit events, and stays private |

When the caller is signed in, each class includes `ownedByViewer` for the per-person cap. A listing includes `mine` when it belongs to the caller. The seller's phone number is not sent.

### Buy and pay

| Method | Path | Body | Result |
| --- | --- | --- | --- |
| POST | `/api/checkout/screen` | `{ "classId", "quantity" }` or `{ "ticketId" }` for a listing | `allow`, `step-up`, or `limit`, plus a message and the allowed quantity |
| POST | `/api/checkout/holds` | The same body, with a quantity that matches the screen result | A 10-minute hold. The ticket moves to `held` |
| GET | `/api/checkout/holds/[holdId]` | - | Checkout summary |
| DELETE | `/api/checkout/holds/[holdId]` | - | Cancel. A primary ticket becomes available again. A listing goes back on sale |
| POST | `/api/checkout/holds/[holdId]/payment` | - | Refused. Payment is in rupiah |
| POST | `/api/checkout/holds/[holdId]/pay` | `{ "result": "success" \| "fail" \| "confirming" }` | Test settlement only. A `publicKey` or `transaction` is refused with `Payment is in rupiah.` |
| POST | `/api/checkout/holds/[holdId]/gateway` | `{ "origin" }` | Starts the active gateway for the rupiah amount. Midtrans Snap returns a Snap token; Midtrans API returns a redirect URL. Paymenku returns a redirect URL. Missing keys return `Online payment is not configured.` |
| POST | `/api/checkout/holds/[holdId]/confirm` | - | Asks the active gateway whether this hold is paid, then records the ticket |
| POST | `/api/payments/midtrans` | Midtrans notification JSON | Checks the SHA-512 signature and the amount, then records the ticket |
| POST | `/api/payments/paymenku` | Paymenku JSON, `X-PaymenKu-Timestamp`, `X-PaymenKu-Signature` | Checks the HMAC, then asks Paymenku for the status and the amount |
| POST | `/api/checkout/holds/[holdId]/retry` | - | Finishes a write that was still confirming |

A primary purchase is refused outside the sale window. A listing can still be bought until the event ends, as long as the ticket is not `redeemed`.

Simulated screening, in order:

1. The request is over remaining stock or over the per-person cap: `limit`.
2. A phone ending in `99` that has not passed step-up: `step-up`.
3. Otherwise: `allow`.

A hold is refused when that account has not passed a required step-up, so the step cannot be skipped.

### Wallet and resale

| Method | Path | Body | Result |
| --- | --- | --- | --- |
| GET | `/api/wallet/tickets` | - | `{ "upcoming", "past" }`. A ticket the signed-in fan resold is in `past` with `state` `sold`, `payoutStatus` `owed` or `sent`, and `payoutAmount`. The door code is omitted. The current holder still sees `owned` |
| GET | `/api/wallet/tickets/[ticketId]` | - | Detail, history, code state |
| GET | `/api/wallet/tickets/[ticketId]/code` | - | `{ "payload", "fallback", "expiresAt" }` only for the owner, state `owned`, inside the door window |
| POST | `/api/tickets/[ticketId]/listing` | `{ "price" }` | A price above the cap is refused here too |
| DELETE | `/api/tickets/[ticketId]/listing` | - | Cancel a listing that checkout does not already hold |
| GET | `/api/payouts` | - | Needs `tickets.buy`. `{ "mode", "owed", "sent", "account", "rows" }` for the signed-in seller. `mode`, `owed`, `sent`, and `rows` are the active gateway mode only. `account` is `{ "bank", "accountName", "accountNumber" }` or null. Each row is `{ "id", "amount", "status", "time", "ticketNumber", "sentAt", "reference", "eventName" }` |
| PUT | `/api/payouts` | `{ "bank", "accountName", "accountNumber" }` | Needs `tickets.buy`. Saves that seller's one bank account. `bank` is 2–40 characters, `accountName` is 2–80, and `accountNumber` is 6–20 digits. Returns the same shape as the GET |

The QR changes every 30 seconds. Payload shape: `SRK.[ticket-number].[time-slice]`. A code from the previous slice is rejected as expired. The door has no typed field. Door staff or an admin can open the doors immediately with `POST /api/door/events/[eventId]/open`. The target signed payload is `SRK2.<cluster>.<program>.<event>.<ticket>.<scan_id>.<slice>.<key_id>.<signature>`, defined in [onchain](onchain.md).

A listing priced above the class cap that is in force is not shown and cannot be bought. A cap that has already been lowered is the one that applies.

### Organizer

| Method | Path | Result |
| --- | --- | --- |
| GET | `/api/organizer/dashboard` | Needs `events.manage`. Totals for this account only: draft and published events, ticket states, the risk sentence, and `nextDoor` or `null`. Shape is in [dashboards](dashboards.md) |
| GET | `/api/organizer/events` | Events owned by the account |
| POST | `/api/organizer/events` | Save a draft |
| GET | `/api/organizer/events/[eventId]` | The event for the form |
| PATCH | `/api/organizer/events/[eventId]` | Edit a draft, or after publish only the description, the cover marker, turning resale off, and lowering the cap |
| POST | `/api/organizer/events/[eventId]/image` | Raw JPEG, PNG, WEBP, or GIF, at most 1.5 MB. JPEG, PNG, and WEBP are stored as WebP with the longer side at most 1600 pixels. GIF is stored as GIF. `artwork` becomes that stored type |
| POST | `/api/admin/events/[eventId]/image` | The same upload for someone who can edit events |
| POST | `/api/organizer/events/[eventId]/publish` | Publish once. A second publish does not add tickets |
| GET | `/api/organizer/events/[eventId]/overview` | Counts per class and a summary sentence |

Event body: `name`, `description`, `venue`, `start`, `end`, `doorTime`, `artwork`, `saleOpen`, `saleClose`, and `classes`. `artwork` stays a short marker. A cover is uploaded separately; clearing `artwork` deletes the file. Each class: `name`, `quantity`, `facePrice`, `perPersonLimit`, `resaleAllowed`, `capPercent` (required and at least 100 when resale is on).

Publish is refused when quantity is below 1, price is below 1, the resale cap is missing or below 100, the sale does not close after it opens, or the door time is after the event ends.

### Door

| Method | Path | Body | Result |
| --- | --- | --- | --- |
| GET | `/api/door/events` | - | Published events, ordered by door time. Each card has `id`, `name`, `venue`, `start`, `end`, `doorTime`, `hasImage`, `soldOut`, and `phase`. No price. `/door` shows four of these cards at a time |
| POST | `/api/door/events/[eventId]/open` | - | Sets the door time to now when the event has not ended. Door staff or an admin with the catalog may call it |
| POST | `/api/door/events/[eventId]/scans` | `{ "code" }` | `admit`, `already_used`, `expired`, or `not_valid`. The code is the current QR payload. A bare number is not valid. A real ticket is checked against its own event, whichever scanner page is open |

`admit` returns the event, the name, and the class, then marks the ticket `redeemed`. A second scan of a code that is still showing returns `already_used`. Outside that ticket's door window the result is `not_valid`.

### Planned on-chain endpoints

Not implemented. The full target is in [onchain](onchain.md).

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/api/wallet/tickets/[ticketId]/proof` | Program account, signature, explorer link, and a read-back comparison |
| GET | `/api/wallet/tickets/[ticketId]/proof/verify` | Re-read the program account and compare with MySQL |
| POST | `/api/tickets/[ticketId]/resale/quote` | Fixed rate, fee, royalty, and stablecoin amount for the rupiah display |
| POST | `/api/tickets/[ticketId]/resale/fund` | Fund the resale escrow and hold the ticket for that buyer |
| POST | `/api/tickets/[ticketId]/resale/settle` | Permissionless settlement, also used by the worker |
| POST | `/api/tickets/[ticketId]/resale/refund` | Permissionless refund after the deadline or a cancellation |
| POST | `/api/tickets/[ticketId]/resale/cancel` | Seller cancels before funding |
| POST | `/api/admin/events/[eventId]/cancel` | Write the cancellation row and submit `cancel_event` |
| POST | `/api/admin/gate-keys` | Register or rotate a gate key for an event |
| POST | `/api/admin/gate-keys/[keyId]/retire` | Retire a key normally, or mark it compromised to invalidate every slice |
| GET | `/api/admin/chain/operations` | Pending and failed chain operations |
| POST | `/api/admin/chain/operations/[operationId]/retry` | Retry one operation with the same id |
| GET | `/api/admin/chain/conflicts` | Reconciler mismatches and their resolution |
| POST | `/api/admin/chain/conflicts/[conflictId]/resolve` | Record an admin decision after review |

### Simulation

| Method | Path | Result |
| --- | --- | --- |
| POST | `/api/sim/reset` | The event catalog is recomputed from the current time. Missing test accounts are inserted again. Site settings are not deleted. Sessions and unused codes are cleared. Present when `SIM_ALLOW_RESET` is not `false` |

## Permissions

| Role | Default permission | May | May not |
| --- | --- | --- | --- |
| Buyer | `tickets.buy` | My tickets, buy, resale, step-up | Publish an event, scan, open the admin panel |
| Organizer | `events.manage` | Draft, publish, overview of their own events | My tickets and buy, someone else's event, the admin panel |
| Door staff | `door.scan` | Event list and scan | Change a price, my tickets, buy, the admin panel |
| Admin | `admin.users`, `admin.settings`, `admin.roles`, `admin.catalog` | Dashboard, paged users, in-place settings, paged roles, and the event, category, and ticket lists | Buy and scan, unless that role is also checked |

One account may hold more than one role. Pages follow the permission, not the role name alone. Without a cookie, an endpoint that needs an account returns 401.

Field validation, list filters, rate limits, cookies, and response headers are specified in [guards](guards.md). This file does not restate them.
