# Accounting and School modules

The app uses the existing TanStack Start client and Supabase Auth. There is no inventory module.

## Run locally

Use Node 24 and the existing Bun lockfile with `bun install --frozen-lockfile`. Configure `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY` in an ignored .env.local for local development. Use the public browser key only. Run `npm run dev`. For checks use `npx tsc --noEmit`, `npm test` and `npm run build`.

For a fresh Supabase instance apply the numbered SQL files in database from 001 through 025 once each, in order, with each script in a transaction. For a database already at 016, take a verified backup and rehearse 017–025 against a staging copy before updating the live database and releasing the matching client. Refresh older browser sessions. The private school schema is intentionally separate from public. Only the public.school_erp RPC is needed by the client. The app uses company membership checks in the private dispatcher. Authenticated users have no direct write grants on the accounting tables.

Run database/checks.sql as database owner in a test project in a single SQL session. The transaction rolls back the temporary users, company and posting tests. It exercises isolation, preview, partial payment, duplicate requests, closed periods, unbalanced journals, direct control account posting and reversals.

## Posting integrity

Apply 012 in one transaction. It takes a short write lock and fails on lock contention after three seconds. The existing dispatcher still authorizes requests, locks the company and checks the posting rules. Use the public RPC for all posting operations. Keep the document-to-receipt constraint deferred until the posting finishes.

Each new posting stores an immutable result in the same transaction as the document. Its lines, subledgers and reversal links are checked against the persisted records. Posted batches must match the attached documents and amounts. Review metadata can change without changing the entry number. A correction requires a reversal.

After a network failure, resend the exact same request with the same request ID and user. The server returns the saved posting result, even after later settlements or reversals. For documents posted before 012, only the number and amount are available on retry. Historical rows receive a seal without reconstructing past open balances. The seal timestamp for those rows is the migration time. Use the document posting timestamp for audit reports.

Run database/integrity_checks.sql as the database owner in a separate test session after database/checks.sql. Both scripts roll back. The second tests replay, wrong-user and changed-body requests, missing or mismatched results, late writes, renumbering and a balanced reversal against the wrong account.

## First posting

1. Register, verify your email and set up the company and its financial year. This creates a twelve-month period and an INR chart. Company access requires membership.
2. Review Accounting → Number Series and Posting Groups. The standard chart works without school setup.
3. Use Receivable → New Customer, then New Customer Invoice. Choose an income account, enter the amount and review the posting before confirming.
4. Select Receive Payment on the posted invoice. Choose a bank or cash account and enter the actual amount received. Review and post, then print the receipt. This records money already received and does not charge a payer.
5. Reconcile Open Invoices with trade receivables and unapplied customer journals. Use Accounting → Trial Balance to review balances. Before reversing an invoice, unapply any matched credits or reverse the incorrect settlements.
6. Owners manage company membership and permissions under Accounting → User Setup.

## Accounts payable and receivable

1. Review Accounting → Posting Groups. TRADE-AR maps customer invoices to 110300. TRADE-AP maps vendor invoices to 210100. Owners can designate additional unused asset or liability accounts. New control accounts start with direct posting off.
2. Create a vendor with payment terms. Select Purchase Invoice and enter a unique supplier invoice number and one or more expense or asset lines. The posting preview debits the selected accounts and credits payables. Use Pay Vendor on a posted purchase for partial or full settlement. The Payment Journal records a payment already made.
3. Customer invoices debit receivables and credit the selected income accounts. Applying a receipt debits cash or bank and credits receivables. Payments and receipts always settle the original control account, even if the master’s group has changed. Reverse applied settlements before reversing their invoice.
4. Customer and vendor ledger amounts follow the G/L debit-positive convention. A payable invoice is negative on the ledger. Vendor balances and aging present the amount owed as positive.
5. Use Accounting → Control Account Reconciliation to compare open invoices, signed ledger movements and control totals. Earlier manual journals stay visible as unlinked entries. Review these individually even if their net is zero. The aging report reconstructs open amounts through the cutoff, excluding reversals effective by that date. Pre-upgrade student fees use their posting date as the due date.
6. In the ledger, select a source number to open its card or a document number to see applications and accounting lines. The bookmark action stores personal filter preferences in this browser. Use Alt+Q to find lists, reports and actions.

## Journals and approvals

