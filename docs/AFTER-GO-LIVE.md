# Ideas for after go-live

New features wait until after go-live unless the owner approves them (CLAUDE.md, speed rule 5).
Add each idea with the date, who asked, and one line on why.

| Date | Idea | Why / notes |
|---|---|---|
| 2026-11-28 | Store width, depth and height as numbers (not the text "W × D × H in") | Only if delivery planning or reports need to calculate with sizes. |
| 2026-11-28 | Narrower menu (icons only) on small screens | The Owner's Inventory list scrolls sideways a little on 1366-px screens when a set has several sizes. |
| 2026-12-03 | Supplier deposits / prepayments (pay before a bill, kept as supplier credit) | Owner decided "not before go-live" (Phase 08). Useful for special orders with a deposit. |
| 2026-12-03 | Goods in without a purchase order | Phase 08 receives only against a PO (make a quick PO first). |
| 2026-12-03 | Freight / landed cost on goods in | SRS 7 marks it [Pending]; would add freight to the average cost. |
| 2026-12-14 | Keep deposit on cancellation (non-refundable, per client terms) | Removed 2026-12-14; add back only if the client asks. |
| 2026-12-15 | **MUST FIX BEFORE THE FIRST UPGRADE:** the upgrade leaves an unencrypted database copy (`upgrade-backup-*\database.dump`) in the app folder | Audit 2026-12-13. Encrypt it like the nightly backup, or delete it once the upgrade is healthy (`scripts/windows/upgrade.ps1`). |
| 2026-12-15 | Cancelling a $0.00 invoice probably fails (a credit note must be above $0.00) | Audit 2026-12-13, not tried. Cancel it without a credit note (`invoices.service.ts`, cancel). |
| 2026-12-15 | Old rough estimates (before 2026-12-11) can still become a sale | Audit 2026-12-13. A new shop has none; remove the path once no old data can exist. |
| 2026-12-15 | Saving stock-count quantities is not in the Activity log | Audit 2026-12-13. Start, approve and cancel are logged; add a row on save (`inventory.service.ts`, saveCount). |
| 2026-12-15 | The database blocks deleting payments, refunds, credit notes and expenses, but not editing them | Audit 2026-12-13. Only the app's rules stop edits; add "frozen" triggers like the invoice has. |
