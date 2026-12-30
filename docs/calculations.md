# Calculations — exact rules and test vectors

All money uses `decimal.js`. `round2(x)` = round **half-up** to 2 decimals. `round4(x)` = half-up to 4 decimals.
Every numbered vector below must exist as a unit test in `packages/core` with these exact numbers.

---

## 1. Line amounts

```
lineGross      = round2(quantity × unitPrice)
discountAmount = PERCENT: round2(lineGross × pct / 100)     AMOUNT: the amount (≤ lineGross)
lineTotal      = lineGross − discountAmount                 (before GST)
```

| # | Input | Expected |
|---|---|---|
| 1.1 | qty 1 × 349.00, 10% | discount 34.90, lineTotal 314.10 |
| 1.2 | qty 2 × 149.00, no discount | lineTotal 298.00 |
| 1.3 | qty 1 × 1,299.00, $50.00 | lineTotal 1,249.00 |
| 1.4 | discount $400 on a $349.00 line | **error** (discount > line) |

## 2. Bill (order-level) discount

A bill discount is spread over product lines (not delivery) in proportion to their lineTotal, each share
`round2`, the rounding difference added to the **largest** line. Stored per line in `discountAmount`.

| # | Input | Expected |
|---|---|---|
| 2.1 | lines 1,299.00 and 349.00, bill discount $100.00 | 78.82 and 21.18 |

*Added in Phase 01:* a share never goes below 0.00 or above its own line. In the rare case where the
rounding difference would push the largest line past that (e.g. a 2¢ bill discount over four equal
lines), the rest moves cent by cent to the next largest line. Every share is still `round2` and they add
up exactly to the bill discount. The same applies to §6 (rest to the next most expensive piece).

## 3. Invoice totals and GST

```
itemsTotal     = Σ lineGross of product lines
discountTotal  = Σ discountAmount
subtotal       = itemsTotal − discountTotal + deliveryCharge
taxTotal       = round2(taxable subtotal × ratePct / 100)      -- once per invoice; services without GST excluded (§20)
total          = subtotal + taxTotal
```

| # | Input | Expected |
|---|---|---|
| 3.1 | Milano Sofa 1,299.00; Oslo 349.00 at 10%; delivery 79.00; GST 5% | items 1,648.00; discount 34.90; subtotal 1,692.10; GST 84.61; total 1,776.71 |
| 3.2 | subtotal 343.99, GST 5% | GST 17.20, total 361.19 |
| 3.3 | subtotal 2,762.00 (estimate) | GST 138.10, total 2,900.10 |
| 3.4 | rate changes to 6% from 2027-01-01; invoice dated 2026-12-31 | uses 5% |
| 3.5 *(added 2026-12-05)* | 3 × "Test Bistro Set — Chair" sold alone at 129.00 (a set piece with "Can be sold alone") | items 387.00; GST 19.35; total 406.35 |