1. Use Accounting → General Journals for a balanced, multi-line G/L voucher. Enter a posting date and description. The worksheet shows the number of lines, the current balance and the total balance. Save an incomplete batch and resume from Journal Batches. The revision check protects another user's changes.
2. Choose Customer or Vendor to use the appropriate posting group. For a cash or bank settlement, choose the applicable receipt or payment document type and an open item.
3. For a single customer or vendor, enter the bank or cash account and payment total. Apply Oldest First allocates in due-date order. Adjust individual lines to match remittance advice. These journals allocate the full payment. Use Open Entries for an advance before an invoice exists. Each applied amount creates a separate receipt or payment number within one register. No money is transferred by the application.
4. Save, then Preview Posting. Review all entries. Post Batch commits the entire batch together. Each batch accepts up to 100 lines. An accountant can optionally choose Send for Approval. While pending, an owner other than the submitter must approve and post. The submitter or an owner can reopen it. This does not enforce review on all postings.
5. Use G/L Registers to drill into a posted batch or find individual documents. Corrections use the existing document reversal workflow.

## Financial reports and lists

Trial Balance shows signed opening balances, movement and separate closing debits and credits. Profit & Loss uses period activity. Balance Sheet carries the cumulative result into equity. Use Cash & Bank Book for liquid account movements. Dates are inclusive. Select an amount for the account ledger and relevant date range. The ledger shows both sides of the account. Report CSV values are rupees.

Choose Columns on a ledger to tailor its display and CSV export. Pin the first column for horizontal scrolling. Use field filters such as INV*|REC*, =MAIN, <>0 or 100..500. Monetary filters use rupees. Save views per browser, company, user and ledger.

## Navigation

The app opens the company’s books directly. Use **Purchase** for new and posted supplier invoices and vendor cards. **Accounting** contains the chart of accounts, G/L, journals, cash, bank, financial reports and configuration. **Receivable** contains customer accounts, invoices, customer ledger entries and receipts. **Payable** contains vendor ledger entries, open bills and payments. **School** contains student records, fee heads and operational charges.

Tell Me (Alt+Q) searches a fixed catalogue of lists, reports and actions. GL opens General Ledger Entries and COA opens Chart of Accounts. Search individual documents and party numbers using the search or filters on the relevant list.

## Customising accounting

Use Accounting → Accounting Settings or Customise on Finance. My workspace saves each user's period, shortcut order, home sections and pinned account balances per company. Restore defaults takes effect on save. Company defaults and Journal templates are shared across that company and require an owner. Use these tabs to change report wording, select a default cash or bank account for receipts and payments, or define debit and credit pairs. A stale settings revision requires a refresh. These settings leave posted entries unchanged.

Use Accounting → General Journals for expense, income and transfer entries. Use Get Standard Journals to insert a saved pair of accounts and its description. A positive amount debits the first account and a negative amount credits it. For a bank transfer, choose the two bank account numbers. The posting groups determine the G/L controls.

Use Receivable → Cash Receipt Journals and Payable → Payment Journals to settle open documents. You can also apply a receipt or payment from the relevant invoice. On the Accounting Desk, F5 opens Payment Journals, F6 opens Cash Receipt Journals and F7 opens General Journals. Review the posting preview before confirming.

Day Book lists documents for the selected dates. Cash & Bank Book carries forward an opening balance, shows running balances and nets internal transfers in the combined view. Search narrows visible lines while the running balances retain all movements. Select an individual account for its full transfer history.

Bank Reconciliation uses a statement end date, signed closing balance and manual clearing. The first statement starts at zero, so include the opening bank posting. Matching covers the company's bank account. Only a zero difference can finish. Owners can reopen the latest active statement. Reconciliation never writes G/L movements.

## Scope

Amounts are stored as whole paise. Accounting dates and academic sessions are independent. Both current totals and open invoices reflect all posted dates. Trial Balance supports an inclusive cutoff. All posting requests for one company serialize on its company record. A retry with the same request ID and payload returns the posted document. Separate new submissions get different IDs.

The workspace loads company history as one snapshot. Before large deployments, add paged queries and server-side reporting, load tests, operational backups and a reviewed approval process. Recurring class billing, concessions, refunds, automated bank feeds and statutory reports are outside this release.


## Chart of Accounts, journals and review

