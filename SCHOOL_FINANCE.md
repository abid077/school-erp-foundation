# School finance foundation

The app uses the existing TanStack Start client and Supabase Auth. There is no inventory module.

## Run locally

Use Node 24 and the existing Bun lockfile with `bun install --frozen-lockfile`. Configure `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY` in an ignored .env.local for local development. Use the public browser key only. Run `npm run dev`. For checks use `npx tsc --noEmit`, `npm test` and `npm run build`.

Migration 20261214162206 (school_finance_foundation) is already applied to the School ERP project. For a **fresh** Supabase instance, apply database/001_school_finance.sql, database/002_trade_subledgers.sql, database/003_accounting_worksheets.sql, database/004_ledger_workbench.sql, database/005_bank_statements.sql and database/006_single_school.sql once each. The private school schema is intentionally separate from public. Only the public.school_erp RPC is needed by the client. The app uses company membership checks in the private dispatcher. Authenticated users have no direct write grants on the accounting tables.

Run database/checks.sql as database owner in a test project in a single SQL session. The transaction rolls back the temporary users, company and posting tests. It exercises isolation, preview, partial payment, duplicate requests, closed periods, unbalanced journals, direct control account posting and reversals.

## First posting

1. Register, verify your email and sign in. Set up your school and choose its financial year start. This sets up one twelve-month posting period and INR accounts. New registrants have no visibility into existing companies.
2. Review Accounting → Number Series before issuing any documents. Review School → Fee Posting Setup. Add income accounts from Chart of Accounts if needed.
3. Choose New Student. Enter class and academic session. Select Fee Invoice and enter the student's fee lines in rupees. Check Preview posting and select Post.
4. Select Receive Payment on the posted invoice. Choose a bank or cash account and enter the actual amount received. Review and post, then print the receipt. This records money already received and does not charge a payer.
5. Reconcile Open Invoices with the student receivables control balance. Use Accounting → Trial Balance to review balances. For corrections reverse receipts before reversing the associated invoice.
6. The owner can assign an existing verified user the Accountant or Viewer role under Accounting → User Setup. An accountant can create students and post or reverse documents. Setup is owner-only.

## Accounts payable and receivable

1. Review Accounting → Posting Groups. TRADE-AR maps student invoices to 110300. TRADE-AP maps vendor invoices to 210100. Owners can designate additional unused asset or liability accounts. Direct posting is blocked for all designated accounts.
2. Create a vendor with payment terms. Select Purchase Invoice and enter a unique supplier invoice number and one or more expense or asset lines. The posting preview debits the selected accounts and credits payables. Use Pay Vendor on a posted purchase for partial or full settlement. The Payment Journal records a payment already made.
3. Student fees debit receivables and credit fee income. Applying a receipt debits cash or bank and credits receivables. Payments and receipts always settle the original control account, even if the master’s group has changed. Reverse applied settlements before reversing their invoice.
4. Student and vendor ledger amounts follow the G/L debit-positive convention. A payable invoice is negative on the ledger. Vendor balances and aging present the amount owed as positive.
5. Use Accounting → Control Account Reconciliation to compare open invoices, signed ledger movements and control totals. Earlier manual journals stay visible as unlinked entries. Review these individually even if their net is zero. The aging report reconstructs open amounts through the cutoff, excluding reversals effective by that date. Pre-upgrade student fees use their posting date as the due date.
6. In the ledger, select a source number to open its card or a document number to see applications and accounting lines. The bookmark action stores personal filter preferences in this browser. Use Alt+Q to find pages, students, vendors, accounts and documents.

## Journals and approvals

1. Use Accounting → General Journals for a balanced, multi-line G/L voucher. Enter a posting date and description. The right pane totals debits and credits. Save an incomplete batch and resume from Journal Batches. The revision check protects another user's changes.
2. Use Fee Generation Worksheet to bill a class or a manual selection. Filter by academic session and class. Set one fee head, amount and due date. Suggest Students replaces the selection. Adjust individual amounts before posting. Each selected student gets a separate invoice. An empty due date defaults to the posting date. Check earlier runs before creating a new batch for the same month.
3. For a single student or vendor, enter the bank or cash account and payment total. Apply Oldest First allocates in due-date order. Adjust individual lines to match remittance advice. The full payment must be allocated. Each applied amount creates a separate receipt or payment number within one register. No money is transferred by the application.
4. Save, then Preview Posting. Review all entries. Post Batch commits the entire batch together. Each batch accepts up to 100 lines. An accountant can optionally choose Send for Approval. While pending, an owner other than the submitter must approve and post. The submitter or an owner can reopen it. This does not enforce review on all postings.
5. Use G/L Registers to drill into a posted batch or find individual documents. Corrections use the existing document reversal workflow.

