# Deployment

How a sorak ticket sale is run. The program rules are in [contracts](contracts.md). Request limits are in [guards](guards.md). Tables are in [data](data.md).

Four processes serve a sale. The ticket record is not a fifth service.

| Process | Image | What it keeps |
| --- | --- | --- |
| Web | `web/Dockerfile`, Node 22 | The Next.js site. The only port published to the host, `${PORT:-3001}` |
| API | `server/Dockerfile`, Rust build then Debian slim | Axum on 8080 inside the network. It is not published to the host |
| MySQL 8 | `mysql:8` | Accounts, sessions, events, tickets, holds, payments, settings, permissions. This is the source of truth in the current build |
| Redis 7 | `redis:7-alpine` | Shared rate-limit counters. Not sessions, not tickets, not one-time codes |

The ticket program runs inside the API process. `CHAIN_MODE=memory` is the only mode in the current build. There is no validator container and no `cargo-build-sbf` step on the server. The API image build copies `contracts/` because `sorak-server` links that crate. The target public-chain deployment, with `devnet` and `mainnet-beta`, an indexer, and KMS-backed keys, is in [onchain](onchain.md).

## Target public-chain deployment

Not shipped. This is the shape the current single-process build must grow into before the public-chain claim is true.

| Process | What it adds |
| --- | --- |
| API | Relayer and read model. Submits signed transactions through an outbox |
| Chain worker | Signs and submits `chain_operations`, retries with the same operation id, reports status |
| Indexer | Reads program events and writes `chain_events`; updates the read model |
| Reconciler | Reads ticket accounts and compares them with MySQL. The chain wins |
| Solana RPC | Two providers with failover. `confirmed` for users, `finalized` for reconciliation |

Additional environment for that build:

| Name | Meaning |
| --- | --- |
| `CHAIN_MODE` | `memory` today. The target also accepts `devnet` and `mainnet-beta` |
| `SOLANA_RPC_URL` | Primary RPC endpoint |
| `SOLANA_RPC_FALLBACK_URL` | Second RPC endpoint for failover |
| `CHAIN_COMMITMENT` | `confirmed` for user writes. Reconciliation uses `finalized` |
| `INDEXER_START_SLOT` | First slot to backfill. Default is the program deployment slot |
| `PROGRAM_ID` | The deployed program. The current id is in [contracts](contracts.md) |
| `RELAYER_KEY_REF` | KMS or HSM reference for the hot key. The secret is not an environment string |
| `GATE_KEY_REF` | KMS or HSM reference for the gate signing key |
| `TREASURY_ACCOUNT` | Fee recipient for resale settlement |
| `STABLECOIN_MINT` | SPL stablecoin accepted by resale escrow |
| `STABLECOIN_DECIMALS` | Mint decimals. Must match the mint on-chain |
| `MAX_PRIORITY_FEE_MICROLAMPORTS` | Cap per operational transaction. Above it, the operation is not retried forever |
| `RELAYER_MIN_BALANCE_LAMPORTS` | Alert threshold for the fee payer |

`mainnet-beta` refuses to start without both key references, the production program id, the stablecoin mint, the treasury account, and the multisig upgrade authority. The platform pays SOL fees from the relayer account; a fan never needs SOL. Alert on a low relayer balance, failed or stuck operations, and indexer lag. The operation states, fee policy, and bootstrap order are in [onchain](onchain.md).

## What each store is for

MySQL holds anything that must survive a restart: people, password hashes, sessions, the site row, events, classes, tickets, holds, payments, transaction history, ticket history, and purchase attempts. The session cookie points at a row here. Flushing Redis does not log anyone out and does not move a ticket.

Redis holds the limiter keys from [guards](guards.md), with a TTL equal to that bucket's window. Two API processes then share one count. A laptop, and any compose that runs a single API, may leave `REDIS_URL` empty. The process then uses the in-memory limiter, and the count dies when that process stops. A server that runs more than one API must set `REDIS_URL`. Redis is not a cache of ticket ownership and is not a place to put a plaintext one-time code.

