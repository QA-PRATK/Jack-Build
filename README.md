# Shop Billing: Windows desktop billing and inventory (India, GST)

Electron + React + TypeScript + Tailwind, a Node/Express API, and MongoDB (Mongoose).
The app runs fully offline on one PC. It starts its own local MongoDB (a single-node replica set, so
transactions work) and a localhost-only API inside the Electron process.

## Status

| Phase | Scope | State |
|---|---|---|
| 1-3 | Setup, schemas, owner registration/login, shop profile, dark mode | Done |
| 4 | Customers and suppliers: CRUD, search, credit warnings, history, ledger | Done, integration tested |
| 5 | Products: variants, price history, low-stock alerts | Done, integration tested |
| 6 | Purchases: multi-item entry, GST, stock-in, supplier balance, edit, cancel | Done, integration tested |
| 7 | Inventory: stock by product/brand/color/category, movements, adjustments, damaged stock, ledger check | Done, integration tested |
| 8 | Sales billing: GST by place of supply, split payments, credit, stock override, cancel | Done, integration tested |
| 9 | Invoice designs (live preview), printing, PDF, settings | Done. Print/PDF need a Windows test (see gaps) |
| 10 | Payments: customer and supplier, oldest-first allocation, advances, cancel | Done, integration tested |
| 11 | Returns: sales and purchase, partial, GST take-back, refunds, cancel | Done, integration tested |
| 12 | Dashboard (today, period, charts, outstanding, low stock) and 23 reports with search, print, PDF and Excel | Done, integration and screen tested |
| 13 | Backup and restore (password-protected option, automatic), users and roles, activity log, locked-down database, app key, rate limits | Done, integration and screen tested |
| 14 | Final testing and Windows packaging | Windows app built and checked; installer and Windows testing need a Windows PC (see below) |

Every sidebar entry is now a working module.

## Requirements

- Windows 10/11 (development also works on macOS/Linux, except packaging the .exe)
- Node.js 20 or newer

## Run in development

```bash
npm install
npm run dev        # starts dev database, API, Vite and the Electron window
npm run seed       # in a second terminal, once the API is up: loads demo data
```

Demo login after seeding: `demo@shop.test` / `Demo@1234` (shop ID 1001).

`npm run dev` uses `mongodb-memory-server` to run a persistent replica set in `.devdb`, so you do not
need MongoDB installed. The first run downloads a MongoDB binary (needs internet once).

## Other commands

```bash
npm test           # unit tests (money, GST, validation, invoices, reports) and screen tests
npm run smoke      # after `npm run build:node`: drives the compiled app end to end (needs MONGOD_BIN=path\to\mongod)

# Integration tests need a real MongoDB replica set (transactions). Without MONGO_URI they are skipped:
MONGO_URI="mongodb://127.0.0.1:27018/?replicaSet=rs0" npm test   # with `npm run dev:db` running
npm run typecheck  # TypeScript checks for the Node and React code
npm run build      # compile Node code and the React bundle
```

## Windows packaging (Phase 14)

**What exists.** The Windows app is assembled: `Shop Billing.exe` (Electron 32), the compiled server and screens, and the Windows build of MongoDB 8.3 with its runtime libraries. It is delivered as *Shop Billing (Windows app).zip*: extract it and double-click `Shop Billing.exe`. Nothing is installed; data goes to `%APPDATA%\Shop Billing`.

**What was checked.** The bundle's layout and the database program's dependencies (it is 64-bit and every library it imports is either bundled or part of Windows), the compiled code end to end against the locked-down database (`npm run smoke`), and all automated tests. **It has not been run on Windows.** Use `docs/WINDOWS-TEST-CHECKLIST.md`.

**What is missing.** The single-file installer (`Shop Billing Setup 0.1.0.exe`) could not be built in the environment used for development, because building a Windows installer from Linux needs Wine, which does not run there. On a Windows PC it is one command: see `docs/BUILDING.md`. The bundle was also built without Windows icon and version details embedded, so `Shop Billing.exe` shows the default Electron icon. The real build (`npm run dist` on Windows) embeds `build/icon.ico`.

## Architecture

```
electron/   main process: window, local mongod lifecycle, preload bridge
server/     Express API: config, middleware (auth, errors), models, modules/<name>/{routes,service}, utils
renderer/   React UI: pages, components, store (Zustand), api client
shared/     zod schemas and constants used by both server and UI
scripts/    dev database, seed data
```

## Rules the code follows

- **Money** is stored as integer paise and **quantities** as integer thousandths. No floating-point totals.
- **GST** is calculated per line, rounded per line, then summed. Inclusive and exclusive pricing are supported.
  CGST/SGST apply when the shop and buyer GSTIN state codes match, IGST otherwise. Totals are rounded to whole rupees.
