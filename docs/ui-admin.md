# Admin UI

This is the screen contract for the admin layout. Routes and response shapes are in [routes](routes.md). The client layout is a separate document, [ui-client](ui-client.md), and is not specified here. Where each product feature sits, core or additional, is in [features](features.md).

The site has two layouts and no others. A permission's `surface` column decides which layout it belongs to: `client` (is-client) or `admin` (is-admin). Role names do not get their own folders or layouts. Buyer, organizer, and door pages live under the client layout. Admin pages live under the admin layout. An account can hold both kinds of permission and then sees both shells.

## What it uses

The admin shell is a Next.js route group, `(admin)`, on the same app as the client site. It does not load a second design system.

| Piece | What it is for |
| --- | --- |
| Next.js, React, TypeScript | The pages under `/admin`. The root layout only supplies `html`, `body`, and the Geist font variable `--font-sans` |
| Tailwind CSS v4 | Utility classes. Admin color and radius come from CSS variables, not from a second palette |
| shadcn/ui `base-nova` | The component set. `components.json` sets style `base-nova`, base color `neutral`, CSS variables on, and the icon library `lucide`. Files live in `web/src/components/ui` |
| Base UI (`@base-ui/react`) | The headless behavior inside those shadcn files. This preset does not use Radix. Triggers take a `render` prop, not `asChild` |
| Lucide (`lucide-react`) | The only icon set. One icon component per action, never an emoji or a character typed as a picture |
| `web/src/app/(admin)/admin/chrome.tsx` | Shared pieces that are not a shadcn primitive: `IconButton`, `Notice`, `RoleBadge`, `Pager`, and `dialogClass` |
| `localStorage` key `admin-theme` | Dark or light. Not a MySQL setting |

Installed shadcn pieces the admin screens actually mount:

| Component | Where |
| --- | --- |
| Sidebar, SidebarProvider, SidebarTrigger, SidebarRail, and the menu, group, header, and inset parts | The shell. `collapsible="offcanvas"`: a sidebar on a wide screen, a sheet on a narrow one. The sheet is the sidebar's own mobile panel, not a separate page |
| TooltipProvider, Tooltip, TooltipTrigger, TooltipContent | Wraps the shell, because the sidebar and every icon button need a tooltip. `TooltipProvider` has to sit outside `SidebarProvider` |
| Button | Text actions and the base of `IconButton` |
| ToggleGroup, ToggleGroupItem | Dark and light. The group value is a list of strings. The control keeps the last chosen value and ignores an empty list |
| Skeleton | While `/api/me` is loading, the shell shows a sidebar skeleton and a content skeleton. The sidebar stands in for the brand, the menu, and logout. The brand is the mark and the title on one line. A list page shows the same title panel as the loaded page, including the create button's place when that page has one, then one panel. Settings shows the card: a title, a description, the five tabs, and the site fields. On a narrow screen the sidebar stays closed, the same as the loaded shell |
| Card | Dashboard totals and the settings form. A dashboard card is a link to its page |
| Badge | Status (Required, Off, Set, Empty) and each role name |
| Table | Users, roles, events, categories, and tickets. Column titles are text |
| Input, Label, Textarea | Search boxes and form fields. The label is the visible name of the field |
| Select | Page size, the permission filter on roles, event status, the event filter, the category filter, ticket state, transaction environment, transaction status, and the bulk action on each table. An item value cannot be empty, so "all" means every row and "none" means no bulk action yet |
| DropdownMenu, DropdownMenuCheckboxItem | The user role filter. Several roles can stay checked. `closeOnClick` is false so the menu stays open |
| Checkbox | One box per role in the user modal, one box per permission in the role modal, and one box per row for bulk actions |
| Switch | The phone-code setting, resale on a category, and verified on a user row |
| Dialog | Create and edit for users, roles, events, categories, and tickets. Settings does not use one |
| Alert | SweetAlert, painted with the admin skin: rounded panel on the popover colour, Anton title, pill buttons. An error or a success line opens a popup. Delete and bulk apply confirm in SweetAlert. Delete is the red button. Other confirms are the blue button |
| Pagination | Previous and next around the `page / pages` text |
| Sheet | Only inside the sidebar, for the narrow-screen panel |
| Separator | A break inside the settings form |
| Tabs, TabsList, TabsTrigger, TabsContent | Settings. One tab is visible at a time. The selected tab is the blue one |

