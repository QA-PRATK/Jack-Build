# Building the Windows installer

Do this once on a Windows 10 or 11 PC. It takes about ten minutes. You do not need Wine or any extra tools.

1. Install **Node.js 20 or newer** from nodejs.org.
2. Unzip the source (`shop-billing.zip`) somewhere like `C:\src\shop-billing` and open PowerShell there.
3. **Add the database program.** Copy everything from the `resources\mongod` folder of the *Shop Billing (Windows app)* zip into this project's `resources\mongod` folder. That is `mongod.exe` plus about 100 `.dll` files (MongoDB 8.3 for Windows and its runtime libraries).
   Or download *MongoDB Community Server 8.x, Windows, zip* from mongodb.com and copy `bin\mongod.exe` into the same folder. In that case also keep the Visual C++ runtime DLLs beside it, or tell customers to install the "Microsoft Visual C++ Redistributable" first.
4. Run:
   ```powershell
   npm ci
   npm test            # optional: 100+ tests run in a few seconds; the database tests are skipped without MONGO_URI
   npm run dist
   ```
5. The installer is `release\Shop Billing Setup 0.1.0.exe`. It lets the person choose the install folder and adds a desktop shortcut. Data is kept per Windows user in `%APPDATA%\Shop Billing`, so updating or reinstalling never touches it.

## Notes

- **Windows SmartScreen** will warn "Windows protected your PC" for an unsigned installer. Click *More info*, then *Run anyway*. To remove the warning, buy a code-signing certificate and build with the `CSC_LINK` and `CSC_KEY_PASSWORD` environment variables set.
- **Icon and name:** the icon is `build\icon.ico` (replace it with your own 256x256 icon). The product name and app ID are in `electron-builder.yml`.
- **Version:** change `version` in `package.json` before each release.
- **Running without installing:** `release\win-unpacked\Shop Billing.exe` runs directly; the *Shop Billing (Windows app)* zip is exactly that folder.
- **Updating a customer:** install the new version over the old one. Their data folder is untouched. Ask them to make a backup first (Backup and restore, Back up now).