## Financial reports and lists

Trial Balance shows signed opening balances, movement and separate closing debits and credits. Income & Expenditure uses period activity. Balance Sheet carries cumulative surplus or deficit into funds. Use Cash & Bank Book for liquid account movements. Dates are inclusive. Select an amount for the account ledger and relevant date range. The ledger shows both sides of the account. Report CSV values are rupees.

Choose Columns on a ledger to tailor its display and CSV export. Pin the first column for horizontal scrolling. Use field filters such as INV*|REC*, =MAIN, <>0 or 100..500. Monetary filters use rupees. Save views per browser, company, user and ledger.

## Navigation

The app opens the school's books directly. Use **Purchase** for new and posted supplier invoices and vendor cards. **Accounting** contains the chart of accounts, G/L, journals, cash, bank, financial reports and configuration. **Receivable** contains open invoices, student ledger entries and receipts. **Payable** contains vendor ledger entries, open bills and payments. **School** contains student records, fee setup and billing.

Tell Me (Alt+Q) searches a fixed catalogue of lists, reports and actions. GL opens General Ledger Entries and COA opens Chart of Accounts. Search individual documents and party numbers using the search or filters on the relevant list.

## Customising accounting

Use Accounting → Accounting Settings or Customise on Finance. My workspace saves each user's period, shortcut order, home sections and pinned account balances per company. Restore defaults takes effect on save. Company defaults and Journal templates are shared across that company and require an owner. Use these tabs to change report wording, choose default cash, expense and income accounts, or define debit and credit pairs. A stale settings revision requires a refresh. These settings leave posted entries unchanged.

New Transaction opens an expense, income, transfer or two-account journal. A template fills the accounts and memo. Enter an amount, preview the server-calculated entries, then confirm. Use General Journals for split postings and receipt or payment journals to apply amounts to open documents. Direct journals exclude control accounts.

Day Book lists documents for the selected dates. Cash & Bank Book carries forward an opening balance, shows running balances and nets internal transfers in the combined view. Search narrows visible lines while the running balances retain all movements. Select an individual account for its full transfer history.

Bank Reconciliation uses a statement end date, signed closing balance and manual clearing. The first statement starts at zero, so include the opening bank posting. Matching covers the company's bank account. Only a zero difference can finish. Owners can reopen the latest active statement. Reconciliation never writes G/L movements.

## Scope

Amounts are stored as whole paise. Accounting dates and academic sessions are independent. Both current totals and open invoices reflect all posted dates. Trial Balance supports an inclusive cutoff. All posting requests for one company serialize on its company record. A retry with the same request ID and payload returns the posted document. Separate new submissions get different IDs.

The workspace loads company history as one snapshot. Before large deployments, add paged queries and server-side reporting, load tests, operational backups and a reviewed approval process. Recurring class billing, advances, concessions, refunds, automated bank feeds and statutory reports are outside this release.


## Chart of Accounts, journals and review

1. On Accounting → Chart of Accounts, set the dates. Net change uses only the period, while balance at date includes prior activity. Select a debit, credit, opening or closing balance to see its matching lines. Click a category total to include all visible accounts in that group. Export includes posting accounts only to prevent double counting. Owners can use Edit Account to change a name, assign a subcategory, restrict direct posting, block new use, or require balanced reviews. Control accounts always require their subledger. Reversals remain available on blocked accounts where normal reversal rules permit them.
2. General Journals → Split G/L Entry records a multi-line voucher. Enter the debit or credit for each account. Balance Journal suggests the outstanding amount. Paste from Excel accepts three tab-separated columns without headings in the order account number, debit, credit. F8 copies the previous row. Save before navigating away.
3. General Journals → Balancing Accounts creates one balanced document per row. Choose Student for a fee invoice against a fee head or a receipt against an existing fee invoice and bank or cash. Choose Vendor for a purchase against an expense or asset with the supplier's invoice number, or a payment against an open bill. The posting group controls the G/L account, and an application uses the original invoice control. Enter G/L Account or Bank Account for direct transfers. A line-specific date or description overrides the header. Preview all generated documents before posting.
4. Review Entries selects unreviewed lines from one G/L account. The Match policy requires equal totals. Removing a review clears the entire review group, including hidden entries. The change log preserves both actions. Entry numbers are permanent within a company. Existing entries are numbered by creation order on upgrade.
5. Student and vendor ledgers show signed balances. The through-date reconstructs earlier applications and reversals. Running balances are chronological for one party or account, including amounts before the starting date. A party statement includes all movements in the date range independent of text or document filters. Find Entries links documents, G/L lines and party movements. Applied Entries shows the original invoice and settlements with reversals. Apply Payment opens the posting workflow against the current outstanding amount. Use a reversal and new posting to correct an application.
