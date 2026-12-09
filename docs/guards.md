# Guards

How a request stays small, checked, and authorized. Product behavior is in [features](features.md). URLs are in [routes](routes.md). Screens are in [ui-client](ui-client.md) and [ui-admin](ui-admin.md).

Every API call passes the same gates, in this order. A later gate does not run when an earlier one refuses.

1. **Headers.** The security-header middleware runs on every response, including errors.
2. **Body.** A JSON body larger than 20,000 bytes, an empty body, or a body that is not a JSON object becomes `{}`. Field checks then fail closed. The handler does not parse the leftover.
3. **Rate limit.** The bucket for that action is counted before the handler reads the account.
4. **Session.** A route that needs an account reads the session cookie. A missing or expired session is 401.
5. **Permission.** The account must hold the permission that route requires. A miss is 403.
6. **Field validation.** Length, shape, and range are checked before a write.
7. **Filter and page.** A list query is checked, then the database returns one page. The browser does not download the table and slice it.

Client and admin errors are English. A 429 body is `{ "error" }` plus `Retry-After: 60`. Some refusals also send `code`: `step-up`, `early`, `hidden`, `redeemed`.

## Middleware

One Axum layer, `security_headers`, wraps the router. It sets:

| Header | Value |
| --- | --- |
| `X-Content-Type-Options` | `nosniff` |
| `Referrer-Policy` | `same-origin` |
| `X-Frame-Options` | `DENY` |
| `Permissions-Policy` | `camera=(self), microphone=(), geolocation=()` |

The site itself sets `poweredByHeader: false`, so `X-Powered-By` is not sent. The API does not add a server banner.

There is no second middleware stack per role. Buyer, organizer, door, and admin share this layer. The permission check inside the handler is what splits them.

## Cookies and sessions

| Cookie | Lifetime | What it holds |
| --- | --- | --- |
| `session` (name from `SESSION_COOKIE`) | 14 days when Remember me is on. No `Max-Age` when it is off, so the browser drops it on close. The server row still lasts 14 days | The session id. A random token, not a person id |
| `impersonator` | 14 days | The admin session id while impersonating |
| `pending` | 15 minutes | A registration that still needs a phone code |
| `oauth` | 10 minutes | The Google state value |
| `sidebar_state` | 7 days | Whether the admin sidebar is open. Not an account |

Cookies the API sets are `HttpOnly`, `Path=/`, `SameSite=Lax`, and `Secure` in production. Two cookies in one response use two `Set-Cookie` headers (`append`), not one combined header. Logout clears the session and the impersonator cookie and deletes both server sessions.

An expired session row is deleted when it is read. The password hash, the one-time code, and the raw session token are never in a JSON body.

