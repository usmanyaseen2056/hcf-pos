# Build the Windows package on a Windows PC

The package for the shop's main PC must be built **on Windows**: it carries Windows-only parts
(for example the sign-in password library). A package built on the Mac does not work on Windows.
Use the Windows 11 test laptop. It needs internet. About 20–30 minutes the first time.

## 1. Once: install Node.js 22

1. Download the **Node.js 22 LTS** Windows installer (`.msi`, x64) from https://nodejs.org/en/download.
2. Run it and keep the default choices.

## 2. Get the code

1. On GitHub, open the repository, choose the branch (for example `windows-package`, later `main`),
   then **Code → Download ZIP**.
2. Right-click the zip → **Extract All…** → type `C:\` → **Extract**.
   You get a short folder such as `C:\hcf-pos-windows-package`. Keep the path short: a long one
   (for example inside Downloads) can be too long for Windows.

## 3. Build

1. Start menu → type **cmd** → right-click **Command Prompt** → **Run as administrator**.
2. Type these lines one at a time, each followed by Enter (use your folder name in the first line):

   ```bat
   cd /d C:\hcf-pos-windows-package
   corepack enable
   pnpm install
   pnpm deploy:windows
   ```

   - `corepack enable` sets up pnpm. If it asks to download pnpm, type `Y`.
   - `pnpm install` takes a few minutes. Warnings are fine; it must end without `ERR_`.
   - `pnpm deploy:windows` ends with **"Windows package ready: …\dist\windows\HCF-POS"**.

3. Check that the Windows sign-in library is in the package:

   ```bat
   dir dist\windows\HCF-POS\apps\api\node_modules\@node-rs
   ```

   The list must show **`argon2-win32-x64-msvc`**.

## 4. Copy the package

```bat
robocopy dist\windows\HCF-POS C:\HCF-Install\HCF-POS /E /NFL /NDL
```

(The folder has about 23,000 files; `robocopy` is much faster than copying in Explorer.)
Then install with [WINDOWS-INSTALL.md](WINDOWS-INSTALL.md), section 2: the command runs from
`C:\HCF-Install` and uses `.\HCF-POS\scripts\windows\install.ps1`.

For the shop's main PC, put it on a USB stick as one zip (copying 23,000 small files to a stick
is slow):

```bat
tar -a -c -f C:\HCF-Install\HCF-POS.zip -C dist\windows HCF-POS
```

On the main PC: right-click `HCF-POS.zip` → **Extract All…** → `C:\HCF-Install`.

## 5. Test on the laptop before the shop

After installing on the laptop (WINDOWS-INSTALL.md), check:

1. The first-time setup page opens at `http://localhost:3000` and you can sign in.
2. A sale can be made (any product or a service such as Assembly).
3. **The invoice PDF opens** (Print / PDF on the invoice page).
4. `powershell -ExecutionPolicy Bypass -File C:\HCF-POS\scripts\windows\health.ps1` says
   **"HCF POS is healthy"**.

If a step fails, send the last lines of the newest file in `C:\HCF-POS\logs`.

## Later versions

Download the new ZIP, extract it to a new short folder, run section 3 again, and follow
WINDOWS-INSTALL.md section 7 (Upgrade) with the new `dist\windows\HCF-POS`.
