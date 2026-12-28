import { OperationsBar } from "./operations";
import { CircleCheck } from "lucide-react";
import { documentNo, reversedText } from "./model";
import { useState, useMemo } from "react";
import {
  ArrowRight,
  ArrowUpRight,
  ArrowDownLeft,
  ChevronRight,
  FileCheck2,
  Printer,
  Download,
  Search,
  CalendarDays,
  Wallet,
  TrendingUp,
  Landmark,
  SlidersHorizontal,
  Pin,
  CircleDollarSign,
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
import { atDate, postingOrder } from "./history";
import {
  workspacePreferences,
  sharedDefaults,
  titleFor,
  settingsPage,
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
type HomeProps = Common & {
  userName?: string;
  dates: Dates;
  setDates: (p: Dates) => void;
};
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
// The balances on the customer and vendor cards include unapplied journals.
// Aging and overdue counts remain restricted to invoices and bills.
export function tradeBalances(docs: Posted[], through: string) {
  let receivable = 0, payable = 0;
  for (const d of docs) {
    if (through && d.posting_date > through) continue;
    if (d.customer) receivable += d.movement ?? 0;
    if (d.vendor) payable -= d.movement ?? 0;
  }
  return { receivable, payable };
}
const remaining = (list: Posted[]) =>
  list.reduce((total, d) => total + (d.remaining ?? 0), 0);
export const greeting = (hour: number) =>
  hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : "Good evening";
const sum = (list: Posted[]) => list.reduce((s, d) => s + d.amount, 0);
// Equal time intervals, based only on posted movements. Reconstruct invoice
// balances at each cutoff so later payments and reversals stay in their period.
export function balanceHistory(data: Workspace, dates: Dates) {
  const days = data.documents.map((d) => d.posting_date).sort();
  const from = dates.from || days[0],
    end = dates.through || days.at(-1);
  if (!from || !end || end <= from) return [];
  const span = (Date.parse(end) - Date.parse(from)) / 86400000;
  const steps = Math.min(span, 15);
  return Array.from({ length: steps + 1 }, (_, index) => {
    const through = new Date(
      Date.parse(from) + 86400000 * Math.round((span * index) / steps),
    )
      .toISOString()
      .slice(0, 10);
    const r = calculate(data.accounts, data.documents, from, through);
    const { receivable, payable } = tradeBalances(data.documents, through);
    return [
      r.liquid.reduce((sum, x) => sum + x.closing, 0),
      receivable,
      payable,
      r.income - r.expenses,
    ];
  });
}
function Movement({ values }: { values: number[] }) {
  const lo = Math.min(...values),
    hi = Math.max(...values);
  if (values.length < 2 || lo === hi) return null;
  const points = values
    .map((n, i) =>
      [
        2 + (84 * i) / (values.length - 1),
        28 - (24 * (n - lo)) / (hi - lo),
      ].join(","),
    )
    .join(" ");
  return (
    <svg className="movement" aria-hidden="true" viewBox="0 0 88 32">
      <polygon
        points={"2,32 " + points + " 86,32"}
        fill="currentColor"
        opacity=".095"
      />
      <polyline
        points={points}
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinejoin="round"
        strokeLinecap="round"
        pathLength={1}
      />
    </svg>
  );
}
export function FinanceHome(props: HomeProps) {
  const { docs, data, go, drill, open, dates, setDates } = props;
  const prefs = workspacePreferences(data),
    shared = data.finance ?? sharedDefaults;
  const has = (s: string) => prefs.sections.includes(s);
  const { from, through } = dates,
    cutoff = through || today();
  const r = calculate(data.accounts, docs, from, through),
    snapshot = atDate(docs, through);
  const { receivable, payable } = tradeBalances(docs, through);
  const due = snapshot.filter((d) => d.kind === "Invoice" && d.remaining);
  const owed = snapshot.filter((d) => d.kind === "Purchase" && d.remaining);
  const nominated = docs
    .filter(
      (d) =>
        (!from || d.posting_date >= from) &&
        (!through || d.posting_date <= through),
    )
    .sort((a, b) => postingOrder(b, a));
  const batches = data.batches ?? [];
  const pending = batches.filter((b) => b.state !== "Posted").length;
  const checks = reconcile(data.accounts, snapshot);
  function tradeHint(purpose: string, count: number, item: string) {
    const journals = checks.reduce((sum, x) =>
      x.a.purpose === purpose ? sum + x.adjustments : sum, 0);
    return count + " open " + item + (count === 1 ? "" : "s") +
      (journals ? " · Journals " + (journals < 0 ? "−" : "+") + "₹" + money(Math.abs(journals)) : "");
  }
  const entries = checks.reduce((s, x) => s + x.exceptions.length, 0);
  const issues =
    checks.filter((x) => x.subledger !== x.gl || x.outstanding + x.adjustments !== x.gl)
      .length +
    bankControls(data, through || "9999-12-31").filter(
      (b) => b.exceptions || b.gl !== b.bank,
    ).length;
  const lateBills = owed.filter((d) => overdue(d, cutoff));
  const lateInvoices = due.filter((d) => overdue(d, cutoff));
  const reviewChecks = [
    lateInvoices.length,
    lateBills.length,
    pending,
    entries,
    issues,
  ];
  const checksDone = reviewChecks.filter((n) => n === 0).length;
  const openChecks = reviewChecks.length - checksDone;
  const series = useMemo(
    () => (has("Balances") ? balanceHistory(data, dates) : []),
    [data, dates.from, dates.through],
  );
  const kpi = (
    index: number,
    Icon: typeof Wallet,
    title: string,
    amount: number,
    hint: string,
    click: () => void,
  ) => (
    <button className="moneyTile" onClick={click}>
      <span>
        <i>
          <Icon />
        </i>
        {title}
        <ArrowUpRight />
      </span>
      <strong>₹{money(amount)}</strong>
      <small>
        {hint}
        <Movement values={series.map((s) => s[index]!)} />
      </small>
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
  return (
    <div className="financeHome">
      <section className="financeHeading">
        <div className="titleBlock">
          <p>
            {new Date(today() + "T00:00:00Z").toLocaleDateString("en-IN", {
              weekday: "long",
              day: "numeric",
              month: "long",
              year: "numeric",
              timeZone: "UTC",
            })}
          </p>
          <h1>
            {greeting(new Date().getHours())}
            {props.userName ? ", " + props.userName.split(" ")[0] : ""}
          </h1>
          <p className="briefing">
            {lateInvoices.length + lateBills.length === 0 ? (
              "Nothing is overdue."
            ) : (
              <>
                {lateInvoices.length > 0 && (
                  <button
                    className="link"
                    onClick={() => drill(arPage, { view: "Overdue", through })}
                  >
                    ₹{money(remaining(lateInvoices))} overdue from customers
                  </button>
                )}
                {lateInvoices.length > 0 && lateBills.length > 0 && " and "}
                {lateBills.length > 0 && (
                  <button
                    className="link"
                    onClick={() => drill(apPage, { view: "Overdue", through })}
                  >
                    ₹{money(remaining(lateBills))} overdue to vendors
                  </button>
                )}
              </>
            )}
          </p>
        </div>
        <div className="overviewScope">
          <CalendarDays />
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
      </section>
      <OperationsBar go={go} />
      <div className="bcShortcuts">
        <Pin aria-label="Shortcuts" />
        {prefs.shortcuts
          .filter((p) => p !== "User Setup" || data.role === "Owner")
          .map((p) => (
            <button key={p} onClick={() => drill(p, dates)}>
              {titleFor(p, data)}
            </button>
          ))}
        <button onClick={() => go(settingsPage)}>
          <SlidersHorizontal />
          Customise
        </button>
      </div>
      {has("Balances") && (
        <div className="financeMetrics">
          {kpi(
            0,
            Wallet,
            "Cash & bank",
            r.liquid.reduce((s, x) => s + x.closing, 0),
            boundary,
            () => drill(cash, dates),
          )}
          {kpi(
            1,
            ArrowDownLeft,
            "Receivables",
            receivable,
            tradeHint("Receivable", due.length, "invoice"),
            () => drill(arPage, { view: "All", through }),
          )}
          {kpi(
            2,
            ArrowUpRight,
            "Payables",
            payable,
            tradeHint("Payable", owed.length, "bill"),
            () => drill(apPage, { view: "All", through }),
          )}
          {kpi(
            3,
            TrendingUp,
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
      <div className="financeColumns">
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
            <p className={openChecks ? "reviewState" : "reviewState clear"}>
              <CircleCheck />
              {openChecks
                ? checksDone + " of " + reviewChecks.length + " checks clear"
                : "All clear. Your books are up to date."}
            </p>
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
            {task(
              "Control differences",
              issues,
              () => drill(reviewPage, { through: through || today() }),
              true,
            )}
          </section>
        )}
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
                <i>
                  {x.a.purpose === "Bank" ? <Landmark /> : <CircleDollarSign />}
                </i>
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
      </div>
      {has("Six-month trend") && (
        <FinanceInsights
          labels={shared}
          asOf={cutoff}
          accounts={data.accounts}
          docs={docs}
          go={go}
          month={(from, through) => drill(pl, { from, through })}
          ledger={(account) => drill(glPage, { account })}
          showCash={!has("Cash & bank")}
        />
      )}
      {has("Recent transactions") && (
        <section className="recentPanel">
          <div className="activityTitle">
            <h2>Recent transactions</h2>
            <button className="link" onClick={() => drill(dayBook, dates)}>
              Day Book <ArrowRight />
            </button>
          </div>
          <DayRows docs={nominated.slice(0, 8)} open={open} data={data} />
        </section>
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
              <td>
                <span className="docType" data-kind={d.kind}>
                  {d.kind}
                </span>
              </td>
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
  const { data, docs, go, open, page, initial, company } = props;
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
      d.customer,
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
                        <td>
                          <span className="docType" data-kind={d.kind}>
                            {d.kind}
                          </span>
                        </td>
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
