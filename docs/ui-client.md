# Client UI

This is the screen contract for the client layout. Routes are in [routes](routes.md). The admin layout is [ui-admin](ui-admin.md) and does not apply here. Request checks are in [guards](guards.md).

The site has two layouts. This one is `(client)`. Buyer, organizer, and door pages live here. Role names do not get folders. A link appears when the account has that permission and the permission's `surface` is `client`.

## What it uses

The client shell is plain page CSS, not shadcn. The current skin is a temporary neobrutalism pass.

| Piece | What it is for |
| --- | --- |
| Next.js route group `(client)` | Home, events, login, register, verify phone, step-up, checkout, my tickets, wallet ticket, organizer, and door. One layout wraps them in `SiteShell` |
| `.site` | Unlayered CSS. A temporary neobrutalism skin: blue dotted canvas, white sheet, black 3px borders, hard offset shadows, Space Grotesk. It beats layered Tailwind, so admin utilities do not restyle these pages |
| `web/src/components/header.tsx` | The top bar. The title comes from public settings |
| `api()` in `web/src/lib/api-client.ts` | `credentials: "include"`, `cache: "no-store"`. A failure without an `error` field shows `Request failed.` A server or proxy failure shows `The server is unavailable. Try again.` |
| `safeNext` | Keeps `next` on this site. See [guards](guards.md) |

There is no dark mode, no sidebar, and no icon set for filters or columns. Visible copy, including alerts, is English. The impersonation return is the text button `Back to admin`. The door admit word is `Admit`.

The site can be installed. A manifest and a network-only service worker make the browser offer installation. On the first visit, a modal asks to install. Not now is stored in `sorak-pwa-ask` and the modal stays away for 3 days. Install, the browser `appinstalled` event, or an already installed standalone window stores `installed` and the modal does not return. The door list and the public event list are unchanged by this.

## Header

Always: the site title and `Events`. The top-left mark is the saved logo. When no logo is saved, it is the first letter of the title. When a download link is saved, a download icon sits at the right end, beside Register. An empty link hides that button. At 720px and narrower the bar keeps the mark, the title, and a menu button. Events, the permission links, Login, Register, Logout, and the download icon open from that button. A wider screen shows them in the bar.

| Permission | Surface | Link |
| --- | --- | --- |
| `tickets.buy` | client | `My tickets` |
| `events.manage` | client | `Organizer` |
| `door.scan` | client | `Door` |
| any permission | admin | `Admin`, which opens the other layout |

Signed out: `Login`. Signed in: `Logout`. While `impersonating` is true, `Back to admin` calls `POST /api/admin/impersonate/stop` and opens `/admin`. While the account is still loading, the right side of the bar is a solid bar, not the word Loading.

## Footer

The sheet ends with a footer. It shows the site title and one icon for each saved social link: Instagram, TikTok, YouTube, GitHub, X, and Facebook. An empty link hides that icon. Each icon opens in a new tab.

## Loading

A client page that is still fetching shows solid card placeholders on the dotted canvas. A list uses four cards. A detail page uses one panel. The same placeholders appear while the next page is opening.

A page the account cannot use sends them home. A missing session sends them to `/login?next=` with a `safeNext` path.

## Pages

| Route | Must show |
| --- | --- |
| `/` | The title, the tagline, three points (numbered tickets, the per-person limit, the resale cap), and a link to events. When published events exist, up to four cards appear under Coming up |
| `/events` | A 16:9 cover with the sale state as a badge, then the name, date, and venue, and the lowest face price on a bar. An event without an uploaded image uses the placeholder. Desktop shows four cards across, and a narrower desktop shows three. A tablet shows two. A phone shows one. The list shows four cards a page, with Previous, Next, and `page / pages`. The API still returns every published card |
| `/events/[eventId]` | A cover with the sale badge, then labeled rows for venue, schedule, doors, and the sale window. Each class shows its name, a sale badge, face price, remaining, per-person limit, resale cap in percent and rupiah, and buy. Listings stay at or below the cap |
| `/login` | Email and password, with an eye control on the password. Remember me is on by default. Google, when configured, is below Login and shows the Google mark: Sign in with Google. No email code on this page. A link to `/verify-email` appears only after a login attempt for an account that is not verified yet |
| `/register` | Name, email, phone, password with an eye control, buyer or organizer, and Remember me. Register is above Sign up with Google. Submit opens `/verify-email` |
| `/verify-email` | The registration email code. The email is taken from the query. Continue opens the site, or `/verify-phone` while the phone-code switch is on and the account is not an admin |
| `/verify-phone` | Phone and phone code, for a registration that is still pending |
| `/step-up` | A calm reason and the extra check. Pass continues. Fail does not charge |
| `/checkout?hold=` | Class, quantity, rupiah total, pay, cancel. The hold is 10 minutes. A paid or confirming hold opens My tickets, and so does a gateway check that reports the payment as paid |
| `/my-tickets` | Upcoming and past tickets for the signed-in buyer. Each owned ticket keeps a small QR beside the details. The list does not show the rotating code or the note that it changes every 30 seconds. Before the doors open it is locked. Inside the window it changes every 30 seconds, the same code as the detail page. After the event, or after a successful scan, the QR is dead and marked with an X. A confirming ticket has no second pay button. `/wallet` opens this page |
| `/wallet/[ticketId]` | Number, class, holder, authenticity line, history. The QR stays on the page. Before the doors open it is locked. Inside the window it changes every 30 seconds. After the event, or after a successful scan, it is dead and marked with an X. Sell when the class allows it and the state is owned |
| `/wallet/[ticketId]/sell` | Price, the computed maximum, and a refusal above the cap |
| `/organizer` | That account's events, each with a 16:9 cover, and create |
| `/organizer/events/new` | Draft fields and a rupiah cap preview. A required field ends with *: name, venue, the five times, and each category's name, quantity, face price, per-person limit, and the cap when resale is on |
| `/organizer/events/[eventId]/edit` | Draft, or after publish only description, the cover image, turning resale off, and a tighter cap. The same required * marks as create |
| `/organizer/events/[eventId]` | Inventory counts and the risk sentence. No phone number and no biometric |
| `/door` | The same cards as `/events`, filled from the door list: cover, sale badge, name, date, and venue. The bar shows the door time, not a price. Each card opens that event's scanner. The same four-card pages, Previous, Next, and `page / pages` |
| `/door/[eventId]` | The camera fills the width of the page. A scan opens a popup: `Scan succeeded` or `Scan failed`, with the reason, and the camera waits until OK. A valid ticket is admitted for the event named on the ticket, and the popup includes that event. The page also keeps the full-width result: `Admit`, `Already used`, `Code expired`, or `Not valid`. Before the scheduled door time, staff can open the doors now. The ticket QR stays locked until then. There is no field to type a code |

Checkout pay is specified in [features](features.md). The fan pays the hold in rupiah through Midtrans or Paymenku. The chain records the ticket after that payment. The mint is not placed in a browser wallet.

The mint address sits in a disclosure on the ticket. Its proof link reads the local ledger at `http://127.0.0.1:8080/rpc`.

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
