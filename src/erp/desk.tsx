import { useMemo, useState, type KeyboardEvent } from "react";
import {
  ChevronRight,
  Search,
  Landmark,
  Users,
  Truck,
  Book,
  Pin,
  CornerDownLeft,
  CalendarDays,
  List,
} from "lucide-react";
import { type Workspace, money, today } from "./model";
import {
  type Dates,
  bankLedgerPage,
  dayBook,
  period,
  periods,
  bankPage,
  titleFor,
} from "./accounting";
import { glPage, arPage, apPage, agingPage } from "./trade";

export const desk = "Accounting Desk";
export const journalLinks = [
  { key: "F7", page: "General Journals" },
  { key: "F6", page: "Cash Receipt Journals" },
  { key: "F5", page: "Payment Journals" },
] as const;
type Scope = Dates & { source?: string; account?: string };
type Drill = (page: string, scope: Scope) => void;
const kinds = ["G/L", "Customer", "Vendor", "Bank"] as const;
type Kind = (typeof kinds)[number];
const destinations = {
  "G/L": glPage,
  Customer: arPage,
  Vendor: apPage,
  Bank: bankLedgerPage,
};
const symbols = { "G/L": Book, Customer: Users, Vendor: Truck, Bank: Landmark };
type LedgerRow = {
  kind: Kind;
  code: string;
  name: string;
  balance: number;
  last: string;
};
export function ledgerIndex(data: Workspace, through: string) {
  const index = new Map<string, LedgerRow>();
  function add(kind: Kind, code: string, name: string) {
    index.set(kind + ":" + code, { kind, code, name, balance: 0, last: "" });
  }
  for (const x of data.accounts) add("G/L", x.code, x.name);
  for (const x of data.customers)
    add("Customer", x.number, x.name);
  for (const x of data.vendors) add("Vendor", x.number, x.name);
  for (const x of data.banks ?? []) add("Bank", x.number, x.name);
  function record(kind: Kind, code: string, amount: number, day: string) {
    const r = index.get(kind + ":" + code);
    if (r) {
      r.balance += amount;
      if (day > r.last) r.last = day;
    }
  }
  for (const d of data.documents) {
    const day = d.posting_date;
    if (through && day > through) continue;
    for (const l of d.lines) {
      record("G/L", l.account, l.paise, day);
      if (l.bank_no) record("Bank", l.bank_no, l.bank_amount ?? l.paise, day);
    }
    if (d.customer && d.movement != null)
      record("Customer", d.customer, d.movement, day);
    if (d.vendor && d.movement != null)
      record("Vendor", d.vendor, d.movement, day);
  }
  return [...index.values()].sort(
    (a, b) => b.last.localeCompare(a.last) || a.name.localeCompare(b.name),
  );
}
const words = (q: string) =>
  q.toLowerCase().trim().split(/\s+/).filter(Boolean);