1. On Accounting → Chart of Accounts, set the dates. Net change uses only the period, while balance at date includes prior activity. Select a debit, credit, opening or closing balance to see its matching lines. Click a category total to include all visible accounts in that group. Export includes posting accounts only to prevent double counting. Owners can use Edit Account to change a name, assign a subcategory, restrict direct posting, block new use, or require balanced reviews. Control accounts start with direct posting off. See the control journal settings below. Reversals remain available on blocked accounts where normal reversal rules permit them.
2. General Journals → Split G/L Entry records a multi-line voucher. Enter signed amounts for each account. Balance Journal suggests the outstanding amount. Paste from Excel accepts three tab-separated columns without headings in the order account number, debit, credit. F8 copies the previous row. Save before navigating away.
3. General Journals → Balancing Accounts creates one balanced document per row. Choose Customer to post an invoice to an income account or a receipt against an existing invoice and bank or cash. Choose Vendor for a purchase against an expense or asset with the supplier's invoice number, or a payment against an open bill. The posting group controls the G/L account, and an application uses the original invoice control. Enter G/L Account or Bank Account for direct transfers. A line-specific date or description overrides the header. Preview all generated documents before posting.
4. Review Entries selects unreviewed lines from one G/L account. The Match policy requires equal totals. Removing a review clears the entire review group, including hidden entries. The change log preserves both actions. Entry numbers are permanent within a company. Existing entries are numbered by creation order on upgrade.
5. Customer and vendor ledgers show signed balances. The through-date reconstructs earlier applications and reversals. Running balances are chronological for one party or account, including amounts before the starting date. A party statement includes all movements in the date range independent of text or document filters. Find Entries links documents, G/L lines and party movements. Applied Entries shows the original invoice and settlements with reversals. Apply Payment opens the posting workflow against the current outstanding amount. Use Open Entries to unapply a match and allocate the same credit again. Reverse only when the underlying posting itself needs correction.

## Accounting and school records

Migration 014 moves existing student profiles into the private campus schema. Student numbers, names, classes, academic sessions and fee head names are retained. New companies start with empty school records. Only the company and its membership are shared. The School pages request their own data on demand.

- **School → Students** creates an independent student record. The School counter issues the student number.
- **School → Fee Heads** lets an owner maintain the list of charges without assigning G/L accounts.
- **School → Fee Generation Worksheet** lets owners and accountants select students, filter by session and class, and assign an amount, period and due date. A run accepts up to 500 students. A duplicate active fee for the same student, fee head and period rejects the entire run.
- **School → Student Charges** shows active and cancelled charges. Owners can cancel a charge with a reason. These records do not affect revenue, receivables, cash or aging.
- **Receivable → New Customer** creates a financial account with payment terms and a posting group. Posted Customer Invoices includes historical fee invoices. Their accounting entries, customers, applications, original codes and audit trail remain available. No historical charges are reissued in School. The previous fee mappings are retained for audit and reversal only.
- Run database/separation_checks.sql after 014 alongside the other rollback checks.

**Accounting → Bank Accounts** shows the bank register. Existing banks receive a B- prefix on their G/L code. Enter the bank number on journals, receipts, payments and transfers. Select an existing bank control or an unused asset when creating a bank. A shared control may serve several bank accounts. The control mapping stays fixed. Block obsolete bank cards to stop new transactions. Each bank movement references the exact G/L line and signed amount. **Bank Ledger Entries** shows running balances by bank and clearing dates. **Bank Control Reconciliation** checks the line links as well as aggregate differences. Bank Reconciliation compares each separate account with its statement. Reopen the most recent statement before correcting dates it covers.

**Accounting → Posting Rules** is owner-only. Set optional posting date limits, future posting permission, default terms for new customers and vendors, approval of accountant transactions, owner-only reversals and owner-only statement completion. With approval enabled an accountant saves a batch and sends it for approval. A different owner previews and posts it. Owners can post directly. Approval is off initially, reversals are owner-only and future dates are allowed in open periods. Rules and bank cards use revision checks to prevent overwriting another user's edits. **Change Log** shows the latest 150 changes to owners.

Run database/checks.sql after upgrading. It rolls back all test records. Keep a database backup before applying migrations. Upgrade the client and database together and reload old browser sessions so bank selectors use the new numbers.

## Inspection and migration tools

Press **Ctrl+Alt+F1** or use Page Inspection beside Tell Me. The selected G/L line, party entry, account or card opens with the relevant record. Use **View table** for the grid, or **Accounting → Administration → Table View** for the full-page browser. The viewer projects allowed fields from the current workspace. Monetary values are in integer paise. It cannot edit records, run SQL or browse other companies.

