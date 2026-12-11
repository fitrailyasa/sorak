# Dashboards

This file owns the organizer home and the admin home when those screens show the sale as one path. The steps are the workflows in [workflows](workflows.md). The per-event inventory and risk sentence stay on the event overview (WF-8). These two homes are the same path, summed.

`/admin` and `/organizer` show this path. Layout, type, and the pieces around the path stay in [ui-admin](ui-admin.md) and [ui-client](ui-client.md). This file does not add a workflow.

## What a reader should see

A ticket moves in one direction. Both dashboards use that order, in the words already on the event overview.

```mermaid
flowchart LR
  draft[Draft] --> published[Published]
  published --> available[Available]
  available --> held[In checkout]
  held --> owned[Sold]
  owned --> listed[On resale]
  owned --> admitted[Admitted]
  listed --> held
```

`Available` is tickets in state `issued`. `In checkout` is `held`. `Sold` is `owned`. `On resale` is `listed`. `Admitted` is `redeemed`. Held, owned, listed, and redeemed for a class never exceed the issued quantity. A listed ticket has no live door code. Those rules are in [workflows](workflows.md).

Screening sits beside the sale, not inside the ticket states. The three outcomes are allowed, a short check, and limited. There is no banned outcome.

## Shared rules

- Copy is English. Prices that appear are integer rupiah. Counts use tabular figures.
- A number is the total, not the length of the current page.
- A stage is a link when a list for that stage already exists. A stage with no list is a number only.
- A failed load keeps the last empty mark and one sentence. It does not show a zero that was never loaded.
- After a successful load, a real zero is `0`.
- Secrets stay off both homes: SMTP password, gateway keys, webhook secret, and the chain secret key.
- Neither home shows a phone number, a biometric, a door code, or a named list of fans accused of scalping.
- The organizer home counts only events whose organizer is the signed-in account. The admin home counts the whole site.
- An account that cannot open a list does not see that list's card. An omitted section is not rendered as zero.

## Organizer home

`/organizer` stays in the client layout and still requires `events.manage`. Create event stays. The cover grid and the All / Published / Drafts filter stay under the path. A draft card still opens the editor. A published card still opens that event's overview.

Above the grid, the path is one row of stages. The sum is every event this account owns.

| Stage | Count | What it means | Opens |
| --- | --- | --- | --- |
| Drafts | Events with status `draft` | Saved. Nothing has been issued | The Drafts filter on this page |
| Published | Events with status `published` | The show can have an allotment | The Published filter on this page |
| Available | Tickets in `issued` | Still for sale at face price | The published cards. There is no ticket list in this layout |
| In checkout | Tickets in `held` | A 10-minute hold from WF-5, primary or resale | The same |
| Sold | Tickets in `owned` | Paid, and not listed or admitted | The event overview of a published show |
| On resale | Tickets in `listed` | Listed at or below the cap (WF-6) | The event overview |
| Admitted | Tickets in `redeemed` | A door scan admitted the holder (WF-7) | The event overview |

The row under the path is the risk line from WF-8, summed across those events. It uses the same sentence the overview already uses: “N suspicious purchase attempts from G groups.”, or “No suspicious attempts yet.” Under the sentence: Allowed, short checks, and limited. Groups count only stepped-up and limited attempts that carry a group id. The line does not open a list of people.

Under the stages, Collected is one figure: the rupiah of paid checkouts on this account's events in the active payment mode. That mode is the active gateway's `isProduction` flag: production when the flag is on, otherwise sandbox. The other mode is not shown, and the two modes are not added together. A checkout that is paid twice in the history still counts once, at the checkout amount. Resale and primary are both included, because both are paid checkouts on those events. There is no transaction list in this layout, so Collected is a number only.

When at least one published event has an end still in the future, a single line names the soonest door: the event name and the door time, and it opens that overview. When every owned event has ended, or none is published, that line is absent.

An account with no events sees the empty studio that is already specified. The path is hidden until the first event exists.

`GET /api/organizer/events` stays the card list. The sums come from one call so the page does not request an overview per event.

`GET /api/organizer/dashboard` requires the session and `events.manage`. Another organizer's rows are not included. A missing permission is 403.

```json
{
  "events": { "draft": 0, "published": 0 },
  "tickets": { "issued": 0, "held": 0, "owned": 0, "listed": 0, "redeemed": 0 },
  "risk": {
    "allowed": 0,
    "steppedUp": 0,
    "limited": 0,
    "suspiciousAttempts": 0,
    "groups": 0,
    "sentence": "No suspicious attempts yet."
  },
  "revenue": { "sandbox": 0, "production": 0, "activeMode": "sandbox" },
  "nextDoor": { "id": "", "name": "", "doorTime": "" }
}
```