*Phase 01:* tax-exempt products are not supported yet (SRS open item #7): every product is taxable, and an
exempt product is refused with a clear error until the accountant decides how exempt sales are handled.

## 4. Cash rounding (Canada, no pennies)

Applies **only** when the payment method is CASH **and** the cash payment settles the whole remaining
balance. Round the balance to the nearest 0.05 (half-up on the 0.025 boundary is not possible with
cents, so: 1–2¢ down, 3–4¢ up, 6–7¢ down, 8–9¢ up). The invoice and GST never change; the difference is
stored in `Payment.cashRounding` (+ or −) and reported.

`cashDue = round(balance × 20) / 20` (half-up)

| # | Balance | Cash due | cashRounding |
|---|---|---|---|
| 4.1 | 10.01 | 10.00 | −0.01 |
| 4.2 | 10.02 | 10.00 | −0.02 |
| 4.3 | 10.03 | 10.05 | +0.02 |
| 4.4 | 10.04 | 10.05 | +0.01 |
| 4.5 | 10.06 | 10.05 | −0.01 |
| 4.6 | 10.07 | 10.05 | −0.02 |
| 4.7 | 10.08 | 10.10 | +0.02 |
| 4.8 | 10.09 | 10.10 | +0.01 |
| 4.9 | 361.19, tendered 380.00 | 361.20 | +0.01, change 18.80 |
| 4.10 | 361.19 by CARD | 361.19 | 0.00 |
| 4.11 | partial cash 100.00 on a 361.19 balance | 100.00 | 0.00 (no rounding on partial) |

## 5. Sets — price when pieces are removed

Let `S` = set price, `F` = Σ individual prices of all pieces in the set size (× quantities),
`T` = Σ individual prices of the pieces the customer **takes**.

```
all pieces taken            → price = S
rule KEEP_SET_DISCOUNT      → price = round2(T × S / F)
rule INDIVIDUAL_PRICES      → price = T
```

Modern Sofa Set (Grey): Sofa 1,699.99 · Loveseat 1,299.99 · Chair 799.99 → F = 3,799.97; S = 3,599.99.

| # | Pieces taken | Rule | Price |
|---|---|---|---|
| 5.1 | all three | any | 3,599.99 |
| 5.2 | Loveseat + Chair | KEEP_SET_DISCOUNT | 1,989.46 |
| 5.3 | Loveseat + Chair | INDIVIDUAL_PRICES | 2,099.98 |
| 5.4 | Chair only | KEEP_SET_DISCOUNT | 757.89 |
| 5.5 | none | — | **error** |

*Added 2026-12-05 — part of a piece's quantity.* A piece can be taken in fewer units than the set
has (3 of 4 chairs): `T` counts the units taken, the formulas above are unchanged and rounded
**once**. Test Bistro Set (Walnut): Chair 129.00 × 4 · Small Table 349.00 × 1 → F = 865.00;
S = 799.00.

| # | Pieces taken | Rule | Price |
|---|---|---|---|
| 5.6 | 3 of 4 Chairs, no table (T = 387.00) | KEEP_SET_DISCOUNT | round2(387.00 × 799.00 / 865.00) = round2(357.4717…) = **357.47** — the same as ¾ of the chairs' unrounded share 476.6289… (vector 6.4); the share is not rounded first |
| 5.7 | 3 of 4 Chairs, no table | INDIVIDUAL_PRICES | 3 × 129.00 = **387.00** |

## 6. Sets — allocation of the line price to pieces

Each piece's share = `round2(lineTotal × individualPrice_i × qty_i / T)`; the rounding difference goes to
the **most expensive** piece. Σ shares must equal lineTotal exactly. Saved in
`InvoiceLineComponent.allocatedAmount`. A line-level discount is applied **before** allocation.

| # | Line | Expected allocation |
|---|---|---|
| 6.1 | full set 3,599.99 | Sofa 1,610.52 · Loveseat 1,231.58 · Chair 757.89 |
| 6.2 | Loveseat + Chair 1,989.46 | Loveseat 1,231.57 · Chair 757.89 |
| 6.3 | single item 314.10 | the one component 314.10 |
| 6.4 *(added 2026-12-05)* | Test Bistro Set, full set 799.00 | Chair × 4 476.63 · Small Table 322.37 |
| 6.5 *(added 2026-12-05)* | 3 of 4 Chairs 357.47 (5.6) | Chair × 3 357.47 |

## 7. Returns, credit notes and GST

```
refund amount = min( round2(allocatedAmount × qtyReturned / componentQty),
                     allocatedAmount − already refunded for that piece )
refund GST    = min( round2(credit-note amount × invoice.taxRatePct / 100),   -- once per credit note
                     invoice GST not yet credited )
invoice GST not yet credited = invoice taxTotal − GST already credited
                               − round2(delivery × rate)   while the delivery charge stays unrefunded
```
So no credit note's GST is ever below 0.00, and the GST credited on an invoice can never exceed the
invoice's GST; a full return ends exactly equal. *(Changed after Phase 02, owner decision.)* While the
delivery charge is not refunded, its own GST is kept back from every note, so the last note can never be
pushed below 0.

**Delivery charge:** not refunded by default (SRS open item #11). `refundDelivery` (default **false**)
adds the invoice's delivery charge to the credit note; later phases take the default from a setting and the
return screen can tick "refund delivery too".

**Last-return rule:** if this credit note returns every piece still open on the invoice, the credit-note
GST is the invoice's remaining GST (invoice taxTotal − GST already credited):
- delivery refunded (now or on an earlier note) → note GST = taxTotal − GST already credited; the invoice nets to 0.00;
- delivery **not** refunded → note GST = taxTotal − GST already credited − `round2(delivery × rate)`, so the
  GST that stays on the invoice is exactly the delivery's GST.

*Added in Phase 01 — confirmed by the owner:* when the **last units of a piece** come back, its refund amount is
whatever of its `allocatedAmount` has not been refunded yet (instead of the formula), so a piece sold as
3 units with allocatedAmount 100.00 refunds 33.33 + 33.33 + **33.34** = 100.00. Without this, partial
returns could leave 1¢ unrefunded. *(Fixed after Phase 02, vector 7.5:)* a partial return is also
capped at what is still unrefunded for that piece, because rounding each partial return up could
otherwise overshoot the piece and leave a **negative** refund for the last unit. A refund is never below 0.00.

**Free items and returns worth 0.00** *(added after Phase 02)*: when everything in a return is worth
0.00 — a free item, or a unit of a tiny-value piece whose share rounds to 0.00 — and its GST is 0.00 too:
- the **stock still comes back** (a RETURN stock movement to the chosen location, with the usual
  condition check) and the pieces count as returned on the invoice (`returnedQty`);
- **no credit note is created**, because a credit note's total must be more than 0.00 (the database
  refuses 0.00 credit notes). `creditNote()` reports this as `creditNoteNeeded = false`;
- nothing is refunded and no GST changes. The return is still written to the activity log.

If a zero-value piece is returned together with paid pieces, it simply appears on that credit note as a
0.00 line.

| # | Case | Expected |
|---|---|---|
| 7.1 | return Chair from full set (6.1) | amount 757.89, GST 37.89, total 795.78 |
| 7.2 | return Oslo Coffee Table from 3.1 | amount 314.10, GST 15.71, total 329.81 |
| 7.3a | full return of 3.1 in two notes (Oslo first, then the rest), delivery **NOT** refunded | second note: amount 1,299.00, GST 84.61 − 15.71 − 3.95 = **64.95**, total 1,363.95; delivery 79.00 + GST 3.95 = **82.95 stays on the invoice** |
| 7.3b | same, delivery refunded | second note: amount 1,378.00, GST 84.61 − 15.71 = **68.90**, total 1,446.90; invoice nets to **0.00** |
| 7.4 *(added after Phase 02)* | one piece sold as 4 units, allocatedAmount 0.40, no delivery; invoice GST round2(0.40 × 5%) = 0.02; returned one unit per note | note GST 0.01, 0.01, **0.00**, **0.00** (each alone would be 0.01, but only 0.02 was charged); total credited 0.02 |
| 7.5 *(added after Phase 02; found by fast-check, seed 1146425815)* | five free pieces (0.00; qty 1, 1, 1, 4, 1) and one piece worth 0.02 sold as 4 units; no delivery; invoice GST round2(0.02 × 5%) = 0.00. Return the 0.02 piece one unit at a time, then all free pieces | refunds **0.01, 0.01, 0.00, 0.00** (capped — never −0.01), then 0.00; GST 0.00 on every return; credit notes only for the first two (total > 0.00); the other three bring the stock back with no credit note; total refunded 0.02 |

**GST per row of a credit note** *(2026-12-14)*: GST is worked out once per note; each row shows its
share, `note GST × row amount / Σ amounts with GST`, rounded, the rounding difference on the largest row,
so the rows add up exactly to the note's totals. A row without GST shows 0.00; a price taken off (below
zero) has its own share below zero.

| # | Rows | GST per row |
|---|---|---|
| 7.6 | item 200.00; GST 10.00 | **10.00** (row total 210.00) |
| 7.7 | 1,299.00 + 314.10 + delivery 79.00; GST 84.61 | **64.95**, **15.71**, **3.95** |
| 7.8 | 1,299.00 + Assembly without GST 75.00; GST 64.95 | **64.95**, **0.00** |
| 7.9 | free item 0.00 + Assembly 60.00 − price taken off 50.00; GST 0.50 | **0.00**, **3.00**, **−2.50** |
| 7.10 | four rows of 0.10; GST 0.02 | 0.01, 0.01, 0.00, 0.00 in some order (never below 0) |

*Changed in Phase 01:* 7.3 was split into 7.3a / 7.3b. The old single 7.3 (GST 68.90) only holds when
the delivery charge is refunded, which conflicted with open item #11.

