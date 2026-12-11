# Features

What each feature is for, what it is built with, and the notes that keep it inside the product rules. Step-by-step behavior is in [workflows](workflows.md). Endpoints are in [routes](routes.md). Requirements IDs are in [product](product.md). Records are in [data](data.md). The first-release cut is in [release](release.md). Middleware, validation, filters, and rate limits are in [guards](guards.md). The checks that prove a sale are in [testing](testing.md).

Core features are the loop a fan and an organizer can finish: publish, verify, buy, hold a ticket, resell under the cap, enter once. Additional features make that loop operable and clearer. They do not replace it.

## Core

### Events and issuance

An organizer publishes a fixed allotment. Each seat becomes one ticket number.

Uses: the organizer pages in the client layout, `events.manage`, MySQL `events` and `classes`, and the Anchor program specified in [contracts](contracts.md). Publish asks the API to mint. The API is the only caller.

Notes: one Token-2022 mint per ticket, supply 1, decimals 0. Mint authority is revoked in that same transaction. Freeze authority and the permanent delegate stay with the program. A second publish does not mint again. Quantity, face price, and a looser cap cannot be edited after issue. The cap can be tightened, and resale can be turned off. Turning resale off cannot be turned back on. WF-1 and WF-2.

### Account name

A purchase cap belongs to the account. The name saved at registration is the name staff read at the door.

Uses: email and password on `POST /api/auth/login`, and `displayName` on register. The password is stored as a hash and is never returned. Caps count `Owned`, `Listed`, live `Held`, and already `Redeemed` tickets for that person and class.

Notes: there is no separate identity page. Phone numbers are not sent to the organizer or to door staff. Door staff see the display name. WF-3.

### Screening

Every primary and resale attempt is scored before a hold starts.

Uses: `POST /api/checkout/screen`. Outcomes are `allow`, `step-up`, and `limit`. The attempt row stores the outcome, the allowed quantity, and a group id when the attempt joined a cluster. The organizer overview reads those counts.

Notes: there is no banned outcome. The fan-facing name of this step is Quick check. A low-risk buyer sees no risk language. The scorer still detects scalper patterns: automated timing, many accounts on one device or network, repeated buys that cluster, and registration details that cluster with them. A match is stepped up or limited, and the group id feeds the organizer summary. The current stand-in runs in this order: over stock or over the personal cap returns `limit`; a phone ending in `99` that has not passed step-up returns `step-up`; otherwise `allow`. A hold is refused when a required step-up was skipped. WF-4 and WF-8.

### Checkout and the ticket wallet

Rupiah assigns specific tickets. The fan's wallet lists them.

Uses: `POST /api/checkout/holds` (10 minutes), the checkout page, `payments` (one row per hold), and the program move from the event account to the buyer's program-derived token account. The wallet reads `GET /api/wallet/tickets`. History lines are plain language. The mint address is only in the disclosure.

Notes: the buyer pays the ticket price plus Sorak's platform fee. The fee percent is copied onto the hold. The default is 2.5%. Timeout, cancel, or a failed payment returns a primary ticket to `Issued`. The same hold and the same buyer can be completed again. A completion after another holder already owns the ticket fails, and that extra payment is refunded. It does not become a second ticket. If money is taken and the write has not landed, the wallet shows confirming and the retry does not charge again. The fan does not see gas, a seed phrase, or a request to sign for the NFT. WF-5.

### Resale under the cap

A holder who cannot attend lists that same ticket on sorak.

Uses: `POST /api/tickets/{id}/listing` with a price in IDR, the public listing on the event page, and the same screening and checkout as a primary buy. The program stores the asking price on the ticket account and the cap on the class. The resale instruction reads those stored values.

Notes: a price above the cap is refused in the form and again in the program. The seller cannot buy their own listing. While listed, that ticket has no door code. Cancel returns it to `Owned` only when checkout does not already hold it. A failed resale payment returns the ticket to `Listed`. The same mint moves. The ticket number does not change. WF-6. The target resale escrow, where the money and the ticket swap in one program transaction, is in [onchain](onchain.md). The current build still takes IDR first and moves the ticket from the server.

### Door

Staff admit the holder once. A photograph of an older code does not enter.

