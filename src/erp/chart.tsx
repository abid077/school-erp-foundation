import { documentNo, reversedText } from "./model";
import { useState } from "react";
import {
  ChevronDown,
  ChevronRight,
  Search,
  Plus,
  Download,
  Settings2,
  PanelRight,
  Filter,
  FileSearch,
  Maximize2,
  Minimize2,
  ListTree,
  X,
  Printer,
} from "lucide-react";
import {
  call,
  money,
  dateLabel,
  message,
  today,
  yearStart,
  type Workspace,
  type Account,
  type Posted,
} from "./model";
import { calculate, tb, bs, pl } from "./reports";

import { Dialog, exportRows } from "./controls";

type Totals = ReturnType<typeof calculate>["all"][number];
type Drill = {
  account?: string;
  from: string;
  through: string;
  fields: Record<string, string>;
};
const headings = ["Asset", "Liability", "Fund", "Income", "Expense"];
const titles = [
  "Assets",
  "Liabilities",
  "Capital and funds",
  "Income",
  "Expenditure",
];
const measures = ["opening", "dr", "cr", "change", "closing"] as const;
const captions = [
  "Opening Balance",
  "Debit Amount",
  "Credit Amount",
  "Net Change",
  "Balance at Date",
];
const flags = [
  "All",
  "With activity",
  "Bank & Cash",
  "Trade Receivables",
  "Trade Payables",
  "Blocked",
];
import {
  canDirect,
  directEnabled,
  isControlAccount,
  titleFor,
} from "./accounting";
export { canDirect };
export function rangeFilter(
  rows: Totals[],
  from: string,
  through: string,
  i: number,
): Drill {
  const fields: Record<string, string> = {};
  if (rows.length !== 1)
    fields["G/L Account No."] = rows.map((x) => "=" + x.a.code).join("|");
  if (i === 1 || i === 2)
    fields[i === 1 ? "Debit Amount (₹)" : "Credit Amount (₹)"] = ">0";
  return {
    ...(rows.length === 1 ? { account: rows[0]!.a.code } : {}),
    from: i === 0 || i === 4 ? "" : from,
    through:
      i === 0 && from
        ? new Date(Date.parse(from) - 86400000).toISOString().slice(0, 10)
        : through,
    fields,
  };
}
export function Chart({
  period,
  data,
  company,
  card,
  add,
  done,
  open,
  drill,
  go,
}: {
  period?: { from: string; through: string } | undefined;
  data: Workspace;
  company: string;
  card: (a: Account) => void;
  add: () => void;
  done: (s: string) => void;
  open: (d: Posted) => void;
  drill: (f: Drill) => void;
  go: (p: string) => void;
}) {
  const [from, setFrom] = useState(
    period?.from ??
      data.periods.find((p) => p.starts <= today() && p.ends >= today())
        ?.starts ??
      yearStart(),
  );
  const [through, setThrough] = useState(period?.through ?? today());
  const [view, setView] = useState("All"),
    [query, search] = useState(""),
    [cat, category] = useState("");
  const [left, filters] = useState(true),
    [right, facts] = useState(
      () => typeof window !== "undefined" && window.innerWidth >= 1420,
    ),
    [full, expand] = useState(false);
  const [pick, select] = useState(""),
    [edit, settings] = useState<Account>();
  const [fold, setFold] = useState<string[]>([]),
    [flat, layout] = useState(false);
  const docs = data.documents;
  const all = calculate(data.accounts, docs, from, through).all;
  const rows = all.filter(
    ({ a, dr, cr }) =>
      (!cat || a.category === cat) &&
      [a.name, a.code, a.subgroup, a.purpose]
        .join(" ")
        .toLowerCase()
        .includes(query.toLowerCase().trim()) &&
      [
        true,
        !!dr || !!cr,
        ["Bank", "Cash"].includes(a.purpose),
        a.purpose === "Receivable",
        a.purpose === "Payable",
        !!a.blocked,
      ][flags.indexOf(view)],
  );
  const selected = rows.find((r) => r.a.code === pick) ?? rows[0];
  const invalid = !!through && from > through;
  const recent = selected
    ? docs
        .filter(
          (d) =>
            (!through || d.posting_date <= through) &&
            (!from || d.posting_date >= from) &&
            d.lines.some((l) => l.account === selected.a.code),
        )
        .slice(0, 6)
    : [];
  const accountTotals = (list: Totals[]) =>
    measures.map((k) => list.reduce((n, x) => n + x[k], 0));
  const order = [3, 4, 0, 1, 2];
  const cells = (list: Totals[]) => {
    const sums = accountTotals(list);
    return order.map((i) => {
      const v = sums[i]!;
      return (
        <td className="num" key={i}>
          <button
            disabled={!v && i !== 3 && i !== 4}
            onClick={() => drill(rangeFilter(list, from, through, i))}
          >
            {money(v)}
          </button>
        </td>
      );
    });
  };
  const extra = (a: Account) => [
    a.purpose,
    directEnabled(a) ? "Yes" : "No",
    a.blocked ? "Yes" : "No",
    a.review_mode ?? "Allow",
  ];
  function line(x: Totals) {
    const a = x.a;
    return (
      <tr
        key={a.code}
        data-record={a.code}
        aria-selected={selected === x}
        onClick={() => select(a.code)}
        onDoubleClick={() => card(a)}
      >
        <td>
          <button onClick={() => card(a)}>{a.code}</button>
        </td>
        <td style={{ paddingLeft: flat ? 8 : a.subgroup ? 38 : 22 }}>
          <button onClick={() => card(a)}>{a.name}</button>
        </td>
        {cells([x])}
        <td>Posting</td>
        <td>{a.category}</td>
        {extra(a).map((s, i) => (
          <td key={i}>{s}</td>
        ))}
      </tr>
    );
  }
  function group(name: string, key: string, list: Totals[], nested = false) {
    const hidden = fold.includes(key);
    return (
      <tr key={key} className={nested ? "accountBand sub" : "accountBand"}>
        <td colSpan={2}>
          <button
            aria-expanded={!hidden}
            onClick={() =>
              setFold(hidden ? fold.filter((x) => x !== key) : [...fold, key])
            }
          >
            {hidden ? <ChevronRight /> : <ChevronDown />}
            {name} ({list.length})
          </button>
        </td>
        {cells(list)}
        <td>Total</td>
        <td />
        <td colSpan={4} />
      </tr>
    );
  }
  const columns = [
    "No.",
    "Name",
    ...order.map((i) => captions[i]!),
    "Account Type",
    "Account Category",
    "Posting Purpose",
    "Direct Posting",
    "Blocked",
    "Review Policy",
  ];
  return (
    <section className={"register chart" + (full ? " wide" : "")}>
      <div className="ribbon">
        <strong>Chart of Accounts</strong>
        <button onClick={() => filters(!left)}>
          {view}
          <ChevronDown />
        </button>
        <button
          title="Account details"
          aria-pressed={right}
          onClick={() => facts(!right)}
        >
          <PanelRight />
        </button>
        <Search />
        <input
          type="search"
          aria-label="Search chart"
          placeholder="No., name, group"
          value={query}
          onChange={(e) => search(e.target.value)}
        />
        {data.role === "Owner" && (
          <>
            <button onClick={add}>
              <Plus />
              New
            </button>
            <button
              disabled={!selected}
              onClick={() => {
                settings(selected?.a);
              }}
            >
              <Settings2 />
              Edit Account
            </button>
          </>
        )}
        <button
          disabled={!selected}
          onClick={() => selected && card(selected.a)}
        >
          Card
        </button>
        <button
          disabled={!selected || invalid}
          onClick={() =>
            selected && drill(rangeFilter([selected], from, through, 3))
          }
        >
          <FileSearch />
          Ledger Entries
        </button>
        <button onClick={() => layout(!flat)}>
          <ListTree />
          {flat ? "Group accounts" : "Flat list"}
        </button>
        <button onClick={() => go(tb)}>Trial Balance</button>
        <div className="push" />
        <button
          title="Export chart"
          disabled={invalid}
          onClick={() =>
            exportRows("Chart of Accounts", [
              [from, through],
              [...columns, "Subcategory"],
              ...rows.map((x) => [
                x.a.code,
                x.a.name,
                ...order.map((i) => accountTotals([x])[i]! / 100),
                "Posting",
                x.a.category,
                ...extra(x.a),
                x.a.subgroup ?? "",
              ]),
            ])
          }
        >
          <Download />
        </button>
        <button title="Print chart" onClick={() => window.print()}>
          <Printer />
        </button>
        <button
          title="Filters"
          aria-pressed={left}
          onClick={() => filters(!left)}
        >
          <Filter />
        </button>
        <button title="Focus mode" onClick={() => expand(!full)}>
          {full ? <Minimize2 /> : <Maximize2 />}
        </button>
      </div>
      <div className="ledgerBody">
        {left && (
          <section className="views">
            <div>
              <b>Views</b>
              <button onClick={() => filters(false)} title="Hide filters">
                <X />
              </button>
            </div>
            {flags.map((f) => (
              <button
                key={f}
                className={f === view ? "picked" : ""}
                onClick={() => setView(f)}
              >
                {f}
              </button>
            ))}
            <details open>
              <summary>Filter list by…</summary>
              <label>
                Account Category
                <select value={cat} onChange={(e) => category(e.target.value)}>
                  <option value="">All categories</option>
                  {headings.map((c) => (
                    <option key={c}>{c}</option>
                  ))}
                </select>
              </label>
            </details>
            <details open>
              <summary>Filter totals by…</summary>
              <label>
                Starting Date
                <input
                  type="date"
                  value={from}
                  onChange={(e) => setFrom(e.target.value)}
                />
              </label>
              <label>
                Ending Date
                <input
                  type="date"
                  value={through}
                  onChange={(e) => setThrough(e.target.value)}
                />
              </label>
              {data.periods.map((p) => (
                <button
                  key={p.starts}
                  onClick={() => {
                    setFrom(p.starts);
                    setThrough(p.ends);
                  }}
                >
                  {dateLabel(p.starts)} – {dateLabel(p.ends)}
                </button>
              ))}
            </details>
            <button
              onClick={() => {
                category("");
                search("");
                setView("All");
                setFrom("");
                setThrough("");
                setFold([]);
              }}
            >
              Clear filters
            </button>
          </section>
        )}
        <section className="ledgerMain">
          {invalid ? (
            <p role="alert">Starting date must be on or before ending date.</p>
          ) : (
            <>
              <div className="ledgerScroll frozen">
                <table aria-label="Chart of Accounts">
                  <thead>
                    <tr>
                      {columns.map((h, i) => (
                        <th key={h} className={i >= 2 && i <= 6 ? "num" : ""}>
                          {h}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {flat
                      ? rows.map(line)
                      : headings.flatMap((c, i) => {
                          const members = rows.filter(
                            (r) => r.a.category === c,
                          );
                          if (!members.length) return [];
                          const groups = Array.from(
                            new Set(members.map((x) => x.a.subgroup || "")),
                          );
                          return [
                            group(titles[i]!, c, members),
                            ...(fold.includes(c)
                              ? []
                              : groups.flatMap((g) => {
                                  const list = members.filter(
                                      (x) => (x.a.subgroup || "") === g,
                                    ),
                                    key = c + ":" + g;
                                  return [
                                    ...(g ? [group(g, key, list, true)] : []),
                                    ...(fold.includes(key)
                                      ? []
                                      : list.map(line)),
                                  ];
                                })),
                          ];
                        })}
                  </tbody>
                </table>
                {!rows.length && <p className="empty">No matching accounts.</p>}
              </div>
              <div className="sums">
                {rows.length} posting accounts ·{" "}
                {from ? dateLabel(from) : "Inception"} –{" "}
                {through ? dateLabel(through) : "All dates"} · Dr ₹
                {money(accountTotals(rows)[1]!)} · Cr ₹
                {money(accountTotals(rows)[2]!)} · Net ₹
                {money(accountTotals(rows)[3]!)}
              </div>
            </>
          )}
        </section>
        {right && selected && !invalid && (
          <section className="views facts">
            <div>
              <b>G/L Account Details</b>
              <button title="Close details" onClick={() => facts(false)}>
                <X />
              </button>
            </div>
            <h3>
              {selected.a.code} · {selected.a.name}
            </h3>
            <small>
              {selected.a.category} ·{" "}
              {selected.a.subgroup || selected.a.purpose}
            </small>
            <h3>Balance at Date</h3>
            <button
              className="bigMoney"
              onClick={() => drill(rangeFilter([selected], from, through, 4))}
            >
              ₹{money(selected.closing)}
            </button>
            <p>
              {selected.a.blocked
                ? "Blocked"
                : directEnabled(selected.a)
                  ? "Direct posting allowed"
                  : "Indirect posting only"}
            </p>
            {data.groups
              .filter((g) => g.account === selected.a.code)
              .map((g) => (
                <button key={g.code} onClick={() => go("Posting Groups")}>
                  {g.code} · {g.name}
                </button>
              ))}
            <h3>Recent Entries</h3>
            {recent.map((d) => (
              <button
                className="entryLink"
                key={d.number}
                onClick={() => open(d)}
              >
                <span>
                  {documentNo(d)} · {dateLabel(d.posting_date)}
                  <small>
                    {d.kind} · Reversed {reversedText(d)} · {d.memo}
                  </small>
                </span>
                {money(
                  d.lines.reduce(
                    (n, l) => n + (l.account === selected.a.code ? l.paise : 0),
                    0,
                  ),
                )}
              </button>
            ))}
            {!recent.length && <p>No activity in this period.</p>}
            <h3>Reports</h3>
            {[bs, pl].map((p) => (
              <button key={p} onClick={() => go(p)}>
                {titleFor(p, data)}
              </button>
            ))}
          </section>
        )}
      </div>
      {edit && (
        <AccountSettings
          edit={edit}
          company={company}
          done={done}
          close={() => settings(undefined)}
        />
      )}
    </section>
  );
}

export function AccountSettings({
  edit,
  company,
  done,
  close,
}: {
  edit: Account;
  company: string;
  done: (s: string) => void;
  close: () => void;
}) {
  const [busy, wait] = useState(false),
    [error, warn] = useState(""),
    [direct, toggle] = useState(directEnabled(edit));
  return (
    <Dialog
      title={"Edit G/L Account · " + edit.code}
      close={() => close()}
      locked={busy}
    >
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          const f = new FormData(e.currentTarget);
          wait(true);
          warn("");
          try {
            await call("account_settings", company, {
              code: edit.code,
              revision: edit.revision,
              name: f.get("name"),
              subgroup: f.get("subgroup"),
              blocked: f.has("blocked"),
              direct: f.has("direct"),
              ...(isControlAccount(edit)
                ? {
                    direct_owner: f.has("direct_owner"),
                    direct_side: f.get("direct_side"),
                  }
                : {}),
              review_mode: f.get("review_mode"),
            });
            close();
            done("G/L account updated.");
          } catch (e) {
            warn(message(e));
          } finally {
            wait(false);
          }
        }}
      >
        <fieldset className="fields" disabled={busy}>
          <label>
            Name
            <input
              name="name"
              required
              maxLength={100}
              defaultValue={edit.name}
            />
          </label>
          <label>
            Subcategory
            <input
              name="subgroup"
              defaultValue={edit.subgroup}
              maxLength={60}
              placeholder={"Group under " + edit.category}
            />
          </label>
          <label>
            Review policy
            <select name="review_mode" defaultValue={edit.review_mode}>
              <option value="Allow">Allow review</option>
              <option value="Match">Require balanced review</option>
              <option value="Off">Disabled</option>
            </select>
          </label>
          <label className="inlineCheck">
            <input
              type="checkbox"
              name="direct"
              checked={direct}
              onChange={(e) => toggle(e.target.checked)}
            />
            Direct posting
          </label>
          {isControlAccount(edit) && (
            <>
              <label>
                Allowed G/L side
                <select
                  name="direct_side"
                  defaultValue={edit.direct_side ?? "Both"}
                >
                  <option value="Both">Debit and credit</option>
                  <option value="Debit">Debit only</option>
                  <option value="Credit">Credit only</option>
                </select>
              </label>
              <label className="inlineCheck">
                <input
                  type="checkbox"
                  name="direct_owner"
                  defaultChecked={edit.direct_owner !== false}
                />
                Only owners may post directly
              </label>
            </>
          )}
          <label className="inlineCheck">
            <input
              type="checkbox"
              name="blocked"
              defaultChecked={edit.blocked}
            />
            Block new postings
          </label>
        </fieldset>
        {isControlAccount(edit) && (
          <p role="status" className={direct ? "notice" : ""}>
            {direct
              ? "G/L-only journals are enabled. Direct entries bypass the subledger and appear in reconciliation. Unresolved entries block period close."
              : "Only linked subledger postings are allowed. Enable direct posting for G/L-only adjustments."}
          </p>
        )}
        <p>
          Blocking also prevents automatic postings to this account. Existing
          entries and permitted reversals remain available.
        </p>
        {error && <p role="alert">{error}</p>}
        <footer>
          <button type="button" disabled={busy} onClick={() => close()}>
            Cancel
          </button>
          <button disabled={busy} className="primary">
            Save
          </button>
        </footer>
      </form>
    </Dialog>
  );
}