`IconButton` is a Button of size `icon-sm` (save on settings uses `icon`) with `aria-label`, a visually hidden label, and a tooltip that repeats that label. Save and Create use the default button: a solid electric blue `#0055FF` fill with a soft blue glow, in both modes. Delete is a soft red that turns solid red on hover. Buttons lift on hover and press in slightly when tapped. `RoleBadge` is a Badge: `admin` is `default`, `organizer` is `secondary`, every other role is `outline`. `dialogClass` is `max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-lg`, passed to `DialogContent` so a tall form scrolls inside the viewport. The dialog's own default width is `sm:max-w-sm`; admin modals replace that.

Icons, and only these:

| Icon | Use |
| --- | --- |
| Moon, Sun | Theme |
| Plus | Create |
| Pencil | Edit |
| Trash | Delete |
| Check | Save |
| X | Cancel |
| ArrowLeft | The sidebar link back to the client site |
| LogOut | Logout at the bottom of the sidebar |
| LogIn | Impersonate |
| LayoutDashboard, CalendarDays, Tags, Ticket, Receipt, Landmark, Users, Settings, Key | Sidebar destinations. Landmark is Payouts, beside Transactions |
| ChevronLeft, ChevronRight | Previous and next page |
| Badge | Status and role names. The badge is the component. The role name inside it is text |

Search, the role filter, the permission filter, the page-size filter, and table columns have no icon. A required field label ends with *. Optional fields do not. The signed-in name is text at the right of the header and links to `/admin/profile`. The Roles destination uses a key icon. Table badges use a distinct color for each status, role, and permission surface. The mark at the top left of the sidebar is the saved logo, with the site title beside it. When no logo is saved, the mark is the first letter of the site title.

## Notes

- Copy on the screen and in the page code is English. API errors are English. The public description is English too, and it is stored in MySQL.
- The shell does not render the client header. Buyer, organizer, and door links stay in the client layout.
- Dark is the default. A missing or unknown `admin-theme` value is dark. Choosing light or dark writes that key. The choice does not change the client site. Tables, selects, and the user role menu use a solid panel color for the current mode, so the canvas glow does not show through.
- The `dark` class is on `documentElement` while this layout is mounted, and it is removed on unmount. Dialogs, menus, and the mobile sheet portal to `body`, outside the admin wrapper, so they only follow the theme when `html` itself carries `dark`. The wrapper also has the class so the shell paints correctly on the first frame.
- Tailwind's dark variant is `@custom-variant dark (&:is(.dark *))`. A `dark:` utility applies to descendants of `.dark`, not to the `.dark` element itself. Variables defined on `.dark` apply to that element.
- Public CSS is unlayered. Both shells use the sorak palette. Admin keeps two modes. Dark is night `#090D16` panels with electric blue `#0055FF`. Light is white paper with the same blue. `html.admin-skin` carries the tokens and the font variables (Anton, Inter Tight, DM Mono) while this layout is mounted, so dialogs outside the wrapper follow the same mode. Page titles are Anton in capitals, table column titles are DM Mono, and table numbers are tabular.
- Motion: each admin page eases in when the path changes, dashboard cards rise in a short stagger and lift on hover, table rows arrive in a short stagger, the settings tabs slide one indicator between tabs (Base UI `Tabs.Indicator`), badges pop in, and dialogs scale and slide in over a blurred backdrop. Reduced motion turns the row and skeleton animations off.
- The shell opens for an account that has any permission whose `surface` is `admin`. It does not look up the role key `admin` to decide the layout.
- List reads allow 600 requests per 10 minutes. Writes, including impersonate, allow 30. Both windows are per caller address. The messages are English.
- The sidebar component stores its open or closed state in the `sidebar_state` cookie for 7 days. That cookie is not an account setting.

