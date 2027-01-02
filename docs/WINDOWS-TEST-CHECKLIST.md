# Windows test checklist

The software was tested with automated tests (server, database, screens) and an end-to-end smoke test of the compiled app on Linux. It has **not** yet been run on Windows, with a printer, or with real hardware. Please go through this list on a real Windows PC and note anything that does not behave as written.

## Start up
- [ ] Extract the app (or run the installer) and start **Shop Billing**. The first start takes 10 to 30 seconds while the database sets itself up. A window opens with the sign-in screen.
- [ ] Close and start again. The second start is quicker, and nothing asks for a password.
- [ ] Start it twice. The second copy should not open a second window.
- [ ] Look in `%APPDATA%\Shop Billing`. You should see `db`, `db.key` and `db-credentials.json`.

## Shop and people
- [ ] Register a shop (try a wrong GST number and a 3-digit shop ID: both should be refused with a clear message).
- [ ] Sign out and in. Try a wrong password 5 times: the account should lock for a few minutes.
- [ ] Users: add a Manager and a Cashier. Sign in as each. The Cashier menu should show no Purchases, Payments, Reports, Settings, Users or Backup.
- [ ] Deactivate the Cashier while they are signed in on another window: their next click should return to sign-in.

## Everyday work
- [ ] Add a supplier, a customer in another state (with a GST number), and two products (different GST rates).
- [ ] Purchase: receive stock from the supplier, part paid. Check the stock went up and the supplier balance is right.
- [ ] Billing: make a credit invoice to the other-state customer. The screen and printed bill should show IGST, not CGST/SGST. Check the total to the paisa on a calculator.
- [ ] Billing: a walk-in cash sale. An unpaid walk-in sale must be refused.
- [ ] Try to sell more than is in stock: refused for a cashier; an owner can tick the override.
- [ ] Receive a part payment against the invoice. Check the customer's balance.
- [ ] Return one item from the invoice. Check stock, the credit note and the balance.
- [ ] Cancel an invoice. Stock and balance come back; the number is not reused.

## Printing (needs your printers)
- [ ] Invoice design: change the logo, title and columns; the live preview should follow.
- [ ] Print an A4 invoice to a real printer. Check margins, the logo, the totals and "amount in words".
- [ ] Download the invoice as PDF and open it.
- [ ] Make a 58 mm or 80 mm design and print on the thermal printer. Check nothing is cut off. (This is the least tested part.)
- [ ] In Settings, choose the printer. Then "Print" should go straight to it without a dialog.

## Reports
- [ ] Dashboard: today's sales and profit agree with your test invoices.
- [ ] Reports: open Monthly sales, GST by rate, Customer outstanding and a customer ledger. Use the date filter and search.
- [ ] Each report: Print, PDF, and Excel. Open the Excel file; totals should be formulas and numbers should not be text.

## Backup and restore
- [ ] Back up now (once with a password, once without). Use "Save a copy" to put one on a USB drive.
- [ ] Make a new invoice. Restore the backup. The new invoice should be gone, everything else the same. A "before a restore" backup should appear; restoring that brings the new invoice back.
- [ ] Try a wrong shop ID and a wrong password: nothing should change.
- [ ] **New computer test:** on another PC (or after deleting `%APPDATA%\Shop Billing`), start the app, choose "Restore from a backup file" on the sign-in screen, pick the USB copy, then sign in with your old email and password. Everything should be back.
- [ ] Leave the app open past the automatic backup time and check a new "Automatic" backup appears.

## Security
- [ ] From a second Windows user account on the same PC, try to open `%APPDATA%\Shop Billing` of the first user (should be refused by Windows).
- [ ] Open a browser to `http://127.0.0.1:4848/api/health`. It should say the request did not come from the app.
- [ ] Activity log (owner): sign-ins, invoices, payments, backups and restores are recorded, with no passwords.

## Uninstall and reinstall
- [ ] Uninstall. Your data folder stays. Reinstall: you should still be able to sign in, and all records are there.