Uses: the holder page inside the check-in window (door time until event end), `GET /api/wallet/tickets/{id}/code`, and `POST /api/door/events/{eventId}/scans`. The payload is `SRK.[ticket-number].[time-slice]`. It rotates every 30 seconds. The door reads it with the camera only. Door staff, or an admin with the catalog, can open the doors immediately with `POST /api/door/events/{eventId}/open` so a check does not wait for the scheduled door time. `door.scan` is the permission for the scanner.

Notes: the code exists only for the owner, state `Owned`, inside that ticket's door window. Results are `admit`, `already_used`, `expired`, and `not_valid`. The admit word on the client screen is "Admit". Admit shows the event, the display name, and the class, then sets `Redeemed` on the ticket account. The scanner page does not have to be that event. The NFT stays where it is. It is not burned. A second scan does not admit. Staff do not see a risk score. WF-7. The target gate proof, with a gate key signature and a program redemption, is in [onchain](onchain.md). The current build verifies the code on the server.

## Additional

These sit on top of the loop. The loop still works if a pilot turns the optional ones off.

### Two layouts and the permission surface

Role names do not get folders. A permission row stores `surface` as `client` or `admin`. That column chooses the shell.

Uses: the `permissions` table (`role_name`, `permission`, `surface`), `GET /api/me` returning `permissions` as `{ key, surface }[]`, one `(client)` layout, and one `(admin)` layout. Seeded surfaces: `admin.users`, `admin.settings`, `admin.roles`, and `admin.catalog` are `admin`. `events.manage`, `door.scan`, and `tickets.buy` are `client`. The same key always has the same surface.

Notes: an account may hold both surfaces and then sees both shells. The client header shows a destination only when the account has that client permission. The admin shell opens when any permission has surface `admin`. Both sites are English. The client site uses the sorak stage skin: white, electric blue `#0055FF`, night `#090D16`, Anton, Inter Tight, and DM Mono. The screen contracts are [ui-client](ui-client.md) and [ui-admin](ui-admin.md).

### Admin console

Operators edit accounts, roles, the site row, and the live catalog without opening the database. The catalog is events, ticket categories (`classes`), and tickets.

Uses: shadcn/ui `base-nova` on Tailwind v4, Base UI, Lucide, and the pieces named in [ui-admin](ui-admin.md). Users and roles are paged by the API at 10, 50, or 100. The user role filter is a multi-select: an account matches when it has any selected role. Settings is an in-place form. Create, edit, and delete open a dialog.

Notes: icons are only the theme control, create, edit, delete, save, cancel, back, impersonate, sidebar destinations, page previous and next, and badges. Filters, columns, and the signed-in name stay text. The name sits at the right of the admin header and opens that account's profile. The last admin cannot be removed or lose the admin role. The `admin` role cannot be deleted or lose `admin.users`, `admin.settings`, `admin.roles`, or `admin.catalog`. Each catalog, user, role, and settings action has its own permission checkbox. Each admin table also has a bulk select for delete, enable, and disable. A role that is still assigned cannot be deleted. Catalog writes follow the same limits as a published event: quantity, face price, and a looser cap stay fixed after tickets are issued, and resale that is off stays off. Admin does not mint and does not change a ticket state. List reads allow 600 per 10 minutes. Writes allow 30. WF-10.

### Sign-in extras

Password login is the way in. One-time codes and Google are optional.

Uses: the `site` settings row for `otp_enabled`, `google_json`, and `twilio_json`. Codes are 6 digits, stored as a hash, valid for 5 minutes, and lock after 5 failures. The pending step uses the `pending` cookie. Google uses `oauth` for state.

Notes: manual registration always verifies email before a session exists. The code is entered on `/verify-email`, not on the login form. Login of an unverified account links there only after that attempt is refused. The one-time-code switch defaults to off. While it is off, the email code is enough and the session opens. While it is on, a phone code follows the email, except for an account with the admin role. That account opens a session after the email code. The chosen role stays through that check. Google asks only for the phone when the switch is on, except for an admin. A new Google account takes the role from the register link. If Twilio is empty, codes go to the API log and `DATA_DIR/otp-outbox.log` (default directory `data`). They are not returned in JSON. If the Google id or secret is empty, the button returns to `/login?error=google`. Seeded logins, inserted only when the email is missing, are `admin@admin.com`, `organizer@admin.com`, `door@admin.com`, and `user@user.com`. Each password is `password`. Their emails are already verified.

### Impersonation

An operator with `admin.users` opens the site as another account, then returns.

