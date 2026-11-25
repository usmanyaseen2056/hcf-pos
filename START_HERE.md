# START HERE — Claude Code ke saath POS banana (Owner ke liye)

Ye folder (`hcf-pos`) poora project hai. Claude Code yahan code likhega; aap sirf **chalayenge aur test karenge**.

## 1. Pehli dafa setup (sirf aik dafa)

1. **Docker Desktop** chalu karein (upar menu bar mein whale ka icon "running" dikhaye).
2. **Terminal** kholein (Cmd + Space → "Terminal").
3. **Claude Code install** karein — ye command paste karke Enter dabayein:
   ```
   curl -fsSL https://claude.ai/install.sh | bash
   ```
   Phir naya Terminal window kholein aur `claude --version` likhein — number aaye to theek hai.
4. **Node.js 22 aur pnpm** (Claude Code ko kahein to woh bhi kar dega):
   ```
   brew install node@22
   corepack enable
   ```
   (Agar `brew` nahi hai to Claude Code se kahein: "Install Homebrew, Node 22 and pnpm for me, step by step.")
5. **GitHub par khali private repo** banayein: github.com → New repository → naam `hcf-pos` → **Private** → README/gitignore **na** lagayein → Create. Uska URL copy kar lein (jaise `https://github.com/<aap>/hcf-pos.git`).

## 2. Har phase kaise chalana hai

1. Terminal mein:
   ```
   cd ~/Documents/POS/Furniture/hcf-pos
   claude
   ```
2. Claude Code ko ye likhein (phase number badal kar):
   ```
   Read CLAUDE.md, then do docs/prompts/phase-00.md. My GitHub repo is <apna URL>.
   ```
3. Woh plan dikhayega aur kaam karega. Jab ijazat maange (command chalana, file likhna) to parh kar **Yes** karein.
   **Kabhi bhi** "delete database", "force push", ya `.env` GitHub par daalne ki ijazat na dein — pehle mujh se poochein.
4. Phase ke end par woh **"How to test this phase"** dega. Wahi checklist follow karein.
5. **Test ke baad mujhe (Claude chat mein) batayein**: kya theek chala, kya nahi — error ka screenshot ya text paste karein. Main bataunga Claude Code ko kya kehna hai.
6. Agla phase **naye session** mein: Claude Code mein `/clear` likhein, phir agle phase ka message.

> Koi phase skip na karein. Har phase pichle par khara hai.

## 3. Phases aur aap kya test karenge

| Phase | Kya banega | Aap kya check karenge |
|---|---|---|
| 00 | Project ka dhancha, black & gold shell | App khulti hai, saare menu items |
| 01 | Hisaab ka engine (GST, sets, rounding) | Saare tests pass, 100% coverage |
| 02 | Database rules + sample data | Database banta hai, sample products dikhte hain |
| 03 | Sign in, users, permissions, settings | Cashier ko Settings nazar na aayein, lock screen |
| 04 | Inventory, sets, Showroom/Warehouse | Set add karna, stock transfer, negative stock rukna |
| 05 | **POS: sale, payment, invoice** — pehla bada milestone | 1,776.71 wala bill, set bina sofa 1,989.46, cash 361.20 |
| 06 | Estimate, quotation, deliveries | Delivery done → driver ka expense khud |
| 07 | Returns, exchanges | Chair wapsi 795.78, exchange 68.14 |
| 08 | Purchases, suppliers | Maal aana, average cost |
| 09 | Expenses, reports, dashboards | Net profit, weekly/monthly reports |
| 10 | Cloud copy + backup | Internet band karke bhi dukaan chale |
| 11 | Mini PC par install, go-live | Teen PCs se aik saath sale |

## 4. Agar kuch kharab ho jaye

- Pehle Claude Code ko error paste karke kahein: "This error happened while testing: … Please fix it and tell me how to test again."
- Do dafa fix na ho to mujhe batayein.
- Code GitHub par mehfooz hai — koi bhi pichla version wapas aa sakta hai.

## Is folder mein kya hai

- `CLAUDE.md` — Claude Code ke pakke rules (wo khud parhta hai)
- `docs/srs.md` — poori requirements (Draft 1.2)
- `docs/schema.prisma`, `docs/Database_ERD.html` — database design
- `docs/calculations.md` — har hisaab ka formula aur test numbers
- `docs/database-rules.md`, `docs/design.md` — database ke rules, black & gold design
- `docs/screens/` — 53 approved screens
- `docs/prompts/` — har phase ki instruction
