import {
  sharedDefaults,
  titleFor,
  period as preset,
  periods,
} from "./accounting";
import { useState } from "react";
import {
  Printer,
  Download,
  ChevronDown,
  ChevronRight,
  PanelRight,
} from "lucide-react";
import {
  today,
  yearStart,
  money,
  dateLabel,
  type Workspace,
  type Posted,
  type Account,
} from "./model";
import { exportRows } from "./controls";
import { isControl } from "./trade";

export const bs = "Balance Sheet",
  pl = "Income & Expenditure",
  tb = "Trial Balance",
  coa = "Chart of Accounts",
  cash = "Cash & Bank Book";
export const reports = [bs, pl, tb, coa, cash];
const categories = ["Asset", "Liability", "Fund", "Income", "Expense"];
const headings = [
  "Assets",
  "Liabilities",
  "Capital & Funds",
  "Income",
  "Expenditure",
];
export function calculate(
  accounts: Account[],
  docs: Posted[],
  from: string,
  to: string,
) {
  const lines = new Map(
    accounts.map((a) => [
      a.code,
      { a, opening: 0, dr: 0, cr: 0, change: 0, closing: 0 },
    ]),
  );
  for (const d of docs) {
    if (to && d.posting_date > to) continue;
    for (const l of d.lines) {
      const row = lines.get(l.account)!;
      if (from && d.posting_date < from) row.opening += l.paise;
      else {
        row.dr += Math.max(0, l.paise);
        row.cr += Math.max(0, -l.paise);
      }
      row.change = row.dr - row.cr;
      row.closing = row.opening + row.change;
    }
  }
  const all = [...lines.values()];
  const total = (category: string, key: "change" | "closing") =>
    all.reduce((n, x) => n + (x.a.category === category ? x[key] : 0), 0);
  const income = 0 - total("Income", "change"),
    expenses = total("Expense", "change");
  const retained = 0 - total("Income", "closing") - total("Expense", "closing");
  const assets = total("Asset", "closing");
  const funding =
    0 - total("Liability", "closing") - total("Fund", "closing") + retained;
  const liquid = all.filter((x) => ["Bank", "Cash"].includes(x.a.purpose));
  return { all, income, expenses, retained, assets, funding, liquid };
}
export function Report({
  page,
  data,
  company,
  branch,
  setBranch,
  drill,
  card,
  add,
  period,
}: {
  period?: { from: string; through: string } | undefined;
  page: string;
  data: Workspace;
  company: string;
  branch: string;
  setBranch: (s: string) => void;
  drill: (code: string, from: string, to: string, side?: string) => void;
  card: (a: Account) => void;
  add: () => void;
}) {
  const shared = data.finance ?? sharedDefaults;
  const [from, start] = useState(
    page === bs
      ? ""
      : (period?.from ??
          data.periods.find((p) => p.starts <= today() && p.ends >= today())
            ?.starts ??
          yearStart()),
  );
  const [to, end] = useState(period?.through ?? today());
  const [hide, toggle] = useState(false),
    [pane, detail] = useState(page === coa || page === cash);
  const [q, search] = useState(""),
    [focus, select] = useState("");
  const [fold, collapse] = useState<string[]>([]);
  const docs = data.documents.filter((d) => !branch || d.branch === branch);
  const r = calculate(data.accounts, docs, from, to);
  const list = (page === cash ? r.liquid : r.all).filter(
    (x) =>
      (page !== bs || !["Income", "Expense"].includes(x.a.category)) &&
      (page !== pl || ["Income", "Expense"].includes(x.a.category)) &&
      (!hide || x.opening || x.dr || x.cr) &&
      (!q ||
        [x.a.name, x.a.code, x.a.category]
          .join(" ")
          .toLowerCase()
          .includes(q.toLowerCase())),
  );
  const active = list.find((x) => x.a.code === focus) ?? list[0];
  const headers =
    page === bs
      ? ["Balance (₹)"]
      : page === pl
        ? ["Net Change (₹)"]
        : [
            "Opening",
            "Debit",
            "Credit",
            "Net Change",
            "Closing Dr.",
            "Closing Cr.",
          ];
  const cells = (x: (typeof r.all)[number]) =>
    page === bs
      ? [x.closing * (x.a.category === "Asset" ? 1 : -1)]
      : page === pl
        ? [x.change * (x.a.category === "Income" ? -1 : 1)]
        : [
            x.opening,
            x.dr,
            x.cr,
            x.change,
            Math.max(0, x.closing),
            Math.max(0, -x.closing),
          ];
  const totals = (ls: typeof list) =>
    headers.map((_, i) => ls.reduce((n, x) => n + cells(x)[i]!, 0));
  const summary =
    page === bs
      ? [
          ["Assets", r.assets],
          ["Liabilities and funds", r.funding],
          ["Difference", r.assets - r.funding],
        ]
      : page === pl
        ? [
            [shared.incomeLabel, r.income],
            [shared.expenseLabel, r.expenses],
            [shared.result, r.income - r.expenses],
          ]
        : page === cash
          ? [["Net cash position", r.liquid.reduce((n, x) => n + x.closing, 0)]]
          : [
              ["Closing debits", totals(list)[4]!],
              ["Closing credits", totals(list)[5]!],
            ];
  const recent = active
    ? docs
        .filter(
          (d) =>
            (!to || d.posting_date <= to) &&
            d.lines.some((l) => l.account === active.a.code),
        )
        .slice(0, 6)
    : [];
  const invalid = !!from && !!to && from > to;
  function download() {
    const rows: (string | number)[][] = [
      [
        company,
        titleFor(page, data),
        branch || "All branches",
        from || "Inception",
        to || "All dates",
      ],
      ["No.", "Name", "Category", ...headers],
      ...list.map((x) => [
        x.a.code,
        x.a.name,
        x.a.category,
        ...cells(x).map((v) => v / 100),
      ]),
    ];
    if (page === bs)
      rows.push([
        "",
        "Cumulative surplus / (deficit)",
        "Fund",
        r.retained / 100,
      ]);
    summary.forEach(([name, value]) =>
      rows.push([String(name), Number(value) / 100]),
    );
    exportRows(titleFor(page, data), rows);
  }
  return (
    <section className="reportPage">
      <div className="command">
        {data.role === "Owner" && page === coa && (
          <button onClick={add}>＋ New Account</button>
        )}
        <button disabled={!active} onClick={() => active && card(active.a)}>
          Account Card
        </button>
        <button
          disabled={!active}
          onClick={() => active && drill(active.a.code, from, to)}
        >
          Ledger Entries
        </button>
        <button onClick={() => collapse(fold.length ? [] : categories)}>
          {fold.length ? "Expand All" : "Collapse All"}
        </button>
        <span />
        <button disabled={invalid} onClick={download}>
          <Download />
          Export CSV
        </button>
        <button disabled={invalid} onClick={() => window.print()}>
          <Printer />
          Print
        </button>
        <button onClick={() => detail(!pane)} title="Show account details">
          <PanelRight />
        </button>
      </div>
      <div className="reportFilters">
        <label>
          Period
          <select
            value=""
            onChange={(e) => {
              const next = preset(e.target.value, data);
              if (page !== bs) start(next.from);
              end(next.through);
            }}
          >
            <option disabled value="">
              Choose dates…
            </option>
            {periods.map((p) => (
              <option key={p}>{p}</option>
            ))}
          </select>
        </label>
        {page !== bs && (
          <label>
            Starting Date
            <input
              type="date"
              value={from}
              onChange={(e) => start(e.target.value)}
            />
          </label>
        )}
        <label>
          {page === bs ? "As of" : "Ending Date"}
          <input type="date" value={to} onChange={(e) => end(e.target.value)} />
        </label>
        <label>
          Branch
          <select value={branch} onChange={(e) => setBranch(e.target.value)}>
            <option value="">All branches</option>
            {data.branches.map((b) => (
              <option key={b.code} value={b.code}>
                {b.name}
              </option>
            ))}
          </select>
        </label>
        {(page === coa || page === cash) && (
          <label>
            Search accounts
            <input
              type="search"
              placeholder="Name or number"
              value={q}
              onChange={(e) => search(e.target.value)}
            />
          </label>
        )}
        <label className="inlineCheck">
          <input
            type="checkbox"
            checked={hide}
            onChange={() => toggle(!hide)}
          />
          Hide inactive
        </label>
      </div>
      {invalid ? (
        <p role="alert">Ending date must be on or after starting date.</p>
      ) : (
        <>
          <p className="reportCaption">
            {company} · {branch || "All branches"} ·{" "}
            {from && dateLabel(from) + " – "}
            {to ? dateLabel(to) : "All dates"} · INR
          </p>
          <div className="reportBody">
            <div className="scroll">
              <table aria-label={page}>
                <thead>
                  <tr>
                    <th>No.</th>
                    <th>Name</th>
                    {page === coa && (
                      <>
                        <th>Posting Type</th>
                        <th>Direct Posting</th>
                      </>
                    )}
                    {headers.map((h) => (
                      <th className="num" key={h}>
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                {categories.map((cat, i) => {
                  const group = list.filter((x) => x.a.category === cat);
                  if (!group.length) return null;
                  const folded = fold.includes(cat);
                  return (
                    <tbody key={cat}>
                      <tr className="sectionRow">
                        <td colSpan={page === coa ? 4 : 2}>
                          <button
                            onClick={() =>
                              collapse(
                                folded
                                  ? fold.filter((c) => c !== cat)
                                  : [...fold, cat],
                              )
                            }
                          >
                            {folded ? <ChevronRight /> : <ChevronDown />}
                            {cat === "Income"
                              ? shared.incomeLabel
                              : cat === "Expense"
                                ? shared.expenseLabel
                                : headings[i]}
                          </button>
                        </td>
                        {totals(group).map((v, j) => (
                          <td className="num" key={j}>
                            {money(v)}
                          </td>
                        ))}
                      </tr>
                      {!folded &&
                        group.map((x) => (
                          <tr
                            key={x.a.code}
                            aria-selected={active === x && pane}
                            onClick={() => select(x.a.code)}
                          >
                            <td>
                              <button
                                className="link"
                                onClick={() => card(x.a)}
                              >
                                {x.a.code}
                              </button>
                            </td>
                            <td>{x.a.name}</td>
                            {page === coa && (
                              <>
                                <td>{x.a.purpose}</td>
                                <td>{isControl(x.a) ? "No" : "Yes"}</td>
                              </>
                            )}
                            {cells(x).map((v, j) => (
                              <td key={j} className="num">
                                <button
                                  disabled={!v}
                                  onClick={() =>
                                    drill(
                                      x.a.code,
                                      j === 0 && headers.length > 1
                                        ? ""
                                        : j >= 4
                                          ? ""
                                          : from,
                                      j === 0 && headers.length > 1 && from
                                        ? new Date(Date.parse(from) - 86400000)
                                            .toISOString()
                                            .slice(0, 10)
                                        : to,
                                      headers.length > 1 && j === 1
                                        ? "Debit"
                                        : headers.length > 1 && j === 2
                                          ? "Credit"
                                          : undefined,
                                    )
                                  }
                                >
                                  {v ? money(v) : "–"}
                                </button>
                              </td>
                            ))}
                          </tr>
                        ))}
                    </tbody>
                  );
                })}
                {page === bs && (
                  <tbody>
                    <tr>
                      <td />
                      <td>Cumulative surplus / (deficit)</td>
                      <td className="num">{money(r.retained)}</td>
                    </tr>
                  </tbody>
                )}
                {headers.length > 1 && (
                  <tfoot>
                    <tr className="sectionRow">
                      <th colSpan={page === coa ? 4 : 2}>Total</th>
                      {totals(list).map((v, j) => (
                        <th className="num" key={j}>
                          {money(v)}
                        </th>
                      ))}
                    </tr>
                  </tfoot>
                )}
              </table>
            </div>
            {pane && active && (
              <aside>
                <h2>Account Details</h2>
                <h3>
                  {active.a.code} · {active.a.name}
                </h3>
                <p>
                  {active.a.category} · {active.a.purpose}
                </p>
                <h3>Balance ₹{money(active.closing)}</h3>
                <button
                  className="link"
                  onClick={() => drill(active.a.code, "", to)}
                >
                  Show all entries
                </button>
                <h3>Recent postings</h3>
                {recent.map((d) => (
                  <p key={d.number}>
                    {dateLabel(d.posting_date)} · {d.number}
                    <br />
                    {d.memo}
                  </p>
                ))}
              </aside>
            )}
          </div>
          <div className="reportTotals">
            {summary.map(([name, value]) => (
              <div key={name}>
                {name}
                <strong>₹{money(Number(value))}</strong>
              </div>
            ))}
          </div>
        </>
      )}
    </section>
  );
}

export function FinanceInsights({
  accounts,
  docs,
  go,
  month,
  ledger,
  labels = sharedDefaults,
  asOf = today(),
}: {
  labels?: typeof sharedDefaults;
  asOf?: string;
  accounts: Account[];
  docs: Posted[];
  go: (page: string) => void;
  month: (from: string, to: string) => void;
  ledger: (account: string) => void;
}) {
  const day = asOf,
    last = new Date(day + "T00:00:00Z");
  const months = Array.from({ length: 6 }, (_, i) => {
    const dt = (offset: number, d: number) =>
      new Date(
        Date.UTC(last.getUTCFullYear(), last.getUTCMonth() - 5 + i + offset, d),
      );
    const from = dt(0, 1).toISOString().slice(0, 10),
      through = i === 5 ? day : dt(1, 0).toISOString().slice(0, 10);
    const { income, expenses } = calculate(accounts, docs, from, through);
    return {
      from,
      through,
      income,
      expenses,
      label: dt(0, 1).toLocaleString("en-IN", {
        month: "short",
        timeZone: "UTC",
      }),
    };
  });
  const { liquid, assets, retained } = calculate(accounts, docs, "", day);
  const values = months.flatMap((m) => [m.income, m.expenses]);
  const lo = Math.min(0, ...values),
    hi = Math.max(0, ...values),
    y = (v: number) => 12 + (112 * (hi - v)) / (hi - lo || 1);
  const [selected, setSelected] = useState(5);
  const m = months[selected]!;
  return (
    <section className="insights">
      <div>
        <div className="activityTitle">
          <h2>{labels.statement}</h2>
          <button className="link" onClick={() => go(pl)}>
            View statement ›
          </button>
        </div>
        <div className="key">
          <span>{labels.incomeLabel}</span>
          <span>{labels.expenseLabel}</span>
          <small>Last six months · ₹</small>
        </div>
        <svg
          className="monthly"
          viewBox="0 0 480 153"
          role="group"
          aria-label="Monthly income and expenditure"
        >
          {[0, 1, 2, 3, 4].map((i) => (
            <line
              key={i}
              x1="0"
              x2="480"
              y1={12 + i * 28}
              y2={12 + i * 28}
              stroke="#e5e9eb"
            />
          ))}
          {months.map((row, i) => (
            <g
              key={row.from}
              transform={"translate(" + i * 80 + " 0)"}
              tabIndex={0}
              role="button"
              aria-label={
                row.from +
                " income " +
                money(row.income) +
                " expenditure " +
                money(row.expenses)
              }
              onMouseEnter={() => setSelected(i)}
              onFocus={() => setSelected(i)}
              onKeyDown={(e) => {
                if (e.key === "Enter") month(row.from, row.through);
              }}
              onClick={() => month(row.from, row.through)}
            >
              <rect
                x="0"
                width="80"
                height="152"
                fill={i === selected ? "#0085900c" : "transparent"}
              />
              {[row.income, row.expenses].map((v, j) => (
                <rect
                  key={j}
                  x={19 + j * 22}
                  width="19"
                  y={Math.min(y(v), y(0))}
                  height={Math.abs(y(v) - y(0))}
                  fill={j ? "#405878" : "#00838e"}
                />
              ))}
              <text
                x="40"
                y="144"
                fontSize="12"
                textAnchor="middle"
                fill="#334750"
              >
                {row.label}
              </text>
            </g>
          ))}
          <line
            x1="0"
            x2="480"
            y1={y(0)}
            y2={y(0)}
            stroke="#9eabad"
            pointerEvents="none"
          />
        </svg>
        <button className="link" onClick={() => month(m.from, m.through)}>
          {m.label} · ₹{money(m.income)} {labels.incomeLabel} · ₹
          {money(m.expenses)} {labels.expenseLabel}
        </button>
      </div>
      <div>
        <div className="activityTitle">
          <h2>Cash &amp; Bank</h2>
          <button className="link" onClick={() => go(cash)}>
            Open book ›
          </button>
        </div>
        <small>Balance as of {dateLabel(day)}</small>
        <strong>₹{money(liquid.reduce((s, l) => s + l.closing, 0))}</strong>
        {liquid.map((x) => (
          <button
            className="position"
            key={x.a.code}
            onClick={() => ledger(x.a.code)}
          >
            {x.a.name}
            <span>{money(x.closing)}</span>
          </button>
        ))}
      </div>
      <div>
        <div className="activityTitle">
          <h2>Financial Position</h2>
          <button className="link" onClick={() => go(bs)}>
            Balance sheet ›
          </button>
        </div>
        <small>Total assets as of {dateLabel(day)}</small>
        <strong>₹{money(assets)}</strong>
        <button className="position" onClick={() => go(bs)}>
          Cumulative result<span>{money(retained)}</span>
        </button>
        <button className="position" onClick={() => month(m.from, m.through)}>
          {m.label} · {labels.result}
          <span>{money(m.income - m.expenses)}</span>
        </button>
        <button className="link" onClick={() => go(tb)}>
          Trial Balance ›
        </button>
      </div>
    </section>
  );
}
