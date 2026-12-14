# School finance foundation

The app uses the existing TanStack Start client and Supabase Auth. There is no inventory module.

## Run locally

Use Node 24 and the existing Bun lockfile with `bun install --frozen-lockfile`. Configure `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY` in an ignored .env.local for local development. Use the public browser key only. Run `npm run dev`. For checks use `npx tsc --noEmit`, `npm test` and `npm run build`.

Migration 20261214162206 (school_finance_foundation) is already applied to the School ERP project. For a **fresh** Supabase instance, apply database/001_school_finance.sql followed by database/002_trade_subledgers.sql once each. The private school schema is intentionally separate from public. Only the public.school_erp RPC is needed by the client. The app uses company membership checks in the private dispatcher. Authenticated users have no direct write grants on the accounting tables.

Run database/checks.sql as database owner in a test project in a single SQL session. The transaction rolls back the temporary users, company and posting tests. It exercises isolation, branch propagation, preview, partial payment, duplicate requests, closed periods, unbalanced journals, direct control account posting and reversals.

## First posting

1. Register, verify your email and sign in. Create a company and choose its financial year start. This sets up one twelve-month posting period, INR accounts and MAIN branch. New registrants have no visibility into existing companies.
2. Review Setup → Number Series before issuing any documents. Review Students & Fees → Fee Posting Setup. Add income accounts from Chart of Accounts if needed.
3. Choose New Student. Enter class, academic session and branch. Select Fee Invoice and enter the student's fee lines in rupees. Check Preview posting and select Post.
4. Select Receive Payment on the posted invoice. Choose a bank or cash account and enter the actual amount received. Review and post, then print the receipt. This records money already received and does not charge a payer.
5. Reconcile Open Invoices with the student receivables control balance. Use Finance → Trial Balance to review branch totals. For corrections reverse receipts before reversing the associated invoice.
6. The owner can assign an existing verified user the Accountant or Viewer role under Setup → User Setup. An accountant can create students and post or reverse documents. Setup is owner-only.

## Accounts payable and receivable

1. Review Setup → Posting Groups. TRADE-AR maps student invoices to 110300. TRADE-AP maps vendor invoices to 210100. Owners can designate additional unused asset or liability accounts. Direct posting is blocked for all designated accounts.
2. Create a vendor with payment terms. Select Purchase Invoice and enter a unique supplier invoice number and one or more expense or asset lines. The posting preview debits the selected accounts and credits payables. Use Pay Vendor on a posted purchase for partial or full settlement. The Payment Journal records a payment already made.
3. Student fees debit receivables and credit fee income. Applying a receipt debits cash or bank and credits receivables. Payments and receipts always settle the original control account, even if the master’s group has changed. Reverse applied settlements before reversing their invoice.
4. Student and vendor ledger amounts follow the G/L debit-positive convention. A payable invoice is negative on the ledger. Vendor balances and aging present the amount owed as positive.
5. Use Finance → Control Account Reconciliation to compare open invoices, signed ledger movements and control totals. Earlier manual journals stay visible as unlinked entries. Review these individually even if their net is zero. The aging report reconstructs open amounts through the cutoff, excluding reversals effective by that date. Pre-upgrade student fees use their posting date as the due date.
6. In the ledger, select a source number to open its card or a document number to see applications and accounting lines. The bookmark action stores personal filter preferences in this browser. Use Alt+Q to find pages, students, vendors, accounts and documents.

## Scope

Amounts are stored as whole paise. Branch filters apply to reports, not permissions. Accounting dates and academic sessions are independent. Both current totals and open invoices reflect all posted dates. Trial Balance supports an inclusive cutoff. All posting requests for one company serialize on its company record. A retry with the same request ID and payload returns the posted document. Separate new submissions get different IDs.

This is a first working slice. The workspace loads company history as one snapshot. Before large deployments, add paged queries and server-side reporting, load tests, operational backups and a reviewed approval process. Recurring class billing, advances, concessions, refunds, bank statement matching and statutory reports are outside this release.
