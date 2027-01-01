# Changelog

## Demo: "empty shop" for the client to add his own products (client 2027-01-01)

Demo only (branch "demo"); the shop's Windows install is not touched.

- New **empty shop**: no products, sets, SKUs, stock, customers, suppliers, sales, invoices,
  estimates, payments, purchases, deliveries, expenses, tasks or activity log. Kept: business
  settings + logo, users / passwords / PINs, categories, tax, delivery companies / drivers,
  services, finance companies, expense categories and terms. Invoices start at **786**, other
  documents at 1.
- `pnpm demo:share --empty-shop` / `--sample-data`: back up the demo database to
  `apps/demo-backups/` first, then switch. `DEMO_START=empty` in `apps/demo.env` makes the very
  first start an empty shop.
- Restarts and `--build` keep the client's data (the sample data is only loaded on the first
  start).
- **Reset demo data** now asks "Empty shop or sample data?" with a warning that everything added
  will be removed; the red bar says "· empty shop".

## Fix: demo logo error (/api/assets/logo returned 500) (client 2026-12-31)

- Cause: the demo app's data folder (uploaded logo, photos) was inside the app container, which
  `pnpm demo:share --build` / `--stop` throws away, while the demo database (its own volume) still
  pointed at the uploaded logo file. Reading the missing file gave a 500.
- `demo:share` now keeps the data folder in its own Docker volume (`hcf-pos-demo-app-data`), so
  uploads survive a rebuild.
- A logo or product photo whose file is missing now answers "not found" (the "HCF" lettering
  shows), never a 500; the screen logo also falls back to the lettering if the image cannot load.
- Demo start: a logo in Settings whose file is gone is replaced by the sample logo again.

## Fix: the main menu is on the right on every screen (client 2026-12-31)

The menu no longer jumps between sides: it is on the RIGHT on every screen (the sign-in screen is
unchanged). POS and Edit invoice keep cart LEFT, products MIDDLE, menu RIGHT; other pages show
their content on the left/middle. It is set in the page style itself, so nothing renders on one
side and then moves. Printing is unchanged (the menu is not printed). Checked at 1366 × 768 and
1920 × 1080 without horizontal scroll.

## POS and Edit invoice: cart left, menu right (client 2026-12-31)

UI only. On **POS (New Sale)** and **Edit invoice** the cart ("Current sale" / "Edit invoice #…")
is on the LEFT, the product grid stays in the MIDDLE and the main menu moves to the RIGHT. Inside
each panel nothing changes (rows, buttons, totals, auto-scroll). Fits 1366 × 768 and 1920 × 1080
without horizontal scroll (browser test `e2e/pos-layout.spec.ts` and the Edit invoice test). Every
other screen keeps the menu on the left.

## Edit invoice, discount dialog and SKU "Generate" (client 2026-12-31)

UI only: nothing about money, GST, stock, revisions or reports changes.

- "Edit order" is now **Edit invoice** everywhere staff see it: the invoice-page button, the screen
  title ("Edit invoice #192"), the save dialog ("Save the invoice changes"), the activity log
  ("Invoice edited") and the help text (which now says the invoice keeps its number and becomes a
  new revision). The permission description says the same.
- Invoice page: **Edit invoice** and **Cancel order** sit side by side in one "Change this invoice"
  group. The **Cancel some pieces** button is gone (Edit invoice takes pieces off); its API and
  dialog code stay, and pieces cancelled earlier still show with their credit notes.
- Discount dialog (line and bill discount, also in Edit invoice): **Amount ($)** first and chosen
  when the dialog opens, **Percent (%)** second. No "No discount" button: only when a discount is
  set, a small **Remove discount** link. Cancel changes nothing.
- Product form: staff type the SKU. A small **Generate** button next to each new SKU box fills the
  usual code (e.g. SOF-GRY) that no other product and no other row of the form uses; it can still
  be edited. The SKU is required ("Type a SKU for every finish, or press Generate.") and unique (a
  code another product has is refused: "SKU MIL-3-GRY is already used by another product.").
  New API: `POST /api/products/sku-suggestion` (permission "Add and edit products"). The Excel
  import still makes codes up when the SKU column is empty; the set form is unchanged.

## Edit order: POS-style cart and a Give refund screen (client 2026-12-30)

- The Edit order screen looks and works like the POS cart: every line (on the order or new) is one
  compact row — description | −qty+ | price | amount — under the same headings. New lines have a
  "New" tag; lowered or removed lines show the old quantity struck through. Tap a line for its
  Discount. No more "· invoice #…" on each line, one Cancel edit (at the bottom), and the item count
  is every item on the order.
- New top note: "Change items not delivered yet. The invoice keeps its number (#192) and becomes a
  new revision."
- Live summary at the bottom: Subtotal, GST 5%, New total, Already paid and one bold line
  "Customer pays $X", "Back to customer $X" or "No change".
- Money back → **Give refund** screen, like Take payment: Card · e-Transfer · Cash (rounded to 5¢)
  · Store credit, or "Split (2 methods)", a reference, "Remaining to refund". It starts with the way
  the customer paid; another method, or store credit, needs the Owner's PIN; a Finance sale gets
  store credit only. The change and the refund are saved together on "Confirm refund & print
  receipt" (closing the screen saves nothing), and a **refund receipt** prints.

## Edit order keeps ONE invoice number (client decision 2026-12-30, calculations §25)

- **Edit order now revises the same invoice** (#185 stays #185): lines change in place, totals are
  worked out again with GST once on the whole invoice, and the invoice shows "Revised December 30,
  2026 (revision 1)" on screen and on the PDF. No credit note, no new invoice number.
- Every version is kept: the invoice page has a **Revisions** list; an earlier version opens and
  prints as "SUPERSEDED — replaced by revision 1 on …". The sales list shows "revised ×N".
- Money: more to pay → balance due on the same invoice (Take payment opens right after saving).
  Less than paid → money back as §22 (store credit, e-Transfer, card, cash last to 5¢; Owner may
  choose all to store credit; Finance sale → store credit only, Owner PIN), taken off the newest
  payments on the invoice; old receipts never change.
- Reports: a revised invoice counts as first issued on its own day; each revision adds the
  difference (sales, GST, cost) on the revision day — not counted as an extra invoice. GST report:
  new line "Invoice revisions (N)".
- Database: new table `InvoiceRevision` (79 tables) — append-only, one row per revision with the old
  and new version; lines taken off are kept and marked removed, never deleted. The "issued invoices
  are frozen" triggers allow changes only inside a revision (number, customer, date, GST rate and
  delivery charge never change). Orders edited the old way (#185 → #186 → #187) stay as they are.

## Fix: edited orders on one delivery — four small fixes (owner 2026-12-30)

- Invoice items table: a cancelled unit shows **Cancelled** under Delivered (never "Yes"); a line
  with some units delivered and the rest cancelled shows "Yes · 1 cancelled".
- Mark delivered: the split lists **every** invoice on the delivery, also those the payment does
  not reach ("Invoice #187: $0.00 — $156.45 still due") or that are already paid.
- Payment receipt for an edited order: a **Still due on this order** box with each invoice still
  owing right after this receipt and "Total still due on this order: $163.69", instead of the
  balance of one invoice alone.
- Invoice PDF of an edit invoice whose pieces ride on the order's delivery: **Delivery Date** and
  **Delivered By** come from that delivery (no more "To be scheduled").

## Mark delivered: one payment for every invoice of the order on the delivery (owner 2026-12-30, calculations §24)

- When a delivery carries pieces of several invoices of an edited order, **Mark delivered** shows
  each invoice's balance and the total, and takes **one payment** for all of them: oldest invoice
  first, each up to its balance. The split is shown before confirming ("Invoice #196: $946.90 —
  paid in full", "Invoice #204: $53.10 — $344.85 still due").
- Cash is rounded to 5¢ only when it pays everything, and only once — on the last invoice it
  settles. Card / e-Transfer above the total becomes store credit. A smaller payment fills the
  oldest invoices first.
- **One receipt** (the first R-number) lists each invoice, what it got and what is still due. A
  pending e-Transfer is confirmed — or marked not received — for all its invoices at once.

## Fix: Edit order keeps one delivery; plain history lines (owner 2026-12-29)

- New items of an edit now **join the order's scheduled delivery** (e.g. DN-73) instead of making a
  new one each time (DN-76, DN-77). Two or three edits → still one delivery. The delivery stays even
  when the pieces on it are taken off in the same edit; with no scheduled delivery, the new invoice
  is scheduled from its own page as usual.
- That delivery shows on every invoice whose pieces are on it; the Deliveries list shows "#196, #204";
  **Mark delivered** hands over the pieces of all of them and completes each invoice. The delivery
  note prints "Invoices: #196, #204" and the balance still owed on all of them; Mark delivered
  collects for the delivery's own invoice and points to the other invoice's payment page when it
  still owes something.
- Cancelling an edit invoice takes its pieces off the order's delivery (cancelled only when nothing
  is left on it). The Dashboard no longer counts an edit invoice as "not scheduled".
- Invoice history and Activity log show the edit as plain lines: "Removed 1 × Oslo Coffee Table —
  Oak (invoice #196)", "Added 1 × Accent Cushion Set", the credit note and the new invoice — instead
  of "0: — → …".

## Edit order (client 2026-12-29, calculations §23)

- **Invoice page → "Edit order"**: opens the sale screen with the order's pieces not delivered or
  picked up yet at the top of the cart. Change how many (an item may go up, a set may only lose
  pieces), give a single item a new discount, or tap products to add new items. Delivered pieces,
  pieces out for delivery and services are shown greyed with the reason.
- **Review changes** shows what changes, each credit note, where the money goes and the headline
  "Customer pays $68.14" / "Back to the customer $119.80"; a reason and the PIN of someone with
  "Edit order" save it. Then the new invoice's payment page opens when something is left to pay.
- Behind it (issued invoices never change): a credit note (reason "order changed") per invoice that
  pieces come off and one new invoice with only what is new or changed. Extra units keep the
  original price and discount. The credit first lowers the old invoice's balance, then pays the new
  invoice ("Credit from invoice #184 (CN-15)"); the rest goes back as in Cancel some pieces, or all
  to store credit (Owner). Delivery charge and services stay on the old invoice.
- **Finance**: an invoice paid by Finance — or paid with value from a Finance sale (Exchange or Edit
  order) — is a Finance sale for returns, cancel and edit: Owner only, store credit only.
- **Orders edited again**: the original invoice and every edit invoice are one order. "Edit order"
  from any of them loads the open pieces of all of them. Each invoice shows an **Order history** box
  (each invoice, date, what changed, its credit notes, a link, "latest"); the sales list shows
  **edited ×N**.
- New items go on their own delivery copying the order's scheduled one (same day, time, address,
  driver; driver pay 0). Printed: the new invoice says "Order Change For: Invoice #184 (credit note
  CN-15)"; the old invoice "Order changed on …: credit note CN-15, new invoice #210".
- **Settings → Permissions: "Edit order"** (`EDIT_ORDER`), default Owner + Manager. Activity log
  "Order edited".
- Database: table `OrderEdit` (never deleted), `CreditNote.orderEditId`, credit note reason
  `ORDER_EDITED`; migration `20261229100000_order_edit`.

## Fix: demo shows "[GST number]" / "[Postal code]" (client 2026-12-28)

