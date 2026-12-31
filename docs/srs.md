**HOME COMFORT FURNITURE**

**Software Requirements Specification**

**& System Design**

**DRAFT 1.5**

| **Project detail** | **Information**                                                                                                              |
|--------------------|------------------------------------------------------------------------------------------------------------------------------|
| Business           | Home Comfort Furniture                                                                                                       |
| Business address   | 4504 1 St SE, Calgary, Alberta, Canada                                                                                       |
| System type        | Furniture showroom POS, inventory, expenses and business management                                                          |
| Users              | 1 Owner, 1 Manager, 2 Cashiers (delivery people are listed but do not sign in)                                               |
| Computers          | 1–3 of the shop's existing Windows 11 PCs (Home or Pro); one is the main PC that runs the app and database. No dedicated server, UPS or external drive. |
| How it runs        | On the shop's local network (works without internet). The Owner's own Google Drive receives the reports and the encrypted off-site backup. No paid cloud, no domain. |
| Stock locations    | Showroom and Warehouse                                                                                                       |
| Currency / locale  | CAD; English (Canada); time zone America/Edmonton (Mountain Time)                                                            |
| Paper size         | US Letter (8.5 × 11 in); optional 80 mm receipt printer                                                                      |
| Tax                | GST 5% (Alberta has no provincial sales tax); editable by Owner with effective date                                          |
| Look               | Black & gold theme                                                                                                           |
| Document status    | Working specification; the client accepts the system on delivery                                             |

*Prepared as the baseline for client review, technical validation and
development planning.*

# Document control

| **Field**      | **Details**                                                                                                                                                                     |
|----------------|---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------|
| Version        | 1.5 |
| Status         | Working specification (no client sign-off before delivery) |
| Scope          | Single business, one showroom and one warehouse                                                                                                                                 |
| Screen designs | "Home Comfort Furniture POS — Screen Designs" canvas (53 screens, black & gold). The screens and this document must match; where they differ, this document wins until updated. |
| Approval       | No sign-off before delivery; the client accepts the system on delivery day                                                                                                      |

## Revision history

| **Version** | **Description**                                                                                                                                                                                                                                                                                                                                                                                |
|-------------|------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------|
| 1.0         | Initial draft.                                                                                                                                                                                                                                                                                                                                                                                 |
| 1.1         | Technical review: Canadian compliance corrections, stock/invoice lifecycle, sync design, non-functional requirements.                                                                                                                                                                                                                                                                          |
| 1.6         | Client changes (11 Dec 2026): one "Estimate" document (fixed price, valid until a date, E-numbers) replaces quotations; no walk-in customer; split payments; Finance payment method with "Finance to collect"; finance sales cannot be returned (Owner may allow store credit only); faster customer search (first or last name, A→Z). |
| 1.5         | Client decisions (27 Nov 2026): no cost to the client — no domain, no paid cloud, no live remote dashboard. Owner remote access = the Owner's own Google Drive (free; connected once in Settings; Drive "file" scope only): the main PC uploads the daily/weekly/monthly reports (PDF + Excel) every hour while online and once at closing, plus the nightly encrypted backup; offline it queues and uploads later. Shop network = plain HTTP on the LAN (no certificate, no domain). No sign-off or documents sent before delivery. |
| 1.4         | Client decisions (Nov 2026):
| 1.2         | Client feedback and owner decisions: local-network product with optional cloud for remote reports and backup; TypeScript stack; cash sessions and bank transfer removed; single Card method; simple sequential invoice numbers; Showroom + Warehouse; sets and set pricing; estimates; expenses, delivery people and net profit; GST on subtotal; black & gold theme. Full list in Appendix A. |

## Conventions

- **must** = mandatory; **should** = recommended; **may** = optional.

- **\[Pending\]** = needs a client, accountant or lawyer decision before
  the phase shown in Part 3.

- Tax and legal statements are a technical reading for system design and
  must be confirmed by the client's accountant and, where noted, a
  lawyer.

# Contents

**Part 1 — Software Requirements Specification (SRS)**

> 1\. Project overview
>
> 2\. Users, roles and permissions
>
> 3\. Products, sets and inventory
>
> 4\. Customers
>
> 5\. Estimates, quotations, invoices and deliveries
>
> 6\. Payments
>
> 7\. Purchasing and suppliers
>
> 8\. Expenses and net profit
>
> 9\. Discounts, pricing and profit controls
>
> 10\. Returns, refunds and exchanges
>
> 11\. Tax
>
> 12\. Dashboards and reports
>
> 13\. Hardware, network and printing
>
> 14\. Backup and data protection
>
> 15\. Non-functional requirements

**Part 2 — System Design**

> 16\. Architecture
>
> 17\. Technology stack
>
> 18\. Google Drive connection (reports and backup)
>
> 19\. Database design
>
> 20\. Important business rules
>
> 21\. Address lookup and email
>
> 22\. Security and reliability
>
> 23\. Development phases
>
> 24\. Testing and acceptance criteria

**Part 3 — Points requiring final confirmation**

**Appendix A — Changes from Draft 1.1**

PART 1 — SOFTWARE REQUIREMENTS SPECIFICATION (SRS)

# 1. Project overview

Home Comfort Furniture requires a showroom management system for sales,
estimates and quotations, invoices, sets and single items, Showroom and
Warehouse stock, purchases, suppliers, customers, payments, deliveries,
expenses and profit reports.

The system runs on the shop's own local network, on the client's existing
Windows 11 PCs (one, two or three). One of them, the **main PC** (the
front-counter PC staff switch on first), runs the app and the database in
the background; the others open it in Chrome or Edge. Selling, printing and
stock work without internet. When internet is available, the main PC uploads
the reports (PDF + Excel) and an encrypted backup to the Owner's own Google
Drive, so the Owner can read the reports from home. There is no paid cloud
service and no live remote dashboard.

## 1.1 Goals

- Selling never stops because of an internet outage.

- All the shop's PCs share live stock and sales through the main PC.

- The Owner sees true profit: sales minus product cost minus expenses.

- Staff only see and do what the Owner allows.

- Simple, large, readable screens for non-technical staff.

## 1.2 Scope

