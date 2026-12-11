# Client UI

This is the screen contract for the client layout. Routes are in [routes](routes.md). The admin layout is [ui-admin](ui-admin.md) and does not apply here. Request checks are in [guards](guards.md).

The site has two layouts. This one is `(client)`. Buyer, organizer, and door pages live here. Role names do not get folders. A link appears when the account has that permission and the permission's `surface` is `client`.

## What it uses

The client shell is plain page CSS, not shadcn. Its skin is the sorak "concert stage" look.

| Piece | What it is for |
| --- | --- |
| Next.js route group `(client)` | Home, events, login, register, verify email, verify phone, step-up, checkout, my tickets, wallet ticket, sell, payouts, organizer, and door. One layout wraps them in `SiteShell` and imports `fan.css` |
| `.site` | Unlayered CSS in `globals.css`. White paper (`#FFFFFF`, `#F8FAFC`), electric blue `#0055FF` for accents and contrast blocks, night `#090D16` for stage moments. Corners step up with size: inputs small, panels medium, cards large, heroes extra large. It beats layered Tailwind, so admin utilities do not restyle these pages |
| Fonts | `next/font` in `SiteShell`: Anton (`--font-anton`) for page titles and poster names, Inter Tight (`--font-inter-tight`) for the interface and body copy, DM Mono (`--font-dm-mono`) with tabular figures for ticket numbers, rupiah, and timers |
| `app/(client)/fan.css` | Shared fan surfaces: the cursor badge, segmented switches, countdown rings, the detail drawer, ticket stubs, the door QR states, auth panels, organizer and door screens |
| `app/(client)/landing.css` | Home page only |
| `app/(client)/template.tsx` | The page transition. Each client page eases in on navigation |
| `components/motion/*` | `PressLink` (spring press), `Tilt` (3D tilt with a pointer spotlight), `Segmented` (pill switch with a `layoutId` highlight), `RollingNumber` (springing rupiah totals), `Reveal` |
| `components/fan/cursor-badge.tsx` | One floating electric-blue capsule for the site. An element with `data-cursor` (and optional `data-cursor-sub`) shows it, for example `VIEW DETAILS · Konser Utara · On sale`, while a mouse hovers. It follows the pointer on a spring and never appears on touch or coarse pointers |
| `web/src/components/header.tsx` | The top bar. The title comes from public settings |
| `api()` in `web/src/lib/api-client.ts` | `credentials: "include"`, `cache: "no-store"`. A failure without an `error` field shows `Request failed.` A server or proxy failure shows `The server is unavailable. Try again.` |
| `safeNext` | Keeps `next` on this site. See [guards](guards.md) |

There is no dark mode for the client site and no sidebar. Night `#090D16` blocks are part of the light page, not a theme. Visible copy, including alerts, is English. Rupiah is written `Rp850,000`. The impersonation return is the text button `Back to admin`. The door admit word is `Admit`. Every animation follows `prefers-reduced-motion`. Anton is for page titles and section headlines only. Names on cards, rows, drawers, and order summaries use Inter Tight bold. Dates, rupiah, ticket numbers, and timers use DM Mono with tabular figures.

The site can be installed. A manifest and a network-only service worker make the browser offer installation. On the first visit, a modal asks to install. The header Download button opens that same modal when the download link is empty. Not now is stored in `sorak-pwa-ask` and the modal stays away for 3 days. Install, the browser `appinstalled` event, or an already installed standalone window stores `installed` and the modal does not return. The door list and the public event list are unchanged by this.

## Header

A sticky white bar with a blur. Always: the site title (Anton) and `Events`, then `How It Works`. The third item is `Dashboard` when the account has any admin permission, and it opens `/admin`. `Resale Rules` follows. The top-left mark is the saved logo. When no logo is saved, it is the brand mark. The active link sits on a pill that slides between links. Signed out, `Login` stays in the bar. Signed in, the display name stays in the bar. `Download`, `Payouts` when the account can buy tickets, `Logout`, `Browse Concerts`, and `Back to admin` sit in one menu: a three-dot button on a wide screen, and the same rows inside the hamburger at 960px and narrower. An empty download link keeps `Download`, and choosing it opens the same install modal. The bar keeps the mark, the title, and the hamburger button at that width. Events, `Dashboard`, and the other permission links open from that button too.

| Permission | Surface | Link |
| --- | --- | --- |
| `tickets.buy` | client | `My tickets` |
| `events.manage` | client | `Organizer` |
| `door.scan` | client | `Door` |
| any permission | admin | `Dashboard`, the third item, which opens the other layout |

While `impersonating` is true, `Back to admin` in that menu calls `POST /api/admin/impersonate/stop` and opens `/admin`. While the account is still loading, the right side of the bar is a solid bar, not the word Loading.

## Footer