- The online demo is not seeded again when it restarts, so its business details kept the old
  placeholders. Now, on **every demo start**, "[Postal code]" and "[GST number]" are swapped for the
  confirmed details, and an empty phone, email or website is filled in. Anything typed in Settings is
  never overwritten. The shop's own install is not affected.

## Take payment: "Deposit" (client 2026-12-28)

- The Take payment screen says **Deposit** / **Deposit amount** instead of "Part payment" /
  "Part payment amount". Wording only: payments, stored data and printed documents are unchanged.

## Fix: Cancel some pieces on a scheduled delivery (owner 2026-12-28)

- Pieces on a delivery that is still **scheduled** can now be cancelled (the client books deliveries
  weeks ahead). The dialog says "On delivery DN-12 (January 15, 2027) — it will be removed from that
  delivery"; in the same transaction the piece comes off that delivery, and a delivery left with
  nothing on it is cancelled (delivery history and Activity log say so).
- Pieces **out for delivery** are listed greyed: "Out for delivery — finish or fail the delivery
  first".
- "Cancel some pieces" shows only when at least one piece can be cancelled.

## POS: "$ off each" for an Amount discount (client 2026-12-28)

- On a line with more than one unit, an **Amount** discount asks **"$ off each"** (default) or
  **"$ off this line"**, and shows "2 × $10.00 = $20.00 off" and the price after discount. A
  discount above the line's price is refused in the dialog.
- "$ off each" is remembered on the cart line: changing the quantity (+ / −) changes the discount
  (3 × $10.00 = $30.00), never more than the line's price. The cart row shows "Discount $10.00 each
  (−$20.00)". "$ off this line" stays one amount; Percent is unchanged.
- The server still gets (and stores) one Amount discount per line, calculations §1: discount limits
  and the PIN check use that final amount. Nothing new is stored.

## Cancel some pieces (client 2026-12-28, calculations §22)

- **Invoice page → "Cancel some pieces"** (Returns permission): choose how many of each piece not
  delivered or picked up yet (a set: per piece), a reason, a Manager/Owner PIN. A credit note
  (CN-…) credits just those pieces; the rest of the order stays with the same invoice number.
- Credit = the pieces' allocated share + GST once per note (§7). The credit first lowers the balance;
  what is left goes back the way it was paid: store credit → store credit, then e-Transfer, card,
  cash last (rounded to 5¢). The Owner may put all of it on store credit. Finance sale: Owner only,
  store credit only. The delivery charge stays; when no piece is left to deliver the Owner may
  credit it. Services always stay. Every unit chosen on an order with nothing delivered → "Cancel
  order" instead.
- The preview shows the credit note, where the money goes and the new amount due before confirming.
  The invoice page shows "1 cancelled" under the line and the credit note ("pieces cancelled"); the
  invoice PDF lists "Credit note CN-… (pieces cancelled)" and the new Amount Due; the credit note PDF
  says "Cancellation (some pieces)" and "Off the invoice balance".
- Reserved stock of those pieces goes back to Available (no stock movement); Activity log "Some
  pieces cancelled". Delivery, pickup, special orders and the Re-stock list skip cancelled units.
  "Cancel order" is hidden once the invoice has a credit note (the server already refused it).
- Database: `InvoiceLineComponent.cancelledQty`, credit note reason `PIECES_CANCELLED`, checks and
  the frozen-invoice trigger updated; migration `20261228100000_cancel_some_pieces`.

## Set pieces left out: hard to get wrong; cart scroll; confirmed business details (client 2026-12-28)

- **Seed / demo data** use the confirmed business details: 4504 1 St SE, Calgary, AB T2G 2L3 ·
  403-481-1717 · info@homecomfortfurniture.ca · www.homecomfortfurniture.ca · GST 721806610. A
  database seeded before keeps what was typed in Settings; only the old "[Postal code]" /
  "[GST number]" placeholders (and an empty phone, email or website) are filled in by `pnpm db:seed`.
- **Sale screen:** a line added or tapped scrolls fully into view in the cart, with its − / +,
  Discount and Note buttons, also when it grows after pricing.
- **Set form, "Can a customer buy this set with some pieces left out?"**: first choice (and the
  default) "Each piece at its own price (recommended)", second "Give the set discount even when
  pieces are left out". Under the choice, a live table from the set's real pieces and first colour:
  each piece bought alone and what it costs under the chosen rule, with the saving in red (lux
  example: BED alone $1,411.76, customer saves $588.24, against $2,000.00 at its own price). Saving
  a set with the set-discount choice asks "Customers buying only some pieces will still get the set
  discount. Are you sure?"
- **Sale screen:** a set with pieces left out that keeps the set discount shows "Set discount kept
  −$X" on its cart line, always visible (display only; no price changed).
- **Inventory list:** each set that may be sold with pieces left out has a badge "Pieces: own price"
  or "Pieces: set discount".
- No price, discount or tax rule changed.

## Invoice PDF in the client's layout; compact cart rows (client 2026-12-27)

- **Invoice and estimate PDF** match the client's sample: logo with an optional **tagline** (new
  field in Settings → Business & invoice; empty = nothing printed) on the left; on the right a big
  INVOICE (or ESTIMATE), the business name, address, "phone | email" and website, all from Settings;
  a full-width rule. A bordered **BILL TO / DELIVER TO** box (name, address, city/province, phone)
  and, when the bill has a "Note on invoice", a bordered **Special Note** box under it. On the right
  Invoice Number, Invoice Date, Delivery Date, then a grey **Amount Due (CAD)** box.
- Items table with full grid borders: **Item# (SKU) · Qty · Description (capitals) · Unit Price ·
  Total** (quantity × unit price); a set's pieces stay listed under it. Totals: Sub Total, Discount,
  GST 5% (GST number), Delivery, **Total**, one line per payment, the cash rounding if any, a grey
  rule and **Amount Due (CAD)**. Then Signature ____, the Terms & Conditions (heading from Settings)
  and the thank-you line from Settings in capitals, at the bottom of the last page, never split.
- Kept from earlier client requests, printed only when they apply: **From Estimate** (invoice made
  from an estimate), **Payment Due** (a later date than "On receipt") and **Delivered By** (a
  delivery company). The estimate shows Estimate Number, Estimate Date, Revised, Valid Until and a
  grey Estimate Total box; no payments.
- No money or tax rule changed: every amount comes from the invoice as before. Up to about 12 lines
  fit on one US Letter page; longer invoices continue on the next pages without splitting a row.
- **Sale screen cart: compact rows.** Each line is one row of about 35 px (Description · Qty · Price
  · Amount · ✕); a long name ends in "…" with the full text on hover; a red "!" marks a line with a
  stock or PIN problem. Only the selected line grows to show its details and − / +, Discount, Note
  and Pieces (pieces closed until tapped). Totals in two columns (Subtotal | GST; "Items" only when
  there is a discount), Total and the buttons stay pinned. "Choose the customer first" is shown in
  the customer box. At least 12 lines visible at 1366 × 768 and 18 at 1920 × 1080, with no page
  scroll (browser test with screenshots of both sizes).
- Database: `BusinessSettings.tagline` (optional text), migration `20261227100000_business_tagline`.

## Invoice and estimate PDF: signature above the Terms & Conditions (owner 2026-12-23)

- The end of the last page is now: totals → **Customer signature ____ Date ____** (one full-width
  row, signature line about 60%, date about 30%, 10 pt labels, dark grey lines, room above and
  below to sign by hand) → a thin divider → TERMS & CONDITIONS → the thank-you line → the invoice's
  note → "Page X of Y".
- The estimate ends the same way (it now also prints the thank-you line). The credit note is
  unchanged.
- The signature and the terms stay together at the bottom of the last page: never split, and never
  the signature alone at the bottom of an earlier page. A short invoice stays on one page.

## Sale screen: owner test of the new cart (owner 2026-12-23)

- The sale screen uses the whole window width (the page was capped at 1400 px); the cart is
  440–620 px wide (31% of the window), the product tiles get the rest. Other pages keep their width.
- More room for the lines: Pickup · Delivery… · Bill discount · Due · Invoice note in **one row** of
  small buttons; tighter totals; the profit is one short line, and gone completely with "Hide
  profit". Under 820 px tall the profit line and the "Items" row are hidden and the Total is 30 px.
  The lines keep at least ~45% of the cart's height (a floor of 42%, so a Discount row or a message
  never pushes the buttons out). The selected line always scrolls fully into view, also after a
  note or a price check makes it taller.
- **Note on a product or set line** (as in the approved design): **Note** on the selected line, up
  to 200 characters. Saved in the invoice / estimate line's existing note column (no database
  change), kept when an estimate is edited or made into an invoice, shown on the invoice screen and
  printed under the line on the invoice, receipt and estimate. It changes no price, GST or stock.
  The same product tapped again goes on a new line when the first one has a note.
- The small button row: the five buttons have equal fixed widths, so a long label never squeezes the
  others; it ends in "…". "Invoice note" never shows the note's text ("+ Invoice note" / "Invoice
  note ✓"). The note shows in a one-line bar under the row, like the delivery bar (full text when you
  hover over it, "Edit" opens the field). "Due" shows "On receipt", "30 days" or a date like "Jan 5".
- "Due" and "Note on invoice" open small pop-ups instead of opening inside the cart, so the buttons
  are never pushed off the screen. The note pop-up has the box focused, a "42 / 150" counter, Enter
  or "Save note" saves, Esc or Cancel closes. The Due pop-up offers On receipt / 15 days / 30 days /
  a date and is kept with "Save".
- Short labels that fit at 1366 wide: Pickup · Delivery… · Discount · Due: On receipt · Note (✓ when
  set). Only the lines area shrinks and scrolls (down to 120 px on a very short window); the button
  row, the delivery and note bars, the totals and Clear / Estimate / Confirm are always fully
  visible (checked at 1366 × 720, 1366 × 600 and 1920 × 1080 with a 150-character note).
- After a page reload the cart keeps the delivery date, time window and "Delivered by", like the
  delivery charge (they were lost: the summary said "No date yet").

## Sale screen: new "Current sale" panel (owner 2026-12-22, approved design "Full screen")

- Lines as a table with a black header: Item · Qty · Price · Disc · Amount, a red ✕ on each line.
  Under 1500 px wide, Price and Disc are written under the item name.
- The selected line is filled gold-brown with a ▶ and a gold bar; a line just added is selected and
  scrolled into view; tap a line's name to select it. Only the selected line shows big − / +,
  Discount (services: "Edit price or note") and, for a set, Pieces. A set stays one line, its pieces
  in small text.
- The lines take all free height and scroll; the options, totals and buttons below them stay in view
  (1366 × 768 and 1920 × 1080 checked).
- "Delivery…" opens a pop-up: delivery charge, date, delivered by (+ Add delivery company), time
  window buttons Any time / Morning 9–12 / Afternoon 12–4 / Evening 4–8 / Custom. After "Save
  delivery" a bar shows it in the cart ("Wed, Dec 23 · Morning 9–12 · driver", tap to edit) and
  Delivery appears in the totals.
- Payment due and Note on invoice are small buttons that open their field.
- Total in large type; under 820 px tall the "Items" row is hidden. Buttons: Clear · Estimate ·
  Confirm & take payment.
- Escape now closes only the window on top (the company window over the delivery pop-up).
- No change to prices, tax, stock or the server.

## Pieces made in a set are not shown as separate products (owner 2026-12-22)

