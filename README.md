# sorak

**Tickets for fans, not for scalpers.**

sorak is an event ticketing site for Indonesia. Buyers pay in rupiah, keep tickets in an ordinary wallet, and show a code at the door. Each seat is one program account with a supply of one. Resale on sorak cannot go above the cap the organizer set.

There is no AI in this build. Checkout does not score a buyer, cluster accounts, or ban anyone from a model. A purchase is allowed, limited by the per-person cap and remaining stock, or — only when the phone number ends in `99` — sent to a short extra check the buyer completes before the hold. That rule is a stand-in, not a risk model.

The sale rules run inside the API. `CHAIN_MODE` other than `memory` exits, and a fan is never asked for a wallet or a seed phrase. When `DEVNET_RPC` is set, opening a ticket also writes one frozen Token-2022 NFT to Solana devnet (supply 1, decimals 0, mint authority revoked) and the ticket page links to it on the explorer. That public copy is built by the `contracts/` crate. It is not the in-process program that enforces the cap. The fuller public-chain design is [docs/onchain.md](docs/onchain.md). It is not what the server runs.

## What a sale does

1. An organizer publishes an event: ticket quantity, face price, a per-person cap, and a resale cap (for example 110% of face value). Publish mints one frozen token per seat and revokes mint authority. A second publish of the same seat does not mint again.
2. A buyer registers with email, password, and a display name. That name is what door staff see. The password is stored as a hash.
3. Checkout holds specific tickets for 10 minutes. Cancel, failure, or expiry returns a primary ticket to stock. Paying the same hold again does not create a second ticket.
4. The buyer pays in rupiah through the gateway chosen in admin settings: Midtrans (Snap, or the Core API) or Paymenku. The ticket is assigned only after that gateway confirms the amount. A request that carries a wallet `publicKey` or a signed `transaction` is refused.
5. Resale stays on sorak, at or below the stored cap. The same ticket number moves to the new holder. The seller cannot buy their own listing. While a ticket is listed, its door code is hidden.
6. Inside the door window, the holder gets a signed QR. Staff scan it once. A second scan is already used. A redeemed ticket stays redeemed. The token is not burned.

The event page shows how many tickets remain. A waiting room, a draw, and a waitlist are described in the product notes and are not part of this site. Redis counts rate limits. It does not hold a queue.

## Accounts

Password login is the normal way in. Email and phone codes, and Google sign-in, are optional and come from the settings row.

- Registration always asks for an email code before a session exists. With SMTP host and from-address set, the code is emailed. Otherwise it is appended to the API log and to `DATA_DIR/otp-outbox.log`. It is not returned in JSON.
- The one-time-code switch defaults to off. Off: the email code is enough, and the session opens. On: a phone code follows, except for an admin. Phone codes use Twilio when it is configured, and the same log when it is not.
- Google appears only when a client id and secret are saved. An empty Google config sends the button back to `/login?error=google`.

An empty database is filled with the demo catalog, and those seats are minted into the in-process ledger. The seeder also inserts four logins when the email is missing. Each password is `password`:

| Email | Role |
| --- | --- |
| `admin@admin.com` | Admin |
| `organizer@admin.com` | Organizer |
| `door@admin.com` | Door |
| `user@user.com` | Buyer |

## Door codes

A ticket number is not a ticket. The live QR is:

`SRK2.<cluster>.<program>.<event>.<ticket>.<scan>.<slice>.<key>.<signature>`

The API signs that payload with an Ed25519 key. The message binds the in-memory cluster, the program id, the event vault address, and the ticket account. The slice changes every 30 seconds. The previous slice is accepted only during the first 5 seconds of the next window. Anything older is expired. A future slice, a tampered signature, or the old unsigned `SRK.<ticket-number>.<slice>` form is not valid.

The six-digit backup is an HMAC of the ticket id and the current slice, under the same gate secret. The hash in the public landing page is a preview. It does not open the door.

The signing key is created at `DATA_DIR/gate.key` (mode `0600`) the first time the API starts, unless an admin has saved a Solana secret on the Chain settings tab. A blank secret on save keeps the current key. The public settings response never includes that secret. The wallet proof route compares the in-memory program account with the MySQL row and says whether they match. It does not link to an explorer.

Door staff, or an admin with the catalog permission, can open an event's doors early. Scan results are admit, already used, expired, or not valid.

## Payments

Admin settings pick one active gateway. The other gateway's keys stay saved and unused.

| Gateway | What checkout does |
| --- | --- |
| Midtrans Snap | Returns a Snap token. The browser opens the Snap script for the sandbox or production host. |
| Midtrans Core API | Charges the hold. Bank transfer and the other non-redirect types return payment instructions (bank, virtual account, bill key, or a code). A second charge of the same hold reloads that existing charge instead of failing the page. |
| Paymenku | Sends the buyer to the provider and settles from the signed notification or the confirm call. |

Notifications check the provider signature and the paid amount against the hold. `POST /api/checkout/holds/{id}/pay` with `result` of `success`, `fail`, or `confirming` is the test settlement. It does not call a gateway.

## Two sites

The client site and the admin panel are the only layouts. Buyer, organizer, and door pages share the client layout. A permission's `surface` column (`client` or `admin`) chooses the shell. Both layouts are English.