## 8. Exchange

`customer pays = (new items total incl. GST) − (credit note total)`; if negative → refund or store credit.

| # | Case | Expected |
|---|---|---|
| 8.1 | return Oslo Walnut (credit 329.81), take Oslo Oak 379.00 + GST 18.95 = 397.95 | customer pays 68.14 |

## 9. Profit floor and lowest allowed price

```
margin%            = (price − cost) / price × 100
lowestAllowedPrice = ceil_to_cent( cost / (1 − minProfitPct/100) )
```
Set cost = Σ piece avgCost × qty taken. Below the floor → BLOCK or REQUIRE_PIN (setting).

| # | Case | Expected |
|---|---|---|
| 9.1 | Chair cost 350.00, min 15% | lowest 411.77 |
| 9.2 | Milano 1,299.00, cost 720.00 | margin 44.57% → allowed |
| 9.3 | full Modern Sofa Set 3,599.99, cost 1,900.00 | margin 47.22% |
| 9.4 | Oslo 349.00 at 20% off = 279.20, cost 190.00 | margin 31.95% → allowed (but above a 10% personal limit → needs PIN) |

## 10. Weighted average cost

On goods receipt of `q` units at `c`: `newAvg = round4((onHandAll × oldAvg + q × c) / (onHandAll + q))`,
where `onHandAll` = sellable on-hand across all locations before the receipt.

| # | Case | Expected |
|---|---|---|
| 10.1 | 4 on hand @ 720.0000, receive 4 @ 760.00 | 740.0000 |
| 10.2 | 0 on hand, receive 3 @ 95.00 | 95.0000 |
| 10.3 | 1 on hand @ 720.0000, receive 3 good @ 760.00 + 1 damaged *(Phase 08)* | 750.0000 — damaged units are not in `q` (they go to Damaged stock, never sellable) |

Only good units change the average. A supplier return takes units out at their cost without changing
the average of what is left.

## 11. Availability

```
available(sku)      = Σ onHand over locations − Σ ACTIVE reservations
                      (onHand = units for sale; damaged units are stored apart and never counted)
setAvailable(size)  = min over components of floor(available(piece sku) / component qty)
```

| # | Case | Expected |
|---|---|---|
| 11.1 | Showroom 2, Warehouse 3, reserved 1 | 4 |
| 11.2 | Sofa 5, Loveseat 5, Chair 5 (qty 1 each) | 5 sets |
| 11.3 | Ria: tables 3, chairs 16; "table + 4 chairs" | 3 |
| 11.4 | same stock, "table + 6 chairs" | 2 |
| 11.5 | sell 1 Chair separately from 11.2 | 4 sets |
| 11.6 *(owner testing, Phase 04)* | Aria: 2 units in the Showroom, 1 of them damaged (stored: onHand 1, damaged 1), nothing reserved | Showroom shows 2, **Available 1** — damaged units are kept apart from `onHand`, so they are never for sale |
| 11.7 *(owner testing, Phase 04)* | Modern Sofa Set: Sofa 1 in the Showroom; Loveseat 1 and Chair 1 in the Warehouse | **1 set** available (not 0 + 0): a set is counted from each piece's total over all locations; the list shows "—" for a set in Showroom / Warehouse |

## 12. Document numbers

`next = UPDATE "DocumentCounter" SET "nextNumber" = "nextNumber" + 1 WHERE key = $1 RETURNING "nextNumber" - 1`
inside the document's transaction.

| # | Case | Expected |
|---|---|---|
| 12.1 | counter at 184, two invoices created at the same time from two connections | 184 and 185, no duplicate, no gap |
| 12.2 | invoice transaction fails after taking a number | number is not used (rolled back) — next invoice still gets it |

## 13. Customer balance

`balance(invoice) = total − amountCredited − Σ confirmed allocations`; PENDING_VERIFICATION payments are
shown but not counted until confirmed. Overpayment becomes store credit.

| # | Case | Expected |
|---|---|---|
| 13.1 | invoice 1,776.71, card advance 500.00 | balance 1,276.71 |
| 13.2 | then e-Transfer 1,300.00 pending | balance still 1,276.71 (pending shown separately) |
| 13.3 | confirm it | balance 0.00, store credit +23.29 |

## 14. Net profit

```
grossProfit = Σ sales before GST − Σ (unitCost × qty sold)   (credit notes reduce both)
netProfit   = grossProfit − Σ non-void expenses (amountTotal − gstAmount)
```
GST is never profit. Expenses count net of the GST the shop can claim back.
"Sales before GST" = invoice subtotals (products + delivery, after discounts, before GST). Credit notes
subtract their amount before GST from sales and their returned items' `unitCost × qty` from cost.
Totals are rounded to cents at the end.

| # | Case | Expected |
|---|---|---|
| 14.1 *(added in Phase 01)* | invoice 3.1 (subtotal 1,692.10; Milano cost 720.00, Oslo cost 190.00), Oslo returned (credit note 314.10, cost 190.00); expenses: delivery payment 60.00 (GST 0.00), fuel 52.50 incl. GST 2.50, one **voided** expense 100.00 | sales 1,692.10 − 314.10 = **1,378.00**; cost 910.00 − 190.00 = **720.00**; gross profit **658.00**; expenses 60.00 + (52.50 − 2.50) = **110.00** (void ignored); net profit **548.00** |

## 15. Re-stock list *(added after Phase 04, owner review)*

```
on the list  = available ≤ 0  (Out)
             or available ≤ lowStockLevel  (Low; only when the alert is set, > 0)
             or, for a set piece, available < setNeed  (the piece blocks a set size)
level        = restockLevel ("Re-stock to") — or lowStockLevel + 1 when it is not set (0)
target       = max(level, setNeed)
suggested    = max(0, target − available − onOrder)
```
`available` is §11 (Showroom + Warehouse − Reserved); damaged stock is never in it. `setNeed` is the
largest quantity of that piece in any active set size (6 for "Table + 6 chairs"; 0 for single items).
`onOrder` = units on purchase orders not received yet (0 until Phase 08). "Re-stock to" must be empty or
more than the alert. Only the pieces that are low, out or blocking are listed, so a set's other pieces
are never suggested. The suggestion can be changed on screen before printing or ordering.

