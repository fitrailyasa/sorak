# Docs

Each file owns one subject. The others point here instead of repeating it. They are written in English. The client site and the admin site are English.

Read them in this order.

| File | Owns |
| --- | --- |
| [product](product.md) | Why sorak exists, the decisions, and the requirements |
| [features](features.md) | The sale loop and the extra features: what each one uses |
| [workflows](workflows.md) | The steps and the ticket states, from publish through the door |
| [dashboards](dashboards.md) | The organizer home and the admin home as that sale path |
| [release](release.md) | What ships first, the stories, and the screens |
| [data](data.md) | MySQL tables, the ledger, and what is deliberately not stored |
| [guards](guards.md) | Middleware, sessions, permissions, validation, filters, and rate limits |
| [routes](routes.md) | Pages and the API those pages call |
| [ui-client](ui-client.md) | The client layout: plain CSS, English copy, header, and pages |
| [ui-admin](ui-admin.md) | The admin layout: shadcn, icons, and the English screens |
| [contracts](contracts.md) | The Anchor program: one frozen NFT per ticket, and the instructions |
| [onchain](onchain.md) | The target trust model: program accounts, resale escrow, gate proof, cancellation, chain operations, rollout, governance, and audits |
| [deployment](deployment.md) | Docker, MySQL, Redis, and what a server must keep up |
| [performance](performance.md) | Catalog, door lookup, covers, dashboard counts, and the indexes that serve them |
| [testing](testing.md) | The checks for the program, the API, the browser, and a server boot |

Names match the job. `guards` is the request pipeline. `routes` is pages plus the API. `contracts` matches the `contracts/` crate. `ui-client` and `ui-admin` are the only two layouts.