`nextDoor` is `null` when no upcoming published event exists. `suspiciousAttempts` is stepped up plus limited. `groups` counts distinct group ids on those two outcomes. The sentence is the same rule as the event overview.

## Admin home

`/admin` stays in the admin layout. Seeing the page requires `view-dashboard`. The shell, the theme, and the sidebar stay as they are in [ui-admin](ui-admin.md).

The page has three bands, in this order: whether the sale can run, where tickets are, and where the money and the accounts are. Each band is a heading plus the cards. The heading names the band in a sentence, not a slogan.

### Whether the sale can run

These are badges, not secrets. Each badge opens `/admin/settings`. A viewer without `view-settings` does not see this band.

| Check | Ready | Not a failure |
| --- | --- | --- |
| Email | Host and from are both set on the SMTP row | Either is empty. The badge says Empty. The password is not read onto the page |
| Payment | The active gateway is ready, in the same sense as public `paymentReady` | The badge names the gateway, `midtrans` or `paymenku`, and `sandbox` or `production` |
| Google | Client id and client secret are both set | Empty |
| Phone codes | The switch is on or off | Off is a state, not an error. The badge says Required or Off |
| Chain key | A public key is derived for the door | Empty. The secret key is not on this response. The cluster name and the program id may be shown |

Email Empty means codes are not going out through SMTP. It does not mark the account unverified by itself.

### Where tickets are

The same stages as the organizer path, counted for every event. Drafts and Published open `/admin/events` with that status. Available, In checkout, Sold, On resale, and Admitted open `/admin/tickets` with `state` set to `issued`, `held`, `owned`, `listed`, or `redeemed`. Categories remains a count and opens `/admin/categories`.

A viewer without catalog permission does not see this band. Admin still does not mint from the dashboard, and a card does not change a ticket state.

The risk sentence is the same WF-8 sentence, summed for the whole site, still without names. It sits under the ticket path. It is not a link to a person.

### Where the money and the accounts are

The money band shows one environment, the active gateway's mode. That mode comes from the payment setting in use: the active gateway's `isProduction` flag. Collected is the rupiah of paid checkouts in that mode. A repeated paid row for the same checkout counts once. The other mode is not on the page, and the two modes are not added into this total. Collected opens `/admin/transactions` with status `paid`. The other cards are the statuses the transactions page already filters: `open`, `confirming`, `paid`, `failed`, `cancelled`, `expired`. Each card opens `/admin/transactions` with that status. The list follows the same payment setting and does not offer a second environment.

Accounts is the user total and opens `/admin/users`. Unverified is the count of accounts whose email is not verified yet. It opens the same users list. That list has no verified filter, so the count is the signal and the list is every account. A viewer without a user permission does not see these two cards. A viewer without `view-dashboard` does not see the payment cards, which is the same gate the transactions page uses.

`GET /api/admin/dashboard` requires a session and `view-dashboard`. Keys for a band the session cannot see are omitted. A zero the session is allowed to see is present.

```json
{
  "ready": {
    "email": false,
    "payment": { "provider": "midtrans", "mode": "sandbox", "ready": false },
    "google": false,
    "phoneCodes": false,
    "chain": { "cluster": "", "programId": "", "publicKeySet": false }
  },
  "events": { "draft": 0, "published": 0 },
  "categories": 0,
  "tickets": { "issued": 0, "held": 0, "owned": 0, "listed": 0, "redeemed": 0 },
  "risk": {
    "allowed": 0,
    "steppedUp": 0,
    "limited": 0,
    "suspiciousAttempts": 0,
    "groups": 0,
    "sentence": "No suspicious attempts yet."
  },
  "payments": {
    "sandbox": { "open": 0, "confirming": 0, "paid": 0, "failed": 0, "cancelled": 0, "expired": 0 },
    "production": { "open": 0, "confirming": 0, "paid": 0, "failed": 0, "cancelled": 0, "expired": 0 },
    "activeMode": "sandbox"
  },
  "revenue": { "sandbox": 0, "production": 0, "activeMode": "sandbox" },
  "accounts": { "total": 0, "unverified": 0 }
}
```

`phoneCodes` is true when the one-time-code switch is on. `email` is true only when SMTP host and from are both non-empty. `payment.ready` follows the gateway readiness check. No key material is in this JSON.

## What these homes do not become

- They do not replace the event overview, the users table, or settings.
- They do not ban a group, refund a payment, or publish an event.
- They do not show royalty. That split is WF-9 and is not in this release. Seller payouts, the owed listing price and the recorded bank transfer, are on `/payouts` and `/admin/payouts`, not on these homes.
- They do not show chain operations or cancellation. Those lists are specified in [onchain](onchain.md) and are not on this home until that phase has a page.
- The organizer home does not show another organizer's drafts, sales, or attempts.
