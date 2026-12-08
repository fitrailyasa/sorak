# sorak

**Tickets for fans, not for scalpers.**

A drop is **war tiket tanpa war**: buyers join a queue instead of stampeding the same stock. The layers, and which of them already ship, are in [A drop without a stampede](docs/product.md#3-a-drop-without-a-stampede).

sorak is an event ticketing platform that treats every ticket as one NFT, screens buyers for bots and scalper patterns before checkout, and caps resale prices so markup cannot run away from fans. Buyers pay in Indonesian rupiah and use a normal ticket wallet. Blockchain and risk scoring stay behind that experience.

Working title: **sorak: Anti-Scalper Event Ticketing with AI and Blockchain**.

Primary market: Indonesia. Payments: IDR.

## Stack

Buyers use the website. The API submits the ticket transactions. The NFT stays in a program account. Checkout may ask the browser to sign a rupiah transfer on the in-process ledger. That signature does not move the NFT.

| Layer | Choice | Role |
| --- | --- | --- |
| Web | Next.js, React, TypeScript, Tailwind | Event pages, checkout, ticket wallet, door scanner |
| API | Rust (Axum) | Phone verification, IDR payments, risk scoring, transaction submission. The hot key is not the token owner. |
| Chain | Rust + Anchor on Solana | One Token-2022 NFT per ticket, frozen in a program account. Moves only on sale and capped resale. |

The API calls the program through a Rust client generated from the Anchor IDL (Codama). The documents are in [docs](docs/README.md). Each file owns one subject.

## Reference documents

| Document | What it decides |
| --- | --- |
| [Product](docs/product.md) | Why sorak exists, the decisions, and the requirements |
| [Features](docs/features.md) | The sale loop and the extra features: what each one uses |
| [Workflows](docs/workflows.md) | The steps, from publish through the door |
| [Release](docs/release.md) | What ships first, the stories, and the screens |
| [Data](docs/data.md) | MySQL tables, the ledger, and what is not stored |
| [Guards](docs/guards.md) | Middleware, sessions, permissions, validation, filters, and rate limits |
| [Pages and API](docs/routes.md) | Pages and the API those pages call |
| [Client UI](docs/ui-client.md) | The client layout |
| [Admin UI](docs/ui-admin.md) | The admin layout |
| [Contracts](docs/contracts.md) | The Anchor program |
| [Deployment](docs/deployment.md) | Docker, MySQL, Redis, and a server boot |
| [Testing](docs/testing.md) | Program, API, browser, and server checks |

## Product in one pass

1. An organizer publishes an event with ticket quantity, face price, a per-person purchase cap, and a resale price cap (for example, 110% of face value).
2. Each ticket is minted once as an NFT, with its own number, and cannot be duplicated.
3. A buyer registers, then requests tickets. The name from registration is the name staff read at the door.
4. AI scores the attempt. A clear buyer checks out. A suspicious buyer is asked for a stronger check or is limited in quantity, and is not rejected on a score alone.
5. Payment in rupiah assigns the ticket to the buyer's wallet.
6. Resale happens only on sorak, and only at or below the cap.
7. At the door, a rotating QR is scanned. A screenshot of an old code fails. A redeemed ticket cannot be scanned again.

## Status

The client site uses the sorak stage skin: white, electric blue `#0055FF`, night `#090D16`, Anton, Inter Tight, and DM Mono. The admin shell is a separate English layout, dark by default. Run the site from `web/` with `npm install` and `npm run dev`, after the API is up.

`contracts/` is the Anchor program: one Token-2022 NFT per ticket, frozen, moved only on primary sale and capped resale. `cargo test` in that folder checks the ticket rules on this machine. It does not deploy the program.

`server/` is the Axum API on port 8080. Copy `server/.env.example` to `server/.env`, then run `cargo run` from `server/`. `CHAIN_MODE=memory` runs the program in-process. Publishing mints one frozen Token-2022 NFT per ticket and revokes mint authority. Payment, capped resale, and door redeem submit to that same program. Those transactions stay in that ledger; they are not sent to a public Solana cluster. Off-chain data is in MySQL (`DATABASE_URL`, default `mysql://root@127.0.0.1:3306/sorak`). An empty database is filled with the demo events from the route map, then those tickets are minted. The seeder also inserts four login accounts if the email is missing. Each password is `password`: `admin@admin.com`, `organizer@admin.com`, `door@admin.com`, and `user@user.com`. `POST /api/sim/reset` restores the catalog unless `SIM_ALLOW_RESET=false`. Reset does not delete site settings and does not clear the ledger, so minting the same seats again is skipped.

The Next.js pages call that API. `web/` proxies `/api` to `API_URL`, which defaults to `http://127.0.0.1:8080`. Start the API before `npm run dev`. The client site and the admin panel are the only two layouts. Buyer, organizer, and door pages share the client layout. Each permission has a surface of `client` or `admin`, and that column chooses the layout. Both layouts are English. The client site uses the sorak stage skin: white, electric blue `#0055FF`, night `#090D16`, Anton, Inter Tight, and DM Mono. The admin panel is an English shadcn shell, dark by default, with the light or dark choice stored in the browser. Icons are used for that mode switch, the create, edit, delete, save, cancel, and impersonate actions, the sidebar, and badges. Filters and table columns stay text, and the signed-in role names stay written beside the name. Title, description, Google, Twilio, and the one-time-code switch (default off) are edited in place on the admin settings page and stored in MySQL. User, role, event, and category changes open a modal. Tickets are a read-only page. Those lists are paged, searched, and filtered by the API. The catalog permission is `admin.catalog`. The user role filter can select more than one role. An admin can impersonate an account and return from the `impersonator` cookie. The environment keeps only process settings: host, port, database URL, Redis URL, data folder, session cookie name, chain mode, and the reset switch. Site title, Google, and Twilio stay in MySQL.

To run the same app on a server, from the repository root, `docker compose up -d --build`. The site is published on host port 3001. Services, Redis, and the environment are in [deployment](docs/deployment.md). Set `PORT` to change that host port.
