# Real-shop test scenarios (owner's acceptance list)

Source: owner's scenario doc, 2026-12-05 (numbers checked by hand and in the browser on 2026-12-06).
Each scenario starts from a fresh `db:seed`. Logins: Owner/owner123 (PIN 1234), Maria S./maria123
(PIN 2468, Manager), Ayesha K./ayesha123 (Cashier), Bilal R./bilal123 (Cashier).

**Seed additions needed** (demo seed only): the **Test Bistro Set** (Dining, Walnut): piece Chair ×4
(cost 60, price alone 129, can be sold alone), piece Small Table ×1 (cost 150, price alone 349), set
price 799, pieces may be left out (keep the set discount), Showroom stock: Chair 4, Table 1.
Note: after a fresh seed Oslo Coffee Table **Walnut** has 0 available, so A2, A4 and B5 use **Oak** ($379).

## Part A — Selling

| # | Story | Expected |
| --- | --- | --- |
| A1 | Walk-in pays cash. Ayesha sells 2 × Aria Dining Chair Beige ($149) + 1 Accent Cushion Set ($45.99), customer takes them now. Customer gives $400 cash | Subtotal $343.99, GST $17.20, total $361.19. Cash due **$361.20**, change **$38.80**. Items show picked up; stock drops at once (not Reserved) |
| A2 | Family buys on deposit. Sarah Thompson: Milano Sofa 3-Seater Grey ($1,299) + Oslo Coffee Table Oak ($379) with 10% off the table, delivery $79. Pays $500 by card. Delivery next Tuesday with Ali R., driver pay $60. On delivery Ayesha collects the rest by e-Transfer, "not in the bank yet" | Oak line $341.10. Total **$1,805.06** (subtotal $1,719.10, GST $85.96), balance after deposit **$1,305.06**. Items **Reserved** until delivery. The e-Transfer is **Pending** until Maria confirms it, then **Paid**. Expenses get a **$60 Delivery payment** linked to the invoice |
| A3 | Card and cash together. Walk-in buys 1 Accent Cushion Set ($45.99). Pays $20 by card, the rest in cash | Total $48.29. After $20 card, cash due **$28.30** (rounded only because cash finishes it) |
| A4 | Discounts. Ayesha gives 10% off Oslo Coffee Table Oak ($379). A second customer asks 20% off the same table. Then someone asks 60% off | 10%: $341.10, no PIN. 20%: asks for a PIN; Maria's 2468 approves; $303.20 + $15.16 = **$318.36**; Activity log shows it; after approval the line says "Approved by Maria S.". 60%: below the minimum profit → only the **Owner** may approve (setting default "Owner only"); Maria is not offered/refused; Owner PIN 1234 approves |
| A5 | Only some pieces of a set. Ali (any named customer) wants 3 chairs from the Test Bistro Set | 3 × $129 = $387.00 + $19.35 = **$406.35**. After the sale: Chair available **1**, full sets available **0**. Also in the set dialog: Chair 3 of 4, table removed → **$357.47** (keep set discount rule) |
| A6 | The last set. Fresh seed, sell the full Test Bistro Set. Next customer wants the Small Table alone | Set: $799.00 + $39.95 = **$838.95**. Table shows **0 available**; the sale is refused |
| A7 | "Let me think about it." Estimate for Priya (Oslo Coffee Table Oak). Make it a Quotation valid 7 days, then an invoice. Make a second quotation and let its date pass | Numbers **E-**, then **Q-**, then a normal invoice number; the estimate's items are already in the cart; estimate PDF says not a fixed price; quotation total $397.95. The old quotation shows **Expired** and cannot be turned into an invoice at the old price |

## Part B — After the sale

The seed has invoice **#183** (Sarah, $1,776.71, delivered 2 days ago, paid by card) and **#182**
(Daniel, picked up 20 days ago, Oslo Coffee Table Walnut).