- New **"Also sell on its own"** box on each product (database: `Product.sellOnItsOwn`). It is off
  for pieces made in Add set, and on for every other product. The migration switches it off for
  pieces Add set already made (a single item of a set named "<set> — <piece>"), e.g. "Dinning
  Table — chairs".
- **Sale screen:** a piece with the box off that an active set uses has no tile; the set's tile is
  there. Its exact SKU, exact name or piece name ("chairs") still shows it, so it can be sold alone.
  Prices, stock rules, invoices and returns are unchanged.
- **Inventory list:** a set is one row with an arrow that opens its pieces underneath, each with its
  own Showroom / Warehouse (damaged units included), Available, status and Edit button. A piece with
  the box off has no row of its own; when a search or filter (e.g. Damaged) matches it, its set is
  shown already open. The cards count the rows the list shows. Stock adjustment still finds every
  piece by name or SKU.

## Inventory review fixes (owner 2026-12-22)

- **Add set:** each piece is a product the shop already sells (same stock, chosen by search) or a
  new one. The set, its new pieces and new colours are saved in **one** transaction: if anything is
  wrong nothing is half-made, and Save works again after fixing it.
- **Set price per colour:** each colour of a set has its own set price, saved exactly as typed. A set
  price above the pieces bought one by one is refused (it used to be cut back silently).
- **Edit set:** pieces are shown, not edited (name, price and cost change on the item's page, "Edit
  item"), so a changed price can no longer give a wrong set price; the real Showroom / Warehouse
  stock is shown; new colours (a colour of each piece, or a new colour of it) and new pieces work.
- **Purchase cost:** saving a single item no longer rounds its average cost to cents; the cost is
  only sent when it was changed.
- **Stock count:** while a count is open, its items are locked in that location (no sales from it,
  transfers or adjustments), so a chair sold during the count is not added back. Items switched off
  but still on the shelf are counted too.
- **Inventory list:** the "Low stock" card counts what the "Low stock" button shows (sets included)
  and shows the number out of stock; the Damaged card says how many still need the Owner's
  decision; a set row no longer shows its pieces' reservations as its own; with more than 1,000
  products the list says only the first 1,000 are shown and to search for the others.

## Add set: remove a colour added by mistake (owner 2026-12-22)

- Step 4 "Colours and opening stock" now has a **Remove** button on each colour that is not saved
  yet (never on the last colour), like Add item already had. Saved colours are switched off with
  "Active" as before.

## Calgary time checked against other computer time zones (Windows laptop report 2026-12-20)

- No app change. Alberta keeps UTC−6 all year since its Official Time Act of 2026 (clocks did not
  go back on 1 November 2026), so 20:47 UTC on 20 December 2026 is 14:47 in Calgary. The app, Node
  and PostgreSQL time-zone data agree; a Windows clock without that update shows 13:47.
- New tests run the server, database and screens with the computer set to Asia/Karachi and
  America/Chicago: 20:47 UTC shows 14:47 (screens, Excel lists, backup name
  HCF-backup-2026-12-20-1447), and a sale at 11:30 pm Calgary time is dated 20 December.

## Invoice and estimate print layout, new Terms & Conditions (client 2026-12-20)

- Invoice header: "Delivery date" (the booked delivery day, "Pickup", or "To be scheduled")
  replaces "Amount Due (CAD)", which stays in the totals at the bottom.
- The "Notes / Terms" heading is gone. The Terms & Conditions are printed small at the bottom of
  the last page, then "Customer signature: ____  Date: ____". Same on estimates; credit notes
  unchanged. On a long invoice the block is only on the last page and never split.
- New Terms & Conditions wording. A shop whose Settings still hold the previous default word for
  word gets it; an Owner's own text is never changed.
- **Note on invoice**, typed per bill at checkout (and when an estimate becomes an invoice): one
  optional line, at most 150 characters, empty by default. It is saved with the invoice (never
  changed afterwards), shown on the invoice screen, and printed bold and centred on the last page,
  just above "Page X of Y". Empty = nothing printed. Not a setting.

## Safer install on the main PC (2026-12-20)

- The installer checks the PC first, before asking or changing anything: another PostgreSQL running
  or starting at boot, or anything else on port 5432, stops it with a plain message saying what to
  do. Node.js must be version 22 (it installs Node.js 22 from `-NodeInstaller`, or says where to get it).
- If an install stops half-way, running it again works: the PostgreSQL 16 and the app service it
  made are reused, and the database account step can run twice.
- The installer says "Installation finished" only after the app answers its health check (up to
  2 minutes); otherwise it shows the end of the app's log.
- The upgrade's health check now really reports its result (and is tried for up to 2 minutes).
- The package's `PACKAGE.txt` names the commit and build date; a package built on Windows without
  the Windows password library stops the build; `RESTORE.md` and `GO-LIVE-CHECKLIST.md` are in it.

## The Windows package is built on the Windows test laptop (2026-12-19)

- No GitHub billing for Windows minutes: the package is built on the Windows 11 test laptop from a
  "Download ZIP" of the branch (`docs/BUILD-ON-WINDOWS.md`: `corepack enable`, `pnpm install`,
  `pnpm deploy:windows`). Checked from a copy without `.git` or `.env`: nothing needs git or bash.
- CI: pushes run on Ubuntu only; the Windows jobs run only with Actions → CI → **Run workflow**.

## The Windows package comes from GitHub, tested on Windows (2026-12-17)

- The package for the main PC is built on Windows by GitHub and kept only if it passes the full
  install test: on a version (v1.0.1 …) it is attached to the GitHub Release for good; "Run workflow"
  gives a test download for 3 days. A package built on the Mac lacks Windows' sign-in library.
- The Windows install test now also makes a sale (invoice 1001, 75.00 + GST 3.75 = 78.75) and its
  invoice PDF on the installed app, and checks the package itself (Windows sign-in library, nothing
  from the build machine).
- **Invoice PDFs on the shop PC:** the app read `.env` only after the PDF library had already
  looked for Chromium, so on Windows it looked in the wrong folder and every PDF (print, email)
  failed. `.env` is now read before anything else loads. Found by the new Windows install test.
- Install guide fixed: the install command is `.\HCF-POS\scripts\windows\install.ps1` from
  `C:\HCF-Install` (the old line pointed at a folder that does not exist there).

## Terms & Conditions: full stop at the end (2026-12-16)

- The client's terms now end "…statutory consumer rights remain protected." An Owner's own wording
  in Settings is not changed.

## Address suggestions: more accurate postal codes (2026-12-16)

- When the map knows only the street, not the house, its postal code was a guess from another part
  of the street. Such a row now leaves the postal code empty and says "postal code not known, please
  type it"; the house number you typed is kept ("1001 Macleod Trail SE", not "Macleod Trail SE").
- The same address seen several times (a mall, a post office inside it) is shown once, with the
  building's own postal code. "14 Ave NW" and "14 Avenue NW" are one row.
- A postal code that is not a full Canadian code, or not of that province (Alberta codes start
  with T), is never filled in.
- The address with the house number and street you typed comes first ("4 Ave SW" no longer offers
  "4 17 Avenue SW").

## Dashboard deliveries box; Address on the Customers list (2026-12-16)

- **Dashboard → Deliveries** (only for people who may manage deliveries): today's deliveries and
  pickups with time, driver, address, status and the balance to collect; late ones (date passed, not
  delivered) first in red; counts for "Today, still to go", "Tomorrow" and "Not scheduled yet".
  A customer's name opens Deliveries on that day; "Open Deliveries →" opens the Deliveries section.
  Nothing about deliveries, money or stock changed.
- **Customers list**: the Type column is replaced by Address (main address, "+1" when there are more,
  "—" when none). The search also finds street, city and postal code (with or without the space).
- **Customer type and credit limit are gone from the screens** (Add/Edit customer, the sale screen's
  customer search): they changed nothing in the app. Nothing is deleted: a customer already saved as
  Credit keeps its type and limit in the database; new customers are saved as Regular.

## Print fixes from the reviewer's browser test (2026-12-14)

- A service's note ("Sofa price difference") prints under its line on the estimate, the invoice, the
  80 mm receipt and the credit note.
- Credit note of a cancelled order: every row shows its share of the GST, so the rows add up to the
  totals (200.00 + 10.00 = 210.00). Older credit notes also print correctly; their records are unchanged.

## Cancelled orders: the money goes back the way it was paid (2026-12-14)

- Card goes back to card, e-Transfer to e-Transfer, cash to cash (rounded to 5¢), never more than was
  paid by that method. What store credit paid becomes store credit again.
- A Finance sale: everything paid (also by card or cash) becomes store credit, with the Owner's PIN
  only, the same as returns on a Finance sale.
- The Owner (PIN) may choose "All to store credit" instead.
- The cancel screen shows the split before you confirm, and the Activity log keeps it. If a payment
  changed meanwhile, the server asks you to check the refund again.
- The **credit note** (print / PDF) also shows the store credit part, for cancelled orders and returns:
  "Store credit $150.00 — balance now $150.00". A reprint shows the balance as it was that day.
- The greyed-out "Keep advance (non-refundable)" button is gone.

## Fixes from the audit before go-live (2026-12-13)

- **First-time setup** asks for the Owner, the shop details (GST number, address and postal code
  required), the logo and the first invoice number on one page, and saves them together. Before, a
  new shop could not sell until Settings → Business was filled in, without a clear message.
- The **GST number** may no longer be empty in Settings → Business.
- **Cash** (calculations §4): the refund of a cancelled order is rounded to 5¢ and the rounding is
  recorded, like a return. Cash typed as the exact balance settles the invoice with the rounding.
- A return lists each piece once (the server refuses it twice).
- An accepted **estimate** becomes an invoice at its guaranteed price even when the cost rose and
  "Block" is chosen below the minimum profit. A Draft estimate cannot be emailed.
- A customer cannot be changed to "walk-in" any more.
- **Email** waits as long as there is no internet (it gave up after about 50 hours) and is never
  sent twice. Email, Google Drive and backup jobs start by themselves when the database is ready
  later than the app.
- The Windows package never contains a local `secrets` folder.

## Faster customer search (2026-12-13)

- With 50,000 customers a search takes a few hundredths of a second in the database instead of two to
  four tenths. Same customers in the same order: the old search is kept in the test and compared.
- Two indexes were added to the customer table (migration `customer_search_indexes`). No customer
  data is changed. `pnpm db:migrate` (or the Windows upgrade) applies it.

## PDF and Excel compare like the screen (2026-12-13)

- The Sales and Monthly reports as PDF, as Excel and on Google Drive now also say "New" when the
  period before had nothing or under 5% of this one, and never more than ">999%". Screen and files
  use the same function (`changeText` in `packages/core`). No total changed.

## Dates always follow the shop's day (2026-12-13)

- Fixed: between about 6 pm and midnight a finance payment taken that day could not be marked
  received the same day. The check used the UTC date, which is already tomorrow in the evening.
- One shared helper (`packages/core/src/shopTime.ts`) now works out every date on the server and on
  the screens. The old private copies are gone, and the lint check refuses new ones.
- Also corrected: the date column when looking up an invoice for a return; "As of … UTC" on the
  Re-stock and Stock value lists (now shop time); times inside the activity log's details; the time
  of task comments; the name of the folder kept by a restore; the dates of the sample data.
- Tested at 11:30 pm shop time with the server, its database and the browser in other time zones.

## Reports: readable "Sales by day" chart (2026-12-13)

- No amounts on the bars; the exact amount and number of sales show when pointing at a bar, with
  Tab or ← / →, or by tapping it. A light scale ($0, $2k, $4k …) is on the left.
- Up to 31 days: one bar per day; 32–90 days: one per week; longer: one per month. Labels never
  overlap. Days without sales stay empty.
- The comparison says "New" when the period before had nothing or under 5% of this one, and never
  shows more than ">999%" (also on the dashboards).
- The two date boxes show only for "Custom dates". No total or calculation changed.

## Address suggestions: a proper dropdown (2026-12-13)

- Picking a suggestion fills the address, city, province and postal code and closes the list. It
  searches again only when someone types in the address box.
- The list lies over the form (it no longer pushes it down): street in bold, "City, AB T2G 1J8"
  under it, light gold on the chosen row, at most 5 rows, the source in small print at the bottom.
- Keyboard: ↑ / ↓ move, Enter picks, Esc closes only the list. Clicking outside closes it too.
- The same box in "Add new customer" and on the Customers page, now for every address there.
- Screens only: Canada-only results with Calgary and Alberta first were already done by the server.

## Product lists load twice as fast (2026-12-13)

- Opening the sale screen, the Inventory cards, Re-stock and the stock report read only the columns
  they need. Same figures. Found because the Windows speed check went over its 2-second limit.

## Service lines (2026-12-13)

- **Settings → Services** (Settings permission): name, default price, taxable yes/no, active. Ready
  from the start: Assembly ($75.00) and Price adjustment. Never deleted, only set inactive.
- **"+ Add service"** on the sale screen (sale and estimate): price editable, optional printed note.
  No stock and no cost, so profit = price. GST stays once per invoice, on the taxable subtotal.
- Only **Price adjustment** may take money off. People without APPROVE_DISCOUNT need a Manager or
  Owner PIN, and the items cannot go below $0.
- Printed like an item line; converting an estimate keeps price, note and GST as quoted.
- **Returns**: a service cannot be returned. Money taken off is shared over the products, so a refund
  is never more than what was paid. Cancelling a whole undelivered order credits the services too.
- Monthly report: "Services" is its own category, so the categories still add up.
- calculations §20; migration `20261213100000_services`.

## The client's Terms & Conditions (2026-12-12)

- The client's text, word for word, is the default in Settings → Business & invoice, in the sample
  data and on a new install; the Owner can edit it. It replaces only the old sample text (migration
  `20261212230000_terms_and_conditions`).
- Printed under Notes / Terms at the end of the invoice and (new) the estimate, with a bold heading.
- Text only: returns, exchanges, cancellations, payments and deliveries work exactly as before.

## Reviewer's browser test (2026-12-12)

- **Split with cash**: typing the exact amount left as cash (569.83) is accepted as "cash pays the
  rest": "Cash due $569.85 (rounded to 5¢)", rounding +0.02 (calculations §4, vector 19.7 changed
  from refused to accepted). "Remaining" is always the balance minus the rows.
