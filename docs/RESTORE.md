# Restoring a backup (Home Comfort POS)

For the Owner and the support technician. Target: the shop sells again within 4 business hours
on a replacement PC (SRS 14). **Practise this every 3 months on a spare PC.**

## What a backup is

One file, for example `HCF-backup-2026-12-03-2100.hcfbak`, made at closing time every day (or as
soon as the main PC is on again if it was off at closing), and when the Owner presses **Settings →
Backup → Back up now**. It holds **everything**: the database (sales, customers, stock, users, the
activity log …) **and** the data folder (product photos, logos, expense receipts). It is locked
with the **Owner's backup password**: without the password nobody can open it.

You find backups in three places:

| Where | Folder |
|---|---|
| The main PC | the backup folder shown in Settings → Backup (`daily\` = last 30 days, `monthly\` = one per month for 7 years) |
| The USB drive (if one is set up) | the USB folder shown in Settings → Backup |
| The Owner's Google Drive | `Home Comfort POS\Backups` (and `Backups\Monthly`) |

## Restore on the main PC (or on a new PC)

1. If the main PC broke: set up the new PC with the installer first (Phase 11 install guide),
   so PostgreSQL and the app are on it. Skip the first-run wizard.
2. Get the backup file:
   - from the backup folder or the USB drive, or
   - from Google Drive: open drive.google.com on any PC, open **Home Comfort POS → Backups**,
     right-click the newest file → **Download**, and copy it to the main PC (e.g. `C:\Restore\`).
3. On the main PC, open **PowerShell as administrator** (Start → type *PowerShell* → right-click →
   *Run as administrator*) and go to the app folder, for example:
   ```
   cd C:\HCF-POS
   ```
4. Run (put your file's name):
   ```
   powershell -ExecutionPolicy Bypass -File .\scripts\windows\restore.ps1 -BackupFile "C:\Restore\HCF-backup-2026-12-03-2100.hcfbak" -Replace
   ```
5. Type `RESTORE`, then the **backup password**, then the **PostgreSQL superuser password** that
   was written down when the app was installed on this PC (nothing shows while you type; neither is
   stored). On a new PC it is the one chosen when installing on that PC.
6. Wait for **"Restore finished"**. It stops the app, checks the whole file first, puts back the
   database and the data folder, and starts the app again. The old data folder is **kept** as
   `data.before-restore-…` (nothing is deleted).
7. Open the POS in Chrome, sign in as the Owner and check: the last invoices, a product photo,
   the logo on an invoice.
8. **On a new PC only:** Settings → Google Drive → **Connect Google Drive** again, and Settings →
   Backup → type the **backup password** again (the new PC cannot read the old PC's copies of them).

## Messages you may see

| Message | What to do |
|---|---|
| password authentication failed for user "postgres" | The PostgreSQL superuser password is wrong. Use the one written down when the app was installed on this PC. |
| The backup password is not right for this file. | Type it again. A backup made before the password was changed needs the old password. |
| The backup file is damaged / incomplete. | Use the backup of the day before, or the copy from another place (USB, Drive). |
| The database … already exists. … run it again with -Replace | Add `-Replace` (step 4) if you really want to replace what is there. |
| pg_dump was not found | Set `PG_BIN_DIR` in `.env` to PostgreSQL's `bin` folder, e.g. `C:\Program Files\PostgreSQL\16\bin`. |

## On a Mac (development)

```
pnpm db:up
pnpm --filter @hcf/api restore apps/api/backups/daily/HCF-backup-….hcfbak --replace
```

The automated test `apps/api/test/backup.test.ts` restores a backup into a fresh database and
folder on every test run and checks the data, a product photo and the logo.
