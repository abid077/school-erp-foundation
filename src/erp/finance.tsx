import { documentNo, reversedText } from "./model";
import { useState } from "react";
import {
  ArrowRight,
  ArrowUpRight,
  ArrowDownLeft,
  ArrowLeftRight,
  BookOpen,
  ChevronRight,
  FileCheck2,
  Plus,
  Printer,
  Download,
  Search,
  CalendarDays,
} from "lucide-react";
import { dateLabel, money, today, type Workspace, type Posted } from "./model";
import { FinanceInsights, calculate, bs, pl, tb, coa, cash } from "./reports";
import {
  apPage,
  arPage,
  glPage,
  reconcile,
  reconciliation,
  agingPage,
  overdue,
} from "./trade";
import { atDate } from "./history";
import {
  personalDefaults,
  sharedDefaults,
  titleFor,
  settingsPage,
  type Format,
  type Range,
  type Dates,
  dayBook,
  bankPage,
  bankAccountsPage,
  reviewPage,
  bankLedgerPage,
  bankControls,
  bookRows,
  liquid,
  periods,
  period,
} from "./accounting";
import { exportRows } from "./controls";

type Common = {
  data: Workspace;
  docs: Posted[];
  go: (p: string) => void;
  open: (p: Posted) => void;
  enter: (f: Format) => void;
  drill: (
    page: string,
    options: {
      from?: string;
      through?: string;
      view?: string;
      account?: string;
      source?: string;
    },
  ) => void;
};
type HomeProps = Common & { dates: Dates; setDates: (p: Dates) => void };
export function PeriodSelect({
  data,
  dates,
  setDates,
}: {
  data: Workspace;
  dates: Dates;
  setDates: (d: Dates) => void;
}) {
  const [custom, choose] = useState(false);
  const current = periods.find((k) => {
    const p = period(k, data);
    return p.from === dates.from && p.through === dates.through;
  });
  return (
    <label className="periodSelect">
      <CalendarDays />
      <select
        aria-label="Period"
        value={custom ? "Custom" : (current ?? "Custom")}
        onChange={(e) => {
          const next = e.target.value;
          choose(next === "Custom");
          if (next !== "Custom") setDates(period(next, data));
        }}
      >
        {[...periods, "Custom"].map((k) => (
          <option key={k}>{k}</option>
        ))}
      </select>
    </label>
  );
}
const totalOpen = (list: Posted[]) =>
  list.reduce((s, d) => s + (d.remaining ?? 0), 0);