- **Dashboard, Payments collected**: every method above $0 is listed, Store credit and Finance too,
  so the parts add up to the total. The sales report files list Finance as well.
- **Supplier page**: details and tabs get most of the width (below the list on screens up to
  1600 px wide), so the ledger columns do not wrap.
- **Payment due**: "On receipt" by default (Settings and sale screen); On receipt / 15 / 30 days /
  pick a date (migration `20261212220000_payment_due_on_receipt`).

## Take payment screen, simpler (2026-12-12)

- One row of amount choices: **Full amount | Part payment | Split (2 methods)**. "Advance /
  Deposit" and "Custom amount" did the same thing and are now one "Part payment" with an amount box.
- **Store credit** is offered only when the customer has a store-credit balance.
- **Finance**: "+ Add finance company" next to the list (Owner / Manager — Settings permission,
  checked by the server); the new company is chosen at once. Help text: "Finance pays the shop
  later — see Finance to collect." No money rule changed.

## Estimates follow the client's Wave flow (2026-12-12)

- **Steps on the estimate page** (cards, top to bottom, done steps ticked with date and who):
  Create (Draft) → **Approve draft** → **Send estimate** (emails the PDF) or **Mark as sent**, then
  **Resend estimate** → **Mark as accepted** / **Mark as rejected** → **Convert to invoice**. Each
  button works only at its step; the server refuses a step out of turn and refuses Convert before
  Accepted. Every step writes an activity-log row.
- **Header**: customer, Estimate total, Valid until (default +30 days; "Change" until accepted —
  an expired estimate given a new date returns to the step it had reached), status badge (Draft /
  Approved / Sent / Accepted / Rejected / Expired / Converted).
- **Edit estimate** (Draft / Approved / Sent) opens it on the sale screen; saving keeps the same
  E-number, goes back to Draft (approve again) and the PDF shows "Revised <date>". Accepted,
  rejected and converted estimates are locked. The old lines stay in the activity log.
- Estimates allow everything a sale allows, including part of a set (3 of 4 chairs); an estimate
  never changes stock and is never in the sales reports.
- **Convert to invoice** keeps prices, discounts, pieces and pickup/delivery with its charge,
  re-checks stock, Payment due "On receipt" (the invoice date; a later date can be chosen). The
  invoice shows "From estimate: E-…" (PDF and screen) and the estimate links to the invoice.
- **Estimates list** (Sales & Invoices → Estimates): Draft / Sent / Accepted / All; number,
  customer, total, valid until, status.
- Database: `DocStatus.APPROVED`; `Quotation.cart`, `revisedAt`, `approvedAt/By`, `sentAt/By`,
  `decidedAt/By`; `QuotationLine.setItemQuantities` (migration `20261212200000_estimate_steps`).

## Before go-live: the client's invoice, database account, Windows install test (2026-12-12)

- **Invoice = the client's own (Wave-style) invoice**: logo left; INVOICE, email, shop name,
  address, phone, website right; Bill to; Invoice Number / Invoice Date / **Payment Due** / shaded
  **Amount Due (CAD)**; items with the category in capitals, product + colour (+ code), set pieces
  small; Discount column only when used; Delivery line; Subtotal, "GST 5% (GST no.)", Total,
  "Payment on <date> using <method>", credit notes, Amount Due; Notes / Terms from Settings;
  footer "Page 1 of 2 for INVOICE #184".
- **Payment Due**: new invoice field (invoice date + Settings days, default 30; editable on the sale,
  never before the invoice date; frozen once issued). Settings: website, payment-due days,
  80 mm receipt option (off by default).
- **Confirm & print invoice** prints the invoice with the payments so far; the payment receipt is
  a button on the invoice.
- **Database account**: the app, migrations and backups use `hcf_app` (not a superuser; owns only
  `hcf_pos`, cannot open other databases or create accounts). The PostgreSQL superuser password is
  typed at install and at restore only, never stored.
- **CI**: a clean Windows runner installs the app with the real PostgreSQL 16 installer, checks
  health, signs in over HTTP, backs up, upgrades and restores (`scripts/ci/windows-install-smoke.ps1`);
  the 10,000-SKU speed test runs through the API on both systems.
- `docs/ACCEPTANCE.md` (SRS §24 → tests), `docs/GO-LIVE-CHECKLIST.md` (printable). HANDOFF.md is
  no longer in git.

## Before go-live: supplier page, Phase 11 check (2026-12-12)

- **Supplier page**: "Add file" next to Edit details (upload dialog); tabs Ledger | Bills | Payments |
  Files (n); after an upload the Files tab opens with the new file marked "New".
- **Phase 11 fixes (Windows main PC)** — found by checking the Copilot-built installer against
  `docs/prompts/phase-11.md`; none of these could have worked on a real Windows 11 PC:
  - node-windows registers the service as `hcfpos.exe` (display name "HCF-POS"), so every
    `sc.exe … HCF-POS` call failed. All scripts and the guide now use `hcfpos.exe`; the service runs
    as the virtual account `NT SERVICE\hcfpos.exe`.
  - The installer used `[Convert]::ToHexString` (not in the Windows PowerShell 5.1 that comes with
    Windows 11) and wrote `.env` with a byte-order mark, so Node did not read `NODE_ENV=production`.
  - Node installed by the installer was not on PATH in the same window; it is now.
  - The upgrade's safety backup gave `pg_dump` Prisma's `?schema=public`, which pg_dump refuses.
  - `.env` gets file permissions without folder flags; the service may only read it. The service
    wrapper's logs go to `C:\HCF-POS\logs` (rotated by size).
  - The starting invoice number must be typed (no default of 1). Optional email settings
    (`-SmtpHost` …; the password is asked for, never typed on the command line).
  - Scripts are started with `powershell -ExecutionPolicy Bypass -File …` (this run only).
  - CI: every `scripts\windows\*.ps1` must parse in Windows PowerShell 5.1.

## Client changes: estimate, no walk-in, split payment, finance (2026-12-11)

Database: migration `20261211100000_finance_split_estimates` (76 tables). Nothing is deleted.

- **Customer search** (`customers.service.ts`): first or last name starting with the text (rank 0),
  then phone / email (rank 1), then close spellings (rank 2); A→Z inside each rank; at most 100 rows.
  New indexes on `lower("firstName")` / `lower("lastName")` (`text_pattern_ops`). Tested with 5,000
  customers (< 500 ms).
- **Estimate** replaces Quotation: the `Quotation` table now has `kind` (QUOTATION | ESTIMATE);
  new estimates are `kind = ESTIMATE`, numbered E-… from the ESTIMATE counter, valid 30 days by
  default (editable). PDF "ESTIMATE — price guaranteed until …" with a signature line. Estimate →
  invoice directly (stock re-checked). The rough-estimate screen and `POST /estimates` are gone; old
  quotations and rough estimates stay readable under "Older documents".
- **No walk-in**: the server refuses a sale, estimate or conversion without an active customer with
  a phone (`NO_CUSTOMER`, `CUSTOMER_NEEDS_PHONE`); new customers cannot be WALK_IN and need a phone.
  The walk-in-only rules (pay in full, no delivery) are removed. The old walk-in record stays, hidden.
- **Split payment** (`POST /invoices/:id/payments/split`, calculations §19, `splitPayment` in core):
  all rows in one transaction; each payment has its own R-number and shares a `splitId`; the receipt
  PDF is titled with the first number and lists every method. "Already paid" shows only above $0.00.
