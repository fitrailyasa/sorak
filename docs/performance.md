# Performance

How the hot reads stay short while the sale rules stay the same. Tables are in [data](data.md). The door payload is in [onchain](onchain.md).

The API keeps one MySQL connection behind one lock. Checkout, settle, cancel, and the call that opens a payment page stay on that lock for the whole operation, so two buyers cannot take the same seat and a cancel cannot land in the middle of opening the payment page. Confirming a payment still lets go of the lock while it asks the gateway, then takes the lock again to settle. Redis is still only the rate-limit counter. It does not store tickets, sessions, or fees.

## Catalog and event page

`GET /api/events` and the door event list expire open holds once, then read every published event in one query. Remaining seats are the enabled tickets still in `issued`. The lowest face price is the minimum across enabled categories. Sale phase uses the same window as before.

`GET /api/events/{id}` counts ticket states for that event in one grouped query, and the signed-in viewer's per-person counts in a second. Listings are the enabled `listed` rows, matched to the categories already loaded. A disabled ticket or a disabled category stays off the page.

The organizer overview uses those same class counts, and reads every purchase attempt for the event in one query.

## Dashboard counts

Event totals and ticket totals are one `GROUP BY` each. An `issued` ticket counts only when the row is enabled. The other states count every row. Collected and Profit are unchanged: Collected is ticket-price rupiah, Profit is `platform_fee` on paid holds.

## Door lookup

Each ticket stores `chain_address`, the program address derived from the event, the category, and the seat. It is written when the ticket is issued. On startup the API fills any row that does not have one yet. A signed door code looks that column up by index. If every ticket has an address and none matches, the scan is `not_valid` without reading the rest of the table. A row that still has no address falls back to the full scan.

The six-digit fallback code is a rotating value, so that path still reads owned and redeemed tickets and compares the code. Two matches still admit nobody.

## Covers

A published cover is public. The response sends `ETag` from the file size and modification time, and `Cache-Control: public, max-age=300, must-revalidate`. A request that repeats that tag gets `304` and no bytes. Replacing the file changes the tag. A draft cover stays private, `max-age=30`, and is still returned only to the organizer or someone who can edit events. The file is read after the database lock is released.

## Indexes

Added for the reads above:

| Index | Columns |
| --- | --- |
| `events_catalog` | `events (status, enabled, start_at)` |
| `events_door` | `events (status, enabled, door_time)` |
| `classes_event` | `classes (event_id, enabled)` |
| `tickets_class_state` | `tickets (class_id, state, enabled)` |
| `tickets_event_state` | `tickets (event_id, state)` |
| `tickets_holder` | `tickets (holder_id)` |
| `tickets_held_for` | `tickets (held_for_id)` |
| `tickets_chain` | `tickets (chain_address)` |
| `holds_open_expiry` | `holds (status, expires_at)` |
| `history_ticket` | `history (ticket_id)` |
| `attempts_class` | `attempts (class_id)` |
| `sessions_person` | `sessions (person_id)` |

## Wallet

The wallet loads the holder's tickets, the tickets held for them, and the tickets they sold, in one query. While that list is turned into cards, each event and category row is read once and reused.

## Left as they are

A pool of connections is not used. The payment page stays inside the database lock. Fee, Collected, and reseller payout math are not part of this pass.