## Shell

The pieces, the icon list, and the theme rules are in the sections above. This section is the page chrome. On each list, Search through Show stay on one row. They wrap onto more rows when the window gets narrow.

The header puts the signed-in name at the far right. That name is a link to `/admin/profile`, where the account edits its name, email, phone, and password. A blank password keeps the current hash. Roles are not edited there. While `impersonating` is true, a text button reads "Stop impersonating" and calls `POST /api/admin/impersonate/stop`, then opens `/admin`. The sidebar menu ends with a link back to the client site. Logout sits in the sidebar footer, under that link, and calls `DELETE /api/auth/session`, then opens `/`.

## Dashboard

`/admin` shows the sale path in [dashboards](dashboards.md). Counts are totals. A stage that has a list is a link: drafts and published open this events list with `status`, ticket states open the tickets list with `state`, and each payment status opens transactions with `status`. A band the account cannot open is absent.

## Bulk actions

Users, roles, events, categories, and tickets each have a checkbox on the row. The Bulk action select stays hidden until at least one row is selected, so the table keeps that space. Delete is listed when the matching delete permission is on. Enable and Disable are listed when the matching edit permission is on. Apply confirms in SweetAlert, then sends the selected ids. A row that cannot change is skipped and the reason is shown. Enable and disable are stored on the row. A disabled account cannot sign in. A disabled event, category, or ticket stays out of the public sale and the door scan. The admin role stays enabled. You cannot disable your own account, and one enabled admin must remain. Delete still follows the single-row rules.

## Users

`/admin/users` requires `admin.users`. The list is one page from the API. The client does not filter or page a full dump.

| Control | Rule |
| --- | --- |
| Search | Name, email, or phone. Sent as `q`. Changing it returns to page 1 |
| Role | Multi-select. Empty means every account. Several keys are sent together. An account is kept when it has any selected role |
| Show | 10, 50, or 100. Changing it returns to page 1 |
| Pages | Previous, next, and the `page / pages` label. Past the end is an empty page with the real total |

Create and edit open a modal. Delete sits beside edit on the row and confirms in SweetAlert. The row is not a form. Fields: name, email, phone, password, and one checkbox per role that exists. Name, email, phone, and roles end with *. Password ends with * on create. On edit, a blank password keeps the current hash. The last admin cannot be removed and cannot lose the admin role. Delete is refused when a ticket, an open or confirming checkout, or an event still points at the account. A finished checkout does not block it, and those holds are removed with the account.

The Verified column is a switch. It needs `edit-user`. On marks the email verified, and the phone verified, so a manual registration can sign in without the code. Off clears the email verification, signs that account out, and the next login asks for the email code again. You cannot turn off your own row.

Impersonate is an action on the row. It opens the client site as that account. Return is "Stop impersonating" in this shell and "Back to admin" in the client header. See [routes](routes.md) for the cookie.

## Settings

`/admin/settings` requires `admin.settings`. The form is on the page, split into tabs. There is no modal. Each tab has its own Save. Save writes that tab only. Unsaved edits on the other tabs stay on the screen and are not stored. The tabs are Site, Social, Google, Payment, Twilio, and SMTP.

Site title and description end with *. Site holds the title (80), the description (400), the phone-code switch (default off; manual registration still verifies email), an optional download link (300, `http` or `https`), a logo, and a favicon. Social holds optional links for Instagram, TikTok, YouTube, GitHub, X, and Facebook (each 300, `http` or `https`, empty hides that footer icon). Google holds the client id, secret, and redirect URI. Payment holds the checkout gateway, the platform fee percent (0 to 10, default 2.5), Midtrans, and Paymenku. The fee is added to the ticket price at checkout and is the Profit figure on the dashboard. Twilio holds the account SID, token, and sender. SMTP holds the outgoing host, port (default 587), username, password, sender email, and encryption (`none`, `starttls`, or `tls`).

