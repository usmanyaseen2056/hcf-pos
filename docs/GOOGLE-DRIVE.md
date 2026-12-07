# Google Drive set-up (once, about 15 minutes)

For the support technician, with the Owner next to you. Agreed with the Owner on 2026-12-03:
**the Owner's own Google account, "In production" status, Drive "file" access only, and the
"type a code at google.com/device" sign-in.** No cost, no domain, no server.

## Why this set-up keeps working

- In **Testing** status Google throws the connection away after 7 days, so the app would need
  reconnecting every week. In **In production** status it does not.
- The app asks only for **drive.file**: it sees and changes only the files it made itself
  (the "Home Comfort POS" folder), nothing else in the Owner's Drive.
- The Owner can still be asked to connect again if: he removes the app's access in his Google
  account, the connection is not used for 6 months, or Google resets it. The Owner dashboard then
  shows **"Google Drive must be connected again"**; reports and backups wait on the main PC
  meanwhile, nothing is lost.

## Steps (in the Owner's Google account)

1. Open https://console.cloud.google.com and sign in **with the Owner's Google account**.
2. Make a project: top bar → project list → **New project** → name `Home Comfort POS` → Create.
3. **APIs & Services → Library** → search *Google Drive API* → **Enable**.
4. **APIs & Services → OAuth consent screen** (Google Auth Platform):
   - App name `Home Comfort POS`, support email = the Owner's email, audience **External**.
   - Data access / scopes: add `.../auth/drive.file` only.
   - Audience: press **Publish app** so the status is **In production** (not Testing).
5. **Credentials → Create credentials → OAuth client ID** → type **TVs and Limited Input devices**
   → name `Main PC` → Create. Copy the **Client ID** and **Client secret**.
6. On the main PC, add them to the `.env` file in the app folder (never in git, never emailed):
   ```
   GOOGLE_CLIENT_ID=…apps.googleusercontent.com
   GOOGLE_CLIENT_SECRET=…
   ```
   and restart the app's service.
7. In the POS, as the Owner: **Settings → Google Drive → Connect Google Drive**. A code appears.
   On a phone or PC open **google.com/device**, sign in as the Owner, type the code, press
   **Continue** and **Allow**. If Google shows "Google hasn't verified this app", press
   **Advanced → Go to Home Comfort POS**: it is the Owner's own app.
8. The page shows the account as connected. Press **Upload now**: the "Home Comfort POS" folder
   appears in the Owner's Drive with Reports, Re-stock and (after the next backup) Backups.
9. In **Settings → Backup**, set the **backup password** with the Owner and make sure he writes
   it down and keeps it away from the shop.

## Trying the screens without Google (development)

In `.env`: `DRIVE_MODE=folder` and `DRIVE_FOLDER=/some/folder`. "Connect" then needs no code
and the files go into that folder exactly as they would go into Drive.