Owners can prepare **Configuration Packages** in Accounting → Administration. Enter a code and name, select each table and add rows or import the CSV template. Use JSON for all tables in a package. Save a draft, validate and review the proposed numbers, then apply and confirm. Applying checks every row again in dependency order and commits everything together. Edits invalidate previews. A package can create up to 500 G/L accounts, posting groups, bank accounts, customers and vendors in total. Existing masters are never overwritten. Duplicate party names require manual review. The setup CSV projects creation fields, omits blocked bank cards and represents G/L controls as general accounts until their groups or bank cards are linked. Package exports do not include transactions, permissions or approval policies.

## Accounting Review and closing

Use **Accounting → Reports → Accounting Review**. Pick a cutoff or a period end. The report compares G/L totals with customer, vendor and bank entries and compares trade ledgers with open invoices plus unapplied party journals. Payables appear as positive amounts owed. Follow a balance to the ledger, or select a flagged document to inspect its posting. The trial balance can balance even if a control account is missing its party entry.

Review unposted batches and uncleared movements separately. Uncleared movements already count toward the book balance. At a period end, an owner can confirm closure after all accounting checks pass. The server checks again before closing. Refresh and review changed totals. Use Accounting Periods to reopen a closed period.

## Finding both sides of a reversal

Filter **Document No.** by the original number in General Ledger Entries, Customer Ledger Entries, Vendor Ledger Entries or Bank Ledger Entries. A reversal posts opposite amounts under that same number. **Reversed** shows **Yes** on the original and the reversal, and **No** on every other posting. Use **Document Type** to distinguish the reversal. Each posting keeps its own immutable posting ID and each ledger line has its own entry number.

The flag reflects the current audit trail even when a date filter hides one side. Running balances and open amounts still use only postings effective by the cutoff. Opening a posted document and selecting **G/L Entries** shows both sides across posting dates.

## Posting and correcting entries

- Open a posted receipt, payment or invoice to see its applications, reversals, running open amounts and bank movements. Follow a bank number to the individual ledger entries.
- The available amount for a backdated settlement allows for payments and reversals on later dates. A later reversal cannot restore capacity on an earlier date.
- Check matching documents and repeated voucher rows before confirming a possible duplicate. Batch posting rolls back all rows if a matching transaction has not been confirmed. Purchase invoices retain the vendor reference check. If the preview changes, review it again.
- A submitted batch keeps the posting details that were submitted for approval. If those details change or the batch predates this upgrade, reopen, check and submit it again.
- A historical G/L journal missing a customer or vendor link remains an exception until corrected. Check source evidence before any reversal. A permitted reversal offsets the original lines, preserves the history and shows the control difference before and after. If the underlying invoice was genuine, record it against the correct party after correcting the journal.

## Control accounts and balancing parties

Apply 013 in one transaction after 012. Run database/journal_checks.sql with the other rollback checks. Existing control accounts stay locked. No posted amounts change.

1. In Accounting → Chart of Accounts, select a receivable, payable or bank control. Owners can open Edit Account from the list or the G/L Account Card. Turn on Direct posting and choose Debit only, Credit only or both. The owner-only checkbox starts selected. Clearing it permits accountants under the existing approval rules. Block new postings takes precedence.
2. In General Journals, choose G/L Account and a number labelled G/L only for an intentional direct adjustment. Its entry is marked Direct G/L. No subledger movement is generated for that line. Reconciliation shows the exception and unresolved entries prevent period close. Reverse the journal to remove the exception, even if direct posting has since been disabled. Use Bank Account and a bank number for normal bank movements.
3. In Balancing Accounts mode, choose a main G/L or bank account, set Balancing account type to Customer or Vendor, then choose the party. A positive amount debits the main account and credits the balancing party. A negative amount reverses those sides. One party per line is supported. The group supplies the control account even when direct posting is off.
4. Journal adjusts the party balance without creating or settling an invoice. The amount appears separately in reconciliation and stays out of invoice aging. To clear an open item, select Receipt or Payment and choose the invoice before posting. To bill, use Invoice or Purchase Invoice. Review the debit and credit lines in Preview Posting before committing.

## Accounting safeguards

Install 016 after 015 in one transaction. Run all five rollback suites in database, including accounting_safeguard_checks.sql. Existing postings, account permissions and balances are preserved.