| # | Story | Expected |
| --- | --- | --- |
| B1 | Changed mind before delivery. Daniel buys Milano Sofa 3-Seater Grey ($1,299) + delivery $79, pays $500 by card. Next day: Returns on that invoice, then Cancel order (the screen shows "$500.00 back by card"), Maria's PIN | Total **$1,446.90**. Returns not offered (not delivered yet). Cancel makes a **CN-** credit note of $1,446.90; the sofa goes back to Available; "Refunded $500.00 to card" shown; history says approved by Maria S. |
| B2 | Return for store credit. Sarah returns the Milano Sofa from #183, delivery refunded too, condition Damaged | **$1,446.90** to store credit; invoice unchanged; credit note listed under it; the sofa goes to **Damaged stock** ("Customer return"), not Available |
| B3 | Exchange. Sarah swaps the Oslo Coffee Table (#183) for the Oak one | Credit **$329.81** ($314.10 + $15.71); new item $397.95; she pays **$68.14**; credit note and new invoice made |
| B4 | Too late. Daniel returns his Oslo table from #182 (20 days ago) | Red **Closed** pill. Without a reason: refused. Maria's PIN refused ("Only the Owner…"). Owner PIN 1234 + written reason → saved, **$366.45** to store credit; Activity log shows the reason |
| B5 | Store credit and overpaying. Sarah (store credit $1,446.90 after B2) buys 2 sofas (Milano Beige + Charcoal, $2,727.90) and pays with store credit. Then Priya buys Oslo Coffee Table Oak ($397.95) and pays $500 by card | Sarah: "Full amount" by store credit is capped at **$1,446.90**, remaining **$1,281.00**; store credit never below $0. Priya: warning "Extra $102.05 goes to Priya Sharma's store credit" before saving; her store credit becomes **$102.05** |
| B6 | Came back broken. A customer returns a chair with condition **Damaged** | Refund or credit as normal; the chair goes to **Damaged stock**; Owner decision needed; cannot be sold |

## Part C — Stock and suppliers (Owner)

Before C2: Milano Charcoal = 1 unit at $720.00.

| # | Story | Expected |
| --- | --- | --- |
| C1 | Special order: sofa colour out of stock, sold as special order with $300 deposit, then the PO | PO line says "Special order (our ref. #…)"; PDF never shows the customer's name; when goods arrive they are reserved for that customer |
| C2 | PO to [Supplier A]: 4 × Milano Charcoal at $760, mark sent. 3 arrive good, 1 damaged. Bill PI-2287. Pay $1,596 by e-Transfer. Try the same bill number again; try paying $4,000 | PO **$3,040 + $152 GST = $3,192**, number **PO-31**. Purchase cost **$750.00**. Damaged one in Damaged stock. We owe **$1,596.00**. Duplicate bill refused. $4,000 refused |
| C3 | Return the damaged Charcoal to [Supplier A] | Credit **$798.00** ($760 + $38 GST). We owe **$798.00**; PI-2287 **Partly paid**; damaged line leaves Damaged stock |
| C4 | Maria counts the showroom: 1 Aria Dining Chair Beige fewer than the system | Saved only with PIN and reason; Activity log shows who and why; stock never below 0 |
| C5 | Move 1 chair Warehouse → Showroom. Re-stock → Create purchase orders | Showroom +1, Warehouse −1, Available unchanged, history shows the move. Oslo Coffee Table Walnut **On order 4**; one draft PO per supplier |

## Part D — Staff, money and reports

| # | Story | Expected |
| --- | --- | --- |
| D1 | Owner adds Zara as Cashier. Zara signs in, opens Inventory, types `/settings` | She can sell and take payments. No Settings, Purchases, Suppliers or purchase cost; `/settings` refused |
| D2 | Bilal types a wrong password 5 times. Owner unlocks him and resets his password | Locked after 5 tries. After reset his other sessions end; new password works. Activity log shows it; no password ever shown |
| D3 | Owner deactivates Zara. Owner tries to make himself a Cashier | Zara cannot sign in; her old sales still show her name. Last active Owner cannot be changed or deactivated |
| D4 | Add a new customer with phone (403) 555-0142 (Sarah has it) | Duplicate warning before saving, offering to use Sarah |
| D5 | Maria adds an expense: store supplies $27.35 with a receipt photo; later voids it with a reason | Net profit drops by **$27.35**, then goes back after the void. Voided line stays (no delete). A cashier sees only expenses she added |
| D6 | Owner opens Weekly sales, Monthly sales, Expenses & net profit, GST for this month; downloads PDF and Excel | Day totals add up to the week. Net profit = gross profit − expenses. GST net = collected − refunded − paid (C2 adds $152 paid, C3 takes back $38). PDF/Excel match the screen. Ayesha cannot open the profit report |

## Part E — When things go wrong (E2 and E5 stay manual)

| # | Story | Expected |
| --- | --- | --- |
| E1 | Offline: make a sale, card payment, email the invoice (simulate no internet) | Sale and payment work; email shows **queued**; uploads wait; when online they go out, no copies |
| E3 | Database stops (use the existing db-down switch), then comes back | Clear "database not connected" message, no sign-out; screens reload by themselves; Owner dashboard records the stop |
| E4 | Two browsers, two cashiers, both sell the **last** unit of the same item and confirm at the same moment | Only one sale goes through; the other is told it is no longer available. Two sales of different items get two numbers in a row |