The browser calls the API with `credentials: "include"` and `cache: "no-store"`. `next` on the login page is accepted only when `safeNext` says it is a path on this site: it must start with `/`, and it must not start with `//` or contain `\` or `:`. Anything else becomes `/events`.

## Authorization

| Check | Who passes | Failure |
| --- | --- | --- |
| `require_permission(..., "tickets.buy")` | Buyer routes: step-up, checkout, wallet, listing | 401 `Sign in first.` or 403 `You do not have permission.` |
| `require_permission(..., "events.manage")` | Organizer routes | The same pair |
| `require_permission(..., "door.scan")` | Door routes | The same pair |
| `require_any(..., permissions)` | Admin routes. A list allows any action for that record. A write requires the matching action, such as `create-event` or `edit-ticket` | 401 `Sign in first.` or 403 `You do not have permission.` |

Planned for the public-chain phases: gate-key rotation and event cancellation use `events.manage` for the owning organizer or `admin.catalog` for an admin. Reading and retrying chain operations, reading conflicts, and resolving a conflict use `admin.settings`. They are described in [onchain](onchain.md).

A role key is not the check. `allows` looks up `(role_name, permission)` for each role on the account. The client header shows a link only for a permission whose `surface` is `client`. The admin shell opens only when some permission has `surface` `admin`. Opening the other shell redirects home or to login. The layout folders stay `(client)` and `(admin)`.

Impersonate counts as an admin write and requires `admin.users` on the actor. If `impersonator` is already set, that cookie is the actor, so a second impersonation does not nest. Stop requires that cookie to still be an admin session. The temporary session is deleted. The response never includes the token.

The last account that holds the admin role cannot be deleted and cannot lose that role. The `admin` role cannot be deleted and cannot lose `admin.users`, `admin.settings`, `admin.roles`, or `admin.catalog`. A role that is still assigned cannot be deleted. A user who still owns a ticket, a hold, or an event cannot be deleted.

Public `GET /api/settings/public` returns title, description, `otpEnabled`, and `googleEnabled`. Google secrets and Twilio secrets stay on the admin settings response. One-time codes go to the API log and `DATA_DIR/otp-outbox.log` when Twilio is empty. They are not a JSON field.

A password is stored as `salt$hash`. The digest is SHA-256 of the salt bytes, a `0xff` byte, and the password. Comparison walks both hashes and does not return early on the first differing byte. The hash is not selected into the person payload.

`CHAIN_MODE` other than `memory` exits in the current build. The in-process ledger is not a public Solana submission. The hot key submits program instructions. It is not the token owner and not the upgrade authority. A browser signature on checkout, when used, is a System Program transfer of the hold amount. It does not move the NFT. The target modes and keys are in [onchain](onchain.md).

## Validation

Control characters are stripped. Text is trimmed. Numbers have to be integers inside the range. Dates are RFC3339 and the year is 2024–2035. An id in a URL is 1–80 characters of letters, digits, and hyphens.

| Field | Rule |
| --- | --- |
| Phone | 10–15 digits. Other characters are dropped before the check |
| Email | Contains `@`, no spaces, at most 120 characters |
| Password | 8–80 characters, no control characters |
| One-time code | 6 digits. Hashed, 5 minutes, 5 failures lock that request |
| Door name | 2–80 characters |
| Site title | At most 80. Site description at most 400 |
| Event name | 1–120. Description 0–2000. Venue 1–160. Artwork 0–200. Class name 1–80 |
| Quantity | 1–5000 per class. Classes per event 1–8 |
| Checkout quantity | 1–20. Per-person cap 1–20 |
| Price | 1–100,000,000 IDR. Resale cap 100–1000 percent, and only when resale is on |
| Role key | Letters, digits, hyphens, 1–40, stored lowercased |
| Door code | 6–80 characters |
| Admin search `q` | Trimmed, at most 80. Empty matches everything |
| Admin `page` | Integer ≥ 1. Default 1. Below 1 is 400 `Page must be at least 1.` |
| Admin `pageSize` | 10, 50, or 100. Default 10. Anything else is 400 |
| Admin role filter | Comma-separated keys, at most 20, each must exist. Unknown is 400 `Unknown role.` Too many is 400 `Too many roles.` |
| Page window | Offset `(page - 1) * pageSize` must be ≤ 1,000,000. Past that is 400 `Page is too large.` |

The `events.venue` column has to accept 160 characters, the same width the validator allows. A shorter column would reject a value the form already accepted.

A user must have at least one role, and each role must already exist. A new role must have at least one known permission. The same permission key always has the same `surface`.

## Filters and lists

Lists stay fast because the filter runs in SQL and the response is one page.

| List | Search | Filter | Match |
| --- | --- | --- | --- |
| Users | `q` on name, email, or phone | `role`, several keys | Any selected role. Empty `role` is every account |
| Roles | `q` on the role key | `permission`, one key or all | The role includes that permission |

Search is case-insensitive. `%`, `_`, and `\` in `q` are escaped before `LIKE`, so a search string cannot widen into another pattern. User role match is `FIND_IN_SET` combined with `OR`. Order for users is display name, then id. Order for roles is the role key.

Changing search, filter, or page size on the client returns to page 1. A page past the end is an empty list with the real `total`. Dashboard totals use `total`, not the length of the current page.

The client does not keep a second copy of the list to filter in the browser. Public event cards are the published set for that response, not an admin dump.

## Rate limits

One API process with `REDIS_URL` empty keeps this count in memory. Restarting that process clears it. Two or more API processes use Redis, specified in [deployment](deployment.md). The key and the window stay the ones in the table below. Redis down fails a new counted attempt closed. It does not change a ticket.

The address is the first `X-Forwarded-For` value, trimmed, at most 80 characters. When that header is missing the address is `local`. The Next.js rewrite does not set a distinct client address, so browsers on this machine share the `local` bucket. Caps below are sized for that shared bucket. A proxy in front of the API must set the header to the real client, and must not forward a client-supplied value unchanged.

The key is `bucket:address` for admin, and `bucket:address:extra` for the other limits. `extra` is empty, or the email or phone when a code is requested.

| Action | Limit | Window |
| --- | --- | --- |
| Password login | 10 | 10 minutes |
| Register | 8 | 10 minutes |
| Request a code | 8 per address, and 5 per email or phone | 10 minutes |
| Verify a code | 10 per address. 5 wrong tries lock that code | 10 minutes |
| Logout | 30 | 10 minutes |
| Screening | 30 | 10 minutes |
| Create or cancel a hold | 20 | 10 minutes |
| Pay, prepare payment, retry, or start a gateway | 40 | 10 minutes |
| Confirm a gateway payment | 240 | 10 minutes |
| Gateway notification | 60 | 1 minute |
| Scan | 60 | 1 minute |
| Door code | 60 | 1 minute |
| Listing create or cancel | 20 | 10 minutes |
| Create an event | 10 | 1 hour |
| Update an event | 20 | 10 minutes |
| Publish | 10 | 10 minutes |
| Admin list (users, roles, settings read) | 600 | 10 minutes |
| Admin write, including impersonate | 30 | 10 minutes |
| Profile save | 20 | 10 minutes |
| Step-up | 30 | 10 minutes |
| Google start or callback | 20 | 10 minutes |
| Pending registration read | 30 | 10 minutes |
| Public and account reads | 600 | 10 minutes |
| Simulation reset | 5 | 10 minutes |

Every counted refusal is `Too many attempts. Try again shortly.` Google over the limit returns to the login page. A cookie value is accepted only when it is 1–80 letters, digits, or hyphens. A Google code longer than 2048 characters, or a state longer than 80, is refused. Settings secrets are at most 300 characters, and a redirect URL has to start with `http://` or `https://`.