- **Finance**: method FINANCE (`Payment.financeCompanyId`, `financeReceivedAt`, `financeReceivedById`),
  new table `FinanceCompany` (never deleted). Settings → Finance companies; Sales & Invoices →
  Finance to collect (`GET /finance/to-collect`, `POST /finance/:id/received`, permission "Confirm
  e-Transfers"); Owner dashboard card. Invoice PDF prints "Paid by Finance (Company) $… · Ref …".
- **Finance sales — no returns**: returns, exchanges and cancels are refused (`FINANCE_NO_RETURNS`)
  unless the Owner approves; then store credit only (`FINANCE_STORE_CREDIT_ONLY` otherwise). Activity
  `FINANCE_RETURN_ALLOWED`.
- Docs: CLAUDE.md rule 4, `calculations.md` §19 (vectors 19.1–19.12), `database-rules.md`, `srs.md`
  1.6. Tests: `packages/core/src/split.test.ts`, `apps/api/test/client-changes-2026-12-11.test.ts`,
  `apps/web/src/sales/ClientChanges1211.test.tsx`, `e2e/sales7-finance-split.spec.ts`; the
  walk-in e2e became `e2e/sales5-pay-in-parts.spec.ts` (Mark Lee).

## Address suggestions on by default (2026-12-11)

No money rule and no database change.

- `ADDRESS_SUGGEST_URL=https://photon.komoot.io` is now set in `.env.example` and in the `.env` the
  Windows installer writes.
- Canada only (`countrycode=CA`), biased to Calgary; our server then puts Calgary first, the rest of
  Alberta next, the rest of Canada last, and drops repeated rows (`apps/api/src/sales/address-suggest.ts`).
- No internet: the lookup answers "offline" with no suggestions within 3 seconds and the address is
  typed by hand, as before. Unit tests: `apps/api/src/sales/address-suggest.test.ts`.
- Note: the map data has no "Main Street" in Calgary, so "123 Main" shows nearby Alberta towns
  (Acme, Redcliff…) first; real Calgary addresses (e.g. "4600 Macleod") come back as Calgary.

## Owner fixes on New sale and tests (2026-12-08, second round)

No money rule changed (`packages/core` untouched); no database change.

- **B. Sale screen scrolls in two parts** (wide screens): the product list and the cart scroll on
  their own; the customer, the totals and the Confirm / Estimate / Quotation / Clear buttons stay
  in view. Warnings (stock, PIN) are at the top of the cart. Checked at 1920 × 1080 and 1366 × 768
  (browser test).
- **C1. Sign-in limit**: always on in production (10 tries a minute per computer; 5 first-Owner
  setups an hour). New setting `SIGN_IN_LIMIT=off` is for the browser tests only and is refused in
  production. Tests prove production still limits (the 11th try → 429).
- **C2. Set form and its tests** (sets built from single products, calculations §18): fixed Save
  crashing ("reading 'p6'"); each piece is saved as "Set name — Piece" so two sets can both have a
  "Sofa"; the size fields per piece (W × D × H, or Beds sizes) are back; the "without the Chair they
  pay …" examples are worked out from the numbers typed again (they were fixed text); the saving
  hints are back; set cost and profit only for people who may see cost; full sets count pieces per
  set (4 chairs a set); editing a single product no longer crashes. Old browser tests updated.
- **C3. Supplier files**: only PDF, Word, Excel, JPG and PNG (WEBP and CSV removed), 20 MB at most;
  the real type is read from the file's first bytes (a program renamed to .pdf is refused).
- **A. "Delivered by" on the sale screen** (mock-up `docs/screens/DeliveredBy.dc.html`, owner OK
  2026-12-09): with Fulfilment = Delivery a "Delivered by" card shows at once (no date needed):
  companies first, then our drivers, with the chosen one's phone and address. **+ Add delivery
  company** (name, phone, email, address, notes) saves it like Settings → Delivery people and
  chooses it; only with "Settings" permission (SETTINGS_MANAGE, checked by the server), Activity log
  "Delivery person added". The same name twice is refused. A company chosen without a date makes
  the delivery with "no date yet" (date set later on the invoice / Deliveries).
- **Set form** (owner 2026-12-09): the "Can be sold alone" box and the "another size" button are
  gone — every piece is its own product, sold alone too, and a set has one price (calculations §18).
- **Delivery date and time in one compact row** (owner 2026-12-09): "Delivery date | Time window"
  on the sale screen and in "Schedule delivery" on the invoice (same block). Time window is a list:
  Any time, Morning 9–12, Afternoon 12–4, Evening 4–8, Custom… (From and To side by side, 15-minute
  steps, empty until chosen). Times only after a date is picked; "To" before "From" shows an error
  and the server refuses it too. Every box is 44px high (the old From/To boxes had stretched to about
  230px). Stored as before (windowStart / windowEnd "HH:mm"); printed invoice and delivery note
  unchanged. "Schedule delivery" now starts at "Any time" (it used to fill in 10:00–14:00).
- **Bug: typing in "Add delivery company" jumped to another field** (owner 2026-12-09). Every
  dialog focused its first field again whenever the page behind it re-rendered (data refresh,
  window size), because the effect depended on the parent's `onClose`, a new function on every
  render. Now the first field is focused once, when the dialog opens; Escape still closes it. Fixes
  every dialog, not only this one. Browser test types in all five fields while the sale screen
  re-renders.

## Client change requests (2026-12-08)

No money rule changed (`packages/core` untouched). Database: new table `SupplierFile` and three
optional columns on `DeliveryPerson` (`email`, `address`, `notes`) — migration
`20261208100000_supplier_files_delivery_companies` (with no-delete triggers on `SupplierFile`).
Approved by the owner before building.

1. **Quick-add category** from the product form ("+ Add new category"; `POST /api/categories`,
   permission PRODUCTS_MANAGE).
2. **One delivery per sale**: the cause of the double delivery line was a Delivery/Pickup choice on
   every cart line (the approved New Sale screen has one Fulfilment choice per sale). The sale screen
   and quotation convert now have one choice that sets every line. API test: two delivery lines →
   one delivery with both items and one charge.
3. **Set pieces in the cart**: one less / one more / remove / put back per piece, priced by
   calculations §5 (unit tests use vectors 5.6 and 5.7).
4. Buttons renamed **Estimate** / **Quotation** (help texts updated).
5. **Supplier payments** list with total paid (`GET /api/purchasing/suppliers/:id/payments`).
6. **Supplier files**: upload (contents checked, max 20 MB) into `DATA_DIR`, open/download,
   deactivate / show again, Activity log entries; never deleted.
7. Supplier **Company name** label; company first, contact second in lists.
8. **Delivery companies**: email, address, notes; chosen on the sale screen / schedule dialog /
   Deliveries page; "Delivered by: Company · phone" on the invoice, phone added on the delivery note.
9. Not done — waiting for the owner.
10. **Bigger product photos** on New sale; click a photo for full size.

Also: demo data item names "Test Bistro Chair" / "Test Bistro Small Table" restored (they no longer
matched the set's pieces, which broke seeding in tests). Tests: `apps/api/test/client-requests.test.ts`,
`apps/web/src/sales/ClientRequests.test.tsx`, `e2e/sales6-client-requests.spec.ts`.

## Phase 11 — hardening and Windows go-live (2026-12-08)

- Added a production Windows package and installer for Node.js, PostgreSQL 16, the API + built web
  app, the `HCF-POS` Windows service, shop-LAN firewall rule, base-only seed and starting invoice
  number.
- Added Windows ACL setup for `.env`, uploaded data, secrets and backups; normal Windows users are
  denied access to those paths.
- Added an upgrade script that makes a database/data-folder backup before migrations and app copy.
- Added a production shop-LAN guard, static built-web serving, Windows awake behavior through
  `SetThreadExecutionState`, health and log-maintenance scripts.
- Required an exact shop subnet at install and runtime, rate-limited sign-in and first-Owner setup,
  serialized first-Owner creation, and configured the app as a restartable Windows service account.
- Installed Chromium for PDF printing and patched the audited ExcelJS transitive dependencies.
- Added [docs/WINDOWS-INSTALL.md](WINDOWS-INSTALL.md) and first-run/network/printer/restore guidance.
- Added a large-data performance check and a go-live Playwright smoke test.

## Fix — owner testing of real-shop scenarios A1–B6 (2026-12-05)

No money rule changed (`packages/core` untouched).

1. **Customer takes it now** (Take payment): when the payment pays the invoice in full and some
   "Customer pickup" pieces are not on a pickup yet, a tick box (on by default for walk-ins) hands
   them over in the same transaction (`takeNow` → PICKUP delivery DN-… done: reservations fulfilled,
   stock out of the Showroom, or the Warehouse when only it has them). The invoice shows "Picked up".
2. **Walk-in split payment**: a walk-in may pay in parts (card + cash, "Custom amount"); the screen
   stays on Take payment until nothing is owed. Cash is rounded only on the payment that finishes it
   (A3: $48.29 → $20 card, cash due $28.30). A walk-in's e-Transfer cannot wait as pending.
3. **Mark delivered**: "Not in the bank yet — mark as pending" for an e-Transfer collected at the
   door (ticked by default for people without "confirm e-Transfers").
4. **Overpayment**: "Extra $102.05 goes to Sarah Thompson's store credit" shown, and confirmed
   before saving (a walk-in cannot keep store credit).
5. **Store credit**: "Full amount" is at most the credit balance and "Remaining after this payment"
   is right ($2,727.90 − $1,446.90 = $1,281.00); payment messages show money as $1,446.90.
6. **POS**: after a PIN approval the line's red "PIN needed…" becomes "Approved by …".
7. **Setting** (Settings → Discounts & profit): "Who can approve a price below the minimum profit"
   — Owner only (default) or Manager or Owner. Enforced by the server when the sale is saved; the
   PIN dialog offers only the Owner. Schema: `BusinessSettings.belowFloorApprover`.
8. **Estimate → quotation / sale**: the sale screen opens with the estimate's items in the cart
   (editable). Schema: `Estimate.cart` (kept for estimates made on the sale screen; lines written by
   hand, and older estimates, are listed to add).
9. **History**: "Order cancelled · approved by Maria S. (by Owner on PC-1)"; a refund is its own
   history line and shows in the payment summary ("Refunded $500.00 to card").
10. **Money fields**: clicking into an amount selects it (typing replaces 60.00); invalid amounts
    ("60.0060") get a field error and cannot be saved.
11. **Take payment**: only the help line of the chosen method.

Migration `owner_testing_fixes` (two columns, no new table). Tests:
`apps/api/test/owner-testing-a1-b6.test.ts`, `apps/web/src/sales/OwnerTesting.test.tsx`,
`e2e/sales5-walkin-split.spec.ts`.

## fix: sell some pieces of a set — piece tiles, "3 of 4 chairs", duplicate customer warning (2026-12-05)

- **POS catalog**: every set piece with "Can be sold alone" is now an item tile of its own, e.g.
  "Test Bistro Set — Chair" (Walnut, TST-CHR-WLN) at the piece's own price and its own stock (cost
  only with `SEE_COST_PROFIT`). Searching "Chair" or the SKU finds it.
- **Set dialog**: a piece the set has several of gets a stepper (1 … 4) besides Remove. Priced with
  the product's rule by the existing core formula (§5, rounded once): 3 of 4 chairs without the
  table = 357.47 (keep the set discount) or 387.00 (own prices) — vectors 3.5, 5.6, 5.7, 6.4, 6.5.
  One set line, the chosen units reserved. Cart set lines take an optional `pieceQuantities`;
  quotations refuse them (they keep whole pieces only). A set sold complete says: "This set is sold
  complete. To sell some pieces, use the single pieces (search the piece name)."
- **New customer**: Save always checks phone / email first, so a fast Save can no longer skip the
  duplicate warning; "It is a different person: allow saving" lets it through on purpose.
- No change to packages/core money rules or the database.

## fix: Add / Edit set form for shop staff, and photo upload (2026-12-05)

- **Photos** (products; also logos and receipts): a phone photo is made smaller in the browser before
  it is sent (longest side 1600 px, JPEG 85 %; a PNG under 5 MB is sent as it is). The file type is
  checked before anything is saved. If the product saves but its photo does not, the form moves to
  that product's **edit** page and says "Product saved. The photo was not saved: …" — Save then
  updates it, never adds a second product. 413 / `FILE_TOO_LARGE` → "This photo is too large.
  Please choose one under 5 MB." (logo: 2 MB, its own limit).
- **Set form**: one page, four numbered cards — About the set · What comes in the set? · Set price ·
  Colours and opening stock — then a one-line summary. "Can be sold alone" replaces "Sell
  separately". **Owner decision (2026-12-05)**: every piece keeps a price box, because the set price
  is shared out by piece prices (calculations §6, used for refunds): "Price if sold alone" when
  ticked, "Piece value" when not. Other set sizes are behind a link (shown when a set already has
  them); "Can a customer buy this set with some pieces left out?" shows worked examples (§5);
  product codes behind "Show product codes"; "You can sell N full sets in <colour>". The single-item
  form is unchanged apart from the photo. No change to money or stock rules, the database or the
  API.

## Phase 10 — backups and uploads to the Owner's Google Drive (2026-12-04)

- **Owner decisions (2026-12-03)**: the Owner's own Google account, app "In production", scope
  `drive.file` only, sign-in by "type a code at google.com/device"; backups locked with the
  **Owner's backup password**.
- **Backups** (`apps/api/src/backup`): one `.hcfbak` file = `pg_dump` of the database **+ the whole
  `DATA_DIR`** (photos, logos, receipts), gzip, AES-256-GCM with a scrypt key from the backup
  password (wrong password and damaged file are told apart; one changed byte is refused). Made at
  **closing time** (Settings → Backup, default 21:00) and, if the main PC was off then, as soon as it
  is on again (catch-up every 15 minutes); "Back up now". Kept: 30 daily + the first of each month
  for 7 years, in the backup folder, the optional USB folder, and in Drive. Pure Node: nothing to
  install on Windows except PostgreSQL's own `pg_dump`.
- **Google Drive** (Settings → Google Drive): connect / status / Upload now / Disconnect. The refresh
  token is sealed with the main PC's key (`SECRETS_DIR`), never shown, never in git or backups.
  Uploads go through the outbox: offline they wait; failures back off 1 → 30 minutes; the same Drive
  path is the same file (replaced, never copied). Only encrypted backups leave the shop.
- **Report uploads**: every hour and at closing — Daily sales, Weekly sales, Monthly report,
  Expenses & net profit (PDF + Excel, "Made … by the main PC"), plus the Re-stock list once a day.
- **Alerts on the Owner dashboard**: no / missed / failed backup, no backup password, Drive not
  connected or must reconnect, uploads waiting > 24 h, < 10 GB free disk, database stopped (a monitor
  writes `DATABASE_STOPPED` with from/to), and "Last backup today …".
- **Restore**: `scripts/windows/restore.ps1` (stops the service, asks the password hidden, restores
  database + data folder, keeps the old data folder) and `docs/RESTORE.md`; Google set-up in
  `docs/GOOGLE-DRIVE.md`. Automated restore test into a fresh database and folder (data, product
  photo and logo byte for byte).
- **Schema** (both copies + `database-rules.md`, migration `backup_drive`): new tables
  `BackupSettings`, `DriveConnection`, `DriveFile` (74 tables); `BackupJob.fileName`, `encrypted`,
  `startedById`; `OutboxEvent.nextAttemptAt` (upload back-off). Needed because the closing time,
  the sealed Google token and backup key, and "replace, don't copy" must survive a restart.
- New settings in `.env.example`: `BACKUP_DIR`, `SECRETS_DIR`, `PG_BIN_DIR`, `PG_DOCKER_CONTAINER`,
  `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `DRIVE_MODE`, `DRIVE_FOLDER`.

## Phase 09 — expenses, dashboards and reports (2026-12-03)

- Expenses: add and void with a reason (no delete), manage categories, attach a receipt photo, and
  link an expense to an invoice or delivery. Lists show period totals and category totals; staff
  without `REPORTS_ALL` see only expenses they added.
- Dashboards: staff dashboard includes today's sales, recent invoices, low stock and tasks; Owner
  dashboard adds today's gross profit, month-to-date net profit, customer balances, team activity,
  low-stock/restock and damaged-stock alerts, discount approvals and backup alerts.
- Reports: weekly sales, monthly sales (including a print-friendly Letter layout), expenses and net
  profit, GST, customer balances, and stock value / low stock. Reports support period filters and
  PDF and Excel exports. Server permissions protect cost and profit figures.
- Tasks: create, assign, update status, comment, and view assigned work from the task screen and
  dashboard.
- Core calculations and tests cover expense GST and net amounts, profit after expenses, GST
  reconciliation, and rounding. API and browser acceptance tests cover the Phase 09 checklist,
  report exports, task flow, and cashier access controls.
- Demo seed adds three sample expenses and three tasks dated relative to the shop's current date.
- Also: the Stock report's "On order" now comes from open purchase orders (Phase 08 data); the old
  read-only Expenses page is replaced; the smoke browser test uses the shared "Which computer is
  this?" helper (it sometimes clicked too early).
- **Verification (2026-12-04, with Phase 10):** `pnpm lint`, `pnpm typecheck` pass; `pnpm test`:
  core 174 (100% coverage), API 275, web 25 passed; `pnpm test:e2e`: 43 passed.

## Phase 08 — purchases and suppliers (2026-12-03)

- **Owner decisions (2026-12-02)**: a supplier return credits cost **+ GST**; the credit goes on a
  chosen bill first, then the oldest open bills, and what is left is used by the next bill; anyone
  with `PURCHASING` sees purchase costs (average cost and profit still need `SEE_COST_PROFIT`); no
  supplier deposits before go-live (a payment is never more than what is owed on the ticked bills).
- **Purchase orders** (`/api/purchasing/orders`): Draft / Sent / Partly received / Received /
  Closed / Cancelled; change until goods arrive; special-order lines linked to an
  `InvoiceLineComponent`; "Add low-stock items"; PDF (`purchase-order` document, US Letter) and
  email (outbox); one draft per supplier from the Re-stock list (`POST orders/from-restock`).
- **Goods in** (`POST orders/:id/receive`, GR-n): partial receipts, damaged on arrival → Damaged
  stock with a `DamagedItem`, weighted average cost from the good units (core
  `weightedAverageCost`; vector **10.3** = 750.0000). Stock movements carry the purchase cost.
- **Re-stock list**: "On order" = ordered − received on Draft / Sent / Partly received orders;
  "Last purchase cost" from the latest goods receipt.
- **Suppliers** (`/api/purchasing/suppliers`): add / edit / deactivate, balances, ledger, bills
  (GST paid, pre-filled from the goods receipt, void while unpaid), payments (e-Transfer, card,
  cash, cheque) shared oldest first, supplier returns (damaged or good stock) with credit.
- **Core** `purchasing.ts` (calculations **§16**, vectors 16.1–16.8): `purchaseTotals`,
  `documentTotal`, `billOpen`, `billState`, `allocateSupplierPayment`, `applySupplierCredit`,
  `supplierBalance`, `checkReceive`.
- **Schema** (both copies + `database-rules.md`, migration `purchasing`): `SupplierBill.amountCredited`,
  `SupplierReturn.subtotal` + `taxTotal` (the credit's GST lowers GST paid in the Phase 09 GST
  report) and the new table `SupplierCreditAllocation` (credit → bill) — 71 tables. CHECKs on
  purchase-order, receipt, bill, payment and return amounts; bills frozen except paid / credited /
  status / due date; receipts append-only; supplier allocation limits; no deletes.
- **Screens**: Purchases (orders, supplier payments, supplier returns), New / edit purchase order
  with Receive goods, Suppliers (cards, list, ledger, bills; Enter bill, Record payment, Return
  items). Re-stock: "Create purchase orders".
- **Sample data** (`pnpm db:seed` only): PO-29 received + bill PI-2201 part paid ([Supplier B]
  owes 844.00), PO-30 sent ([Supplier C]); next PO is still PO-31.
- Tests: `apps/api/test/purchasing.test.ts` (checklist 1–4 with the exact numbers, partial / close
  / cancel, Re-stock "On order" and orders from it, special orders, PDF and email, leftover credit,
  permissions, database rules, sample seed), `e2e/sales3-purchasing.spec.ts` (checklist in the
  browser).

## Phase 07 — returns, exchanges, credit notes, store credit (2026-12-02)

- **Returns** (`GET /invoices/:id/returnable`, `POST /returns/preview`, `POST /returns`): only
  delivered / picked-up pieces; Manager/Owner PIN (approval action `RETURN`, permission `RETURNS`);
  a Cashier may start it. Money from core `creditNote` (§7: allocated share, GST once per note and
  capped, last-return rule, delivery only when ticked). The credit first lowers the open balance;
  the rest goes back by a method used on the invoice (capped per method) or store credit; cash
  refunds rounded to 5¢ with `Refund.cashRounding`. Stock back to the chosen location (RETURN
  movement) or to Damaged stock with a `DamagedItem`. Free items: stock back, no credit note, still
  recorded. Activity log `RETURN_RECORDED`.
- **Return window**: `BusinessSettings.returnWindowDays` (default 14, Settings → Business), counted
  from the day of delivery or pickup; after it the approver must be the Owner, with a reason.
- **Exchange** (`POST /exchanges`): the return and the new invoice in one transaction; the credit
  pays the new invoice (store credit used at once), the customer pays the difference (8.1 = 68.14)
  or gets it back / keeps it as store credit. `Exchange` row links the two.
- **Credit note PDF** (CN-…, from the CreditNote mock-up; GST per line shared out of the note's
  GST so the lines add up). Credit notes with a PDF button on the invoice; store credit history on
  the customer profile (`GET /customers/:id/store-credit`).
- **Schema** (both copies + `database-rules.md`, migration `returns`): `ReturnRecord` +
  `ReturnRecordLine` (who, why, condition, location, override reason — 70 tables),
  `BusinessSettings.returnWindowDays` default 14, `Refund.cashRounding`; no-delete triggers and
  CHECKs for the new tables. Core now also exports `allocateProportionally`.
- **Sample data** (`pnpm db:seed` only): finished sales #182 (past the window) and #183 (vector
  3.1, delivered); next numbers stay 184 / R-312 / DN-71. Return policy text says 14 days.
- Tests: `apps/api/test/returns.test.ts` (checklist 1–5, PINs, window, method caps, cash rounding,
  not-delivered), `e2e/sales2-returns.spec.ts` (return to store credit, full return, exchange).

## Fix — owner testing of Phases 05/06: product forms and menu (2026-12-01)

- Menu: Customers and POS (New Sale) swapped. Product forms: Category first, then Product name.
- Categories can use sizes instead of W × D × H (Settings → Categories: "Uses W × D × H" + its own
  size list). Schema: `Category.usesDimensions`, `Category.sizeOptions` (migration
  `category_sizes`; Beds = Single, Double, Queen, King/Master; the Beds "Size" detail moved to the
  piece). The size prints on invoices and delivery notes. Core `pieceDetail` checks it everywhere
  (form, API, Excel import; template column "Dimensions or size").
- Set contents: one row per piece (name with a small Details line, Qty in set, Purchase cost,
  Individual price, gold "Sell separately" switch); "Low-stock alert" / "Re-stock to" moved into a
  collapsed "Stock alerts (optional)" section (defaults 1 and 3).
- Single item: Width, Depth, Height on one line, same size. Errors point to their field (red
  border, message, scrolled into view). "Customer saves" never negative (hint or warning instead).
  Number fields drop leading zeros ("08" → 8).

## Phases 05–06 — POS sale, payments, documents, estimates, quotations, deliveries, email (2026-11-29)

- **Sale** (`POST /sales/price` for the live screen, `POST /sales` to confirm): priced on the server
  with `packages/core` (§1 lines, §2 bill discount, §3 totals/GST, §5 set price, §6 allocation,
  §9 profit floor and personal limit). PIN approval for exactly the approved prices (a 60-minute
  token, used up only when the sale is saved). Confirm = one SERIALIZABLE transaction: stock rows
  locked and checked, invoice number, snapshots, reservations, Activity log, outbox event.
- **Payments** (`POST /invoices/:id/payments`): card, e-Transfer (pending → confirm / not received,
  permission `PAYMENT_CONFIRM`, Owner + Manager), cash (§4 rounding only when cash settles), store
  credit; overpayment → store credit; walk-in customers pay in full; receipt numbers.
- **Documents**: invoice, payment receipt, 80 mm receipt, estimate, quotation, delivery note — HTML
  templates rendered to PDF by headless Chromium (`playwright-core`), US Letter.
- **Customers**: search with close spellings (pg_trgm), duplicate warning, postal codes (core
  `normalizePostalCode`, `formatPhone`), profile with balance, store credit and history.
- **Estimates / quotations**: E- and Q-numbers, convert estimate → quotation → invoice, quotation
  expiry job (pg-boss, nightly).
- **Deliveries**: schedule (DN-numbers), day view, drivers, statuses with history, delivery note,
  mark delivered in one transaction (reservations fulfilled first, then stock out; payment; "Delivery
  payment" expense linked to the invoice). Order cancellation with PIN → credit note (core
  `creditNote`, full GST), reservations released, advance refunded or store credit.
- **Email** queue (OutboxEvent "Email", pg-boss job every minute, nodemailer with `SMTP_*` from
  `.env`); address suggestions (optional `ADDRESS_SUGGEST_URL`).
- **Schema**: `Payment.forInvoiceId` (the invoice a payment was taken for — a pending e-Transfer has
  no allocation yet). Migration `payment_for_invoice`. Permission `PAYMENT_CONFIRM`.
- Sample data: Sarah and Daniel have addresses; Accent Cushion Set; Aria has 1 more in the Warehouse.
- Tests: `apps/api/test/sales.test.ts` (own database `hcf_pos_sales_test`), `e2e/sales.spec.ts`
  (both checklists). CI installs Chromium for the PDF tests.

## Phase 04 fixes from owner testing (2026-11-28)

- **Inventory list**: Showroom/Warehouse count every unit there (damaged too), Available only what can
  be sold (vector 11.6); sets show "—" per location and are counted in Available from each piece's
  total (vector 11.7); several set sizes as alternatives on one line ("4-chair set: 3 or 6-chair set:
  2"), with cost and price per size; badges never wrap. Demo: Milano Beige 1,299.00; Ria sizes
  "4-chair set" / "6-chair set"; the damaged demo units are part of the Showroom numbers.
- **Add / edit product**: SKU made from the finish while typing; defaults only for new finishes;
  unnamed / twin finishes and twin SKUs refused before saving; number fields; saved stock read-only
  with "Adjust / transfer"; finish names in Title Case; dimensions as width × depth × height in inches;
  required category fields (schema: `CategoryAttribute.isRequired`).
- **CLAUDE.md**: speed rules; `docs/AFTER-GO-LIVE.md` for ideas.

## Phase 04 follow-ups — Re-stock list and long lists (2026-11-28)

- **Re-stock list** (Inventory → Re-stock; `STOCK_MANAGE`, last purchase cost only with
  `SEE_COST_PROFIT`): out / low / blocking-a-set SKUs grouped by supplier, suggested quantity from
  `packages/core` `restockSuggestion` (calculations.md §15, vectors 15.1–15.9), editable on screen,
  Print / PDF and Excel (`POST /inventory/restock.xlsx` with the on-screen quantities). Owner
  dashboard card "Re-stock needed". Notes in `phase-08.md` (purchase order from the list) and
  `phase-10.md` (daily upload to Google Drive).
- **Schema**: `Sku.restockLevel` ("Re-stock to", 0 = not set; CHECK ≥ 0). Migration
  `sku_restock_level`. In the product form and the import template (column "Re-stock to"; must be
  more than the alert, or empty).
- **Shared `ListTable`** (`apps/web/src/components/ListTable.tsx`) for every list screen: fixed
  menu and page header, rows scroll in their own box, sticky headings, row count; rule added to
  `CLAUDE.md`. Inventory list: photo thumbnail, separate Status column, right-aligned tabular
  numbers, SKU as plain text, "—" for nothing reserved.
- Sample data: "Re-stock to" levels; the Beige Modern Sofa chair is sold out (its set shows as
  blocked).

## Phase 04 — Inventory: products, sets, stock (2026-11-27)

- **Schema** (owner-approved, both copies + `database-rules.md`): `DamagedItem` table (68 tables) for
  damaged items and the Owner's decision; `BusinessSettings.printLogoAssetId` (logo for printing).
  Migration `damaged_items_and_print_logo`.
- **Permission** `PRODUCTS_MANAGE` ("Add and edit products, and import them from Excel"): Owner; a
  Manager if granted. Default product categories moved to the base seed (added once, only while there
  are none).
- **One `StockService`** for every stock change: locks the stock rows in a fixed order, uses
  `packages/core` (`stockAfterChange`: never below zero; `checkCoversReservations`: reserved stock
  stays), writes the movement and the level in the same transaction. Opening stock, transfers
  (TR-n), adjustments (reason + Manager/Owner PIN of someone with stock permission), damaged-stock
  decisions and approved counts all go through it, and each writes the Activity log.
- **Products**: add/edit single items and sets (pieces, set sizes, piece-removal rule, colours, SKU
  codes made up when empty — `packages/core` `suggestSkuCode` — and unique, opening stock per
  location, photo in `DATA_DIR`). Set cost, profit and "customer saves" (`setSummary`) for the
  Owner. Purchase cost is removed by the server for people without `SEE_COST_PROFIT` (tested on the
  list, product, history and report).
- **Inventory list, SKU history, stock adjustment, damaged stock, stock count** (draft, print sheet,
  approve with PIN → adjustments "Stock count YYYY-MM-DD"), **stock value & low-stock report** (print
  with the PNG logo, Excel export), **Settings → Categories**.
- **Excel import** with exceljs: template `docs/templates/products-import.xlsx` (Instructions,
  Products with 2 examples, Set sizes) built from the same column list the import reads
  (`pnpm --filter @hcf/api templates`); sample file `sample-products-one-bad-row.xlsx` for the test.
  Untrusted files: .xlsx/.csv only, ≤ 5 MB, ≤ 5,000 rows, zip checked before parsing (no encryption,
  ≤ 200 parts, ≤ 60 MB unpacked, no DOCTYPE/ENTITY), formulas never run. Every bad row listed with
  row number and reason; nothing imported until clean, or the Owner chooses "Import the good rows
  only"; a product is imported whole or not at all; existing items listed as "already exists - price
  and stock NOT changed"; checked again inside the import transaction; logged (`PRODUCTS_IMPORTED`).
- **Logo**: the client's logo (from `../brand`) is the demo logo — SVG on the sign-in screen, menu and
  Business settings; PNG for printing.
- **Client decisions recorded (docs only)**: no cost to the client — no domain, no paid cloud, no live
  remote dashboard; the Owner's remote access is his own Google Drive (reports PDF + Excel every hour
  online and at closing, nightly encrypted backup; queued offline). Plain HTTP on the shop LAN:
  `COOKIE_SECURE` now defaults to `https-only` everywhere; staff PCs on the shop network, customers on
  a separate guest Wi-Fi. No sign-off or documents before delivery. Updated `srs.md` (Draft 1.5),
  `phase-10.md` (Google Drive; check OAuth limits and tell the owner before building; backups include
  `DATA_DIR`), `phase-11.md`, `PLAN.md`, `CLAUDE.md`, README.
- **Tests**: core `inventory.test.ts`; API `check.test.ts` (import, untrusted files) and
  `inventory.test.ts` (checklist 1–7 through the API); Playwright `inventory.spec.ts`. Test fix: the
  tests' JavaScript clock now follows the test clock, so cookies no longer "expire" once the real date
  passes the fixed test date (this made Phase 03 tests fail from 27 Nov).
- **Fix: sign-in screen flicker.** On a new computer the sign-in screen showed "Who is signing in?"
  for a moment before "Which computer is this?" (while the list of PCs loaded); it now waits for the
  list. Found by the database-down browser test, which clicked into that moment.

## Phase 03 fixes — owner testing (2026-11-26)

- **Sign-in opens the right page.** After every sign-in a person starts on their own Dashboard. Their
  last page is restored only for the same person, only if they may open it, and only when their
  session ended by itself; "Sign out" forgets it. (Before: Bilal signed in on the Owner's
  Settings > Users page.)
- **Lists refresh after every change**: the users table, the Activity log, the sign-in tiles and the
  top bar (your own name and permissions) are re-read after add, edit, reset, unlock, inactive/active
  and permission changes; every settings save also refreshes the Activity log. The sign-in tiles
  re-check every 15 seconds, so a user added on another PC appears there too. API answers are sent
  with `Cache-Control: no-store`, so no browser shows an old copy.
- **Database down / back up**: the API now answers `503 DATABASE_UNAVAILABLE` (one short log line)
  instead of a generic 500, so the screens no longer sign people out while the database is away. The
  status pill checks every 5 seconds (2 while something is down), also when the window is behind
  the Terminal, and when the connection is back every screen re-reads its data by itself — no reload,
  no restart of `pnpm dev`. Settings forms show "Loading…" or the error instead of empty fields, so an
  empty form can no longer be saved over the real settings.
- **Network**: `pnpm dev` listens on `0.0.0.0` and prints the address for other PCs and phones; the
  screens reach the API through that same address (`…:5173/api`). The page shows "loading" text
  (and a plain message if the browser cannot run the app) instead of staying blank.
- Tests: API `database-down.test.ts`; web `lastPage.test.ts`; Playwright `sign-in-landing`,
  `users-list`, `settings-activity`, `database-down`, `network` (16 browser tests, one at a time).
- **Browser tests have their own shop** (owner request): database `hcf_pos_e2e`, recreated every run,
  API on 3100 and screens on 5174 (`apps/api/test/support/e2e-stack.ts`). The development database
  `hcf_pos` and the Docker containers are never touched; "database down" is simulated by a
  connection switch between the test API and PostgreSQL.

## Phase 03 — Sign-in, users, permissions, settings, activity log (2026-11-26)

- **Schema:** new `Session` table (67 tables) — owner-approved; both schema copies, the ERD index and
  `database-rules.md` updated. Migration `sessions`.
- **Sign-in:** user tiles, Argon2id passwords, session cookie holding only a random 256-bit key (the
  database stores its SHA-256), `HttpOnly` + `SameSite=Strict`; `Secure` decided by the single
  `COOKIE_SECURE` setting (`always` in production, `https-only` in development so other PCs can sign
  in over plain HTTP before Phase 11). Changes must carry the `X-HCF-Request` header (forged-request
  protection); no CORS. "Which computer is this?" asked once per browser.
- **Lockout:** 5 wrong passwords lock the account until the Owner unlocks it; the Owner's own account
  unlocks itself after 15 minutes (logged). **Idle lock** after 10 minutes, enforced by the server;
  background checks do not count as activity. **Sessions end at 04:00** shop time (time zone from
  Business settings).
- **Passwords:** forced change for new / reset users (not the 4 demo users); at least 8 characters
  and different from the previous one; changing or resetting a password ends that user's other
  sessions. Attempted passwords and PINs are never written anywhere (tested), and log redaction
  covers password and PIN fields.
- **Permissions on the server:** deny by default — every endpoint declares `@Public()`,
  `@SignedIn()` or `@RequirePermission()`, and a test lists every route to prove it. `GET /api/me`
  returns effective permissions (role template + per-person grants/removals). The web hides what a
  person cannot use and shows "Access refused" for typed addresses.
- **Users screen (Owner):** add, edit, make inactive/active, reset password, PIN (4–6 digits, approvers
  only), discount limit, remote access, unlock, per-person permission ticks. The last active Owner
  cannot be made inactive or demoted, and an Owner can never lose Settings & users (tested).
- **Approval PIN:** one-time token for one action, valid 2 minutes; 5 wrong PINs block that approver for
  15 minutes; granted and refused approvals logged.
- **Settings tabs:** Business & invoice (details, time zone, read-only next document numbers, logo
  upload PNG/JPG/SVG ≤ 2 MB — unsafe SVGs refused, served with a no-scripts policy), Tax (add a rate
  from a start date; the previous rate ends the day before), Discounts & profit, Delivery people,
  Backup (placeholder), Activity log (search, user filter, pages; read-only). Every change logged
  with before → after.
- **Status pill:** "Database not connected" when the API answers but the database is down; "Shop
  server not reachable" (and the "Cannot reach the shop server" screen) only when the API does not
  answer.
- **Dashboards:** greeting, sales/orders/balances/products from real data, low-stock list; Owner
  dashboard (cost & profit permission) with stock value at cost.
- The time-zone database in Node 22 (tzdata 2026e) has Alberta on Mountain Daylight Time all year; all
  times follow it automatically, and tests are written in shop wall-clock time.
- README: sign-in rules, using the app from other PCs, and the HTTPS options for Phase 11 (nothing
  built yet).

## Phase 02 follow-ups (2026-11-26)

- **Return GST rule** (`docs/calculations.md` §7, owner decision): a credit note's GST =
  min(round2(amount × rate), invoice GST not yet credited); the last-return rule stays. While the
  delivery charge is not refunded, its own GST is kept back from every note. No note's GST is ever
  below 0 and credited GST never exceeds the invoice GST. New vector **7.4** (four 0.10 units →
  GST 0.01, 0.01, 0.00, 0.00) and a property test over random multi-note returns with tiny amounts
  and every delivery-refund timing (none, first note, last note).
- Confirmed by the owner: the last units of a piece refund whatever is left (33.33 + 33.33 + 33.34).
- `docs/srs.md` is now **Draft 1.4**: front-counter main PC, client's Windows accounts unchanged (one
  administrator prompt at install approved), cloud backup yes, fresh start with products Excel only;
  delivery refund and data migration moved to "Decided". `CLAUDE.md` and `phase-11.md` match.
- Base seed: every document counter starts at **1** (tested on an empty counter table); only the demo
  seed uses 184, E-17 …
- `docs/PLAN.md`: no mini PC, UPS or external drive; Sat 12 Dec = printer + main PC chosen, cloud
  provider.
- Core tests allow 30 s per test (random property tests on a slow machine).
- **Refund cap** (found by fast-check on the owner's Mac, seed 1146425815): partial returns of a
  tiny-value piece rounded up could overshoot it (0.02 piece in 4 units → 0.01 + 0.01 + 0.01, then
  −0.01). A partial refund is now capped at what is still unrefunded for that piece, so no refund is
  ever negative; 33.33 + 33.33 + 33.34 is unchanged. New vector **7.5** and a fixed replay of that seed.
- **Free items / returns worth 0.00:** the stock comes back but no credit note is created (the database
  refuses 0.00 credit notes); `creditNote()` returns `creditNoteNeeded`. Rule written in §7. The returns
  property now also checks that no refund is negative and that every credit note created is above 0.00.
- Property tests ran once with 50,000 cases each (all passed); `HCF_PROPERTY_RUNS=50000 pnpm test`
  repeats that deep check any time. Normal runs stay at 2,000.
- CI fix: on a fresh checkout ESLint ran before `packages/core` was built, so it could not see its
  types and failed `apps/api/test/seed.test.ts`. The root `postinstall` now builds `packages/core`, and
  `pnpm lint` builds it first too.
- CI fix: GitHub's `ubuntu-latest` moved to Ubuntu 26 ("resolute"), which removed `apt-key`; the
  PostgreSQL install action v7 still used it, so the Ubuntu database job failed before any test ran.
  Upgraded to `ikalnytskyi/action-setup-postgres@v9` (same settings, PostgreSQL 16).

## Phase 02 — Database rules and sample data (2026-11-26)

- **Client decision — Windows 11, no server:** the shop's existing **Windows 11 (Home or Pro)** PCs,
  1–3 as the client chooses. No dedicated server, UPS or external drive. The front-counter **main PC**
  runs PostgreSQL 16 and the app as background Windows services; other PCs use Chrome/Edge only.
  The client's Windows accounts and settings are never changed; the app keeps the main PC awake via the
  Windows API only. Backups to a folder on the main PC + encrypted cloud (USB optional); database
  password and data folder not readable by normal Windows users; Owner alert if PostgreSQL stops or a
  backup is missed. Updated `CLAUDE.md`, `README.md`, `docs/srs.md` (now Draft 1.4),
  `docs/prompts/phase-10.md` and `phase-11.md`. Windows 10 is no longer supported.
- Migration `constraints_and_triggers`: every CHECK constraint, trigger and index in
  `docs/database-rules.md` — append-only ActivityLog/StockMovement, no deletes (or TRUNCATE) on 14
  money/stock tables, frozen issued invoices, payment-allocation limits and non-negative store credit
  (both lock their rows first, so two cashiers at once cannot slip past), `pg_trgm` search indexes.
- `schema.prisma`: the three trigram (GIN) search indexes are declared in the schema so Prisma knows
  them; checked that Prisma sees no drift from the partial and expression indexes.
- API `db` layer: `runInTransaction()` (SERIALIZABLE, retries collisions up to 3 times) and
  `nextNumber(key)` (locked counter in the caller's transaction).
- Tests use their own database (`<name>_test`), dropped and recreated on every run. One test per
  database rule (raw SQL, API bypassed); vectors **12.1** and **12.2** are now real tests with
  parallel connections (184 and 185; three at once → 186–188; a failed sale does not use its
  number); race tests for allocations and store credit.
- Seed split into **base** (safe in production; `pnpm db:seed:base`, optional
  `--invoice-start=N`) and **demo** (refuses to run when `NODE_ENV=production`). Both idempotent;
  opening stock always written with its stock movement. Test logins in `README.md`.
- GitHub Actions: database tests on **ubuntu-latest and windows-latest** with PostgreSQL 16 installed
  natively (no Docker); the seed runs twice on both.

## Phase 01 — Money rules package (2026-11-25)

- `packages/core`: every money and stock rule from `docs/calculations.md`, one module per section:
  `money` (round2/round4/ceilCents, `$1,776.71` en-CA), `lines`, `billDiscount`, `totals` (GST once
  per document, effective-dated rate), `cash` (nickel rounding, change), `sets` (removed pieces,
  allocation), `returns` (credit notes, last-return rule, exchange), `profit` (margin, lowest price,
  `ok | needsPin | blocked`), `cost` (weighted average), `stock`, `balance`, `profitReport`.
- All money is `decimal.js` through a private `Decimal.clone()` with ROUND_HALF_UP (the global Decimal is
  never changed); money inputs are typed as strings or Decimals, never JavaScript numbers.
- Tests: every vector 1.1 … 14.1 with the exact numbers (12.1 / 12.2 are todos for Phase 02, where the
  database counter is built); fast-check property tests (set allocation, bill-discount shares, totals,
  returns reconcile); edge cases. **100% coverage enforced** (statements, branches, functions, lines) —
  `pnpm test` and CI fail below it.
- **Fix to vector 7.3** (`docs/calculations.md`): the old 7.3 (second credit note GST 68.90) assumed the
  delivery charge is refunded, which conflicted with SRS open item #11. Split into **7.3a** (delivery
  not refunded — the default: second note GST 64.95, 82.95 stays on the invoice) and **7.3b** (delivery
  refunded: GST 68.90, invoice nets to 0.00). `creditNote()` takes `refundDelivery` (default false).
- Owner decisions recorded: tax-exempt lines are refused for now (open item #7); net profit "sales"
  = invoice subtotal incl. delivery; discount limit and profit floor both use the line's net price
  (own discount + share of the bill discount).
- `docs/calculations.md`: new vector 14.1; notes on the rounding-rest rule for shares (§2/§6) and on the
  last units of a piece refunding the unrefunded rest (§7 — awaiting owner confirmation).
- `docs/prompts/phase-02.md`: reminder to turn the 12.1 / 12.2 todos into database tests.

## Phase 00-B — Windows readiness (2026-11-24)

- `.gitattributes`: LF for source files, CRLF for `.ps1` / `.bat` / `.cmd`, binaries marked.
- All `package.json` scripts checked for Windows: none use bash-only syntax; no changes needed.
- New `pnpm test:unit` (tests that need no database). `pnpm test` still runs everything.
- GitHub Actions: lint, typecheck, unit tests and build on **ubuntu-latest and windows-latest**;
  database/API tests on Ubuntu with a PostgreSQL 16 service.
- README: "Windows notes" (Windows services in production, Docker for development only, rule 16).

## Phase 00 — Project foundation (2026-11-24)

- pnpm monorepo: `apps/api` (NestJS 12), `apps/web` (React 19 + Vite 8), `packages/core` (pure
  TypeScript + `decimal.js`). Node 22 and pnpm 12.23.0 pinned (`engines`, `packageManager`,
  `.nvmrc`, `engine-strict`).
- PostgreSQL 16 in Docker (`docker-compose.yml`, named volume). Mac port 5433 because a native
  PostgreSQL already uses 5432 on the development Mac.
- Prisma 7.10.1 with `prisma.config.ts` and the `@prisma/adapter-pg` driver adapter.
  `docs/schema.prisma` copied unchanged; first migration `init` creates all 66 tables.
- API: `GET /api/health` (database status + version; 503 when the database is down), Zod validation
  pipe, structured logging (pino), every error as `{ code, message }`.
- Web: black & gold app shell matching the mock-ups — sidebar with all 13 menu items, top bar with
  Calgary date and server-status pill, placeholder page per menu item, System health box. Fonts
  bundled (works without internet).
- Tooling: ESLint (type-checked) + Prettier, strict TypeScript 6.0, Vitest in every package,
  Playwright smoke tests, GitHub Actions (Prisma validate/generate, lint, typecheck, migrations,
  tests).
- Seed script set up; no sample records yet (products and customers arrive in Phase 02, users in
  Phase 03).

## Handoff

- Project handoff package (spec Draft 1.2, schema, calculations, design, prompts).
- Production target changed to a Windows mini PC (native services, no Docker in production); rule 16 cross-platform; Phase 00-B added.
- docs/PLAN.md added (day-by-day plan and testing).