Uses: `POST /api/admin/users/{personId}/impersonate` and `POST /api/admin/impersonate/stop`. The browser session becomes the target. The admin session id stays in the `impersonator` cookie (`httpOnly`, 14 days). `GET /api/me` reports `impersonating`.

Notes: a second impersonation does not nest. If the impersonator cookie is already set, that cookie is the actor. Stop restores the admin session and deletes the temporary one. Logout deletes both sessions and clears both cookies. The client header button is "Back to admin". The admin header button is "Stop impersonating". Both return to `/admin`.

### Gateway checkout

The admin chooses one gateway for checkout: Midtrans or Paymenku. Midtrans runs as Snap (popup) or API (Core API charge with a redirect). The other gateway's keys stay saved and are not used. A buyer pays the hold in rupiah through that gateway. The ticket is recorded only after the gateway confirms the payment. Returning from the gateway checks that status and opens My tickets as soon as it is paid. The ledger records the ticket after that page has moved on.

Uses: `payment_json` on the `site` row. Midtrans and Paymenku each keep `isProduction`. A new checkout stores `sandbox` or `production` from the active gateway, and later history rows keep that value. `POST /api/checkout/holds/{holdId}/gateway` starts Snap, the Midtrans API charge, or the Paymenku redirect. `POST .../confirm` and the notification routes `POST /api/payments/midtrans` and `POST /api/payments/paymenku` settle the hold. Midtrans notifications are SHA-512 of the order id, status code, gross amount, and server key. Paymenku notifications are HMAC-SHA256 over the timestamp, a dot, and the raw body, accepted within five minutes. The paid amount has to match the hold.

Notes: checkout does not take a crypto payment. If the active gateway has no keys, the buyer sees `Online payment is not configured.` Switching the gateway does not delete the unused keys. After the rupiah payment is confirmed, the program mints or moves the ticket on the in-process ledger. That ledger is not a public Solana cluster, and the mint is not placed in a browser wallet. A proof link may point at `http://127.0.0.1:8080/rpc` today. The target public proof and resale escrow are in [onchain](onchain.md). `POST .../pay` with `{ result: success | fail | confirming }` remains for tests. A body that carries `publicKey` or `transaction` is refused with `Payment is in rupiah.`

### Site copy and the demo catalog

The public title and description come from MySQL, not from the environment. The default title is `sorak`. The default description is `Tickets for the audience, not for scalpers.`

Uses: `GET /api/settings/public` for the title, the description, `otpEnabled`, `googleEnabled`, `paymentProvider`, and `paymentReady`. Secrets stay on the admin settings response. `POST /api/sim/reset` rebuilds the event catalog when `SIM_ALLOW_RESET` is not `false`.

Notes: reset does not delete the settings row and does not clear the ledger, so minting the same seats again is skipped. Catalog people who are not the four logins stay so the route-map states can be seen. They are not a way to sign in.

### Later

Specified so the first release does not block them. Not part of the loop above.

| Feature | Uses when it ships | Note |
| --- | --- | --- |
| Public program and proof | Every ticket has a durable program account and a public proof link. [onchain](onchain.md) phase 0 | The current build runs the program in-process |
| Resale escrow | The money and the ticket swap in one program transaction, with a permissionless refund after the deadline. [onchain](onchain.md) phase 2 | The buyer still sees rupiah. Off-platform premiums are not covered |
| Resale royalty | A percent of the recorded listing price, split inside settlement. WF-9 | The buyer still pays one price. Off-platform premiums are not royalty |
| Gate key and offline journal | A signed payload and a program redemption, with a local journal when the venue has no network. [onchain](onchain.md) phase 1 | Offline admits are best-effort, not globally unique |
| Face match at the door | The identity already on file, compared at scan | Aimed at people who sell the account. The rotating code stays |
| Appeals and a review queue | An operator list of repeated step-ups and clusters | A score still does not close an account by itself |
| Refunds and cancellation | An on-chain event cancellation flag that makes every ticket non-redeemable, plus a gateway refund record for the current holder. [onchain](onchain.md) phase 3 | The chain proves the cancellation; the gateway proves the fiat refund |
| Seat maps and promo codes | Extra fields on the class and the event page | Allotment rules stay the same |
| Waiting room, a draw, and a waitlist | The drop in [product](product.md): a queue with a number and an estimate, an optional draw for a large event, and a waitlist when the allotment is gone | The 10-minute hold and the remaining count already ship. These three stay on this list |
