# School finance foundation

The app uses the existing TanStack Start client and Supabase Auth. There is no inventory module.

## Run locally

Use Node 24 and the existing Bun lockfile with `bun install --frozen-lockfile`. Configure `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY` in an ignored .env.local for local development. Use the public browser key only. Run `npm run dev`. For checks use `npx tsc --noEmit`, `npm test` and `npm run build`.

Migration 20261214162206 (school_finance_foundation) is already applied to the School ERP project. For a **fresh** Supabase instance, apply database/001_school_finance.sql once. The private school schema is intentionally separate from public. Only the public.school_erp RPC is needed by the client. The app uses company membership checks in the private dispatcher. Authenticated users have no direct write grants on the accounting tables.

Run database/checks.sql as database owner in a test project in a single SQL session. The transaction rolls back the temporary users, company and posting tests. It exercises isolation, branch propagation, preview, partial payment, duplicate requests, closed periods, unbalanced journals, direct control account posting and reversals.

## First posting

1. Register, verify your email and sign in. Create a company and choose its financial year start. This sets up one twelve-month posting period, INR accounts and MAIN branch. New registrants have no visibility into existing companies.
2. Review Setup → Number Series before issuing any documents. Review Students & Fees → Fee Posting Setup. Add income accounts from Chart of Accounts if needed.
3. Choose New Student. Enter class, academic session and branch. Select Fee Invoice and enter the student's fee lines in rupees. Check Preview posting and select Post.
4. Select Receive Payment on the posted invoice. Choose a bank or cash account and enter the actual amount received. Review and post, then print the receipt. This records money already received and does not charge a payer.
5. Reconcile Open Invoices with the student receivables control balance. Use Finance → Trial Balance to review branch totals. For corrections reverse receipts before reversing the associated invoice.
6. The owner can assign an existing verified user the Accountant or Viewer role under Setup → User Setup. An accountant can create students and post or reverse documents. Setup is owner-only.

## Scope

Amounts are stored as whole paise. Branch filters apply to reports, not permissions. Accounting dates and academic sessions are independent. Both current totals and open invoices reflect all posted dates. Trial Balance supports an inclusive cutoff. All posting requests for one company serialize on its company record. A retry with the same request ID and payload returns the posted document. Separate new submissions get different IDs.

This is a first working slice. The workspace loads company history as one snapshot. Before large deployments, add paged queries and server-side reporting, load tests, operational backups and a reviewed approval process. Recurring class billing, advances, concessions, refunds, bank statement matching and statutory reports are outside this release.
