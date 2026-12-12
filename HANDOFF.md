# HANDOFF — review & testing notes

Owner writes Roman Urdu; reviewer replies short Roman Urdu. Prompts for Claude Code: short English.
Test in the built-in browser at http://localhost:5173 (owner runs `pnpm dev` on the Mac).

## State (2026-12-08)

- Last commit: bd944c0. Big uncommitted work: SetItem sets (2026-12-07) + Phase 11 Windows go-live (CHANGELOG 2026-12-08).
- Full test run 2026-12-08 05:50 (before Phase 11 files were added):
  - typecheck OK; core 187/187; API+DB 296/296.
  - lint FAIL: 8 unused vars in apps/web/src/inventory/ProductFormPage.tsx (old set form leftovers).
  - prettier FAIL: 7 files (SetDialog.tsx, InventoryPage.tsx, ReturnsPage.tsx, SetDialog.test.tsx, check.test.ts, inventory.test.ts, sets.test.ts).
  - web unit: 9 fail, all ProductFormPage.test.tsx (tests still expect the old set form).
  - e2e: 24 pass, 4 fail, 18 not run. Fails: inventory.spec "Add piece"; sales.spec "Remove Sofa"; set-form-photo "Add product — set" heading; set-pieces-pos POST set → 400.

## Open items

1. Update old set tests (web + e2e) to the new SetItem form; remove leftover code; run prettier.
2. Phase 11 is being built with GitHub Copilot (owner, 2026-12-08). When owner says done: review it against docs/prompts/phase-11.md + CLAUDE.md rules, run full suite (lint, typecheck, test, e2e), test in browser.
3. Browser testing of the new set form not done yet.

## Notes

- test-results/hcf-src.tgz = reviewer's copy archive (git-ignored), safe to delete.

## Client change requests (2026-12-08) — prompt given to owner for Claude Code, after Phase 11 commit

1 add category from Inventory dropdown · 2 duplicate delivery line on New sale (bug) · 3 remove one piece (e.g. 1 of 4 chairs) in cart, total updates · 4 rename buttons "Quotation"/"Estimate" · 5 supplier payments history (amount, date, method) · 6 supplier "Add file" (PDF/Word/Excel) attachments · 7 supplier shows Company name, not person name · 8 delivery companies master data, chosen on invoice/delivery note · 9 invoice vs CRA GST invoice requirements · 10 bigger product photos on New sale (22" screen) + click to enlarge.
To review when done: all 10 in browser.
Verified against code (13:25): sale creates max 1 delivery (sales.service 279-293) → item 2 needs owner steps/screenshot. POS tiles have NO photos (no <img> in apps/web/src/sales) → item 10 = add photos. Delivery person/company already selectable (DeliveriesPages, InvoicePage); delivery note prints free-text "Delivered by". SetDialog already allows "3 of 4" before adding (allowPieceRemoval + SET_PIECE_REMOVE). Category create API: POST settings/categories. Item 9 waiting for owner.

## Claude Code report 14:12 — client items 1-8,10 done, NOT committed

Unit all pass (core 187, API 314, web 80). e2e: 7 fail = 4 old set tests + 3 sign-in (Phase 11 rate limit).
Checked: one Fulfilment per sale matches NewSale.dc.html; quick-add category uses PRODUCTS_MANAGE (new POST /categories).
Open: mixed pickup+delivery in one sale no longer possible (owner to decide); item 9; browser review of all items.

2026-12-09: Supplier Add file EXISTS but at bottom of supplier ledger (owner could not find). Prompt given: header button + tabs Ledger|Bills|Payments|Files. Names show "[Supplier A]" brackets - check. Also delivery time block too tall - prompt given (slots + custom).

2026-12-11 owner decisions: Quotation merged into one fixed-price "Estimate"; Walk-in removed (name+phone on every sale); Finance = new payment method, pending "to collect from finance company" until received. Prompts given. Customer search A-Z + name-start; Take payment: hide Already paid when 0, Split payment button. Address suggestions: code exists, ADDRESS_SUGGEST_URL not set in .env.

## 2026-12-11 owner decisions (prompt given)

- Only "Estimate" (fixed price, valid-until, signature); Quotation removed (old rows kept).
- Walk-in removed: every sale needs customer name + phone.
- New payment method FINANCE: invoice paid; "Finance to collect" list + dashboard card; Mark received. Financed sale: no returns; worst case store credit only, Owner approval (client 2026-12-11).
- Earlier prompt: customer search A→Z + name-start match; Take payment hide "Already paid" when $0 + Split payment rows.
- Address suggestions: code exists, OFF (ADDRESS_SUGGEST_URL not in .env). Prompt given to enable by default (photon, Canada bias).
- 13:56 FINAL combined prompt given (search, take payment, address, estimate, no walk-in, finance).