function match(q: string, label: string) {
  const text = label.toLowerCase();
  return words(q).every((w) => text.includes(w));
}
function keys(e: KeyboardEvent<HTMLElement>) {
  if (e.altKey || e.ctrlKey || e.metaKey || e.nativeEvent.isComposing) return;
  const target = e.target as HTMLElement;
  if (!target.matches('input[type="search"],button[data-choice]')) return;
  const rows = Array.from(
    e.currentTarget.querySelectorAll<HTMLButtonElement>("button[data-choice]"),
  );
  const input = e.currentTarget.querySelector<HTMLInputElement>(
    'input[type="search"]',
  );
  const i = rows.findIndex((x) => x === target);
  if (e.key === "Enter" && target === input) {
    e.preventDefault();
    if (!e.repeat) rows[0]?.click();
  }
  if (e.key === "ArrowDown" || e.key === "ArrowUp") {
    e.preventDefault();
    const n =
      e.key === "ArrowDown" ? i + 1 : i === -1 ? rows.length - 1 : i - 1;
    (rows[n] ?? input)?.focus();
  }
}
export function LedgerLookup({
  data,
  drill,
  auto = false,
  initial = "",
}: {
  data: Workspace;
  drill: Drill;
  auto?: boolean;
  initial?: string;
}) {
  const [query, setQuery] = useState(initial);
  const [group, filter] = useState<Kind | "All">("All");
  const [limit, more] = useState(30);
  const [through, end] = useState(today);
  const items = useMemo(() => ledgerIndex(data, through), [data, through]);
  const q = query.trim().toLowerCase();
  const results = items.filter(
    (r) =>
      (group === "All" || group === r.kind) && match(q, r.code + " " + r.name),
  );
  if (q) {
    const rank = (r: LedgerRow) =>
      r.code.toLowerCase() === q
        ? 3
        : r.name.toLowerCase() === q
          ? 2
          : r.name.toLowerCase().startsWith(q) ||
              r.code.toLowerCase().startsWith(q)
            ? 1
            : 0;
    results.sort((a, b) => rank(b) - rank(a));
  }
  return (
    <section className="lookupPanel" onKeyDown={keys}>
      <div className="deskTitle">
        <h2>Find a ledger</h2>
        <label>
          As of{" "}
          <input
            type="date"
            required
            value={through}
            onChange={(e) => end(e.target.value)}
          />
        </label>
      </div>
      <div className="lookupField">
        <Search />
        <input
          type="search"
          data-entry-focus={auto}
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            more(30);
          }}
          placeholder="Account, party or bank name or code"
          aria-label="Find a ledger"
        />
        {!auto && <kbd>Alt L</kbd>}
      </div>
      <div className="deskTabs">
        {(["All", ...kinds] as const).map((t) => (
          <button
            key={t}
            aria-pressed={group === t}
            onClick={() => {
              filter(t);
              more(30);
            }}
          >
            {t}
          </button>
        ))}
      </div>
      {!through ? (
        <p role="alert">Choose an end date.</p>
      ) : (
        <>
          <div className="lookupLegend">
            <span>
              {q ? results.length + " matches" : "Recently used first"}
            </span>
            Closing balance
          </div>
          <div className="deskList" key={group + query + through}>
            {results.slice(0, limit).map((r) => {
              const Icon = symbols[r.kind];
              return (
                <button
                  key={r.kind + ":" + r.code}
                  data-choice
                  onClick={() =>
                    drill(destinations[r.kind], {
                      from: "",
                      through,
                      ...(r.kind === "Customer" || r.kind === "Vendor"
                        ? { source: r.code }
                        : { account: r.code }),
                    })
                  }
                >
                  <i>
                    <Icon />
                  </i>
                  <span>
                    {r.name}
                    <small>
                      {r.kind} · {r.code}
                    </small>
                  </span>
                  <b>
                    ₹{money(Math.abs(r.balance))}
                    {r.balance > 0 ? " Dr" : r.balance < 0 ? " Cr" : ""}
                  </b>
                  <ChevronRight />
                </button>
              );
            })}
            {!results.length && (
              <p role="status">
                No matching ledgers. Try a different name or group.
              </p>
            )}
            {results.length > limit && (
              <button className="link" onClick={() => more(limit + 30)}>
                Show more
              </button>
            )}
          </div>
        </>
      )}
    </section>
  );
}
export function AccountingDesk({
  data,
  go,
  drill,
  pinned,
  pin,
}: {
  data: Workspace;
  go: (page: string) => void;
  drill: Drill;
  pinned: boolean;
  pin: () => void;
}) {
  const [range, set] = useState("Financial year");
  const dates = period(range, data);
  const canPost = data.role !== "Viewer";
  return (
    <div className="desk">
      <div className="deskTop">
        <span>
          Press <kbd>Alt A</kbd> to return here from the books.
        </span>
        <button aria-pressed={pinned} onClick={pin}>
          <Pin />
          {pinned ? "Starts here on this device" : "Make this my start page"}
        </button>
      </div>
      <div className="deskLayout">
        <div className="deskLeft">
          {canPost && (
            <section>
              <div className="deskTitle">
                <h2>Journals</h2>
                <button className="link" onClick={() => go("Journal Batches")}>
                  <List />
                  Journal Batches
                </button>
              </div>
              <div className="deskLinks" aria-label="Journals">
                {journalLinks.map(({ page, key }) => (
                  <button key={page} onClick={() => go(page)}>
                    {page}
                    <kbd>{key}</kbd>
                  </button>
                ))}
              </div>
            </section>
          )}
          <section>
            <div className="deskTitle">
              <h2>Books &amp; reports</h2>
              <label>
                <CalendarDays />
                <select
                  aria-label="Books period"
                  value={range}
                  onChange={(e) => set(e.target.value)}
                >
                  {periods.map((p) => (
                    <option key={p}>{p}</option>
                  ))}
                </select>
              </label>
            </div>
            <div className="deskLinks">
              {[
                dayBook,
                "Cash & Bank Book",
                glPage,
                "Trial Balance",
                "Income & Expenditure",
                "Balance Sheet",
              ].map((title) => (
                <button key={title} onClick={() => drill(title, dates)}>
                  {titleFor(title, data)}
                  <ChevronRight />
                </button>
              ))}
            </div>
          </section>
          <section>
            <div className="deskTitle">
              <h2>Accounts &amp; outstanding balances</h2>
            </div>
            <div className="deskLinks">
              {[
                "Chart of Accounts",
                "Customers",
                "Vendors",
                "Open Invoices",
                "Open Purchase Invoices",
                agingPage,
                bankPage,
                "Bank Accounts",
                "G/L Registers",
              ].map((p) => (
                <button key={p} onClick={() => go(p)}>
                  {p}
                  <ChevronRight />
                </button>
              ))}
            </div>
          </section>
        </div>
        <LedgerLookup data={data} drill={drill} />
      </div>
    </div>
  );
}