| # | Case | Expected |
|---|---|---|
| 15.1 | available 1, alert 1, Re-stock to 5, on order 0 | on the list (Low), suggested **4** |
| 15.2 | available 0, alert 1, Re-stock to 5, on order 2 | on the list (Out), suggested **3** |
| 15.3 | available 2, alert 1, Re-stock to 5 | not on the list |
| 15.4 | available 0, alert 2, Re-stock to not set | on the list (Out), target 3, suggested **3** |
| 15.5 | available 0, alert 0, Re-stock to not set | on the list (Out), suggested **1** |
| 15.6 | available 1, alert 1, Re-stock to 5, on order 6 | on the list (Low), suggested **0** (never negative) |
| 15.7 | Modern Sofa Set Grey: Sofa 2, Loveseat 2, Chair 0 (alert 1 each, Re-stock to 4) | only the Chair is listed (Out, blocks the set), suggested **4**; Sofa and Loveseat not listed |
| 15.8 | Ria Chair Grey: available 4, alert 2, Re-stock to 0, sizes "Table + 4 chairs" and "Table + 6 chairs" (setNeed 6) | on the list (blocks "Table + 6 chairs"), target 6, suggested **2** |
| 15.9 | Re-stock to 1 with alert 1 | refused: "Re-stock to (1) must be more than the low-stock alert (1), or empty." |

## 16. Purchases, supplier bills, payments and credits *(added in Phase 08, owner 2026-12-02)*

```
PO / bill / return subtotal = Σ quantity × unit cost         (cost before GST, 2 decimals)
GST                         = round2(subtotal × rate)         once per document (pre-filled; on a bill or
                                                              supplier credit it may be changed to match
                                                              the supplier's paper, 0 ≤ GST ≤ subtotal)
bill open                   = total − paid − credit applied   (never below 0)
bill status                 = Paid when open = 0; Partly paid when anything is paid or credited; else Open
supplier balance (we owe)   = Σ bills − Σ payments − Σ return credits   (below 0 = the supplier owes us)
```
- **Goods in**: good + damaged on a line ≤ ordered − received before. Damaged units count as received
  and go to Damaged stock.
- **Payment** (e-Transfer, card, cash, cheque): shared over the ticked bills **oldest first**; it may not
  be more than what is open on them (no deposits before go-live).
- **Supplier return credit** = returned units × unit cost **+ GST** (supplier credit note). It goes on the
  chosen bill first, then on the other open bills oldest first; what is left stays as supplier credit and
  is used automatically by the next bill. A void bill is never paid or credited.

| # | Case | Expected |
|---|---|---|
| 16.1 | PO 4 × Milano Charcoal @ 760.00 | subtotal 3,040.00 · GST 152.00 · total 3,192.00 |
| 16.2 | Pay 1,596.00 on bill 3,192.00 | bill Partly paid, open 1,596.00; supplier balance 1,596.00 |
| 16.3 | Return 1 damaged @ 760.00 (credit 760.00 + GST 38.00 = 798.00) to that bill | bill open 798.00; supplier balance 798.00 |
| 16.4 | Pay 1,000.00 on bills open 500.00 (older) and 800.00 | 500.00 · 500.00; the older bill Paid |
| 16.5 | Pay 1,400.00 on bills open 500.00 and 800.00 | refused: 100.00 more than owed (1,300.00) |
| 16.6 | Credit 900.00 on a bill open 798.00 | 798.00 applied (Paid), 102.00 left as supplier credit; balance −102.00 |
| 16.7 | Next bill 500.00 with 102.00 supplier credit left | 102.00 applied; bill open 398.00 |
| 16.8 | Line ordered 4, received 3 before; receive 1 good + 1 damaged | refused: only 1 still to come |


## 17. Expenses' GST and the GST report *(added in Phase 09, owner 2026-12-03)*

```
expense GST (when "GST included" is ticked) = round2(amount × rate / (100 + rate))
                                               pre-filled; may be changed to match the receipt (0 ≤ GST ≤ amount)
expense net                                 = amount − GST          (this is what lowers net profit, §14)

GST collected  = Σ GST on invoices issued in the period
GST refunded   = Σ GST on credit notes issued in the period
GST paid       = Σ GST on supplier bills dated in the period − Σ GST on supplier credits (returns) in the period
                 + Σ GST on non-void expenses dated in the period
net GST        = collected − refunded − paid             (below 0 = the shop gets GST back)
```
Weekly and monthly reports show sales and GST **after returns**: a day's sales before GST = Σ invoice
subtotals − Σ credit-note subtotals issued that day (the same rule as §14), so the days always add up to
the week, the weeks to the month, and the month equals the net profit report's sales.

| # | Case | Expected |
|---|---|---|
| 17.1 | Store purchase $27.35, GST included, 5% | GST **1.30**; net **26.05** |
| 17.2 | Fuel $52.50, GST included, 5% | GST **2.50**; net **50.00** (as in 14.1) |
| 17.3 | $27.35 with GST typed as 1.31 (receipt) / as 30.00 | accepted, net 26.04 / refused (GST more than the amount) |
| 17.4 | Invoices GST 84.61 + 17.45; credit note GST 15.71; supplier bill GST 152.00, supplier credit GST 38.00; expenses GST 1.30 + 2.50 | collected **102.06**; refunded **15.71**; paid 114.00 + 3.80 = **117.80**; net **−31.45** |
| 17.5 | 14.1 plus the $27.35 store purchase (17.1) | expenses 110.00 + 26.05 = **136.05**; net profit 658.00 − 136.05 = **521.95** |

## 18. Sets built from existing products *(added 2026-12-07, owner)*

A set is made of single products that already exist (e.g. 1 bed + 4 chairs), with how many of each.
Each piece may have its own discount, **per unit**; the set may have one overall discount. Both use
the §1 rule ($ or %, % rounded half-up to the cent).

```
price in set (one unit)  = price − piece discount              (§1 on one unit)
pieces total        F    = Σ price in set × quantity
set price           S    = F − set discount                    (§1 on F)   fixed when the set is saved
customer saves           = Σ price × quantity − S
cost (Owner)             = Σ avg cost × quantity;  profit = S − cost
```
The **price in set** is the piece's "individual price" for §5 and §6 (owner, 2026-12-07): a discounted
piece's share — and so its refund — is smaller. When pieces are left out (rule INDIVIDUAL_PRICES, the
default for new sets): **each piece keeps its own piece discount; only the set discount is lost**
(price = T, the Σ price in set of the pieces taken). The sale screen says so on the line. A set may
instead use KEEP_SET_DISCOUNT (§5: round2(T × S / F)). If a piece's normal price changes later, the
set price does not: the set shows "Pieces now add up to $X; set price is still $Y".

