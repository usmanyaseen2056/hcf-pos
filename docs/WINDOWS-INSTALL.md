# Windows main-PC installation (Phase 11)

Use this guide for the main Windows 11 PC. Back up all data before an upgrade. Only a Windows
administrator should run the installer. It creates no Windows user account and changes no power plan.

## 1. Prepare the PC

1. Choose the front-counter PC that staff switch on first.
2. Run Windows Update and restart when it asks.
3. Give the PC a fixed IP address in the router. Note it, for example `192.168.1.20`.
4. Get the package: build it on a Windows PC with [BUILD-ON-WINDOWS.md](BUILD-ON-WINDOWS.md) (a
   package built on the Mac lacks the Windows sign-in library). Put it in `C:\HCF-Install`, so
   that `C:\HCF-Install\HCF-POS\scripts\windows\install.ps1` exists.
5. Download the PostgreSQL 16 Windows `.exe` installer and the Node.js 22 `.msi` installer from their
official sites. The app downloads Chromium during installation for PDF printing, so the main PC
needs internet access during setup; normal sales do not need internet access.

> Screenshot placeholder: fixed-IP address in the router

## 2. Install

Open PowerShell **as administrator** and run (`-ExecutionPolicy Bypass` lets this one script run;
it changes no Windows setting):

```powershell
Set-Location C:\HCF-Install
powershell -ExecutionPolicy Bypass -File .\HCF-POS\scripts\windows\install.ps1 `
  -PackageDir ".\HCF-POS" `
  -PostgreSQLInstaller "C:\Install\PostgreSQL-16.exe" `
  -NodeInstaller "C:\Install\node-v22.msi" `
  -StartingInvoiceNumber 184 `
  -ShopLanCidrs "192.168.1.0/24"
```

Before it asks anything or changes anything, the installer checks the PC and stops with a plain
message if:

- another PostgreSQL is running or starts at boot ("Port 5432 is used by PostgreSQL …"): open
  `services.msc`, stop that service, set its Startup type to **Manual**, then run the command again;
- another program uses port 5432;
- Node.js is missing or not version 22 and no `-NodeInstaller` was given (with it, Node.js 22 is
  installed for you);
- Home Comfort POS is already installed (use `upgrade.ps1` instead).

The installer:

- asks you to **choose a password for the PostgreSQL superuser "postgres"** (at least 12
  characters, typed twice, nothing shown). **Write it down and give it to the Owner** to keep in a
  safe place: it is never saved on the PC, and only a restore asks for it;
- installs PostgreSQL 16, Node.js 22 and Chromium for PDF printing;
- creates the app's own database account **hcf_app**. It is not a superuser: it owns only the
  `hcf_pos` database and cannot open any other database or create accounts. The app, the upgrades
  and the nightly backups use it; its random password is kept only in the protected `.env`;
- creates the Windows service **hcfpos.exe** (shown as "HCF-POS" in the Services window), which
  starts at boot after PostgreSQL;
- asks nothing else unless you add email: `-SmtpHost smtp.example.com -SmtpUser shop@example.com
  -SmtpFrom shop@example.com` — then it asks for the email password (not shown while typing);
- applies database migrations and loads base-only data;
- starts the app sequence at the starting invoice number;
- creates the shop-LAN firewall rule restricted to the exact subnet you supplied;
- protects `.env`, secrets, uploaded data and backups from normal Windows users;
- restarts the app automatically after a failure;
- waits up to 2 minutes for the app to answer its health check, and only then says
  **"Installation finished"**. If the app does not answer, it shows the end of the app's log: send
  those lines.

**If the install stops half-way**, fix what the message says and run the same command again. The
PostgreSQL it already installed is reused: type the **same "postgres" password** as the first time.

Do not use the demo seed on the real PC.

> Screenshot placeholder: administrator PowerShell installation output

## 3. First run

Open `http://localhost:3000` on the main PC. The first-time setup is one page:

1. **The Owner**: full name, sign-in name, password, the name of this computer.
2. **Shop details**: business name, **GST registration number**, address, city, province, postal code
   (all required); phone, email, website and logo (optional, can be added later).
3. **First invoice number**: the number given to the installer is filled in. Check it; it can only be
   changed here, before the first invoice.

**Finish setup** signs the Owner in. Then, in **Settings**:

4. Business: the client's terms, "Payment due", and a separate logo for printing if there is one.
5. Users: create the Manager and Cashier users.
6. Backup: set the backup password and closing time.
7. Google Drive: connect it.

The first-run screen must not contain demo customers or demo products.

> Screenshot placeholder: first-time setup page

## 4. Other PCs and network isolation

On each other PC open Chrome or Edge and go to:

```text
http://192.168.1.20:3000
```

Create a desktop shortcut. Do not install PostgreSQL or the API on other PCs.

For the router:

1. Staff network: private/shop Wi-Fi, separate from guests.
2. Guest Wi-Fi: enable **Client isolation** and/or block guest access to the LAN.
3. Confirm a phone on guest Wi-Fi cannot open `http://192.168.1.20:3000`.
4. Confirm a staff PC can open it.
5. Give customers only guest Wi-Fi.

> Screenshot placeholder: router guest-network settings

## 5. Printers

Set each Windows PC to US Letter, 100% scale, default margins. Print one invoice and compare its
paper size and logo. The printer button produces a PDF; the browser print dialog controls the local
printer.

> Screenshot placeholder: US Letter printer setting

## 6. Verify the install

Run:

```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\windows\health.ps1
Get-Service hcfpos.exe
Get-Service | Where-Object Name -like 'postgresql-x64-16*'
```

The health script must exit with code `0`. Restart the main PC and verify both services start.
Sign in from all shop PCs and confirm invoice numbers stay in sequence.

As a normal Windows account, try to open `C:\HCF-POS\.env`, `C:\HCF-POS\secrets`,
`C:\HCF-POS\data`, `C:\HCF-POS\backups` and the PostgreSQL data folder. Access must be denied.

## 7. Upgrade

Copy the new package to the PC and run:

```powershell
powershell -ExecutionPolicy Bypass -File C:\HCF-POS\scripts\windows\upgrade.ps1 -PackageDir "C:\HCF-Upgrade\HCF-POS"
```

The upgrade stops the app, makes a database and data-folder backup, applies migrations, and starts
the app again. If the upgrade fails, restore the folder named `upgrade-backup-YYYYMMDD-HHMMSS`.

## 8. Restore

Use [RESTORE.md](RESTORE.md). A full restore should put sales, customers, photos and the logo back
within four business hours on the same or replacement PC.