The ledger inside the API is new on every process start. `POST /api/sim/reset` does not clear it, so the same seats are not minted twice. Reset is off unless `SIM_ALLOW_RESET` is not `false`. The compose default is `false`.

In the target build, MySQL stops being the owner of ticket state. It stays the read model and keeps the operational rows. The program account owns uniqueness, holder, state, listing price, and the cap; the reconciler repairs the read model from the chain. The current build still treats MySQL as the source of truth.

## Compose

The compose file starts MySQL, Redis, the API, and the web site. `REDIS_URL` is set inside that network. A laptop run leaves `REDIS_URL` empty and keeps the limiter in memory.

From the repository root:

```
docker compose up -d --build
```

The site is `http://<host>:${PORT:-3001}`. The web container calls the API at `http://api:8080`. Buyers do not open port 8080. The process inside the container still listens on 3000. Host port 3000 is left free because another Next server often already has it.

Services and the order they wait:

1. `mysql`, database `sorak`, volume `mysql-data`.
2. `redis`, no host port, volume `redis-data`.
3. `api`, starts after MySQL answers a ping and Redis has started, volume `api-data` mounted at `/data`.
4. `web`, depends on `mysql` and `api`, publishes `${PORT:-3001}:3000`. That host port must be free. Set `PORT` to choose another host port.

The API runs as the system user `sorak` (uid 1001). The site runs as `nextjs` (uid 1001). Both images drop root after the build.

On a public server, do not publish MySQL `3306` or Redis `6379`. The compose file used for that server binds those ports to the Docker network only. The root password `sorak` in the sample compose is for a private machine. A public server sets its own `MYSQL_ROOT_PASSWORD` and the matching `DATABASE_URL`.

The web healthcheck fetches `http://127.0.0.1:3000/api/events` and expects a success status.

## Environment

Process settings only. Site title, description, Google, and Twilio are the MySQL `site` row, edited in the admin settings page.

| Name | Where | Meaning |
| --- | --- | --- |
| `HOST` | API | Bind address. `0.0.0.0` in the container |
| `PORT` | API, and the host map for web | API listens on 8080. The host map for the site defaults to 3001 |
| `DATABASE_URL` | API | `mysql://root:sorak@mysql:3306/sorak` on the compose network |
| `REDIS_URL` | API | `redis://redis:6379` when more than one API runs. Empty uses the in-memory limiter |
| `DATA_DIR` | API | `/data` in the container. One-time codes are appended to `otp-outbox.log` here when Twilio is empty |
| `SESSION_COOKIE` | API | Default `session` |
| `CHAIN_MODE` | API | `memory` in the current build. Any other value exits. The target adds `devnet` and `mainnet-beta` |
| `SIM_ALLOW_RESET` | API | `false` on a server |
| `API_URL` | Web | `http://api:8080` in compose. `http://127.0.0.1:8080` when Next runs on the host. The `/api` proxy is fixed when the web image is built, so a change needs `docker compose up -d --build` |

Removed and not read: `SITE_NAME`, `SITE_TAGLINE`, `SITE_INTRO`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_REDIRECT_URI`, `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_FROM`, `SMS_WEBHOOK_URL`, `SMS_WEBHOOK_TOKEN`, `ORGANIZER_PHONES`, `DOOR_PHONES`.

## One machine, without compose

Start MySQL, then the API from `server/` with `cargo run`, then `npm run dev` from `web/`. The web app proxies `/api` to `API_URL`. Start the API before the site. `REDIS_URL` stays empty. The default database URL is `mysql://root@127.0.0.1:3306/sorak`.

A database with no events and no people is filled with the demo events, those tickets are minted on the in-process ledger, and four logins are inserted if the email is missing. Each password is `password`: `admin@admin.com`, `organizer@admin.com`, `door@admin.com`, `user@user.com`. Accounts that are already there are left as they are, and the demo catalog is not put back when the last event is gone.

## What a sale needs up

The door scan and an already issued code stay available when the public catalog is slow. MySQL and the API are the pair that must answer a scan. Redis being down fails the limiter closed for a new attempt. It does not admit a second scan and it does not mark a ticket redeemed. The web container can be restarted without changing ticket state.
