import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createServer } from "vite";

// Independent, closed-form expectations in paise. This calculation takes
// only a month count. No posting response, GL line or app report is input.
export function expected(n) {
  const steps = (n * (n - 1)) / 2;
  const grossSales = 1000000 * n + 12345 * steps,
    grossCosts = 300000 * n + 2345 * steps;
  const sales = grossSales - 4000 * n,
    costs = grossCosts - 2000 * n;
  const charge = n === 2 ? 9999 : 0,
    accrual = n === 12 ? 15000 : 0;
  const wages = 200000 * n,
    utilities = 8000 * n + accrual,
    fees = 3000 * n + charge;
  const ar = 3000 * n,
    ap = 2000 * n;
  const cash = 1000000 - 8000 * n;
  const bank = 50000000 + (grossSales - 7000 * n) - (grossCosts - 4000 * n) - wages - fees;
  const expenses = costs + wages + utilities + fees,
    profit = sales - expenses;
  const assets = bank + cash + ar,
    liabilities = ap + accrual,
    capital = 51000000;
  // Gross activity counts both the temporary error and its later reversal.
  const activity =
    grossSales +
    grossCosts +
    (grossSales - 10000 * n) +
    (grossCosts - 5000 * n) +
    (3000 + 1000 + 4000 + 2000 + 200000 + 8000 + 3000) * n +
    accrual +
    9999 * ((n >= 2 ? 1 : 0) + (n >= 3 ? 1 : 0));
  assert.equal(assets, liabilities + capital + profit);
  return {
    sales,
    expenses,
    profit,
    assets,
    liabilities,
    ar,
    ap,
    bank,
    activity,
    closing: {
      110100: cash,
      110200: bank,
      110300: ar,
      210100: 0 - ap,
      210400: 0 - accrual,
      310100: 0 - capital,
      410100: 0 - sales,
      510100: wages,
      510200: costs + fees,
      510300: utilities,
    },
  };
}
const from = "2026-04-01",
  end = "2027-03-31";
const monthEnd = (n) => new Date(Date.UTC(2026, 3 + n, 0)).toISOString().slice(0, 10);
const bank = "B-110200";
const line = (account, amount, side) => ({ account, amount, side });

async function reports() {
  const server = await createServer({
    configFile: false,
    envDir: false,
    server: { middlewareMode: true, hmr: false, watch: null },
    optimizeDeps: { noDiscovery: true },
    appType: "custom",
  });
  try {
    const load = (file) => server.ssrLoadModule("/src/erp/" + file);
    const { calculate } = await load("reports.tsx");
    const { atDate } = await load("history.ts");
    const { ageInvoices, reconcile } = await load("trade.ts");
    const { bankControls } = await load("accounting.ts");
    return { calculate, atDate, ageInvoices, reconcile, bankControls };
  } finally {
    await server.close();
  }
}