A night `#090D16` footer ends every client page: the title and a one-line promise, Fans and Rules link columns, one icon for each saved social link (Instagram, TikTok, YouTube, GitHub, X, Facebook), a giant outlined Anton wordmark of the title, and a base line. An empty link hides that icon. Each icon opens in a new tab.

## Loading

A client page that is still fetching shows a thin moving blue bar, then shimmer placeholders: a list uses poster-shaped cards (four by default), and a detail page uses one hero panel and one side panel. The same placeholders appear while the next page is opening.

A page the account cannot use sends them home. A missing session sends them to `/login?next=` with a `safeNext` path.

## Pages

| Route | Must show |
| --- | --- |
| `/` | The full-bleed `HelixRibbonHero` on white: the headline `CONCERT TICKETS / FOR REAL FANS`, a portrait photo, and a ribbon of published events that spins past on scroll, then a closing grid of up to six. The ribbon takes up to twelve published events, live shows before closed ones. Each card uses that event's cover, name, and lowest face price, including on the spinning ribbon. An event without a cover uses its concert photo from the existing set. An empty catalog leaves the ribbon and the grid empty. A grid card shows the cursor badge and opens a detail drawer. Then: a velocity marquee, Without and With sorak (paraphrased comparison of bots, uncapped resale, a copied QR, and a ticket from a stranger), five steps (Log in, Quick check, Pay in Rupiah, Ticket in wallet, Live 30s QR), the resale cap calculator, a 30-second QR scan simulation (Admit, Already used, Code expired, Not valid), the organizer panel, limits and FAQ, and a final call. Quick check is the check before payment: most fans continue, some get one extra check or a smaller quantity, and the score does not close the account. That same check still scores bots and scalper clusters. The fan does not see the word scalper or a ban. The organizer summary keeps the counts |
| `/events` | A photo gallery in the K95 works style. A `Grid` / `List` switch and a sale-state filter (All, On sale, Opens soon, Sold out & closed), both with a sliding pill. Grid tiles are clean 4:5 covers with only a small state dot, then the name, the date, and the lowest face price under the photo. List rows show number, thumbnail, name, venue, date, state, and price. A tile or row shows the cursor badge and opens a detail drawer (side panel, bottom sheet on a phone) with the cover, state, schedule, venue, lowest face price, `Choose tickets`, and `Full event page`. An event without an uploaded image gets a live-concert photo from the set in `lib/event-image.ts`, chosen from its id so it stays the same everywhere and cropped by Unsplash to the exact shape (4:5 tile, 3:2 card, 16:9 hero). If a cover fails to load, the concert photo takes its place, then the bundled placeholder. Four events a page, with Previous, Next, and `page / pages`. The API still returns every published card |
| `/events/[eventId]` | A cover hero with the sale badge, the name in Anton, and chips for venue, date, and doors. Labeled rows for venue, schedule, doors, and the sale window. `Choose your tickets`: one selectable card per class (radio group) with its name, sale badge, face price, a sell-through bar, `Left N`, the per-person limit, and the resale cap in percent and rupiah. A sticky order summary shows the chosen class, a quantity stepper, face price × quantity, the rupiah total, and `Buy`, with a note that seats are held for 10:00 while paying. A class that is not on sale explains why instead of showing Buy. `Resale` lists ticket stubs at or below the cap |
| `/login` | Split layout: a concert-stage photo panel and the form card. Email and password, with an eye control on the password. Remember me is on by default. Google, when configured, is below Login and shows the Google mark: Sign in with Google. No email code on this page. A link to `/verify-email` appears only after a login attempt for an account that is not verified yet. An account with `view-dashboard` opens `/admin` when the address had no `next` path. A requested `next` path is kept. Google sign-in uses the same rule |
| `/register` | The same split layout, `Step 1 of 2`. Name, email, phone, password with an eye control and a strength bar, buyer or organizer, and Remember me. Register is above Sign up with Google. Submit opens `/verify-email` |
| `/verify-email` | `Step 2 of 2`. The registration email code in a wide DM Mono field. The email is taken from the query. Continue opens the site, or `/verify-phone` while the phone-code switch is on and the account is not an admin |
| `/verify-phone` | Phone and phone code, for a registration that is still pending |
| `/step-up` | A calm reason and the extra check: a routine check that keeps the allotment fair and is not a judgement about the person, up to how many tickets passing opens, and that nothing is charged before checkout. Pass continues. Fail does not charge. No word for a risky person, no ban |
| `/checkout?hold=` | Progress steps, then the order as a ticket stub: event, class, quantity, ticket numbers, status, `Total Rp…`, and a ring counting down the 10-minute hold (red in its last minute). Pay and Cancel. When the hold runs out, Pay is off and the page says the seats are back on sale. A paid or confirming hold opens My tickets, and so does a gateway check that reports the payment as paid |
| `/my-tickets` | `Upcoming` / `Past` switch. Each ticket is a perforated stub: state, event (Anton), class and number, date, face price, and a small code on the stub side. The list does not show the rotating code note. Before the doors open the code is a locked placeholder with `The code appears at door time`. Inside the window the live QR changes every 30 seconds, the same code as the detail page. After the event, or after a successful scan, it is a dead placeholder marked with an X. Only a live code renders `img.qr`. A confirming ticket has no second pay button. A ticket the fan resold sits in Past as Sold, with the listing price owed or transferred. `/wallet` opens this page |
| `/wallet/[ticketId]` | A large ticket stub with a tilt: cover band, event, class and number, holder, face price, doors, start, the authenticity line, and the code on the stub side. A live code sits in an animated holographic frame with a moving holder watermark, a 30-second countdown ring, and the 6-digit backup code; it blurs while the tab is hidden or not focused. Locked before the doors, dead with an X after the event or a scan. Side cards: confirming, listed (price and cancel), Sold (the listing price owed or transferred, with a link to Payouts) when the viewer is the previous holder, `Sell` when the class allows it and the state is owned, a history timeline, and the details disclosure |
| `/wallet/[ticketId]/sell` | Face price and the cap, a price field with a slider and `Face price` / `Cap` chips, and a live panel: what the seller receives, a meter with face and cap marks, and a verdict that turns red and shakes above the cap. `List` is off above the cap, and the API still refuses it. A line says that a paid listing is owed and points at `Payouts` |
| `/payouts` | Owed and transferred totals for the active payment mode, one bank account form (bank, account name, account number), and the payout rows in that mode. Sandbox is named and does not move money at a bank. The other mode is not listed |
| `/organizer` | Organizer studio: the sale path from [dashboards](dashboards.md), then that account's events as 16:9 cover cards with a Draft or Published pill and a sliding All / Published / Drafts filter, and Create event |
| `/organizer/events/new` | Draft fields in two panels (the show, the sale window) and one panel per category with a rupiah cap preview. A required field ends with *: name, venue, the five times, and each category's name, quantity, face price, per-person limit, and the cap when resale is on. Save and Publish sit on a sticky action bar |
| `/organizer/events/[eventId]/edit` | Draft, or after publish only description, the cover image, turning resale off, and a tighter cap. The same required * marks as create |
| `/organizer/events/[eventId]` | Count-up totals (published, sold, held now, admitted), the inventory table by category, sell-through bars, and the risk sentence with an allowed / short check / limited split. No phone number and no biometric |
| `/door` | The same cards as `/events`, filled from the door list: cover, sale badge, name, date, and venue. The bar shows the door time, not a price. Each card opens that event's scanner. The same four-card pages, Previous, Next, and `page / pages` |
| `/door/[eventId]` | The camera fills the wide column inside a viewfinder with a scanning line. A scan opens a popup: `Scan succeeded` or `Scan failed`, with the reason, and the camera waits until OK. A valid ticket is admitted for the event named on the ticket, and the popup includes that event. A result panel beside the camera keeps the latest decision large and coloured: `Admit` (blue) with the name and class, `Already used` (amber), `Code expired` or `Not valid` (red). Before the scheduled door time, staff can open the doors now. The ticket QR stays locked until then. There is no field to type a code. In the target gate proof, an offline admit shows `Verified offline` and the scan is reconciled on reconnect, as specified in [onchain](onchain.md) |