The client skin is white, electric blue `#0055FF`, night `#090D16`, Anton, Inter Tight, and DM Mono. The admin shell is shadcn, dark by default, with the theme stored in the browser.

Users, roles, events, and categories are edited in dialogs. Those lists are paged, searched, and filtered by the API. Tickets are read-only. An admin with `admin.users` can impersonate an account and return from the `impersonator` cookie.

## Stack

| Layer | What it is |
| --- | --- |
| Web | Next.js, React, TypeScript, Tailwind. Proxies `/api` to `API_URL`. |
| API | Rust, Axum. Accounts, holds, rupiah checkout, door signing, and the only caller of the program. |
| Program | Anchor crate `contracts/` (`sorak`), run in-process with `solana-program-test`. Program id `JBa9UsZ1istFC3GMrNr7rp1RWJWBqrAv2E5jX7sHyfHB`. |
| MySQL 8 | The record that survives a restart: people, sessions, events, tickets, holds, payments, settings. |
| Redis 7 | Shared rate-limit counters when `REDIS_URL` is set. Not sessions, not tickets, not one-time codes. |
| Ledger | A new in-memory ledger on every API start. Startup replays saved tickets into it. Reset does not clear it, so the same seats are not minted twice. |

The hot key can submit a legal instruction. It is not the token owner. Tokens stay frozen in a program account and move only on a primary sale or a capped resale.

## Run

From the repository root, on a server:

```bash
docker compose up -d --build
```

The site is published on host port `${PORT:-3001}`. The API listens on 8080 inside the compose network and is not published to the host. The web container calls it at `http://api:8080`. That proxy URL is fixed when the web image is built, so a change needs another `docker compose up -d --build`. MySQL and Redis are not published. The sample root password `sorak` is for a private machine. Set `SIM_ALLOW_RESET=false` on a server (that is the compose default). `POST /api/sim/reset` is off in that case. Reset never deletes site settings.

On a laptop, start MySQL, then:

```bash
cp server/.env.example server/.env
cargo run --manifest-path server/Cargo.toml
```

```bash
cd web && npm install && npm run dev
```

`web/` proxies `/api` to `API_URL`, which defaults to `http://127.0.0.1:8080`. Start the API first. With `REDIS_URL` empty, rate limits stay in the API process and disappear on restart.

Tests: `cargo test` in `contracts/`, and `cargo test --bin sorak-server` in `server/`. The server package is a binary, so `--lib` does not apply. `npm test` in `web/` is Playwright and expects the seeded demo catalog.

## Configuration

Process environment only. Copy, titles, gateway keys, and the door key live in MySQL and are edited under Admin → Settings.

| Variable | Meaning |
| --- | --- |
| `HOST`, `PORT` | API bind. `0.0.0.0` and `8080` in compose. `PORT` on the host also selects the site port, default `3001`. |
| `DATABASE_URL` | MySQL. Compose uses `mysql://root:sorak@mysql:3306/sorak`. |
| `REDIS_URL` | `redis://redis:6379` when more than one API runs. Empty uses the in-memory limiter. |
| `DATA_DIR` | `/data` in compose. Holds `gate.key`, `devnet.key`, brand images, and `otp-outbox.log`. |
| `SESSION_COOKIE` | Default `session`. |
| `CHAIN_MODE` | `memory`. Any other value exits. |
| `DEVNET_RPC` | `https://api.devnet.solana.com` writes the public Token-2022 copy from `sorak::devnet`. Empty leaves the explorer link off. The fee payer is `DATA_DIR/devnet.key`. The public devnet faucet no longer airdrops over RPC, so that address needs test SOL from [faucet.solana.com](https://faucet.solana.com) before the first token can be created. |
| `SIM_ALLOW_RESET` | `false` on a server. The laptop example allows reset. |
| `API_URL` | Where the Next server proxies `/api`. |
| `SECURE_COOKIE` | Set `true` to mark the session cookie `Secure`. |

Settings tabs: Site, Social, Google, Payment, Twilio, SMTP, Chain. Public `GET /api/settings/public` returns the title, description, whether Google and a gateway are ready, and the one-time-code switch. It does not return gateway secrets, SMTP, Twilio, or the chain key.

## Documents

Each file in [docs](docs/README.md) owns one subject. Read them as the design notes. Where a note still describes a model score, a buyer queue, an unsigned door code, or a public cluster, this file and the running server win.

| Document | What it decides |
| --- | --- |
| [Product](docs/product.md) | Why sorak exists, and which drop layers are still only specified |
| [Features](docs/features.md) | The sale loop, and the features that are not in it |
| [Workflows](docs/workflows.md) | Steps from publish through the door |
| [Release](docs/release.md) | What the first cut set out to ship |
| [Data](docs/data.md) | MySQL tables, the ledger, and what is not stored |
| [Guards](docs/guards.md) | Sessions, permissions, validation, and rate limits |
| [Pages and API](docs/routes.md) | Pages and the routes they call |
| [Client UI](docs/ui-client.md) | The client layout |
| [Admin UI](docs/ui-admin.md) | The admin layout |
| [Contracts](docs/contracts.md) | The program that actually runs in-process |
| [On-chain target](docs/onchain.md) | The public-chain design. Not deployed |
| [Deployment](docs/deployment.md) | Compose, MySQL, Redis, and a server boot |
| [Testing](docs/testing.md) | Program, API, browser, and boot checks |