Nordic Bed Queen (Oak) 1,099.00 (cost 640.00) · Aria Dining Chair (Beige) 149.00 (cost 82.00) × 4 at
10% off → price in set 134.10, line 536.40.

| # | Case | Expected |
|---|---|---|
| 18.1 | Bed + 4 chairs 10% off, set discount $35.40 | F = 1,099.00 + 536.40 = **1,635.40**; S = **1,600.00**; bought one by one 1,695.00 → saves **95.00**; GST 80.00, total **1,680.00**; cost 968.00, profit **632.00** |
| 18.2 | 18.1 sold complete: allocation (§6, prices in set) | Bed **1,075.21** · Chair × 4 **524.79** |
| 18.3 | Bed + 3 of 4 chairs, INDIVIDUAL_PRICES (default) | 1,099.00 + 3 × 134.10 = **1,501.30** (piece discount 3 × 14.90 kept, set discount 35.40 lost); GST **75.07**; total **1,576.37**; allocation Bed 1,099.00 · Chair × 3 402.30 |
| 18.4 | Bed + 3 of 4 chairs, KEEP_SET_DISCOUNT | round2(1,501.30 × 1,600.00 / 1,635.40) = **1,468.80**; GST 73.44; total 1,542.24 |
| 18.5 | Chairs $20.00 off each, set discount 5% | price in set 129.00; F = 1,615.00; set discount **80.75**; S = **1,534.25** |
| 18.6 | A piece discount bigger than its price / a set discount bigger than F | refused (DISCOUNT_EXCEEDS_LINE) |
| 18.7 | Modern Sofa Set (sample): 1,699.99 + 1,299.99 + 799.99, set discount 199.98 | S = **3,599.99** (as 5.1); allocation as 6.1 |
| 18.8 | Test Bistro Set (sample): Chair 129.00 × 4 + Small Table 349.00, set discount 66.00 | S = **799.00** (as 6.4) |

## 19. Split payments and Finance *(added 2026-12-11, owner)*