## UI

The two shells do not share a component set, so a client page cannot inherit an admin theme and an admin dialog cannot inherit the public stylesheet.

| | Client | Admin |
| --- | --- | --- |
| Layout | `(client)`, header, `.site` | `(admin)`, sidebar, no client header |
| Look | sorak stage skin under `.site`: white, electric blue `#0055FF`, night `#090D16`; Anton, Inter Tight, DM Mono. CSS is unlayered (`globals.css`, `fan.css`, and `landing.css` on the home page) | shadcn `base-nova`, Tailwind v4, the same palette and fonts on `html.admin-skin`. Dark is `#090D16` |
| Copy | English, including alerts. Impersonation return is `Back to admin` | English, including the page code and the API errors |
| Theme | Light only. `dark` is removed from `html` when the admin layout unmounts | Dark by default. `admin-theme` in `localStorage` |
| Icons | Not a chrome language. The admit word is `Admit` | Only theme, CRUD, back, impersonate, sidebar, page previous and next, and badges. The Roles mark is a key |
| Lists | The server already filtered | One page. Filters are text, not icons |
| Forms | The browser disables submit outside the same ranges the API checks. The API `error` string is still the result that counts | The same. Modals for users, roles, events, and categories. Settings stays on the page |

A portaled admin dialog follows the theme only because `dark` is on `documentElement` while the admin layout is mounted. Keyboard use and contrast for the public site are required. The door result is one decision, then the name and class, readable at arm's length. The door has no typed code. The QR changes every 30 seconds. On the fan's screen the live QR blurs while the tab is hidden or not focused and carries a moving watermark with the holder's name. These only discourage a casual capture; the 30-second code and the single admit are what refuse a copy. Animations follow `prefers-reduced-motion`, and the floating cursor badge never appears on touch screens.

The client must not label a person "scalper". A risk outcome is a check or a lower quantity, told in plain language.
