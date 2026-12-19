# Go-live checklist — the client's main PC

Print this page and tick each box. Details are in `WINDOWS-INSTALL.md` and `RESTORE.md`.

**Shop:** Home Comfort Furniture · **Date:** ____________ · **Done by:** ____________

## Before the visit

- [ ] On the Windows test laptop: build the package with `docs/BUILD-ON-WINDOWS.md`, install it
      there and test it (sign-in, a sale, the invoice PDF opens). Put `HCF-POS.zip` on a USB stick.
      Not a package built on the Mac.
- [ ] Also on the stick: the **PostgreSQL 16** Windows `.exe` installer and the **Node.js 22** `.msi`.
- [ ] Written down: starting invoice number ______, GST number ______, website ______,
      shop network (e.g. `192.168.1.0/24`) ______, email settings (optional).
- [ ] The client's terms text (for Settings → Return & exchange policy).

## On the main PC (the front-counter PC staff switch on first)

- [ ] Windows Update done, PC restarted.
- [ ] Router: this PC has a **fixed IP**, e.g. `192.168.1.20` → ____________
- [ ] Zip extracted to `C:\HCF-Install` (so `C:\HCF-Install\HCF-POS` exists); PowerShell opened
      **as administrator**.
- [ ] Install command from `WINDOWS-INSTALL.md` section 2 run with the real **starting invoice
      number** and shop network.
- [ ] **PostgreSQL superuser password** chosen when asked, written down, handed to the Owner
      (sealed envelope). It is not saved on the PC; only a restore asks for it.
- [ ] It ends with **"Installation finished"** and the service name `hcfpos.exe`.
- [ ] `powershell -ExecutionPolicy Bypass -File .\scripts\windows\health.ps1` → **"HCF POS is healthy"**.

## First-run setup (Chrome on the main PC: `http://localhost:3000`)

- [ ] First-time setup page filled in: Owner, business name, address, phone, email, **website**,
      **GST number**, logo, **first invoice number** ______ (checked twice).
- [ ] Separate logo for printing uploaded, if there is one; **Return & exchange policy** = the client's terms.
- [ ] **Payment due** (default "On receipt") checked with the Owner.
- [ ] Users and PINs for the staff; backup password set (Owner keeps it).
- [ ] Google Drive connected (Settings → Google Drive).
- [ ] No demo customers or products are there.

## Restart test

- [ ] **Restart the PC.** Without signing in to Windows, the POS opens from another PC within about
      2 minutes.

## Security

- [ ] As a normal (non-administrator) Windows user, open `C:\HCF-POS\.env`, `data`, `backups`,
      `secrets` and `PostgreSQL` → each says **"Access denied"**.
- [ ] No new Windows user accounts; power settings unchanged.

## Other PCs and the network

- [ ] Each PC: Chrome or Edge → `http://192.168.1.20:3000` → desktop shortcut made.
- [ ] A phone on **guest Wi-Fi** cannot open that address; a staff PC can.

## Printing and selling

- [ ] Each printer set to **US Letter, 100%**. One invoice printed from every PC.
- [ ] The invoice looks like the client's old one: logo, INVOICE, Bill to, Payment Due, Amount Due,
      GST number, payment lines, terms.
- [ ] Two PCs press **Confirm** at the same moment → two invoice numbers, in order.
- [ ] One real payment by each method the shop uses (card, e-Transfer, cash, Finance).
- [ ] Internet cable unplugged: a sale still works. Plugged back in.

## Backup and restore

- [ ] Settings → Backup → **Back up now**: the file is on the main PC and in the Owner's Google Drive.
- [ ] One **test restore** done with `RESTORE.md` (backup password + PostgreSQL superuser password).
      Time taken: ______ (must be under 4 hours).
- [ ] Next morning: the Owner dashboard shows **no "backup missed"** alert.

**Signed off (Owner):** ____________________ **Date:** ____________