const sum = (list: Posted[]) => list.reduce((s, d) => s + d.amount, 0);
export function FinanceHome(props: HomeProps) {
  const { docs, data, go, drill, enter, open, dates, setDates } = props;
  const prefs = data.personal ?? personalDefaults,
    shared = data.finance ?? sharedDefaults;
  const has = (s: string) => prefs.sections.includes(s);
  const { from, through } = dates,
    cutoff = through || today();
  const r = calculate(data.accounts, docs, from, through),
    snapshot = atDate(docs, through);
  const due = snapshot.filter((d) => d.kind === "Invoice" && d.remaining);
  const owed = snapshot.filter((d) => d.kind === "Purchase" && d.remaining);
  const nominated = docs
    .filter(
      (d) =>
        (!from || d.posting_date >= from) &&
        (!through || d.posting_date <= through),
    )
    .sort(
      (a, b) =>
        b.posting_date.localeCompare(a.posting_date) ||
        b.posted_at.localeCompare(a.posted_at),
    );
  const batches = data.batches ?? [];
  const pending = batches.filter((b) => b.state !== "Posted").length;
  const checks = reconcile(data.accounts, snapshot);
  const entries = checks.reduce((s, x) => s + x.exceptions.length, 0);
  const issues =
    checks.filter((x) => x.subledger !== x.gl || x.outstanding !== x.gl)
      .length +
    bankControls(data, through || "9999-12-31").filter(
      (b) => b.exceptions || b.gl !== b.bank,
    ).length;
  const lateBills = owed.filter((d) => overdue(d, cutoff));
  const lateInvoices = due.filter((d) => overdue(d, cutoff));
  const posting = data.role !== "Viewer";
  const kpi = (
    title: string,
    amount: number,
    hint: string,
    click: () => void,
  ) => (
    <button className="moneyTile" onClick={click}>
      <span>
        {title}
        <ArrowRight />
      </span>
      <strong>₹{money(amount)}</strong>
      <small>{hint}</small>
    </button>
  );
  const task = (
    title: string,
    n: number,
    click: () => void,
    urgent = false,
  ) => (
    <button
      className={
        "activityTile financeTask" + (urgent && n ? " needsReview" : "")
      }
      onClick={click}
    >
      <span>{title}</span>
      <b>{n}</b>
      <ChevronRight />
    </button>
  );
  const boundary = through
    ? "As of " + dateLabel(through)
    : "All posting dates";
  const quickActions = [
    ["Expense", ArrowUpRight],
    ["Income", ArrowDownLeft],
    ["Transfer", ArrowLeftRight],
    ["Journal", BookOpen],
  ] as const;
  return (
    <div className="financeHome">
      <div className="bcShortcuts">
        {prefs.shortcuts
          .filter((p) => p !== "User Setup" || data.role === "Owner")
          .map((p) => (
            <button key={p} onClick={() => drill(p, dates)}>
              {titleFor(p, data)}
            </button>
          ))}
        <button onClick={() => go(settingsPage)}>Customise</button>
      </div>
      <section className="financeHeading">
        <h1>Finance</h1>
        <div className="overviewScope">
          <select
            aria-label="Reporting period"
            value={
              periods.find((k) => {
                const p = period(k, data);
                return p.from === from && p.through === through;
              }) ?? "Financial year"
            }
            onChange={(e) => setDates(period(e.target.value, data))}
          >
            {periods.map((p) => (
              <option key={p}>{p}</option>
            ))}
          </select>
        </div>
        {posting && (
          <button className="primary" onClick={() => enter("Expense")}>
            <Plus />
            New transaction
          </button>
        )}
      </section>
      {has("Balances") && (
        <div className="financeMetrics">
          {kpi(
            "Cash & bank",
            r.liquid.reduce((s, x) => s + x.closing, 0),
            boundary,
            () => drill(cash, dates),
          )}
          {kpi(
            "Receivables",
            totalOpen(due),
            due.length + " open invoices",
            () => drill(arPage, { view: "Open entries", through }),
          )}
          {kpi("Payables", totalOpen(owed), owed.length + " open bills", () =>
            drill(apPage, { view: "Open entries", through }),
          )}
          {kpi(
            shared.result,
            r.income - r.expenses,
            from
              ? dateLabel(from) + " – " + dateLabel(through)
              : "All posting dates",
            () => drill(pl, dates),
          )}
        </div>
      )}
      {prefs.watch.length > 0 && (
        <div className="financeWatch">
          {r.all
            .filter((x) => prefs.watch.includes(x.a.code))
            .map((x) => (
              <button
                key={x.a.code}
                onClick={() => drill(glPage, { account: x.a.code, through })}
              >
                {x.a.name}
                <b>₹{money(x.closing)}</b>
              </button>
            ))}
        </div>
      )}
      {posting && has("Quick actions") && (
        <div className="financeActions">
          {quickActions.map(([title, Icon]) => (
            <button className="link" key={title} onClick={() => enter(title)}>
              <Icon />
              {title}
            </button>
          ))}
          <i />
          <button className="link" onClick={() => go("Cash Receipt Journals")}>
            Apply receipt
          </button>
          <button className="link" onClick={() => go("Payment Journals")}>
            Pay bills
          </button>
          <button className="link" onClick={() => go(bankPage)}>
            <FileCheck2 />
            Reconcile bank
          </button>
        </div>
      )}
      <div className="financeColumns">
        {has("Cash & bank") && (
          <section>
            <div className="activityTitle">
              <h2>Cash &amp; bank accounts</h2>
              <button className="link" onClick={() => drill(cash, dates)}>
                Open book <ChevronRight />
              </button>
            </div>
            {r.liquid.map((x) => (
              <button
                key={x.a.code}
                className="financeRow"
                onClick={() =>
                  x.a.purpose === "Bank"
                    ? drill(bankLedgerPage, { ...dates, source: x.a.code })
                    : drill(cash, { ...dates, account: x.a.code })
                }
              >
                <span>
                  {x.a.name}
                  <small>
                    {x.a.code} · {x.a.purpose}
                  </small>
                </span>
                <b>{money(x.closing)}</b>
              </button>
            ))}
            <small>{boundary} · INR</small>
          </section>
        )}
        {has("Income & expenses") && (
          <section>
            <div className="activityTitle">
              <h2>{shared.statement}</h2>
              <button className="link" onClick={() => drill(pl, dates)}>
                Statement <ChevronRight />
              </button>
            </div>
            {(
              [
                [shared.incomeLabel, r.income],
                [shared.expenseLabel, r.expenses],
              ] as const
            ).map(([name, amount]) => (
              <button
                key={name}
                className="barMetric"
                onClick={() => drill(pl, dates)}
              >
                <span>
                  {name}
                  <b>{money(amount)}</b>
                </span>
                <span className="moneyTrack">
                  <i
                    style={{
                      width:
                        (Math.abs(amount) * 100) /
                          Math.max(
                            1,
                            Math.abs(r.income),
                            Math.abs(r.expenses),
                          ) +
                        "%",
                    }}
                  />
                </span>
              </button>
            ))}
            <small>
              {from
                ? dateLabel(from) + " – " + dateLabel(through)
                : "All posting dates"}{" "}
              · INR
            </small>
          </section>
        )}
        {has("To review") && (
          <section>
            <div className="activityTitle">
              <h2>To review</h2>
              <button
                className="link"
                onClick={() =>
                  drill(reviewPage, { through: through || today() })
                }
              >
                Accounting Review <ChevronRight />
              </button>
              <button
                className="link"
                onClick={() => drill(agingPage, { through })}
              >
                Aging <ChevronRight />
              </button>
            </div>
            {task(
              "Overdue invoices",
              lateInvoices.length,
              () => drill(arPage, { view: "Overdue", through }),
              true,
            )}
            {task(
              "Overdue Bills",
              lateBills.length,
              () => drill(apPage, { view: "Overdue", through }),
              true,
            )}
            {task("Unposted batches", pending, () => go("Journal Batches"))}
            {task(
              "Unlinked entries",
              entries,
              () => drill(reconciliation, { through }),
              true,
            )}
            {issues > 0 &&
              task(
                "Control differences",
                issues,
                () => drill(reviewPage, { through: through || today() }),
                true,
              )}
          </section>
        )}
      </div>
      {has("Recent transactions") && (
        <>
          <div className="activityTitle">
            <h2>Recent transactions</h2>
            <button className="link" onClick={() => drill(dayBook, dates)}>
              Day Book <ArrowRight />
            </button>
          </div>
          <DayRows docs={nominated.slice(0, 8)} open={open} data={data} />
        </>
      )}
      {has("Six-month trend") && (
        <details className="trend">
          <summary>Six-month trend</summary>
          <FinanceInsights
            labels={shared}
            asOf={cutoff}
            accounts={data.accounts}
            docs={docs}
            go={go}
            month={(from, through) => drill(pl, { from, through })}
            ledger={(account) => drill(glPage, { account })}
          />
        </details>
      )}
    </div>
  );
}
function DayRows({
  docs,
  open,
  data,
}: {
  docs: Posted[];
  open: (d: Posted) => void;
  data: Workspace;
}) {
  const names = new Map(data.accounts.map((a) => [a.code, a.name]));
  const accounts = (d: Posted, debit: boolean) =>
    d.lines
      .filter((x) => (debit ? x.paise > 0 : x.paise < 0))
      .map((x) => names.get(x.account) ?? x.account)
      .join(", ");
  return (
    <div className="scroll">
      <table className="dayRows">
        <thead>
          <tr>
            {[
              "Posting Date",
              "Document No.",
              "Reversed",
              "Type",
              "Description",
              "Debit Account",
              "Credit Account",
              "Amount (₹)",
            ].map((h, i) => (
              <th key={h} className={i === 7 ? "num" : ""}>
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {docs.map((d) => (
            <tr key={d.number} onDoubleClick={() => open(d)}>
              <td>{dateLabel(d.posting_date)}</td>
              <td>
                <button className="link" onClick={() => open(d)}>
                  {documentNo(d)}
                </button>
              </td>
              <td>{reversedText(d)}</td>
              <td>{d.kind}</td>
              <td title={d.memo}>{d.memo}</td>
              {[true, false].map((side) => (
                <td key={String(side)} title={accounts(d, side)}>
                  {accounts(d, side)}
                </td>
              ))}
              <td className="num">{money(d.amount)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {!docs.length && <p className="empty">No transactions in this view.</p>}
    </div>
  );
}
export function Book(
  props: Common & { initial: Range; page: string; company: string },
) {
  const { data, docs, go, open, enter, page, initial, company } = props;
  const isCash = page === cash;
  const [dates, setDates] = useState<Dates>(initial);
  const [account, choose] = useState(initial.account ?? ""),
    [kind, type] = useState(""),
    [q, search] = useState("");
  const { from, through } = dates,
    invalid = !!through && from > through;
  const book = bookRows(docs, data.accounts, { ...dates, account });
  const names = new Map(data.accounts.map((a) => [a.code, a.name]));
  const filter = (d: Posted) =>
    (!kind || kind === d.kind) &&
    [
      d.memo,
      documentNo(d),
      d.number,
      reversedText(d),
      d.student,
      d.vendor,
      d.external_no,
      ...d.lines.flatMap((l) => [l.account, names.get(l.account)]),
    ]
      .join(" ")
      .toLowerCase()
      .includes(q.trim().toLowerCase());
  const day = docs
    .filter(
      (d) =>
        (!from || d.posting_date >= from) &&
        (!through || d.posting_date <= through) &&
        filter(d),
    )
    .sort(
      (a, b) =>
        b.posting_date.localeCompare(a.posting_date) ||
        b.posted_at.localeCompare(a.posted_at),
    );
  const rows = book.rows.filter((x) => filter(x.d));
  const info = (d: Posted, side: boolean) =>
    d.lines
      .filter((l) => (side ? l.paise > 0 : l.paise < 0))
      .map((l) => l.account + " " + names.get(l.account))
      .join(", ");
  const header = [
    "Posting Date",
    "Document No.",
    "Reversed",
    "Type",
    "Description",
    "Cash / Bank",
    "Money In",
    "Money Out",
    "Balance",
  ];
  const summary = isCash
    ? ([
        ["Opening", book.opening],
        ["Money in", book.incoming],
        ["Money out", book.outgoing],
        ["Closing", book.closing],
      ] as const)
    : ([
        ["Debit", sum(day)],
        ["Credit", sum(day)],
      ] as const);
  function download() {
    exportRows(page, [
      [
        company,
        page,
        from || "Inception",
        through || "All dates",
        account || "All accounts",
      ],
      ...(isCash
        ? [
            header,
            ...rows.map((x) => [
              x.d.posting_date,
              documentNo(x.d),
              reversedText(x.d),
              x.d.kind,
              x.d.memo,
              x.accounts.join(", "),
              Math.max(x.net, 0) / 100,
              Math.max(0, -x.net) / 100,
              x.balance / 100,
            ]),
          ]
        : [
            [
              "Posting Date",
              "Document No.",
              "Reversed",
              "Type",
              "Description",
              "Debit",
              "Credit",
              "Amount",
            ],
            ...day.map((d) => [
              d.posting_date,
              documentNo(d),
              reversedText(d),
              d.kind,
              d.memo,
              info(d, true),
              info(d, false),
              d.amount / 100,
            ]),
          ]),
      ...summary.map(([label, n]) => [label, n / 100]),
    ]);
  }
  return (
    <section className="financeBook">
      <div className="command">
        {data.role !== "Viewer" && (
          <button onClick={() => enter("Expense")}>
            <Plus />
            New transaction
          </button>
        )}
        <button onClick={() => go("General Journals")}>General Journals</button>
        {isCash ? (
          <button
            onClick={() => {
              const options = data.banks?.filter((b) => b.account === account);
              if (options?.length === 1)
                props.drill(bankPage, { account: options[0]!.number });
              else go(bankAccountsPage);
            }}
          >
            <FileCheck2 />
            Reconcile bank
          </button>
        ) : (
          <button onClick={() => props.drill(cash, dates)}>
            Cash &amp; Bank Book
          </button>
        )}
        <span />
        <button disabled={invalid} onClick={download}>
          <Download />
          Export CSV
        </button>
        <button disabled={invalid} onClick={() => window.print()}>
          <Printer />
          Print
        </button>
      </div>
      <div className="reportFilters">
        <PeriodSelect data={data} dates={dates} setDates={setDates} />
        <label>
          From
          <input
            type="date"
            value={from}
            onChange={(e) => setDates({ ...dates, from: e.target.value })}
          />
        </label>
        <label>
          Through
          <input
            type="date"
            value={through}
            onChange={(e) => setDates({ ...dates, through: e.target.value })}
          />
        </label>
        {isCash ? (
          <label>
            Account
            <select value={account} onChange={(e) => choose(e.target.value)}>
              <option value="">All cash &amp; bank</option>
              {data.accounts.filter(liquid).map((a) => (
                <option key={a.code} value={a.code}>
                  {a.code} · {a.name}
                </option>
              ))}
            </select>
          </label>
        ) : (
          <label>
            Type
            <select value={kind} onChange={(e) => type(e.target.value)}>
              <option value="">All documents</option>
              {[
                "Journal",
                "Invoice",
                "Purchase",
                "Receipt",
                "Payment",
                "Reversal",
              ].map((k) => (
                <option key={k}>{k}</option>
              ))}
            </select>
          </label>
        )}
        <label className="find">
          <Search />
          <input
            type="search"
            placeholder="Find transactions"
            aria-label="Find transactions"
            value={q}
            onChange={(e) => search(e.target.value)}
          />
        </label>
      </div>
      {invalid ? (
        <p role="alert">Check the date range.</p>
      ) : (
        <>
          <p className="reportCaption">
            {company} · {from ? dateLabel(from) : "Inception"} –{" "}
            {through ? dateLabel(through) : "All dates"} · INR
          </p>
          <div className="bookTotals">
            {summary.map(([label, n]) => (
              <span key={label}>
                {label}
                <strong>₹{money(n)}</strong>
              </span>
            ))}
          </div>
          {isCash ? (
            <>
              <p className="reportCaption">
                {account
                  ? names.get(account)
                  : "Combined book · Transfers between these accounts have zero net effect."}{" "}
                {q &&
                  "Search narrows the rows. Totals and balances include the full period."}
              </p>
              <div className="scroll">
                <table className="dayRows">
                  <thead>
                    <tr>
                      {header.map((h, i) => (
                        <th key={h} className={i >= 6 ? "num" : ""}>
                          {h}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map(({ d, accounts, net, balance }) => (
                      <tr key={d.number}>
                        <td>{dateLabel(d.posting_date)}</td>
                        <td>
                          <button className="link" onClick={() => open(d)}>
                            {documentNo(d)}
                          </button>
                        </td>
                        <td>{reversedText(d)}</td>
                        <td>{d.kind}</td>
                        <td title={d.memo}>{d.memo}</td>
                        <td>{accounts.map((a) => names.get(a)).join(" / ")}</td>
                        <td className="num">{net > 0 ? money(net) : "–"}</td>
                        <td className="num">{net < 0 ? money(-net) : "–"}</td>
                        <td className="num">{money(balance)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {!rows.length && (
                  <p className="empty">
                    No cash or bank movements in this view.
                  </p>
                )}
              </div>
            </>
          ) : (
            <DayRows docs={day} data={data} open={open} />
          )}
        </>
      )}
    </section>
  );
}