- Use Accounting → Accounting Review to check the G/L, subledgers, invoice applications, document types and reversals at a cutoff. An invoice, receipt or payment may balance and still use an incorrect account. The final posting check and the report use the same account and sign rules.
- Customer invoices debit receivables and credit income. Purchases debit expenses or general assets and credit payables. Receipts debit cash or bank and credit receivables. Payments debit payables and credit cash or bank. An application follows the selected invoice's original posting group. A conflicting party or invoice reference stops the posting.
- The dashboard shows net customer and vendor movements, including unapplied party journals. Aging shows open invoices and bills only. Direct G/L adjustments affect control balances and are flagged separately. Follow the net amount to all movements or use the overdue count for collection work.
- Split journals require a net change on at least one account. A transfer between two different bank numbers sharing a control is still valid. A pasted debit or credit accepts valid Indian or international grouping with up to two decimal places.
- Close the earliest open period first. Reopen closed periods starting with the most recent if a correction requires an earlier date. Adding a new period before a closed period also requires reopening the later periods. Review the balances before closing them again.


## Open entries, dimensions and approvals

1. **Accounting → Open Entries** shows customer and vendor balances, including available credits. Choose Receive advance or Pay advance for cash or bank movements. New credit note uses an income account for a customer or a general expense or asset account for a vendor. These are typed party journals in the existing journal number series. They use the party control account. There is no separate advance reclassification or tax document workflow. Refund returns some or all of an available credit through cash or bank and matches it to that credit when it posts. Apply also accepts an opposite open journal, such as an opening balance.
2. Use **Apply** to allocate part or all of an available credit to an invoice of the same party, posting group and control. Use **Unapply** with a date and reason to release an entire match. For a partial correction, unapply the original match and reapply the desired amount. These actions leave the G/L unchanged. Aging covers invoices. Reconciliation also includes other open items. Check the effective date and any later applications before backdating.
3. **Accounting → Dimensions** lets owners define required or optional reporting codes. One set applies to a document or a whole batch. Filter ledger columns by dimension. Retired codes remain on historical postings and their reversals.
4. **Posting Rules** controls approval and independent review. With mandatory approval, accountants submit their own saved batches for a different owner to post. Direct trade credit actions require an owner under this setting. Independent review is optional. When enabled, an entry must be reviewed by someone other than the preparer and poster. Owners retain direct posting rights. Change Log shows the latest 150 events.

## Verification on a disposable database

With the app dependencies installed, use Node 24 and PostgreSQL 17 with initdb and pg_ctl on PATH as a non-root user. Run from the repository root.

- `npm run test:database` builds a temporary PostgreSQL cluster with a small Auth fixture. It upgrades populated 016 books, runs the SQL regression suites, tests concurrent sessions, verifies rollback and restores a cold backup to a separate directory.
- `npm run test:year` includes the database tests and a synthetic April 2026 through March 2027 year. It compares monthly ledger balances, income, expenses, assets, funding, bank statements and open items against a schedule calculated independently of posting results. It verifies closing, next-year balances and the recovered books.
- `npm run build` checks TypeScript, the client tests and the production build.

The database tests accept no hosted database URL. Their local recovery drill does not verify managed backups, point-in-time recovery, the hosted login flow or production throughput. Run those checks separately before relying on them.

## Hardening and controls (021–025)

- **021** refuses TRUNCATE on sealed tables, fixes the number, category and purpose of any account with postings, and records a SHA-256 digest of the ledger each time a period is closed. `check_closings` recomputes the digest and reports Unchanged or Changed.
- **022** releases a supplier invoice number when its bill is reversed. Active duplicates stay blocked. Supplier references that differ only by punctuation or spacing ask for confirmation on single postings.
- **023** lets any open debit be matched with any open credit of the same party, posting group and control. `trade_type: "Refund"` with `refunds: "<credit document>"` repays an open credit and matches it in the same transaction. Accounting Review gives the same result without per-row scans.
- **024** adds an optional rule that stops cash accounts from going negative on the posting date or any later date, rename and block for customers and vendors, and the `owner` operation to add a second owner. The cash rule is off until an owner turns it on. Screens: the cash rule is under Posting Rules, rename and block are under Edit or Block on each customer or vendor card, and Add Owner is under User Setup. A blocked party can still receive, pay, be refunded and be corrected.
- **025** adds the read operations `trial_balance`, `ledger_page` and `check_closings`.
- Run database/hardening_checks.sql with the other rollback suites.
