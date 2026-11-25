# Design system — black & gold

Match the approved mock-ups in `docs/screens/`. Implement these tokens as CSS variables in `apps/web`.

## Colours

| Token | Hex | Use |
|---|---|---|
| `--bg` | `#FAF7F0` | page background (cream) |
| `--surface` | `#FFFFFF` | cards, tables, inputs |
| `--line` | `#E6DFCF` | borders |
| `--ink` | `#141414` | main text |
| `--muted` | `#5E5A52` | secondary text (passes 4.5:1 on white) |
| `--sidebar` | `#0F0F0F` | left menu, login logo |
| `--gold` | `#C9A55C` | logo, active menu item (black text on it), card top border |
| `--accent` | `#8A6A28` | primary buttons (white text, 5:1), links, selected states |
| `--accent-dark` | `#6E5420` | hover |
| `--accent-soft` | `#F3EBD9` | selected background |
| `--ok` / `--ok-soft` | `#1D6B36` / `#DFF1E5` | paid, done, profit |
| `--warn` / `--warn-soft` | `#9A4A08` / `#FCEBD9` | balance due, low stock |
| `--danger` / `--danger-soft` | `#A8211A` / `#FBE4E2` | out of stock, cancel |
| `--info` / `--info-soft` | `#1D4ED8` / `#E3EAFB` | notices, scheduled |

## Type

- Headings (h1, h2, logo "HCF"): **Libre Baskerville** 700, fallback Georgia, serif.
- Everything else: **Inter** 400/500/600/700.
- Sizes: page title 24px, card title 19px, body 15–16px, small 13px. Nothing below 12px.

## Components

- Sidebar: black, "HCF" in gold serif, "HOME COMFORT FURNITURE" small caps white, gold divider; items 42px high; active item gold background with black text.
- Cards: white, 1px `--line` border, **4px gold top border**, radius 12px, padding 20px.
- Buttons: height 44px (52px for main actions), radius 10px. Primary = `--accent` with white text. Secondary = white with border. Danger = white with red text.
- Inputs: 44px high, 16px text, visible label above, gold focus ring.
- Pills: rounded, 13px, coloured soft background + strong text.
- Tables: header row `#FAF9F6`, numbers right-aligned, wide tables scroll horizontally.
- Totals blocks always in this order: Items → Discount → Delivery → **Subtotal → GST 5% → Total**.
- Touch targets ≥ 44px; keyboard focus always visible; works at 1280px and down to tablet width.

## Printed documents (US Letter, 8.5 × 11 in)

Invoice, Payment receipt, Estimate, Quotation, Credit note, Delivery note, Monthly report — see the
matching `*Print.dc.html`, `Invoice.dc.html`, `Receipt.dc.html`, `CreditNote.dc.html`,
`DeliveryNote.dc.html` mock-ups. Every document shows the GST registration number.
Optional 80 mm receipt: `ThermalReceipt.dc.html`.
