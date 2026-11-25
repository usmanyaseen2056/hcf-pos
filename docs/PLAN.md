# 25 din ka plan — din ba din kaam aur testing

**Go-live: Fri 18 Dec 2026.** Pehli asal sale: Fri 4 Dec. Har phase tabhi shuru hoga jab pichle ki testing pass ho.
Har phase ki poori testing list us ki file mein neeche "Owner's test checklist" mein hai: `docs/prompts/phase-XX.md`.

## Din ba din

| Din | Tareekh | Kaam (phase file) | Aap ki testing |
|---|---|---|---|
| 1 | Tue 24 Nov | Phase 00 — project ka dhancha, black & gold shell (`phase-00.md`) | App khulti hai, 13 menu items, "Database: connected", `pnpm test` pass, GitHub Actions hara |
| 1–2 | Tue/Wed | Phase 00-B — Windows readiness (`phase-00b.md`) | GitHub Actions: Ubuntu **aur** Windows dono hare |
| 2 | Wed 25 Nov | Phase 01 — hisaab ka engine (`phase-01.md`) | Saare tests pass (1.1 … 14), coverage 100% |
| 3 | Thu 26 Nov | Phase 02 — database rules + sample data (`phase-02.md`) | `pnpm db:reset` chale, sample products/customers dikhen. **Client sign-off.** |
| 4–5 | Fri 27 – Sat 28 Nov | Phase 03 — sign in, users, permissions, settings (`phase-03.md`) | Cashier ko Settings na dikhen, 5 ghalat password → lock, 10 min → lock screen. **Products ki Excel aaye.** |
| 6–7 | Sun 29 – Mon 30 Nov | Phase 04 — inventory, sets, Showroom/Warehouse (`phase-04.md`) | Set add, stock transfer, stock minus na ho, cashier ko cost na dikhe, Excel import |
| 8–11 | Tue 1 – Fri 4 Dec | Phase 05 — POS sale, payment, invoice (`phase-05.md`) | Bill 1,692.10 / 84.61 / 1,776.71; set bina sofa 1,989.46; cash 361.19 → 361.20, change 18.80; 20% discount → PIN. **Gate: pehli asal sale.** |
| 12–13 | Sat 5 – Sun 6 Dec | Phase 06 — estimates, quotations, deliveries (`phase-06.md`) | Estimate → quotation → invoice; delivery done → $60 expense khud |
| 14–15 | Mon 7 – Tue 8 Dec | Phase 07 — returns, exchanges (`phase-07.md`) | Chair wapsi 795.78; exchange 68.14; window ke baad block |
| 16–17 | Wed 9 – Thu 10 Dec | Phase 08 — purchases, suppliers (`phase-08.md`) | Average cost 740.00; supplier balance |
| 18 | Fri 11 Dec | Phase 09 — expenses, dashboards (`phase-09.md`) | Expense add → net profit kam. **Faisla: cloud wala hissa abhi ya baad mein.** |
| 19 | Sat 12 Dec | Phase 09 — weekly, monthly, GST, net profit reports | Report totals aapas mein milen. **Windows mini PC, UPS, printer dukaan mein.** |
| 20 | Sun 13 Dec | Phase 10 — backup + restore, cloud agar waqt ho (`phase-10.md`) | "Back up now" → drive par file; restore guide se data wapas |
| 21–22 | Mon 14 – Tue 15 Dec | Phase 11 — Windows server par install (`phase-11.md`) | PC restart → app khud chale; 3 PCs se aik saath sale; printer |
| 23 | Wed 16 Dec | Asal data import + staff training | Client products/stock check kare |
| 24 | Thu 17 Dec | Parallel run + fixes | Purane hisaab se farq zero |
| 25 | Fri 18 Dec | Parallel run + client sign-off | **GO-LIVE** |

## Client se kab kya chahiye

| Kab tak | Kya |
|---|---|
| Thu 26 Nov | SRS + screens par sign-off; GST number, business details, logo |
| Sat 28 Nov | Products ki Excel list (colors, sets ke pieces, cost, price, Showroom/Warehouse stock) |
| Mon 30 Nov | Accountant: costing method, GST kab report ho, records kitne saal |
| Thu 3 Dec | Return policy text, store credit, deposit policy, delivery charge refund, set price rule |
| Sat 5 Dec | Estimate/quotation ki legal wording; delivery people ki list |
| Wed 9 Dec | Suppliers ki list; purane customer baqaya aur supplier bills |
| Sat 12 Dec | Windows mini PC, UPS, external drive, Letter printer; cloud provider |
| Mon 14 Dec | Training ke liye staff ka waqt (16 Dec) aur parallel run (17–18 Dec) |

## Har phase ka tareeqa
1. Claude Code ko: `Read CLAUDE.md, then do docs/prompts/phase-XX.md. Show me your plan first and wait for my OK.`
2. Plan Claude (chat) ko bhejein → OK milne par Claude Code ko "go ahead".
3. Phase ke end par "How to test this phase" chalayein → nateeja Claude ko bhejein.
4. Pass → `/clear` → agla phase.