A logo or favicon is a JPEG or PNG of at most 2 MB. The server stores a compressed WebP for the logo and a compressed ICO for the favicon. A logo larger than 512 px on a side is scaled down to fit; a smaller logo keeps its size. The favicon is stored at 16, 32, and 48 px. Uploading replaces the previous file and does not wait for Save. The gateway select is Midtrans or Paymenku. Each gateway has its own Sandbox or Production switch. A new checkout stores that environment, and the dashboard keeps the two transaction counts apart. Saving Payment turns the other gateway off for checkout. Both key sets stay on the row. Midtrans has a Snap or API integration; API adds a payment type and, for bank transfer or convenience store, a channel. The public description is English and is stored on the site row.

## Roles

`/admin/roles` requires `admin.roles`. The list is one page from the API.

| Control | Rule |
| --- | --- |
| Search | Role key. Sent as `q` |
| Permission | One known permission, or all |
| Show | 10, 50, or 100 |

Columns are role, permissions, users, and the edit and delete actions. Each permission shows its key and its surface, Client or Admin. That surface is the `surface` column (`client` or `admin`). It is a property of the permission, not of the role, so the same key always has the same surface.

Create and edit open a modal. Delete sits beside edit and confirms in SweetAlert. The key is entered only on create and ends with *, and the permission list ends with *. Permissions are checkboxes, grouped by dashboard, events, categories, tickets, users, roles, settings, and the older area keys. Each action is its own key, such as `create-event`, `edit-event`, `delete-event`, `create-ticket`, and `impersonate-user`. The page shows a button only when that action is checked. The admin role cannot drop `admin.users`, `admin.settings`, `admin.roles`, or `admin.catalog`, and that role cannot be deleted. Those four stay locked. The action checkboxes can be cleared. A role that is still assigned cannot be deleted. A role must keep at least one permission.

Seeded surfaces:

| Permission | Surface |
| --- | --- |
| `admin.users` | admin |
| `admin.settings` | admin |
| `admin.roles` | admin |
| `admin.catalog` | admin |
| `events.manage` | client |
| `door.scan` | client |
| `tickets.buy` | client |

## Events

`/admin/events` requires `admin.catalog`. The list is one page from the API.

| Control | Rule |
| --- | --- |
| Search | Event name or venue. Sent as `q` |
| Status | All, draft, or published |
| Show | 10, 50, or 100 |

Columns are name, venue, organizer, status, categories, tickets, and the edit and delete actions. Create and edit open a modal. Delete sits beside edit and confirms in SweetAlert. Name (120), description (2000), venue (160), the cover image, start, end, door, sale open, and sale close can change at any status. The image is a JPEG, PNG, WEBP, or GIF under 1.5 MB. Create also asks for an organizer and saves a draft. Organizer, name, venue, start, end, door, sale open, and sale close end with *. Description and the cover do not. Status and the organizer of an existing event stay as they are. Delete is refused when a ticket is sold, listed, held, or redeemed, or a hold is still open, confirming, or paid. This page does not publish and does not mint.

## Categories

`/admin/categories` requires `admin.catalog`. A category is one `classes` row. The list is one page from the API.

| Control | Rule |
| --- | --- |
| Search | Category name. Sent as `q` |
| Event | One event, or all |
| Show | 10, 50, or 100 |

Columns are event, category, quantity, face price, per-person limit, resale, cap, issued, and the edit and delete actions. Prices are integer rupiah.

Create and edit open a modal. Delete sits beside edit on every row and confirms in SweetAlert. The API still deletes a category only while the event is a draft and the category has no tickets. An event keeps at most 8 categories. Event, name, quantity, face price, and per person end with *. The cap ends with * while resale is on. Before any ticket is issued, the modal can change name (80), quantity (1–5000), face price (1–100000000), per-person limit (1–20), resale, and the cap (100–1000 when resale is on). After tickets are issued, the name can still change. Quantity, face price, and the per-person limit stay fixed. The cap can go down, not up. Resale can turn off and cannot turn back on.