<table>
<colgroup>
<col style="width: 50%" />
<col style="width: 50%" />
</colgroup>
<thead>
<tr class="header">
<th><strong>In scope</strong></th>
<th><strong>Out of scope (this version)</strong></th>
</tr>
</thead>
<tbody>
<tr class="odd">
<td><p>POS: single items and sets</p>
<p>Estimates, quotations, invoices, credit notes</p>
<p>Customers, payments, store credit</p>
<p>Showroom + Warehouse stock, transfers, counts</p>
<p>Purchases, suppliers, supplier payments</p>
<p>Deliveries and delivery people</p>
<p>Expenses and net profit</p>
<p>Reports; report files uploaded to the Owner's Google Drive</p>
<p>Backup (folder on the main PC + encrypted copy in the Owner's Google Drive)</p></td>
<td><p>E-commerce / online store</p>
<p>Payroll and HR</p>
<p>Full accounting ledger (an accountant export is provided)</p>
<p>Integrated card terminal (amount is keyed on the terminal)</p>
<p>Making changes from outside the shop</p>
<p>Live remote dashboard, paid cloud service, domain name</p>
<p>Barcode scanning</p>
<p>Cash drawer sessions (removed at client request)</p></td>
</tr>
</tbody>
</table>

## 1.3 Key definitions

| **Term**      | **Meaning**                                                                                                                                                                                               |
|---------------|-----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------|
| Single item   | A product sold on its own (e.g. side table). Has one or more colour/finish variants, each with its own SKU.                                                                                               |
| Set           | A product made of pieces (e.g. sofa + loveseat + chair). Pieces are real stock items with their own SKUs. A set has a set price and may have several set sizes (e.g. table + 4 chairs, table + 6 chairs). |
| Piece         | One stock item inside a set. May be sellable on its own ("sell separately").                                                                                                                              |
| On-hand       | Units physically in a location (Showroom or Warehouse), sellable.                                                                                                                                         |
| Reserved      | Units on confirmed invoices not yet delivered or picked up.                                                                                                                                               |
| Available     | Showroom + Warehouse on-hand minus Reserved.                                                                                                                                                              |
| Set available | How many complete sets can be made from available pieces (the lowest of each piece's available ÷ quantity needed).                                                                                        |
| Estimate      | An approximate price. Not a fixed price; may change.                                                                                                                                                      |
| Quotation     | A fixed price, valid until a stated date.                                                                                                                                                                 |
| Invoice       | The tax document. Numbered 1, 2, 3… in order. Never edited after issue.                                                                                                                                   |
| Credit note   | Reverses all or part of an invoice (returns, corrections, cancellations).                                                                                                                                 |
| Expense       | Money the shop spends that is not stock: store purchases, delivery payments, fuel, repairs, other.                                                                                                        |
| Net profit    | Sales before GST − product cost of items sold − expenses.                                                                                                                                                 |

## 1.4 Assumptions

- Prices are entered before GST; GST is added at the end of the bill.

- Card payments use a standalone card machine; the POS records the
  result only.

- Cash is rarely used; Card and Interac e-Transfer are the main methods.

- No dedicated server, UPS or external drive is needed; the app runs on
  the shop's existing Windows 11 PCs.

# 2. Users, roles and permissions

| **Role**        | **Main responsibilities**                                                                                         |
|-----------------|-------------------------------------------------------------------------------------------------------------------|
| Owner           | Everything: settings, users, permissions, purchase costs, profit, expenses, reports, approvals, report files in Google Drive. |
| Manager         | Sales supervision, approvals and tasks as granted by the Owner.                                                   |
| Cashier (×2)    | Selling, customers, payments, deliveries and expenses as granted.                                                 |
| Delivery people | Not system users. Kept in a list (Section 5.6) so each delivery records who delivered it and what they were paid. |

## 2.1 Permission rules

- Permissions are set per person by the Owner, starting from a role
  template.

- **See purchase cost & profit** is a separate permission; cashiers do
  not have it by default.

- Discount limits are set per person (Section 9).

- Sensitive actions need a Manager/Owner PIN: discounts above limit or
  below profit floor, returns, cancellations, stock adjustments,
  removing a piece from a set below profit floor.

- Permissions are enforced by the server, not only hidden on screen.

- Sign-in, sign-out, failed sign-ins and important actions are recorded
  in an activity log that cannot be edited.

- Accounts lock after 5 failed sign-ins (configurable); screens
  auto-lock after 10 minutes idle.

- Users are never deleted, only made inactive, so their past records
  stay.

## 2.2 Default permission template

| **Function**                               | **Owner**           | **Manager**              | **Cashier**               |
|--------------------------------------------|---------------------|--------------------------|---------------------------|
| Sell, make estimates, take payments        | Yes                 | Yes                      | Yes                       |
| Remove a piece from a set at POS           | Yes                 | Yes                      | Yes (within profit floor) |
| Discount within own limit                  | Yes                 | Yes (limit set by Owner) | Yes (e.g. 10%)            |
| Approve above limit / below profit floor   | Yes                 | If granted               | No                        |
| Returns, refunds, exchanges, cancellations | Yes                 | If granted               | No                        |
| See purchase cost and profit               | Yes                 | If granted               | No                        |
| Add expenses                               | Yes                 | Yes                      | If granted                |
| Stock adjustments, transfers, counts       | Yes                 | If granted               | No                        |
| Purchasing and supplier payments           | Yes                 | If granted               | No                        |
| Settings, users, permissions, tax          | Yes                 | No                       | No                        |
| Reports                                    | All, also from home | As granted               | Own sales                 |

## 2.3 Tasks

- Owner → Manager → Cashier instructions with assignee, due date, status
  (Open, In progress, Done, Cancelled), optional link to an invoice or
  customer, and comments.

# 3. Products, sets and inventory

## 3.1 Product information (all products)

- Name, category, supplier, description, one main photo, tax category
  (default GST), active/inactive.

- **Sell as:** Single item or Set.

- **Category-specific details**, defined per category by the Owner, e.g.
  Side/Coffee/Dining tables: shape, tabletop material, base finish,
  width/depth/diameter, height; Sofas: seats, fabric, dimensions; Beds:
  size (Queen/King).

- **Variants** by colour or finish. Every variant of every piece has its
  own SKU.

- Purchase cost and selling price per SKU. Purchase cost is visible only
  with the cost permission.

- Low-stock alert level per SKU.

- Products with history are made inactive, never deleted.

- Initial products, variants, sets and opening stock can be imported
  from an Excel/CSV template with error checking.

- **Fresh start:** no data migration except the products Excel. Customers,
  balances and past invoices from the old system are not brought over.

## 3.2 Sets

- A set lists its pieces with quantity, dimensions, whether each piece
  can be sold separately, and each piece's individual price.

- A product may have **several set sizes** with their own prices (e.g.
  Ria Dining: table + 4 chairs \$1,299.00; table + 6 chairs \$1,499.00).

- Stock is kept **per piece SKU, per location**. A set has no stock of
  its own; "sets available" is calculated from its pieces. Selling one
  piece separately therefore never makes the set count wrong.

- Set purchase cost = sum of its pieces' costs.

- **Removing a piece at the POS** (e.g. "I want the deal but without the
  sofa") is allowed when the Owner enables it for that set. The price
  rule is chosen per set by the Owner:

  - **Keep set discount (default):** price = individual prices of the
    pieces taken × (set price ÷ sum of all individual prices). Example:
    Modern Sofa Set \$3,599.99, individual total \$3,799.97; Loveseat +
    Chair = \$2,099.98 × 0.94737 = **\$1,989.46**.

  - **Individual prices:** price = sum of individual prices of the
    pieces taken (\$2,099.98 in the example).

- The profit floor (Section 9) applies to the resulting price; below it
  needs a PIN.

- **Price allocation:** when a set is sold, its price is split across
  its pieces in proportion to their individual prices and saved on the
  invoice (rounding difference goes to the most expensive piece).
  Example for the full set: Sofa \$1,610.52, Loveseat \$1,231.58, Chair
  \$757.89 (= \$3,599.99). This allocation is used for returns, profit
  and reports.

- **Invoice display:** a set is one invoice line (e.g. "Modern Sofa Set
  — Grey") with its included pieces listed underneath.

## 3.3 Inventory costing

- Weighted average cost per SKU, updated on each goods receipt
  **\[Pending: accountant\]**. The cost at the time of sale is saved on
  the invoice so profit reports never change later.

## 3.4 Stock locations and rules

- Two locations: **Showroom** and **Warehouse**. Stock is held per SKU
  per location.

- Every change creates an unchangeable stock movement (who, when, why,
  from/to location, document).

- Goods receipt adds stock to the chosen location (default Warehouse).

- **Transfer** moves stock Warehouse ↔ Showroom.

- Confirming an invoice reserves stock; delivery or pickup removes it
  from the chosen location.

- Cancelling releases the reservation.

- Selling more than available is blocked, except as a special order
  linked to a purchase order (permission).

- Adjustments need permission and a reason; damaged goods go to a
  non-sellable Damaged status; the Owner decides: back to sellable,
  clearance, return to supplier, or write off.

- Stock count per location; differences become adjustments after
  approval. While a count is open, the items in it are locked in that
  location: no sales from it, transfers or adjustments until it is
  approved or cancelled (owner, 2026-12-22).

- Pieces made in "Add set" are sold in their set (owner, 2026-12-22):
  each product has "Also sell on its own" (off for pieces made in Add
  set, on for every other product). While an active set uses a piece
  with it off, the sale screen shows the set's tile and not the piece's
  (its exact SKU, exact name or piece name still finds it, so it can be
  sold alone), and the Inventory list shows the piece only under its
  set (the set row opens with an arrow). Stock, cost, adjustments,
  counts and re-stock stay per piece.

# 4. Customers

- Name, phone, email, one or more Canadian addresses (postal code
  checked as A1A 1A1).

- Address suggestions when internet is available (Section 21); typing by
  hand always works.

- Types: Walk-in, Regular, Credit (optional credit limit); since 2026-12-16 (owner) the type and
  credit limit are not shown or chosen on screen (new customers are Regular). Orders with
  delivery, a balance or store credit need a named customer.

- Duplicate warning on same phone/email; Owner/Manager can merge.

- Profile shows estimates, quotations, invoices, payments, deliveries,
  returns, store credit and balance.

- Email-offers consent flag (transactional emails such as invoices do
  not need it).

- Personal information handled under Alberta PIPA. The only off-site
  copies are the encrypted backup and the report files in the Owner's own
  Google Drive.

# 5. Estimates, quotations, invoices and deliveries

## 5.1 Estimate *(one document since client change 2026-12-11)*

- The **Estimate** is the only document before an invoice (the old rough "estimate" and the
  "Quotation" are merged into it). It is a **fixed price** valid until a stated date (default today
  + 30 days, editable when saving). Numbered E-1, E-2, … from its own counter.

- Printed as "ESTIMATE — price guaranteed until \[date\]" with a customer signature line.

- Statuses: Draft → Sent → Accepted / Rejected / Expired → Converted. Does not reserve stock;
  availability is re-checked when it is converted **directly into an invoice**.

- The sale screen has one "Estimate" button; it needs a named customer, like a sale.

## 5.2 Quotation *(replaced by the Estimate on 2026-12-11)*

- No new quotations. Old quotations (Q-…) and old rough estimates stay readable under Sales &
  Invoices → "Older documents"; nothing is deleted.

> **Legal wording:** The exact wording on estimates and quotations
> should be confirmed by the client's lawyer \[Pending\].

## 5.3 Invoice (sale)

- Confirming a sale creates the invoice and reserves stock **\[Pending:
  accountant to confirm GST is reported at invoice date\]**.

- **Invoice numbers are one sequence: 1, 2, 3 … (e.g. 184, 185, 186).**
  No prefix, no separate order number. A number is never reused or
  skipped; cancelled invoices keep their number and are reversed by a
  credit note. Next number is shown in Settings. Numbers are issued only
  by the server, so two workstations can never get the same number.

- Issued invoices cannot be edited; changes use a credit note and, if
  needed, a new invoice.

- Advance payments, multiple installments, remaining balance, delivery
  or pickup per line, special instructions.

- **Every sale has a named customer** *(client 2026-12-11)*: no walk-in. Quick add needs only a name
  and phone (with the duplicate-phone warning). The server refuses a sale or estimate without a
  customer. Old walk-in records stay in the data, hidden from search.

- Print on US Letter; PDF; email when internet is available.

- Invoice content: business name, logo, address, phone, email, **GST
  registration number**, invoice number and date, customer, item lines
  (sets as one line with pieces below), discounts, delivery charge,
  **Subtotal → GST 5% → Total**, payments, balance due, cash rounding if
  any, return policy text.

- Each invoice stores a snapshot of prices, discounts, set allocations,
  tax and unit costs.

## 5.4 Order changes and cancellation

- Changes after confirmation need permission and produce a credit note
  and/or new invoice. Cancellation needs PIN and reason; the advance goes
  back the way it was paid (card to card, e-Transfer to e-Transfer, cash to
  cash), the rest as store credit; on a Finance sale all of it becomes store credit. The Owner (PIN) may choose
  all to store credit. The split is shown before confirming *(owner
  2026-12-14; calculations §21)*.
- **Cancel some pieces** *(client 2026-12-28; calculations §22; **since 2026-12-31 not offered on
  the invoice page** — Edit invoice takes pieces off; the API, records and credit notes stay)*: pieces not
  delivered or picked up yet can be cancelled (quantity per line; per piece for a set), with a
  reason and a Manager/Owner PIN. A credit note credits just those pieces; the rest of the order
  stays, with the same invoice number. The credit first lowers the balance; only money paid above
  the new total goes back (store credit → store credit, then e-Transfer, card, cash last), or all to
  store credit (Owner). The delivery charge stays unless no piece is left to deliver and the Owner
  credits it. Finance sale: Owner only, store credit only. Reserved stock goes back to Available.
- **Edit order** *(client 2026-12-29; calculations §23)*: on the invoice page, "Edit order" opens
  the sale screen with the order's pieces not delivered yet: fewer, more, a new discount, or new
  items. Saving (reason + PIN of someone with the `EDIT_ORDER` permission, default Owner + Manager)
  makes a credit note per invoice pieces come off and one new invoice with only what is new or
  changed; the credit lowers the old balance first, then pays the new invoice, the rest goes back
  as in §22. Delivered and out-for-delivery pieces are locked; sets may only lose pieces; services
  and the delivery charge stay. Finance sales (and invoices paid with their value): Owner only,
  store credit only. The original invoice and its edit invoices are one order: each shows an
  "Order history" box; the sales list shows "edited ×N".
- **Edit invoice** *(client 2026-12-31)*: "Edit order" is called **Edit invoice** everywhere staff see
  it (button, screen title "Edit invoice #192", dialogs, activity "Invoice edited"); on the invoice
  page it sits next to **Cancel order** in one action group. Nothing about revisions, GST, stock or
  reports changes.
- **Edit order revises the same invoice** *(client decision 2026-12-30; calculations §25; replaces
  the credit note + new invoice above for new edits)*: the invoice keeps its number; its lines and
  totals are revised in place (GST once on the whole invoice) and it shows "Revised December 30,
  2026 (revision 2)". Every revision keeps the version it replaced (`InvoiceRevision`), so earlier
  versions open and print as "SUPERSEDED — replaced by revision 2 on …". More to pay → balance due;
  less than paid → money back as §22 off the newest payments (Owner may choose store credit;
  Finance → store credit only). Stock reservations and the scheduled delivery follow the current
  version; one activity row per revision; same permission and PIN. Reports: the invoice counts as
  first issued on its day, each revision adds the difference (sales, GST, cost) on its day. The
  delivery charge cannot change. Orders already edited the old way stay as they are.

## 5.5 Deliveries

- Per line: delivery or customer pickup. *(Client 2026-12-08: the sale screen and
  quotation convert offer **one** choice per sale — Delivery or Pickup — that applies to every line,
  so a sale has one delivery and one delivery charge. The data still stores it per line.)* A delivery
  company (email, address, notes) can be chosen when the delivery is scheduled. Delivery: date, time window,
  address, items, **delivered by** (from the delivery people list),
  **driver pay**, status (Scheduled, Out for delivery, Delivered,
  Failed/Rescheduled).

- Delivery note (Letter) with items, balance to collect, and signature
  lines; no prices.

- Marking delivered records who received it, any balance collected,
  reduces stock from the chosen location, and **creates a Delivery
  payment expense** for the driver pay (linked to the invoice).

- Delivery charges to the customer are taxable.

- Daily schedule view and "assign drivers".

## 5.6 Delivery people list

- Kept in Settings: name, phone, In-house or Company, usual pay per
  delivery (editable on each delivery), active/inactive. Delivery people
  do not sign in.

# 6. Payments

## 6.1 Payment methods

| **Method**         | **Notes**                                                                                                             |
|--------------------|-----------------------------------------------------------------------------------------------------------------------|
| Card               | Debit or credit, taken on the card machine. POS records amount and optional reference. Card numbers are never stored. |
| Interac e-Transfer | Main method. May be marked Pending until the Owner/Manager confirms it arrived.                                       |
| Cash               | Rarely used. Rounded to the nearest \$0.05 (see 6.2).                                                                 |
| Store credit       | From returns or overpayments.                                                                                         |
| Finance            | *(2026-12-11)* A finance company pays for the customer: company (Settings → Finance companies), amount, optional reference. Never cash-rounded, never more than the balance. The invoice counts as paid; the shop collects from the company (Sales & Invoices → Finance to collect → Mark received, with date). |

Bank transfer is not offered (removed at client request).

## 6.2 Payment rules

- Advance, installments, payment on delivery, partial payments; every
  payment is linked to a customer and allocated to invoices; overpayment
  becomes store credit.

- **Cash rounding:** cash payments only, rounded to the nearest \$0.05
  after GST (1–2¢ and 6–7¢ round down; 3–4¢ and 8–9¢ round up). GST is
  calculated on the unrounded amount. Rounding is recorded separately.

- **Split payment** *(2026-12-11, calculations §19)*: several methods in one confirm (e.g. \$100 cash
  + \$110 card), saved in one transaction; each keeps its own receipt number and the printed receipt
  lists every method. At most one Cash row; cash counts last and is rounded only when it pays
  everything left.

- **Finance sales**: no returns or refunds. Only the Owner (PIN) may allow one, and the money goes to
  store credit only (an exchange moves the value to the new invoice). Cancelling an order is
  the same: Owner (PIN) only, and everything paid, also by card or cash, becomes store credit. Each allowed case writes an Activity log row.

- Card refunds are made on the card machine; the POS records them.

- Payment receipt on Letter or optional 80 mm receipt printer.

- There are **no cash drawer sessions** (removed at client request).
  Cash received is shown in the daily payments report.

# 7. Purchasing and suppliers

- Purchase orders per supplier (statuses Draft, Sent, Partially
  received, Received, Closed, Cancelled); special-order lines link to
  the customer invoice.

- **Goods receipt** adds stock to Showroom or Warehouse; damaged items
  go to Damaged; average cost updated.

- Supplier bills with GST paid (for input tax credit reporting),
  supplier payments (e-Transfer, card, cash), supplier balances and
  ledger.

- Supplier returns for damaged/wrong items with supplier credit.

- Optional freight / landed cost **\[Pending\]**.

# 8. Expenses and net profit

- Expense: date, category, amount (incl. GST), GST included, paid with
  (card, e-Transfer, cash), note, optional receipt photo, optional link
  to an invoice/delivery, added by.

- Default categories (Owner can edit): **Store purchase** (things bought
  for the shop), **Delivery payment**, Fuel, Repairs & maintenance,
  Other. Rent and salaries may be added as categories if the Owner wants
  them in net profit.

- Delivery payments are created automatically when a delivery is marked
  done (Section 5.5).

- The Owner sees all expenses and the **Expenses & net profit** report:
  Sales before GST − purchase cost of items sold = Gross profit; Gross
  profit − expenses = **Net profit**. GST is never counted as profit.

# 9. Discounts, pricing and profit controls

- Discount per line or per bill, % or \$; limit per person.

- Minimum profit (default 15%, Owner setting) is checked against
  purchase cost; below it: block or PIN approval (Owner setting).

- Owner sale screen can show cost, profit and "lowest allowed price" per
  line, with a Hide button for when the customer is looking.

- Price changes affect new documents only.

- All discounts and approvals are logged.

# 10. Returns, refunds and exchanges

## 10.1 Confirmed policy

- Return/exchange within **14 days** of delivery or pickup *(owner, 2026-12-02; before: 2 days)*;
  the number of days is a setting (Settings → Business).

- No damaged-furniture return option.

- Refund to original payment method; store credit also available.

- Return/exchange permissions controlled by the Owner.

## 10.2 System behaviour

- Window: 14 days (setting) from the day each piece was delivered or picked up. Outside the window needs Owner
  override with reason.

- Every return creates a **credit note** linked to the invoice and
  reverses GST on the returned amount.

- **Returning a piece from a set:** refund = that piece's allocated
  share of the set price saved on the invoice (Section 3.2) + its GST.
  Example: Chair from a full Modern Sofa Set → \$757.89 + GST \$37.89 =
  \$795.78.

- Exchange: returned value credited, new item invoiced, difference
  (incl. GST) collected or refunded/store credit.

- Returned item condition decides: back to stock (chosen location) or
  Damaged.

- Delivery charge refundable or not per policy **\[Pending\]**; store
  credit rules **\[Pending\]**.

> **Legal review:** Statutory rights for defective goods may apply in
> Alberta regardless of store policy. The "no damaged returns" policy
> and the return window should be reviewed by the client's lawyer; the
> system keeps an Owner-only exception path.

# 11. Tax

- GST 5% on taxable products and delivery charges (Alberta has no PST).

- GST registration number in Settings, printed on invoices, quotations,
  estimates, receipts and credit notes.

- **Calculation:** GST = 5% of the taxable subtotal **after discounts
  and including delivery**, calculated once per invoice and rounded to
  the cent. It is shown at the end: Subtotal → GST → Total. The same
  rule is used for credit notes on the returned amount.

- Effective-dated tax rates; old invoices keep their rate.

- The tax model supports more components (GST/HST/PST) for
  out-of-province deliveries or exempt customers later **\[Pending:
  accountant\]**.

- GST report per period: collected, reversed on credit notes, paid on
  purchases and expenses, net to remit.

# 12. Dashboards and reports

- **Owner dashboard:** today's sales and gross profit, net profit this
  month, customer balances, team today, alerts (backup, approvals,
  damaged stock).

- **Cashier/Manager dashboard:** quick actions, today's sales, recent
  invoices, low stock, tasks.

- **Weekly report:** sales by day (chart), by employee, by payment
  method, daily table.

- **Monthly report:** sales by week and category, top products, by
  employee, payments received, profit and expenses summary; printable
  Letter version.

- **Expenses & net profit** (Owner), **GST report**, **Customer
  balances**, **Stock value & low stock** (per location).

- All reports filter by date and export to PDF and Excel/CSV.

- **From home:** the main PC uploads the daily, weekly and monthly
  reports (PDF + Excel) to the Owner's Google Drive every hour while
  online and once at closing. Each file shows the time it was made.
  There is no live remote dashboard.

# 13. Hardware, network and printing

- 1, 2 or 3 of the client's existing **Windows 11 PCs (Home or Pro)**, as
  the client chooses. No dedicated server, UPS or external drive is
  required.

- One of them is the **main PC**: the front-counter PC that staff switch
  on first (not necessarily the Owner's). PostgreSQL 16 and the app are
  installed on it as background Windows services that start at boot.
  With one PC, everything runs on it.

- The other PCs (including the Owner's) only use Chrome/Edge — nothing is
  installed on them — and can sell and see whatever their permissions
  allow.

- The client's Windows user accounts and settings are not changed: no new
  Windows users, no password or power-setting changes. While the app runs
  during business hours it keeps the main PC from sleeping through the
  Windows API only. Installing on the main PC needs **one Windows
  administrator prompt**; this is approved.

- Internet is only needed for the Google Drive uploads (reports and
  backup), email and address suggestions.

- **Shop network:** plain HTTP on the shop's LAN (no certificate on the
  PCs, no domain). Staff PCs must be on the shop's own network; customers
  use a separate guest Wi-Fi only, so they can never reach the POS.

- US Letter laser printer shared by all the PCs.

- Optional 80 mm receipt printer. If a cash drawer is wanted, it must
  connect to the receipt printer (an office printer cannot open a
  drawer) **\[Pending\]**.

- External card machine (not integrated). Barcode scanner not required.

# 14. Backup and data protection

- Nightly automatic full backup to a folder on the main PC (a USB drive
  is optional).

- **Encrypted copy in the Owner's own Google Drive** every night when
  internet is available (queued and uploaded later when offline), so data
  survives theft, fire or drive failure. Backups include the database
  **and** the data folder (product photos, logos).

- Retention: 30 daily backups + monthly archives for at least **7
  years** (CRA generally requires six years) **\[Pending:
  accountant\]**.

- Backup status and failure alerts on the Owner dashboard (and email). If
  PostgreSQL stops or a nightly backup is missed, the Owner dashboard
  shows an alert.

- The database password and data folder are not readable by a normal
  Windows user.

- Restore tested at least every 3 months; target recovery within 4
  business hours on replacement hardware.

# 15. Non-functional requirements

| **Area**        | **Requirement**                                                                                                                    |
|-----------------|------------------------------------------------------------------------------------------------------------------------------------|
| Performance     | Search under 1 s; saving an invoice under 2 s on the shop network, with 10,000 SKUs and 50,000 customers.                          |
| Concurrency     | At least 5 users at once (up to 3 shop PCs + phones/tablets on the shop network).                                                    |
| Availability    | Selling, printing and stock work with no internet. Only Google Drive uploads, email and address suggestions need internet.         |
| Data integrity  | Money in fixed-point decimals; all financial writes in single database transactions; invoice numbers issued by the server.         |
| Usability       | Black & gold theme, large buttons (≥44 px), clear English, keyboard-friendly POS; text contrast meets WCAG AA.                     |
| Time            | Stored in UTC, shown in Mountain Time.                                                                                             |
| Compatibility   | Shop PCs: Windows 11 (Home or Pro) with current Chrome/Edge. Report files: any device that opens Google Drive, PDF and Excel.             |
| Privacy         | Alberta PIPA; off-site data only in the Owner's own Google Drive (backup encrypted); the app may only see files it created there.  |
| Retention       | Financial records at least 7 years.                                                                                                |
| Maintainability | Automated tests for all money rules (GST, discounts, set pricing and allocation, rounding, balances).                              |

PART 2 — SYSTEM DESIGN

# 16. Architecture

| **Component**                | **Purpose**                                                                                                                                              |
|------------------------------|----------------------------------------------------------------------------------------------------------------------------------------------------------|
| Main PC (in the shop)        | One of the shop's Windows 11 PCs, chosen by the client. Runs the API, background jobs and PostgreSQL as Windows services that start at boot. It is the only place data is created or changed (system of record). |
| Other PCs (0–2)              | Open the POS web app from the main PC in Chrome/Edge over the shop network (plain HTTP on the LAN). Nothing installed; no data stored.                  |
| Printers                     | Letter printer for all documents; optional 80 mm receipt printer.                                                                                        |
| Owner's Google Drive (when internet is up) | Receives the report files (PDF + Excel) every hour and at closing, and the encrypted nightly backup. Upload only; nothing is ever read back or changed from outside the shop. |

## 16.1 What happens when…

| **Situation**        | **Effect**                                                                                                                                                |
|----------------------|-----------------------------------------------------------------------------------------------------------------------------------------------------------|
| Internet goes down   | Nothing changes in the shop. Report and backup uploads wait in a queue and are uploaded automatically when internet is back.                              |
| Another PC breaks    | Use another PC; no data is stored on it.                                                                                                                  |
| The main PC is off   | The other PCs show "Cannot reach the shop server" until it is switched on; staff switch the main PC on first.                                            |
| The main PC breaks   | Selling stops until the app is restored from the nightly backup (main-PC folder or the encrypted copy in Google Drive) onto another PC (target 4 business hours).      |

> **Design choice:** Per-workstation offline selling (from Draft 1.1) is
> removed. It was the most complex and risky part. One main PC with
> nightly local and Google Drive backups is simpler and safer for a single shop.

# 17. Technology stack

| **Layer**       | **Technology**                                                              | **Notes**                                                                         |
|-----------------|-----------------------------------------------------------------------------|-----------------------------------------------------------------------------------|
| Language        | TypeScript everywhere                                                       | One language for server and screens; shared money rules.                          |
| API / server    | Node.js (LTS) + NestJS                                                      | Business rules and permissions.                                                   |
| Database        | PostgreSQL 16+                                                              | On the main PC (Windows service).                                                 |
| Database access | Prisma (or Drizzle) with versioned migrations                               | Decimal money types.                                                              |
| Background jobs | pg-boss (jobs stored in PostgreSQL) | Backups, Google Drive uploads, emails, reports — no extra Redis server. |
| Screens         | React + TypeScript (Vite), served by the server                             | Black & gold design from the screen designs canvas.                               |
| Shared rules    | One TypeScript package for GST, discounts, set pricing/allocation, rounding | Used by screens for display; the server always recalculates.                      |
| Documents       | HTML templates → PDF (headless Chromium)                                    | Invoices, estimates, quotations, credit notes, delivery notes, receipts, reports. |
| Main PC OS      | Windows 11 (Home or Pro) on an existing shop PC; PostgreSQL and the app as Windows services (no Docker in production) | Starts automatically; no extra hardware. |
| Off-site        | The Owner's own Google Drive (free; OAuth, Drive "file" scope only)        | Report files and encrypted backup. No paid cloud.                                 |
| Auth            | Argon2 password hashing, hashed PINs, secure sessions                       |                                                                                   |

# 18. Google Drive connection (reports and backup)

- No cost to the client: no domain, no paid cloud, no live remote
  dashboard.

- The Owner connects **their own Google account** once in Settings. The app
  asks only for the Drive **"file"** scope, so it can see only the files it
  created itself.

- The main PC uploads the daily, weekly and monthly reports (PDF + Excel)
  **every hour while online and once at closing**, plus the **nightly
  encrypted backup**.

- Uploads go through a queue: offline, they wait and are uploaded later;
  a failed upload retries; a sale is never blocked.

- The main PC connects **out** to Google over HTTPS; no ports are opened on
  the shop router.

- The backup is encrypted on the main PC before upload.

- The Google setup must keep working without the Owner reconnecting
  every week (Google limits apply to apps left in "testing" status);
  checked and agreed with the Owner in Phase 10 before it is built.

# 19. Database design

| **Module**       | **Main tables**                                                                                                                                      |
|------------------|------------------------------------------------------------------------------------------------------------------------------------------------------|
| Users & security | Users, Roles, Permissions, Sessions, ApprovalPins, ActivityLog, LoginEvents                                                                                    |
| Products         | Categories, CategoryAttributes, Products, Variants, Pieces (SKUs), SetItems, SetItemSkus, ProductImages, Suppliers link                        |
| Inventory        | Locations (Showroom, Warehouse), StockMovements, StockLevels (per SKU per location), Reservations, Transfers, Adjustments, DamagedStock, StockCounts |
| Customers        | Customers, CustomerAddresses, CustomerLedger                                                                                                         |
| Sales documents  | Estimates, Quotations (+ items), Invoices, InvoiceLines, InvoiceLineComponents (set piece allocations), CreditNotes (+ lines), DocumentCounters      |
| Payments         | Payments, PaymentAllocations, Refunds, StoreCredits, StoreCreditTransactions                                                                         |
| Deliveries       | DeliveryPeople, Deliveries, DeliveryItems, DeliveryStatusHistory                                                                                     |
| Purchasing       | PurchaseOrders (+ items), GoodsReceipts (+ items), SupplierBills (+ items), SupplierPayments, SupplierReturns                                        |
| Expenses         | ExpenseCategories, Expenses (optional link to invoice/delivery)                                                                                      |
| Settings         | TaxRates (effective-dated), DiscountRules, ProfitRules, BusinessSettings                                                                             |
| Uploads & backup | Outbox, UploadLog, BackupJobs, BackupHistory |

## 19.1 Conventions

- UUID primary keys; human document numbers stored separately.

- Money NUMERIC(12,2); rates NUMERIC(6,4); quantities integers.

- UTC timestamps; created_by / updated_by on every table.

- Financial documents and stock movements are append-only; master data
  uses active/inactive.

- Invoice numbers come from a DocumentCounters row locked inside the
  same database transaction that creates the invoice, so numbers are
  gap-free and never duplicated.

# 20. Important business rules

1.  Stock never goes negative; selling beyond available needs a special
    order.

2.  Every colour/finish of every piece has its own SKU; stock is per SKU
    per location.

3.  Sets have no stock of their own; set availability is calculated from
    pieces.

4.  Set price is allocated to pieces at sale and saved; returns of a
    piece refund its allocated share plus GST.

5.  Invoice numbers are one sequence (…184, 185, 186), issued by the
    server, never reused or skipped.

6.  Issued invoices are never edited; corrections use credit notes.

7.  GST is calculated once on the subtotal after discounts, including
    delivery, and shown at the end.

8.  Cash payments are rounded to \$0.05; other methods are not.

9.  Payment methods are Card, Interac e-Transfer, Cash and Store credit
    only.

10. Confirming an invoice reserves stock; delivery/pickup removes it
    from the chosen location.

11. Every delivery records who delivered it; driver pay becomes a
    Delivery payment expense.

12. Net profit = sales before GST − purchase cost of items sold −
    expenses.

13. Purchase cost and profit are shown only to users with that
    permission.

14. Permissions are enforced on the server.

15. Financial records are corrected by reversal, never deleted;
    important actions log user, workstation and time.

16. Nothing is changed from outside the shop; Google Drive only receives
    report files and the encrypted backup.

# 21. Address lookup and email

- Both are **optional** and work only when internet is available.
  Without internet, addresses are typed by hand and invoices are
  printed.

- Address suggestions use an OpenStreetMap-based provider (hosted
  Photon-type service recommended); attribution shown. Public Nominatim
  is not used for autocomplete.

- Emails (invoices, quotations, receipts) are queued and sent when
  internet is back.

# 22. Security and reliability

- Argon2 passwords, hashed PINs, auto-lock, account lockout, server-side
  permissions, unchangeable activity log.

- Plain HTTP on the shop LAN (no certificate, no domain); session cookies
  are not marked Secure in that case. Staff PCs on the shop network only;
  customers on a separate guest Wi-Fi. Outbound-only connection to Google
  Drive.

- No card data stored.

- Disk and backup monitoring; Owner dashboard alert if PostgreSQL stops
  or a nightly backup is missed. Database password and data folder not
  readable by normal Windows users.

- Encrypted backups (main-PC folder and Google Drive), database and data
  folder; restore tested quarterly.

# 23. Development phases

| **Phase** | **Deliverable**                                                                                                    |
|-----------|--------------------------------------------------------------------------------------------------------------------|
| 0         | Set up repo, CI, database (no client sign-off before delivery)                                                     |
| 1         | Users, roles, permissions, activity log, settings, document counters                                               |
| 2         | Products, categories, variants, sets, Showroom/Warehouse stock, import                                             |
| 3         | Customers; POS: invoices (single items and sets), payments, GST, cash rounding, printing — first go-live candidate |
| 4         | Estimates, quotations, deliveries, delivery people, delivery payments                                              |
| 5         | Returns, exchanges, credit notes, store credit, cancellations                                                      |
| 6         | Purchasing, goods receipt, suppliers, supplier payments and returns                                                |
| 7         | Expenses, reports (weekly, monthly, GST, net profit, stock, balances)                                              |
| 8         | Report and backup uploads to the Owner's Google Drive                                                              |
| 9         | Hardening, performance and restore tests, products Excel import, UAT, training, go-live support                    |

# 24. Testing and acceptance criteria

| **\#** | **Criterion**                                                                                                                         |
|--------|---------------------------------------------------------------------------------------------------------------------------------------|
| 1      | All three workstations can sell at the same time; invoice numbers come out 184, 185, 186 with no gaps or duplicates.                  |
| 2      | GST = 5% of subtotal after discount including delivery, shown at the end (e.g. Subtotal \$1,692.10 → GST \$84.61 → Total \$1,776.71). |
| 3      | Cash rounding: .01→.00, .03→.05, .06→.05, .08→.10; Card and e-Transfer never rounded.                                                 |
| 4      | Full Modern Sofa Set sells for \$3,599.99 with allocation Sofa \$1,610.52 / Loveseat \$1,231.58 / Chair \$757.89.                     |
| 5      | Set without the sofa = \$1,989.46 (keep-discount rule) or \$2,099.98 (individual rule); below profit floor asks for PIN.              |
| 6      | Returning the Chair from that set refunds \$757.89 + \$37.89 GST.                                                                     |
| 7      | Set availability is correct after selling a piece separately.                                                                         |
| 8      | Stock moves correctly between Showroom and Warehouse; reports show both.                                                              |
| 9      | Marking a delivery done records the driver and creates the Delivery payment expense.                                                  |
| 10     | Net profit report = sales − cost of items sold − expenses, matching sample data.                                                      |
| 11     | The **Estimate** prints as a fixed price until its valid-until date, with a customer signature line. |
| 12     | Issued invoices cannot be edited; credit notes reverse GST.                                                                           |
| 13     | Cashiers cannot see purchase cost or profit, even through the API.                                                                    |
| 14     | Shop works fully with internet unplugged; queued report and backup uploads reach Google Drive after reconnection, without duplicates.  |
| 15     | Backup restores onto a clean Windows 11 PC within 4 business hours.                                                                         |
| 16     | Search and invoice save meet Section 15 times with 10,000 SKUs.                                                                       |

PART 3 — POINTS REQUIRING FINAL CONFIRMATION

## Decided by the Owner (Drafts 1.2–1.4)

| **Topic**                     | **Decision**                                                                                                                                                                                                                 |
|-------------------------------|------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------|
| How the system runs           | Shop network only for daily work (plain HTTP on the LAN); Owner's Google Drive for report files and backup. 
| Technology                    | TypeScript (Node.js/NestJS, React, PostgreSQL).                                                                                                                                                                              |
| Return of a piece from a set  | Refund the piece's allocated share of the set price + GST.                                                                                                                                                                   |
| Set on the invoice            | One line, pieces listed underneath.                                                                                                                                                                                          |
| Backup                        | Folder on the main PC + encrypted copy in the Owner's Google Drive; USB drive optional.       
| Server                        | No dedicated server or UPS: the app runs on the client's existing Windows 11 PCs; the front-counter main PC runs the app and database.                                                                                       |
| Client's Windows              | Accounts and settings unchanged (no new Windows users, no password or power-setting changes). One administrator prompt at install on the main PC is approved.                                                               |
| Data migration                | Fresh start: no migration except the products Excel import.                                                                                                                                                                  |
| Delivery charge on returns    | Not refunded by default; staff can choose "refund delivery too" on the return.                                                                                                                                              |
| Delivery people               | List in Settings; not system users.                                                                                                                                                                                          |
| Address suggestions and email | Optional; only when internet is available.                                                                                                                                                                                   |
| Client feedback               | No cash sessions; no bank transfer; single Card option; sequential invoice numbers; Showroom + Warehouse; sets; estimates; expenses incl. store purchases and delivery payments; Owner net profit; GST at end; black & gold. |

## Still open

| **\#** | **Item**                       | **Decision required**                   | **Recommended default**       | **Who / before**     |
|--------|--------------------------------|-----------------------------------------|-------------------------------|----------------------|
| 1      | Return window start            | From delivery date for delivered items? | Yes                           | Owner · Phase 5      |
| 2      | Damaged returns & return window | Legal review                            | Keep policy + Owner exception | Lawyer · Phase 5     |
| 3      | Estimate / quotation wording   | Legal wording on printouts              | As in screen designs          | Lawyer · Phase 4     |
| 4      | Store credit                   | When allowed; expiry?                   | Customer's choice; no expiry  | Owner · Phase 5      |
| 5      | Deposit on cancellation        | Decided 2026-12-14: back the way it was paid (§5.4) | Owner may choose store credit | Owner · Phase 4      |
| 6      | Invoice timing & GST           | GST reported at invoice date            | Yes                           | Accountant · Phase 3 |
| 7      | Out-of-province / exempt sales | Tax treatment                           | Handle manually for now       | Accountant · Phase 3 |
| 8      | Costing method                 | Weighted average?                       | Yes                           | Accountant · Phase 2 |
| 9      | Record retention               | 7 years?                                | Yes                           | Accountant · Phase 8 |
| 10     | Set price rule default         | Keep set discount vs individual prices  | Keep set discount             | Owner · Phase 2      |
| 11     | Delivery charge on returns     | **Decided** (see above)                 | Not refunded by default       | —                    |
| 12     | Receipt printer / cash drawer  | Needed?                                 | Letter only; no drawer        | Owner · Phase 3      |
| 13     | Cloud provider                 | **Decided**: Owner's own Google Drive   | Free; Drive "file" scope      | —                    |
| 14     | Data migration                 | **Decided** (see above)                 | Products Excel only           | —                    |
| 15     | Rent & salaries in net profit  | Add as expense categories?              | Optional                      | Owner · Phase 7      |

# Acceptance

This document is Draft 1.5. No sign-off or documents are sent to the
client before delivery; the client accepts the system on delivery day.

APPENDIX A — CHANGES FROM DRAFT 1.1

| **\#** | **Area**        | **Change**                                                                                                  | **Reason**                                              |
|--------|-----------------|-------------------------------------------------------------------------------------------------------------|---------------------------------------------------------|
| 1      | Architecture    | Removed per-workstation offline mode, SQLite and two-way sync; server in shop is the only system of record. | Owner chose a local-network product; simpler and safer. |
| 2      | Cloud           | No paid cloud or live dashboard; report files and encrypted backup go to the Owner's own Google Drive (1.5). | No cost to the client; Owner reads reports from home.   |
| 3      | Technology      | Python/Django → TypeScript (NestJS, React, PostgreSQL, pg-boss).                                            | Team skills.                                            |
| 4      | Cash sessions   | Removed (old Section 8).                                                                                    | Client request; cash rarely used.                       |
| 5      | Payment methods | Bank transfer removed; Debit/Credit merged into Card.                                                       | Client request.                                         |
| 6      | Invoice numbers | Single sequence 1, 2, 3…; no prefix, no separate order number, no offline series.                           | Client request; local server issues numbers.            |
| 7      | Locations       | Showroom + Warehouse with transfers.                                                                        | Client's product screens.                               |
| 8      | Sets            | New: pieces, set sizes, piece removal pricing, allocation, set availability.                                | Client request.                                         |
| 9      | Set returns     | Refund = piece's allocated share + GST.                                                                     | Owner decision.                                         |
| 10     | Product fields  | Supplier, sell-as, category-specific details, purchase & selling price.                                     | Client request.                                         |
| 11     | Estimates       | New document type separate from quotations.                                                                 | Client request; different meaning in Canada.            |
| 12     | Expenses        | New section with store purchases and delivery payments; Owner net profit report.                            | Client request.                                         |
| 13     | Deliveries      | Delivered by, driver pay, delivery people list.                                                             | Client request.                                         |
| 14     | GST             | Calculated once on subtotal after discount incl. delivery, shown at end.                                    | Client request; matches screens.                        |
| 15     | Backup          | Folder on the main PC + encrypted copy in Google Drive (USB drive optional).                                |
| 16     | Server          | No dedicated server/UPS; existing Windows 11 PCs, one main PC runs app + database.                          | Client decision (Nov 2026).                             |
| 17     | Address & email | Optional, internet-only.                                                                                    | Owner decision.                                         |
| 18     | Theme           | Black & gold.                                                                                               | Client request.                                         |
| 19     | Phases          | Reordered; POS go-live candidate at Phase 3; Google Drive at Phase 8.                                            | Follows the new scope.                                  |
| 20     | Acceptance      | New tests for sets, numbering, GST at end, deliveries, net profit.                                          | New rules.                                              |