Checkout pay is specified in [features](features.md). The fan pays the hold in rupiah through Midtrans or Paymenku. The program records the ticket after that payment. The current build runs the program in-process; the target public cluster is in [onchain](onchain.md). The mint is not placed in a browser wallet.

The mint address sits in a disclosure on the ticket. Its proof link reads the local ledger at `http://127.0.0.1:8080/rpc` today. The target public proof link and the read-back comparison are in [onchain](onchain.md).

## States

| State | What the person sees |
| --- | --- |
| Sold out | No primary buy. Listings remain if any exist |
| Sale not open | The opening time. No checkout |
| Sale ended | Closed. A listing can still be bought until the event ends if the ticket is not redeemed |
| Over the personal cap | How many they hold and the limit |
| Step-up | A check, not an accusation |
| Quantity limited | The new quantity, and a way to accept or leave |
| Payment failed | Nothing was assigned. They can retry |
| Confirming | Paid, ownership write still finishing |
| Code not yet available | The door time. No QR |
| Listed by me | Asking price, cancel, no QR |
| Admit or reject | One door result, then the name and class on admit |

## Forms

The API is the validator. The page shows the returned `error` and does not invent a tighter or looser limit. Required fields are the ones in [guards](guards.md). A 401 redirects to login. A 403 redirects home.

Empty, loading, and failure each have a specific line. The page does not use a spinner in place of the reason.