**Split payment**: one confirm, several methods, all saved in ONE transaction; one printed receipt
(the first payment's R-number) lists every method. Rules (owner 2026-12-11):

- at most one CASH row; the other rows are taken first, **cash counts last**;
- cash is rounded to 5¢ (§4) **only when it pays everything left** after the other rows; part of it
  in cash is never rounded (as 4.11);
- no row may go above what is owed, so a split never creates store credit (cash may give change);
- the rows may add up to less than the balance: the rest stays owing.

**Finance** (method FINANCE): a finance company pays the shop later. The invoice counts as paid
(allocated like any payment); the payment stays "to collect from finance" until someone marks the
date the money came in. Never cash-rounded, never pending, never more than the balance (no store
credit). GST and the invoice never change.

**Returns on a Finance sale**: refused when the invoice has any FINANCE payment (also exchanges;
cancelling an order: §21). Only the Owner (PIN approval) may allow it, and then the money goes back **only as
store credit** (an exchange: only to the new invoice) — never cash, card, e-Transfer or finance.

| # | Case | Expected |
|---|---|---|
| 19.1 | balance 210.00: Cash 100.00 + Card 110.00 | card 110.00; cash pays the 100.00 left: cashRounding **0.00**; remaining **0.00** |
| 19.2 | balance 210.03: Card 110.00 + Cash 100.05 | 100.03 left → cash due **100.05**, cashRounding **+0.02**; remaining 0.00 |
| 19.3 | balance 210.03: Cash 100.00 + Card 110.03 | card first (110.03); cash pays the 100.00 left: cashRounding **0.00** |
| 19.4 | balance 210.02: Card 110.00 + Cash 100.00 | 100.02 left → cash due **100.00**, cashRounding **−0.02** |
| 19.5 | balance 210.03: Card 110.00 + Cash 50.00 | part in cash, not rounded: cash 50.00; remaining **50.03** |
| 19.6 | balance 210.03: Card 110.00 + Cash 120.00 handed over | cash due 100.05, cashRounding +0.02, change **19.95** |
| 19.7 | balance 210.03: Card 110.00 + Cash 100.03 (the exact amount left, typed in) | accepted as "cash pays the rest" *(reviewer 2026-12-12)*: cash due **100.05**, cashRounding **+0.02**, change 0.00; remaining 0.00 (same money as 19.2). 210.02 = Card 110.00 + Cash 100.02 → cash due 100.00, −0.02. An amount between the rest and the cash due (100.04) is still refused |
| 19.8 | balance 2,256.45: Finance 2,000.00 + Card 256.45 | finance 2,000.00 (to collect), card 256.45; cashRounding 0.00; remaining **0.00** |
| 19.9 | balance 2,256.43 by Finance alone | 2,256.43 — Finance is never rounded |
| 19.10 | balance 2,256.45: Finance 2,000.00 + Card 300.00 | refused: more than what is owed (PAYMENT_EXCEEDS_OWED) |
| 19.11 | two Cash rows; Card 210.00 + Cash 5.00 on 210.00 | refused (one cash row; nothing left for the cash) |
| 19.12 | return on an invoice paid partly by Finance | refused; with the Owner's PIN: store credit only (card / cash refund refused) |

## 20. Service lines *(added 2026-12-13, client)*

Services (Settings → Services: name, default price, taxable yes/no, active) are lines without stock and
without cost, so their profit is their price. They have no discount of their own, and a bill discount
(§2) is not spread on them. Only **Price adjustment** may be negative; that needs APPROVE_DISCOUNT.

```
service amount   = round2(quantity × price)                         (may be negative)
itemsTotal       = Σ lineGross of product lines + Σ service amounts
subtotal         = itemsTotal − discountTotal + deliveryCharge
taxable subtotal = subtotal − Σ services without GST                (never below 0)
taxTotal         = round2(taxable subtotal × ratePct / 100)         -- once per invoice
refused when       itemsTotal − discountTotal < 0                   (the total cannot go below $0)
```

**Returns**: a service line cannot be returned; its amount and GST stay on the invoice (like a delivery
charge that is not refunded, §7). Cancelling the whole order credits everything.

**Price taken off and refunds**: a negative adjustment is shared over the product lines like a bill
discount (§2, at most their total), only in `allocatedAmount` (§6). So a returned piece refunds what was
really paid for it. The printed lines and the totals do not change. The minimum-profit check (§9) uses
the price after this share.

| # | Case (GST 5%) | Expected |
|---|---|---|
| 20.1 | Assembly 75.00 alone | GST **3.75**, total **78.75** |
| 20.2 | Milano Sofa 1,299.00 + Assembly 75.00 | subtotal 1,374.00; GST **68.70**; total **1,442.70** |
| 20.3 | as 20.2, Assembly without GST | taxable 1,299.00; GST **64.95**; total **1,438.95** |
| 20.4 | Milano 1,299.00, Price adjustment −200.00 | subtotal 1,099.00; GST 54.95; total **1,153.95**; allocatedAmount 1,099.00 |
| 20.5 | 20.4, the sofa is returned | amount 1,099.00, GST 54.95, total **1,153.95** (what was paid, not 1,353.95) |
| 20.6 | 20.2, the sofa is returned | amount 1,299.00, GST 68.70 − 3.75 = 64.95, total **1,363.95**; Assembly 75.00 + 3.75 = **78.75** stays |
| 20.7 | Milano 1,299.00 + Oslo 314.10, adjustment −200.00 | shares **161.06** and **38.94**; allocated 1,137.94 and 275.16 |
| 20.8 | product 50.00 + Assembly 60.00, adjustment −100.00 | total before GST 10.00; the product takes 50.00 (allocated 0.00), 10.00 stays for the services |
| 20.9 | product 50.00, adjustment −50.01 (also with a delivery charge) | refused (TOTAL_BELOW_ZERO) |
| 20.10 | 20.2 cancelled before delivery | credit note = invoice: 1,374.00 + 68.70 = **1,442.70** |

## 21. Refund of a cancelled order *(added 2026-12-14, owner)*

Cancelling an order that was not delivered credits the whole invoice (§7). The money already paid goes
back **the way it was paid**:

```
per method (CARD, ETRANSFER, CASH)
  paid          = Σ confirmed payments on the invoice by this method
  refund        = paid                                  CARD, ETRANSFER
  refund        = round(paid × 20) / 20                 CASH (§4)
  cashRounding  = refund − paid                         recorded separately
store credit    = total paid − Σ paid of the methods refunded
```

- STORE_CREDIT payments always become store credit again, never money.
- **Finance sale** (any FINANCE payment): cancelled only with the Owner's PIN, and **everything** paid,
  also by card, e-Transfer or cash, becomes store credit: the exact amount, nothing rounded (same as
  returns, §19).
- The Owner (PIN) may choose **all to store credit**: the exact amount paid, nothing rounded.
- Cash that rounds to 0.00 is kept as store credit.

| # | Paid | Expected |
|---|---|---|
| 21.1 | Card 110.00 + Cash 100.00 | card **110.00**, cash **100.00**, store credit 0.00 |
| 21.2 | Card 110.00 + Cash 100.03 | card 110.00, cash **100.05** (cashRounding **+0.02**) |
| 21.3 | Card 110.00 + Cash 100.02 | card 110.00, cash **100.00** (cashRounding **−0.02**), store credit 0.00 |
| 21.4 | Finance 2,000.00 + Card 256.45 | store credit **2,256.45** |
| 21.5 | Finance 2,256.43 | store credit **2,256.43** |
| 21.6 | Card 200.00 + Store credit 50.00 + e-Transfer 75.25 + Card 100.00 | card **300.00**, e-Transfer **75.25**, store credit **50.00** |
| 21.7 | as 21.2, the Owner chooses all to store credit | store credit **210.03** |
| 21.8 | Cash 0.02 | store credit **0.02** |
| 21.9 | nothing paid | nothing; a negative amount is refused |
| 21.10 | Finance 50.00 + Card 60.00 + Cash 100.03 | store credit **210.03** |

## 22. Cancel some pieces *(added 2026-12-28, client; owner approved the rules)*

Pieces of an invoice that are **not delivered or picked up yet** can be cancelled on a credit note
(reason `PIECES_CANCELLED`); the rest of the order stays as it is, with the same invoice number. The
issued invoice never changes. Only units not delivered, not cancelled and not **out for delivery**
count (owner 2026-12-28: units on a delivery that is only *scheduled* can be cancelled — units not on
any delivery go first, then they come off the scheduled delivery in the same transaction, and a
delivery left with nothing on it is cancelled); choosing every unit of an order with nothing delivered and no credit note yet → "Cancel order"
instead (§21).

```
credit          = §7 credit note for those units: allocated share + GST once per note, capped;
                  the last units of a piece take what is left of its allocatedAmount
                  (cancelled units count as returned for §7: returnedQuantity = returned + cancelled)
delivery charge = stays; only when no undelivered piece is left after this note may the Owner credit it
services        = always stay (§20)
to the balance  = min(credit, balance still owed)
back            = credit − to the balance
back, in order  : paid by store credit → store credit; then e-Transfer, then card, each at most what
                  can still go back by it (paid − already refunded); cash last, rounded to 5¢ (§4,
                  cashRounding recorded; cash that rounds to 0.00 stays as store credit);
                  anything left → store credit
Finance sale    : Owner (PIN) only; all of it to store credit, exact
Owner's choice  : all to store credit, exact
```
Stock: the reservations of the cancelled units are released (no stock movement — the stock never
left). `InvoiceLineComponent.cancelledQty` counts the units; delivery, pickup and special orders
only offer `quantity − deliveredQty − cancelledQty`. Manager/Owner PIN and a reason; Activity log
`PIECES_CANCELLED`.

| # | Case | Expected |
|---|---|---|
| 22.1 | 3.1, card advance 500.00; cancel Oslo | CN 314.10 + GST 15.71 = **329.81**; owing 1,276.71 → **946.90**; nothing back |
| 22.2 | 3.1 paid in full by card; cancel Oslo (Milano delivered) | card **329.81** |
| 22.3 | 3.1 paid in full in cash (1,776.70, −0.01 at the sale); cancel Oslo | cash **329.80**, cashRounding **−0.01** |
| 22.4 | 3.1 paid Store credit 100.00 + Card 1,676.71; cancel Oslo | store credit **100.00**, card **229.81** |
| 22.5 | set 6.1 (3,599.99); cancel the Chair | **757.89** + GST **37.89** = **795.78** |
| 22.6 | Bistro 6.4, Chair × 4 = 476.63; cancel 1, then the other 3 | 119.16 + 5.96 = **125.12**; then **357.47** + GST **17.87** = **375.34**; GST credited on the line **23.83** |
| 22.7 | 3.1, Milano delivered; cancel Oslo, delivery kept | 329.81; delivery 79.00 + GST 3.95 stays |
| 22.8 | 22.7, the Owner credits the delivery (no piece left to deliver) | 314.10 + 79.00 + GST 19.66 = **412.76** |
| 22.9 | 3.1 paid by Finance; cancel Oslo | refused for a Manager; Owner: store credit **329.81** |
| 22.10 | a delivered piece, or more than is open | refused ("use Return") |
| 22.11 | 0.02 back in cash | store credit **0.02** |

## 23. Edit order *(added 2026-12-29, client; owner approved the rules Q1–Q7)*

> **Replaced by §25 on 2026-12-30** (client decision): Edit order now revises the same invoice. The
> rules below stay for orders already edited this way (#185 → #186 → #187): their history, their one
> delivery and §24 keep working; nothing of them is changed.

"Edit order" on an invoice changes what is **not delivered or picked up yet**, like editing the
cart. Issued invoices never change (rule 6): behind it there is one credit note (reason
`ORDER_EDITED`) per invoice that pieces come off, and **one new invoice** with only what is new or
changed (Q1 A). Edits chain: the original invoice and every edit invoice are one **order**; an edit
started from any invoice of the order sees the open pieces of all of them (owner 2026-12-29).

```
credit note per source invoice = §22 for the units taken off (allocated share + GST once, capped)
removed / fewer units      → on that invoice's credit note
extra units of an item     → new invoice, original unit price and discount (Q4; no new approval)
new discount on an item    → its open units credited, then re-sold on the new invoice at the
                             original unit price with the new discount (normal discount rules)
new items                  → new invoice at today's price (normal discount rules)
sets                       → pieces may only be taken off (Q7); services stay (Q6/§20)
delivery charge            → stays on the old invoice (Q6); the new invoice has none
new invoice                = §1–§3, GST once on the new invoice

per source invoice (oldest first):
  to the balance = min(credit, balance still owed)            (Q3: the old balance first)
  used           = min(credit − to the balance, still to pay on the new invoice)
  back           = credit − to the balance − used → as §22 (store credit, e-Transfer, card, cash
                   last to 5¢), or all to store credit (Owner)
customer pays    = new invoice total − Σ used
Finance (Q5)     : an invoice paid by Finance, or paid with value from one (Exchange / Edit order
                   store credit from a Finance sale), is a Finance sale: Owner (PIN) only, back = store
                   credit only, never returned for money
```
The credit used is recorded as store credit from the credit note and, in the same transaction, a
`STORE_CREDIT` payment on the new invoice ("Credit from invoice #184 (CN-15)"). Reservations of the
units taken off are released; the new invoice reserves its own. New items **join the order's
scheduled delivery** (or pickup) — the same DN-…, however many edits (owner 2026-12-29); it stays
open even when the pieces on it come off in the same edit. With none scheduled, the new invoice is
scheduled from its own page. That delivery's note lists every invoice on it and the balance still
owed on all of them; Mark delivered hands over the pieces of each invoice and takes one payment
for all of them (§24). Permission
`EDIT_ORDER` (default Owner + Manager) and a PIN of someone with it, always; a reason. Activity log
`ORDER_EDITED`. Printed: new invoice "Order Change For: Invoice #184 (credit note CN-15)"; old
invoice "Order changed on December 29, 2026: credit note CN-15, new invoice #210"; credit note
reason "Order changed (new invoice #210)".

| # | Case | Expected |
|---|---|---|
| 23.1 | 3.1 paid in full by card; Oslo Walnut → Oslo Oak (379.00) | CN **329.81** pays the new invoice **397.95**; customer pays **68.14** |
| 23.2 | 23.1, but Oslo off and an item 200.00 on | new invoice **210.00** paid by the credit; card **119.81** back |
| 23.3 | 3.1 with a card deposit 500.00; Walnut → Oak | to the old balance **329.81** (1,276.71 → 946.90); new invoice **397.95** to pay |
| 23.4 | 23.2 paid in cash (1,776.70) | cash **119.80**, cashRounding **−0.01** |
| 23.5 | 23.1 paid by Finance | Manager refused; Owner: customer pays **68.14**; new invoice is a Finance sale |
| 23.6 | 23.2 paid by Finance | store credit **119.81**, exact |
| 23.7 | only pieces taken off (Bistro chair 125.12, paid by card) | card **125.12**; no new invoice |
| 23.8 | only an extra Oslo (no credit) | original price and 10% → new invoice **329.81** to pay |
| 23.9 | Oslo discount 10% → AMOUNT 50.00 (299.00) | CN 329.81; new invoice **313.95**; card **15.86** back |
| 23.10 | a delivered or out-for-delivery piece | locked ("use Return / Exchange" / "finish or fail the delivery first") |
| 23.11 | two invoices of the order (329.81 paid; 397.95 with 68.14 owing); new invoice 500.00 | used **329.81** + **170.19**, 68.14 to the balance, store credit **159.62**; Owner's choice / Finance-paid: store credit **119.81** |

## 24. One payment on a delivery of an edited order *(added 2026-12-30, owner)*

When a delivery carries pieces of several invoices of the same order (§23), the balance collected
on **Mark delivered** is one payment split across those invoices, **oldest first, each up to its
balance**. The split is shown before confirming.

```
total        = Σ balance still owed on the invoices on the delivery
card / e-Transfer: fill oldest first; above the total → store credit (on the last invoice's part)
cash         : settles everything (amount ≥ cash due) → each invoice its balance; cash due =
               roundToNickel(total); the rounding is recorded ONCE, on the last invoice it settles
               (§4); change = handed − cash due
               less than the total → oldest first, never rounded; change = handed − amount
records      : one Payment (R-number) per invoice reached, linked as one split (splitId); the
               printed receipt is the first number and lists each invoice, what it got and what is
               still due; a pending e-Transfer is confirmed (or not received) for all parts at once
one invoice owing → an ordinary payment (§4)
```

| # | Case | Expected |
|---|---|---|
| 24.1 | card 1,344.85 on A 946.90 + B 397.95 | A **946.90**, B **397.95** |
| 24.2 | cash on A 946.90 + B 68.14 (1,015.04), 1,020.00 handed | cash due **1,015.05**; B rounding **+0.01**; change **4.95** |
| 24.2b | cash on A 946.87 + B 397.95 (1,344.82), 1,350.00 handed | cash due **1,344.80**; B rounding **−0.02**; change **5.20** |
| 24.3 | cash on 946.90 + 68.12 | cash due **1,015.00**; rounding **−0.02** on the last |
| 24.4 | card 500.00 on 946.90 + 68.14 | A **500.00**, B 0.00 · (API: card 1,000.00 on 946.90 + 397.95 → B **53.10**, **344.85** still due) |
| 24.5 | cash 1,000.00 on 946.90 + 68.14 | A **946.90**, B **53.10**, no rounding |
| 24.6 | card 1,100.00 on 1,015.04 | store credit **84.96** |
| 24.7 | an invoice already paid | skipped; rounding on the last one that owes |

## 25. Edit order revises the same invoice *(added 2026-12-30, client decision; owner approved Q1–Q7, accountant OK on the tax)*

An edited order keeps **one invoice number**. "Edit order" revises the invoice in place — the one
exception to rule 6, guarded by the database (database-rules §3): lines change only inside an
`InvoiceRevision` of that invoice; number, customer, issue date, GST rate and delivery charge never
change; nothing is deleted (a line or set piece taken off is kept, marked removed). Every revision
stores the version it replaced and the version it made, so each version can be shown and printed
again ("SUPERSEDED — replaced by revision 2 on December 30, 2026"). The invoice shows
"Revised December 30, 2026 (revision 2)".

```
what can change   = only units not delivered, picked up or out for delivery (as §23)
fewer / removed   → the line's quantity goes down (a set piece: its share, allocated × removed / qty;
                    the set price follows, a cent difference on the biggest remaining piece)
extra units       → same line, original unit price and discount (no new approval)
new discount      → that line at the new discount (normal discount rules); a line with history
                    (delivered / cancelled / returned units) keeps them and the rest moves to a new line
new items         → new lines at today's price (normal discount rules)
delivery charge   → stays (Q7); services stay
new totals        = §1–§3 on the whole invoice, GST ONCE (Q3)
difference        = new total − old total
  > 0 → balance due on the same invoice (Take payment / Mark delivered)
  < 0 → money back = min(paid, paid − new total) as §22: store credit, e-Transfer, card, cash last
        (to 5¢, rounding recorded); Owner (PIN) may send it all to store credit; Finance sale →
        store credit only, exact (§21). The payments on the invoice are lowered by the money back,
        newest first per method (Q2) — old receipts never change; each refund links to the revision.
reports           : the invoice counts as first issued, on its issue day; each revision books the
                    difference (sales, GST, cost) on the revision day; not counted as an invoice
```
Reservations and the scheduled delivery follow the current version (new items join it, removed
units come off it). One `ORDER_EDITED` activity row per revision. Same permission (`EDIT_ORDER`)
and PIN as §23; refused when an e-Transfer on the invoice is still pending.

**Give refund** *(client 2026-12-30)*: when money goes back, saving opens a "Give refund" screen
(like Take payment); the revision and the refund are saved together when it is confirmed (closing
it saves nothing). It starts with the §22 split (the way the customer paid).
```
rows      = one method, or a split; each amount comes off the invoice; Σ rows = money back exactly
methods   = Card · e-Transfer · Cash (handed out rounded to 5¢, rounding recorded) · Store credit
Owner PIN = a method gets more than the §22 split gives it (another method than paid, or store credit)
Finance   = store credit only (Owner, as above)
payments  = still lowered the way they were paid (§22 / Q2), whatever method the money goes back by
```

| # | Case | Expected |
|---|---|---|
| 25.13 | 25.2 (card 119.81 back), refunded by card with a reference | Manager PIN enough; refund receipt |
| 25.14 | 25.2 refunded in cash | Owner PIN; cash **119.80**, rounding **−0.01**; the card payment still comes off (1,656.90) |
| 25.15 | 25.2 as card 100.00 + store credit 19.81 | Owner PIN |
| 25.16 | amounts not adding up; Finance by card | refused, nothing saved |

| # | Case | Expected |
|---|---|---|
| 25.1 | 3.1 paid in full by card (1,776.71); Oslo Walnut → Oslo Oak (379.00) | same number; total **1,844.85**; customer pays **68.14** |
| 25.2 | 25.1, but Oslo off and a 200.00 service on | total **1,656.90**; card **119.81** back (off the newest card payment) |
| 25.3 | 3.1 with a card deposit 500.00; Walnut → Oak | total 1,844.85; **1,344.85** to pay |
| 25.4 | 25.2 paid in cash (1,776.70) | cash **119.80** back, cashRounding **−0.01** |
| 25.5 | 25.1 paid by Finance | Manager refused (nothing written); Owner: **68.14** to pay |
| 25.6 | 25.2 paid by Finance | store credit **119.81**, exact |
| 25.7 | one chair off the Bistro set (838.95, paid by card) | total **713.83**; card **125.12** back; chairs 3, share **357.47**; set line **679.84** |
| 25.8 | one extra Oslo at the same price and 10% | subtotal **2,006.20**, GST **100.31**, total **2,106.51**; **329.80** to pay (GST once; §23 gave 329.81) |
| 25.9 | Oslo 10% → 50.00 off | total **1,760.85**; card **15.86** back |
| 25.10 | a delivered piece; new items with a delivery scheduled | locked; new items join the same DN (day, driver) |
| 25.11 | two revisions: 25.1, then the Oak off (1,446.90) — **the 68.14 paid** | **397.95** back (1,844.85 − 1,446.90) |
| 25.11b | the same, **the 68.14 not paid** | **329.81** back (1,776.71 paid − 1,446.90) |
| 25.12 | sold Dec 20, revised (25.1) Jan 5 | December unchanged; January sales **+64.90**, GST **+3.24**, 0 invoices; GST report "Invoice revisions (1)" |