## Tickets

`/admin/tickets` requires `admin.catalog`. The list is one page from the API. Create and edit open a modal. Delete sits beside edit and confirms in SweetAlert. Sale, resale, and the door still change a ticket. An admin create adds one ticket to a published category and assigns a holder. It does not mint. `issued` is only for a minted seat that has not been sold. Editing, deleting, or disabling a ticket that is held by a checkout cancels that checkout first. A lapsed checkout is marked expired; a live one is marked cancelled. Held tickets without a checkout are returned to `issued`, or to `listed` when the hold came from resale.

| Control | Rule |
| --- | --- |
| Search | Ticket number. Sent as `q` |
| Event | One event, or all |
| Category | One category, or all |
| State | All, or `issued`, `held`, `owned`, `listed`, `redeemed` |
| Show | 10, 50, or 100 |

Columns are number, event, category, seat, state, holder, listing price, and the edit and delete actions. A `redeemed` row also says Already used. The event name links to the event list filtered by that name. The category name links to the category list for that event. The holder is the display name and links to the user list filtered by that name. An empty holder is a dash, not a link. The mint address stays off this table. Create asks for a published category, a state of `owned`, `listed`, `held`, or `redeemed`, a holder, and a listing price when the state is `listed`. Category, state, holder, and that listing price end with *. Edit can also set `issued` when that seat was minted.

## Transactions

`/admin/transactions` requires `view-dashboard`. The list is one page of `transaction_history`. A sandbox row has a delete button. It confirms in SweetAlert, then removes that line. A production row has no delete button.

Planned for the public-chain phases: a chain operations list with pending, failed, and stuck transactions, the ticket or resale order, the signature, and a retry; a conflicts list from the reconciler; and an event cancellation record with its refund batch. Gate keys are registered and retired from the event admin. The design is in [onchain](onchain.md).

| Control | Rule |
| --- | --- |
| Search | Buyer name, email, event, category, checkout id, or summary. Sent as `q` |
| Status | All, or `open`, `confirming`, `paid`, `failed`, `cancelled`, `expired` |
| Show | 10, 50, or 100 |

The page names the active payment mode once, under the title. That mode is the active gateway in payment settings. The list and its total are that mode only. There is no control for the other mode. Columns are time, buyer, event, category, kind, amount, status, summary, the gateway reference, and delete when the active mode is sandbox. The buyer name links to the user list. The event name links to the event list. An empty name or reference is a dash. Amounts are integer rupiah. A new line is written when checkout starts, when the payment page opens, and when the status becomes confirming, paid, failed, cancelled, or expired. The line keeps the environment the checkout started in. The same status and the same sentence are not stored twice in a row.

## Payouts

`/admin/payouts` requires `view-dashboard`. It sits beside Transactions. The page names the active payment mode once, under the title, and shows the owed and transferred rupiah for that mode. The list is that mode only. There is no control for the other mode. A line under the title says the page records a bank transfer and does not call the payment gateway.

| Control | Rule |
| --- | --- |
| Search | Seller name, email, event, ticket number, bank, or reference. Sent as `q` |
| Status | All, or `owed`, `sent` |
| Show | 10, 50, or 100 |

Columns are time, seller, event, ticket, amount, bank, account, status, and reference. The seller name links to the user list. The event name links to the event list. An empty seller is a dash. A missing bank account reads `No bank account` and has no transfer button. An owed row with an account has a reference field and `Mark transferred`. A sent row shows the stored reference. Amounts are integer rupiah. The account number is shown in full so the transfer can be made.

## Limits

Admin list reads allow 600 requests per 10 minutes. Admin writes, including impersonate, allow 30 per 10 minutes. The messages are English. The other limits, the filter rules, and the header middleware are in [guards](guards.md).