- **Tenancy:** every business document has a `shopId`. The API takes `shopId` only from the signed JWT, never from the request.
- **Invoice numbers** come from an atomic per-shop, per-financial-year counter and are protected by a unique index.
- **Stock** changes only through `applyStock()` (server/modules/inventory/stock.ts), which updates the product balance and writes the stock ledger in the same transaction. Product edits can never change stock.
- **Purchases:** saving, editing or cancelling a purchase changes stock, the stock history and the supplier balance in one transaction. Edits keep the entry number and record before/after in the audit log. A purchase cannot be cancelled or shrunk if its goods have already been sold, or if payments or returns exist against it. A supplier's own invoice number can be entered once while active.
- **Customers/suppliers** with transactions cannot be deleted, only deactivated. Outstanding balances are kept in step with the opening balance.
- **Sales:** GST is worked out per line from the product's rate. CGST+SGST when the place of supply is the shop's state, IGST otherwise (buyer GST number, else the state chosen on the invoice). Whatever is not paid at billing becomes credit on the customer's account. A walk-in sale must be paid in full. Selling beyond stock needs an owner/manager override. An invoice is never edited: cancel it (stock and balance come back) and issue a new one.
- **Payments:** a payment either settles one chosen invoice/purchase or is applied to the oldest unpaid ones first. Anything extra is kept as an advance (the customer or supplier balance goes negative). Cancelling a payment reverses it exactly. An invoice or purchase with active payments or returns cannot be cancelled until those are cancelled.
- **Returns:** the credit note is proportional to what was charged, GST included, and many partial returns add up to exactly the original. The credit first reduces the unpaid balance; the rest is refunded in cash or kept as credit on the account. Goods returned to a supplier must still be in stock.
- **Reports:** one set of builders feeds the screen, print, PDF and Excel, so the numbers always agree. Excel files hold real numbers, dates and SUM formulas. The search box filters the exported file too. Profit is an estimate: sales (excluding GST, after returns) less the product's purchase price recorded on each invoice line when it was sold. It leaves out rent, wages and other expenses.
- **Users and roles:** the owner adds people as Owner, Manager or Cashier. A session is checked against the database on every request, so deactivating someone, changing their role or resetting their password ends their open sessions at once. You cannot deactivate yourself or remove the last owner. Only owners reach Users, Settings, Backup and the Activity log; the menu shows each role only what it may use.
- **Backups:** one `.sbbackup` file per shop: a gzip stream with a checksum, optionally encrypted with AES-256-GCM from a password (scrypt). A backup is read from a single database snapshot. A restore first checks the whole file (checksum, password, and that every record belongs to the shop), then saves a safety copy of the current data, then replaces the shop's data in one transaction, all or nothing. It can never touch another shop. On a new computer, "Restore from a backup file" on the sign-in screen rebuilds the shop, but never overwrites one that exists. Automatic backups run while the app is open (default daily, newest 10 kept) and are not password protected; copy backups off the computer.
- **Protecting the local service:** the API listens on 127.0.0.1 only, and answers only requests carrying a random key that Electron creates at start-up and gives to its own window. Sign-in, registration and restore-on-new-computer are rate limited. The bundled MongoDB requires a generated username, password and key file kept in the app's data folder, so other programs and other Windows users on the same PC cannot read it.
- **No hard deletes** for financial records. Cancelled documents keep their history.
- **Passwords** are hashed with bcrypt (cost 12). Accounts lock for 15 minutes after 5 failed sign-ins.
- **JWT secret** is generated per installation and stored in the app data folder.

## Keyboard shortcuts

`Ctrl+N` add a record on a list page, `/` jump to search, `Esc` close a dialog, `Ctrl+S` save a purchase or invoice, `Ctrl+P` save and print an invoice. In a purchase, Enter in the last price adds a row, and arrow keys + Enter pick from search results.

## Known gaps to be aware of

- **Printing and PDF are untested on real hardware.** The invoice HTML is generated and tested, and the Electron print/PDF bridge compiles, but it has not been run on Windows with a real printer. Thermal 58/80 mm output in particular needs a test on your printer.
- The Electron window and the Windows bundle have not been run on Windows, and the installer has not been built. See the Windows packaging section and `docs/WINDOWS-TEST-CHECKLIST.md`.
- The billing, reports, dashboard, payment and return screens are tested by rendering them in a simulated browser (jsdom) with the API mocked, but nobody has clicked through the real Electron window. The other screens (products, customers, purchases, inventory, designs, settings) are typechecked and built only.
- An advance paid by a customer is not applied automatically to their next invoice. It sits as credit on the account and shows in totals. Record the receipt against the new invoice when it is made.
- Invoices cannot be edited. Cancel and re-issue.
- The party ledger and the payment/return flows are tested to agree with each customer's and supplier's stored balance, but old data entered outside the app is not checked.
- Automatic backups are stored on the same computer and are not password protected. Copy a backup to a USB drive or cloud folder regularly; a backup on a dead disk is no backup.
- Changing someone's role signs them out so the new role applies on their next sign-in.
- The generated database password and key file are kept in the app's data folder (`%APPDATA%\Shop Billing`). Anyone who can read that folder as the same Windows user can read them. Use a Windows account password and disk encryption (BitLocker) on a shared PC.
- Report PDF and print use the same Electron bridge as invoices, so they need the same Windows test. Excel export uses a Save dialog in the app and a normal download in a browser.
- Profit uses each product's saved purchase price at the time of sale. If a product's purchase price was left at zero, profit on it looks too high.
- Receiving goods does not change a product's saved purchase price. Update it on the product if the new cost should become the default.
- Deleting a product is not offered. Products are deactivated so history stays intact.
- Shop ID and GST number cannot be edited after registration.
- No password reset yet, since the app is offline.