export async function financialYear({ db, createBooks }) {
  const { calculate, atDate, ageInvoices, reconcile, bankControls } = await reports();
  const { id, call } = await createBooks("Annual validation", "2025-04-01");
  const post = async (kind, date, memo, extras) => {
    const body = { request: randomUUID(), kind, date, memo, ...extras };
    const view = await call("preview", body);
    const r = await call("post", { ...body, review_key: view.review_key });
    assert.deepEqual(r.lines, view.lines);
    return r.number;
  };
  const journal = (date, memo, dr, cr, amount) =>
    post("Journal", date, memo, { lines: [line(dr, amount, "Debit"), line(cr, amount, "Credit")] });
  await call("period", { starts: from, ends: end });
  await call("period", { starts: "2027-04-01", ends: "2028-03-31" });
  await call("account", {
    name: "Accrued utilities",
    category: "Liability",
    code: "210400",
    purpose: "General",
  });
  const { number: customer } = await call("customer", { name: "Annual customer", terms: 30 });
  const { number: vendor } = await call("vendor", { name: "Annual supplier", terms: 30 });
  await post("Journal", "2026-03-31", "Opening capital", {
    lines: [
      line(bank, 50000000, "Debit"),
      line("110100", 1000000, "Debit"),
      line("310100", 51000000, "Credit"),
    ],
  });
  await call("lock", {
    starts: "2025-04-01",
    closed: true,
    review: await call("book_review", { through: "2026-03-31" }),
  });
  let prior, error;
  for (let n = 1; n <= 12; n++) {
    const through = monthEnd(n);
    const day = (dd) => through.slice(0, 8) + dd;
    const sale = 1000000 + (n - 1) * 12345,
      cost = 300000 + (n - 1) * 2345;
    const trade = (party, trade_type, amount, account) =>
      post("Journal", day(trade_type === "Advance" ? "01" : "10"), party + " " + trade_type, {
        journal_party: party,
        party_no: party === "Customer" ? customer : vendor,
        party_side: party === "Customer" ? "Credit" : "Debit",
        trade_type,
        amount,
        account,
      });
    const received = await trade("Customer", "Advance", 3000, bank);
    const paid = await trade("Vendor", "Advance", 1000, bank);
    const inv = await post("Invoice", day("03"), "Service income", {
      customer,
      lines: [{ account: "410100", amount: sale }],
    });
    const bill = await post("Purchase", day("04"), "Supplier services", {
      vendor,
      external: "BILL-" + n,
      lines: [{ account: "510200", amount: cost }],
    });
    const salesCredit = await trade("Customer", "Credit Note", 4000, "410100");
    const purchaseCredit = await trade("Vendor", "Credit Note", 2000, "510200");
    for (const [source, invoice, amount] of [
      [received, inv, 3000],
      [paid, bill, 1000],
      [salesCredit, inv, 4000],
      [purchaseCredit, bill, 2000],
    ]) {
      const apply = {
        source,
        invoice,
        amount,
        date: day("11"),
        reason: "Match advice",
        request: randomUUID(),
      };
      const link = await call("application", apply);
      if (n === 6 && source === received) {
        await call("application", {
          undoes: link.id,
          date: day("12"),
          reason: "Review match",
          request: randomUUID(),
        });
        await call("application", { ...apply, date: day("13"), request: randomUUID() });
      }
    }
    await post("Receipt", day("15"), "Bank receipt", {
      customer,
      amount: sale - 10000,
      reference: inv,
      account: bank,
    });
    await post("Payment", day("16"), "Supplier transfer", {
      vendor,
      amount: cost - 5000,
      reference: bill,
      account: bank,
    });
    await journal(day("20"), "Monthly wages", "510100", bank, 200000);
    await journal(day("21"), "Electricity", "510300", "110100", 8000);
    await journal(day("22"), "Bank charges", "510200", bank, 3000);
    if (n === 2) error = await journal(day("23"), "Charge under review", "510200", bank, 9999);
    if (n === 3)
      await post("Reversal", day("24"), "Reverse erroneous bank charge", { reference: error });
    if (n === 12) await journal(end, "Year-end accrual", "510300", "210400", 15000);
    const target = expected(n);
    // Read the IDs only. The statement amount comes from the independent schedule.
    const ids =
      await db`select r.entry_no from school.bank_entries b join school.entry_registry r using(company,document,line_no)
   join school.documents d on d.company=b.company and d.number=b.document
   where b.company=${id} and d.posting_date<=${through} and d.posting_date>${n === 1 ? "2026-03-30" : monthEnd(n - 1)} order by r.entry_no`;
    const statement = await call("bank_finish", {
      id: randomUUID(),
      account: bank,
      previous: prior ?? null,
      through,
      closing: target.bank,
      book: target.bank,
      entries: ids.map((r) => Number(r.entry_no)),
    });
    prior = statement.id;
  }
  const data = await call("workspace");
  // Re-run all historical reports from the final snapshot to catch future leakage.
  for (let n = 1; n <= 12; n++) {
    const through = monthEnd(n),
      target = expected(n);
    const review = await call("book_review", { through });
    assert.equal(review.can_close, true, JSON.stringify(review));
    assert.equal(review.statements, n);
    assert.equal(review.debits, review.credits);
    assert.equal(review.debits, 51000000 + target.activity);
    const report = calculate(data.accounts, data.documents, from, through);
    for (const row of report.all) {
      assert.equal(
        row.opening,
        expected(0).closing[row.a.code] ?? 0,
        through + " opening " + row.a.code,
      );
      assert.equal(
        row.closing,
        target.closing[row.a.code] ?? 0,
        through + " closing " + row.a.code,
      );
    }
    for (const side of ["dr", "cr"])
      assert.equal(
        report.all.reduce((sum, r) => sum + r[side], 0),
        target.activity,
      );
    assert.equal(report.income, target.sales);
    assert.equal(report.expenses, target.expenses);
    assert.equal(report.retained, target.profit);
    assert.equal(report.assets, target.assets);
    assert.equal(report.funding, target.assets);
    const effective = atDate(data.documents, through);
    const aging = ageInvoices(data.documents, through);
    for (const row of reconcile(data.accounts, effective)) {
      const ar = row.a.purpose === "Receivable";
      const balance = ar ? target.ar : target.ap;
      assert.equal(row.gl, balance);
      assert.equal(row.subledger, balance);
      assert.equal(row.outstanding, balance);
      assert.equal(row.adjustments, 0);
      assert.equal(row.exceptions.length, 0);
      const open = aging.filter((x) => x.d.kind === (ar ? "Invoice" : "Purchase"));
      assert.equal(open.length, n);
      assert.ok(open.every((x) => x.amount === (ar ? 3000 : 2000)));
    }
    const [bankCheck] = bankControls(data, through);
    assert.equal(bankCheck.gl, target.bank);
    assert.equal(bankCheck.bank, target.bank);
    assert.equal(bankCheck.exceptions, 0);
  }
  const review = await call("book_review", { through: end });
  await call("lock", { starts: from, closed: true, review });
  await assert.rejects(
    journal(end, "Late posting", "510200", "110100", 1),
    /open accounting period/,
  );
  const target = expected(12);
  const next = calculate(data.accounts, data.documents, "2027-04-01", "2027-04-01");
  for (const row of next.all) assert.equal(row.opening, target.closing[row.a.code] ?? 0);
  assert.equal(next.income, 0);
  assert.equal(next.expenses, 0);
  assert.equal(next.retained, target.profit);
  console.log(
    "PASS FY 2026-27, all 12 monthly cutoffs and next-year openings (paise)",
    JSON.stringify({
      documentsIncludingOpening: review.documents,
      lines: review.lines,
      applications: review.allocation_events,
      statements: review.statements,
      ...target,
    }),
  );
  return {
    checkRecovery: async () => {
      assert.deepEqual(await call("book_review", { through: end }), review);
      const fresh = await call("workspace");
      assert.equal(fresh.periods.find((p) => p.starts === from).closed, true);
      assert.equal(calculate(fresh.accounts, fresh.documents, from, end).retained, target.profit);
    },
  };
}
