import { useMemo, useState, type ReactNode } from "react";
import {
  ArrowDown,
  ArrowUp,
  ChevronDown,
  Download,
  Filter,
  Info,
  Maximize2,
  Minimize2,
  PanelLeft,
  Search,
  X,
  FileSearch,
  BookmarkPlus,
  Trash2,
} from "lucide-react";
import { openMovement, liveApplications, usedAt } from "./open-items";
import { applications, atDate, balancesByEntry, postingOrder } from "./history";
import {
  CheckCheck,
  FileText,
  Undo2,
  ArrowRightLeft,
  Printer,
} from "lucide-react";
import {
  call,
  documentNo,
  reversedText,
  isReversed,
  message,
  type Line,
  money,
  today,
  type Workspace,
  type Posted,
  type Account,
} from "./model";
import { matches } from "./filters";
import { Columns3, Pin } from "lucide-react";
import { Dialog, exportRows } from "./controls";
import {
  apPage,
  arPage,
  glPage,
  dateText,
  isOpen,
  kindText,
  partyOf,
  overdue,
} from "./trade";

type Row = {
  info: Line;
  d: Posted;
  id: string;
  account: string;
  amount: number;
  name: string;
  accountName: string;
  line: string;
};
type Column = {
  title: string;
  get: (r: Row) => string | number;
  cash?: boolean;
  date?: boolean;
  click?: (r: Row) => void;
};
type Filters = {
  fields?: Record<string, string>;
  view: string;
  query: string;
  from: string;
  through: string;
  account: string;
  source: string;
};
const empty: Filters = {
  view: "All",
  query: "",
  from: "",
  through: "",
  account: "",
  source: "",
};

export function Ledger({
  page,
  data,
  scope,
  initial,
  open,
  party,
  account,
  actions,
  company,
  done,
  settle,
  related,
}: {
  company: string;
  done: (s: string) => void;
  settle: (d: Posted) => void;
  related: (d: Posted, gl: boolean) => void;
  page: string;
  data: Workspace;
  scope: string;
  initial: Partial<Filters>;
  open: (d: Posted) => void;
  party: (d: Posted) => void;
  account: (a: Account) => void;
  actions: ReactNode;
}) {
  const gl = page === glPage,
    vendor = page === apPage;
  const key = "school-ledger-views:" + scope + ":" + page;
  const [saved, setSaved] = useState<Record<string, Filters>>(() => {
    try {
      return JSON.parse(localStorage.getItem(key) ?? "{}");
    } catch {
      return {};
    }
  });
  function save(views: Record<string, Filters>) {
    try {
      localStorage.setItem(key, JSON.stringify(views));
    } catch {
      window.alert(
        "Browser storage is unavailable. This view will last until you leave the page.",
      );
    }
    setSaved(views);
  }
  const [f, update] = useState<Filters>({ ...empty, ...initial });
  function set(next: Filters) {
    update(next);
  }
  const [choose, customize] = useState(false);
  const [prefs, setPrefs] = useState<{ hidden: string[]; freeze: boolean }>(
    () => {
      try {
        const x = JSON.parse(localStorage.getItem(key + ":columns") ?? "null");
        if (Array.isArray(x?.hidden))
          return { hidden: x.hidden, freeze: !!x.freeze };
      } catch {}
      return { hidden: [], freeze: false };
    },
  );
  function preferences(next: typeof prefs) {
    setPrefs(next);
    try {
      localStorage.setItem(key + ":columns", JSON.stringify(next));
    } catch {}
  }
  const [chosen, select] = useState("");
  const [sort, order] = useState({ index: 0, dir: -1 });
  const [side, toggle] = useState(true),
    [detail, inspect] = useState(false),
    [full, expand] = useState(false);
  const [search, find] = useState(false);
  const todayDate = today();
  const byCode = new Map(data.accounts.map((a) => [a.code, a]));
  const [mode, reviewMode] = useState(false),
    [marked, mark] = useState<number[]>([]);
  const [busy, wait] = useState(false),
    [error, warn] = useState("");
  const [modal, showModal] = useState<
    "details" | "statement" | "review" | "undo" | "find"
  >();
  const effective = useMemo(
    () => atDate(data.documents, f.through),
    [data.documents, f.through],
  );
  const running = useMemo(
    () => balancesByEntry(effective, gl),
    [effective, gl],
  );
  const rows: Row[] = useMemo(() => {
    const accounts = new Map(data.accounts.map((a) => [a.code, a.name]));
    // A customer and vendor can share the same display number.
    const customerNames = new Map(
      (data.customers).map((p) => [p.number, p.name]),
    );
    const vendorNames = new Map(data.vendors.map((p) => [p.number, p.name]));
    return effective.flatMap((d) => {
      if (!gl && !(vendor ? d.vendor : d.customer)) return [];
      const lines = gl
        ? d.lines
        : [
            {
              ...d.lines.find((l) => !l.direct_control && l.account === d.control && l.paise === d.movement),
              account: d.control!,
              paise: d.movement!,
            },
          ];
      return lines.map((l, i) => ({
        d,
        info: l,
        id: d.number + "-" + i,
        line: String(i + 1),
        account: l.account,
        amount: l.paise,
        name:
          (d.vendor
            ? vendorNames.get(d.vendor)
            : customerNames.get(d.customer ?? "")) ?? "",
        accountName: accounts.get(l.account) ?? "",
      }));
    });
  }, [data, gl, vendor, effective]);
  const byPosting = useMemo(
    () => new Map(data.documents.map((d) => [d.number, d])),
    [data.documents],
  );
  const current = (d: Posted) => byPosting.get(d.number) ?? d;
  const appliesTo = (d: Posted) =>
    d.allocations && !d.reverses ? liveApplications(d.allocations).map(a=>a.source===d.number?a.invoice:a.source).join(", ") :
    d.applies_to ??
    (d.reverses ? byPosting.get(d.reverses)?.applies_to : null) ??
    "";
  const show = (r: Row) => open(current(r.d));
  const showAccount = (r: Row) => {
    const a = byCode.get(r.account);
    if (a) account(a);
  };
  const showParty = (r: Row) => party(r.d);
  const cols: Column[] = [
    {
      title: "Posting Date",
      get: (r) => r.d.posting_date,
      date: true,
      click: show,
    },
    { title: "Document Type", get: (r) => kindText(r.d) },
    { title: "Document No.", get: (r) => documentNo(r.d), click: show },
    { title: "Reversed", get: (r) => reversedText(r.d) },
  ];
  if (gl)
    cols.push(
      { title: "G/L Account No.", get: (r) => r.account, click: showAccount },
      {
        title: "G/L Account Name",
        get: (r) => r.accountName,
        click: showAccount,
      },
      {
        title: "Source Type",
        get: (r) =>
          r.info.direct_control
            ? "Direct G/L"
            : r.info.bank_no && !r.d.customer && !r.d.vendor
              ? "Bank Account"
              : partyOf(r.d),
      },
      { title: "Bank No.", get: (r) => r.info.bank_no ?? "" },
    );
  cols.push(
    {
      title: gl ? "Source No." : vendor ? "Vendor No." : "Customer No.",
      get: (r) => r.info.direct_control ? "" : r.d.vendor || r.d.customer || "",
      click: showParty,
    },
    {
      title: gl ? "Source Name" : vendor ? "Vendor Name" : "Customer Name",
      get: (r) => r.info.direct_control ? "" : r.name,
      click: showParty,
    },
    { title: "Description", get: (r) => r.d.memo },
    { title: "Amount (₹)", get: (r) => r.amount, cash: true },
    {
      title: "Running Balance (₹)",
      get: (r) => running.get(r.id) ?? 0,
      cash: true,
    },
  );
  if (!gl)
    cols.push(
      {
        title: "Remaining Amount (₹)",
        get: (r) => openMovement(r.d),
        cash: true,
      },
      { title: "Open", get: (r) => (openMovement(r.d) ? "Yes" : "No") },
      {
        title: "Days Overdue",
        get: (r) =>
          isOpen(r.d) && r.d.due_date
            ? Math.max(
                0,
                Math.floor(
                  (Date.parse(f.through || todayDate) -
                    Date.parse(r.d.due_date)) /
                    86400000,
                ),
              )
            : "",
      },
      {
        title: "Applied Amount (₹)",
        get: (r) =>
          r.d.allocations ? Math.sign(r.d.movement??0)*usedAt(r.d) : r.d.remaining != null
            ? (vendor ? -1 : 1) * (r.d.amount - r.d.remaining)
            : 0,
        cash: true,
      },
      { title: "Due Date", get: (r) => r.d.due_date ?? "", date: true },
      { title: "Control Account", get: (r) => r.account, click: showAccount },
    );
  cols.push(
    {
      title: "Debit Amount (₹)",
      get: (r) => Math.max(0, r.amount),
      cash: true,
    },
    {
      title: "Credit Amount (₹)",
      get: (r) => Math.max(0, -r.amount),
      cash: true,
    },
    { title: "Posting Group", get: (r) => r.d.posting_group || "" },
    { title: "External Document No.", get: (r) => r.d.external_no || "" },
    {
      title: "Applies to Doc. No.",
      get: (r) => appliesTo(r.d),
    },
    { title: "Posting ID", get: (r) => r.d.number, click: show },
    { title: "Reversed by", get: (r) => current(r.d).reversed_by ?? "" },
    {
      title: "Created",
      get: (r) =>
        new Date(r.d.posted_at).toLocaleString("en-IN", {
          timeZone: "Asia/Kolkata",
        }),
    },
  );
  cols.push(
    { title: "Entry No.", get: (r) => r.info.entry ?? "" },
    { title: "User ID", get: (r) => r.d.posted_by?.slice(0, 8) ?? "" },
  );
  if (gl)
    cols.push(
      { title: "Line No.", get: (r) => r.line },
      { title: "Reviewed", get: (r) => (r.info.review ? "Yes" : "No") },
      { title: "Review ID", get: (r) => r.info.review ?? "" },
      { title: "Reviewed by", get: (r) => r.info.reviewer?.slice(0, 8) ?? "" },
      {
        title: "Reviewed at",
        get: (r) =>
          r.info.reviewed_at
            ? new Date(r.info.reviewed_at).toLocaleString("en-IN", {
                timeZone: "Asia/Kolkata",
              })
            : "",
      },
    );
  const batches = new Map(data.batches?.map((b) => [b.id, b.batch_no]));
  cols.push({
    title: "Register No.",
    get: (r) => String(batches.get(r.d.batch ?? "") ?? ""),
  });
  for (const dim of data.dimensions ?? []) {
    cols.push({title: "Dimension " + dim.code, get: r => r.d.dimensions?.[dim.code] ?? ""});
  }
  const visible = cols.filter((c) => !prefs.hidden.includes(c.title));
  const fieldNames = cols.filter((c) => !c.date);
  const [field, changeField] = useState("Document No.");
  const constraints = Object.entries(f.fields ?? {}).filter(([, v]) =>
    v.trim(),
  );
  const views: Record<string, (d: Posted) => boolean> = {
    All: () => true,
    ...(gl
      ? {
          "Not reviewed": () => true,
          Reviewed: () => true,
          "Customer entries": (d: Posted) => !!d.customer,
          "Vendor entries": (d: Posted) => !!d.vendor,
          "General journals": (d: Posted) => d.kind === "Journal",
        }
      : {
          "Open entries": (d: Posted) => !!openMovement(d),
          Overdue: (d: Posted) => overdue(d, f.through || todayDate),
          "Partially paid": (d: Posted) => isOpen(d) && d.remaining! < d.amount,
          "Fully paid": (d: Posted) => d.remaining === 0,
        }),
    Invoices: (d) => d.kind === "Invoice" || d.kind === "Purchase",
    Payments: (d) => d.kind === "Receipt" || d.kind === "Payment",
    Reversals: isReversed,
    "Not reversed": (d) => !isReversed(d),
  };
  const query = f.query.trim().toLowerCase();
  const shown = rows.filter(
    (r) =>
      (f.view === "Reviewed"
        ? !!r.info.review
        : f.view === "Not reviewed"
          ? !r.info.review
          : true) &&
      (views[f.view]?.(r.d) ?? true) &&
      (!f.from || r.d.posting_date >= f.from) &&
      (!f.through || r.d.posting_date <= f.through) &&
      (!f.account || r.account === f.account) &&
      (!f.source || r.d.vendor === f.source || r.d.customer === f.source) &&
      constraints.every(([name, filter]) => {
        const c = fieldNames.find((x) => x.title === name);
        return !c || matches(c.get(r), filter, c.cash);
      }) &&
      (!query ||
        cols.some((c) =>
          String(c.cash ? money(Number(c.get(r))) : c.get(r))
            .toLowerCase()
            .includes(query),
        )),
  );
  const column = cols[sort.index]!;
  shown.sort((a, b) => {
    const x = column.get(a),
      y = column.get(b);
    return (
      sort.dir *
      (typeof x === "number" && typeof y === "number"
        ? x - y
        : String(x).localeCompare(String(y), undefined, { numeric: true })) ||
      (sort.index === 0 ? sort.dir * (postingOrder(a.d, b.d) ||
        (a.info.entry ?? 0) - (b.info.entry ?? 0)) : 0)
    );
  });
  const selected = shown.find((r) => r.id === chosen) ?? shown[0];
  const total = shown.reduce((sum, r) => sum + r.amount, 0);
  const debit = shown.reduce((n, r) => n + Math.max(0, r.amount), 0);
  const remaining = shown.reduce((sum, r) => sum + openMovement(r.d) * (vendor ? -1 : 1), 0);
  const reviewable = shown.filter((r) => !!r.info.entry && !r.info.review);
  const checked = reviewable.filter((r) => marked.includes(r.info.entry!));
  const checkedTotal = checked.reduce((s, r) => s + r.amount, 0);
  const undoLines = selected?.info.review
    ? data.documents.flatMap((d) =>
        d.lines
          .filter((l) => l.review === selected.info.review)
          .map((l) => ({ d, amount: l.paise, account: l.account, info: l })),
      )
    : [];
  const selectedParty = selected?.d.vendor || selected?.d.customer;
  const partyDocs = effective.filter(
    (d) => selectedParty && (vendor ? d.vendor : d.customer) === selectedParty,
  );
  const statementDocs = partyDocs
    .filter((d) => !f.from || d.posting_date >= f.from)
    .sort(postingOrder);
  const opening = partyDocs
    .filter((d) => f.from && d.posting_date < f.from)
    .reduce((n, d) => n + (d.movement ?? 0), 0);
  const history = selected ? applications(effective, selected.d) : [];
  const accessible = data.role !== "Viewer";
  const settleDoc = selected && current(selected.d);
  async function review() {
    if (busy || !selected) return;
    wait(true);
    warn("");
    try {
      const undo = modal === "undo";
      const result = await call<{ count: number }>(
        undo ? "unreview" : "review",
        company,
        undo
          ? { review: selected.info.review }
          : { entries: checked.map((x) => x.info.entry) },
      );
      mark([]);
      showModal(undefined);
      done(
        result.count +
          (undo ? " entries returned to review." : " entries reviewed."),
      );
    } catch (e) {
      warn(message(e));
    } finally {
      wait(false);
    }
  }
  const sources = [
    ...(page !== apPage ? (data.customers) : []),
    ...(page !== arPage ? data.vendors : []),
  ];
  return (
    <section className={"register" + (full ? " wide" : "")}>
      <div className="ribbon">
        <strong>{page}</strong>
        <button onClick={() => toggle(!side)}>
          {f.view}
          <ChevronDown />
        </button>
        <button
          title="Search entries"
          aria-label="Search entries"
          onClick={() => find(!search)}
        >
          <Search />
        </button>
        {(search || f.query) && (
          <input
            autoFocus
            value={f.query}
            type="search"
            placeholder="Search entries"
            onChange={(e) => set({ ...f, query: e.target.value })}
          />
        )}
        <button disabled={!selected} onClick={() => showModal("find")}>
          <FileSearch />
          Find entries…
        </button>
        {gl && accessible && (
          <button
            aria-pressed={mode}
            onClick={() => {
              reviewMode(!mode);
              mark([]);
            }}
          >
            <CheckCheck />
            Review Entries
          </button>
        )}
        {!gl && (
          <>
            <button disabled={!selected} onClick={() => showModal("details")}>
              Applied Entries
            </button>
            <button disabled={!selected} onClick={() => showModal("statement")}>
              <FileText />
              Statement
            </button>
            {accessible && (
              <button
                disabled={!settleDoc?.remaining || !selected?.d.remaining}
                onClick={() => settleDoc && settle(settleDoc)}
              >
                Apply Payment
              </button>
            )}
          </>
        )}
        <button
          disabled={!selected || (gl && !selected.d.control)}
          onClick={() => selected && related(selected.d, !gl)}
        >
          <ArrowRightLeft />
          {gl ? "Subledger" : "G/L Entries"}
        </button>
        {actions}
        <div className="push" />
        <button title="Personalize columns" onClick={() => customize(true)}>
          <Columns3 />
          Columns
        </button>
        <button
          title="Freeze first column"
          aria-pressed={prefs.freeze}
          onClick={() => preferences({ ...prefs, freeze: !prefs.freeze })}
        >
          <Pin />
        </button>
        <button
          title="Export filtered entries"
          onClick={() =>
            exportRows(page, [
              visible.map((c) => c.title),
              ...shown.map((r) =>
                visible.map((c) =>
                  c.cash ? Number(c.get(r)) / 100 : c.get(r),
                ),
              ),
            ])
          }
        >
          <Download />
        </button>
        <button
          title="Filters and views"
          aria-pressed={side}
          onClick={() => toggle(!side)}
        >
          {side ? <Filter /> : <PanelLeft />}
        </button>
        <button
          title="Entry details"
          aria-pressed={detail}
          onClick={() => inspect(!detail)}
        >
          <Info />
        </button>
        <button title="Focus mode" onClick={() => expand(!full)}>
          {full ? <Minimize2 /> : <Maximize2 />}
        </button>
      </div>
      {mode && gl && (
        <div className="reviewbar">
          <button
            disabled={!checked.length}
            onClick={() => {
              warn("");
              showModal("review");
            }}
          >
            <CheckCheck />
            Mark Reviewed
          </button>
          <button
            disabled={!selected?.info.review}
            onClick={() => {
              warn("");
              showModal("undo");
            }}
          >
            <Undo2 />
            Remove Review
          </button>
          <span>
            {checked.length} selected · Difference ₹{money(checkedTotal)}
          </span>
          <button
            onClick={() => {
              reviewMode(false);
              mark([]);
            }}
          >
            Close Review <X />
          </button>
        </div>
      )}
      {modal && selected && (
        <Dialog
          title={
            modal === "review"
              ? "Review G/L Entries"
              : modal === "undo"
                ? "Remove Review"
                : modal === "statement"
                  ? (vendor ? "Vendor" : "Customer") + " Statement"
                  : modal === "find"
                    ? "Find Entries"
                    : "Detailed Ledger Entries"
          }
          close={() => showModal(undefined)}
          locked={busy}
        >
          {modal === "review" || modal === "undo" ? (
            <>
              <p>
                {modal === "undo"
                  ? "All entries in this review will be returned to the unreviewed list, including entries outside the current filter."
                  : "Check the selected account and amounts before marking as reviewed."}
              </p>
              <div className="scroll">
                <table>
                  <thead>
                    <tr>
                      <th>Entry No.</th>
                      <th>Document No.</th>
                      <th>Reversed</th>
                      <th>G/L Account</th>
                      <th className="num">Amount (₹)</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(modal === "undo" ? undoLines : checked).map((r) => (
                      <tr key={r.info.entry}>
                        <td>{r.info.entry}</td>
                        <td>{documentNo(r.d)}</td>
                        <td>{reversedText(r.d)}</td>
                        <td>{r.account}</td>
                        <td className="num">{money(r.amount)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {modal === "undo" ? (
                <p>Review ID · {selected.info.review}</p>
              ) : (
                <p>
                  Difference ₹{money(checkedTotal)} ·{" "}
                  {byCode.get(checked[0]?.account ?? "")?.review_mode ===
                  "Match"
                    ? "Matching balance required"
                    : "Review by account"}
                </p>
              )}
              {error && <p role="alert">{error}</p>}
              <footer>
                <button disabled={busy} onClick={() => showModal(undefined)}>
                  Cancel
                </button>
                <button className="primary" disabled={busy} onClick={review}>
                  {modal === "undo" ? "Remove Review" : "Mark Reviewed"}
                </button>
              </footer>
            </>
          ) : modal === "find" ? (
            <>
              <h3>
                {documentNo(selected.d)} · {kindText(selected.d)}
              </h3>
              <p>
                {dateText(selected.d.posting_date)} · {selected.d.memo}
              </p>
              <div className="actions">
                <button
                  onClick={() => {
                    showModal(undefined);
                    show(selected);
                  }}
                >
                  Open Document
                </button>
                <button
                  onClick={() => {
                    showModal(undefined);
                    related(selected.d, true);
                  }}
                >
                  General Ledger Entries
                </button>
                {selected.d.control && (
                  <button
                    onClick={() => {
                      showModal(undefined);
                      related(selected.d, false);
                    }}
                  >
                    {selected.d.vendor ? "Vendor" : "Customer"} Ledger Entries
                  </button>
                )}
                {selected.d.control && (
                  <button onClick={() => showModal("details")}>
                    Applied Entries
                  </button>
                )}
              </div>
              <h3>Posting Breakdown</h3>
              <div className="scroll">
                <table>
                  <thead>
                    <tr>
                      <th>Entry No.</th>
                      <th>Account</th>
                      <th>Name</th>
                      <th className="num">Debit</th>
                      <th className="num">Credit</th>
                    </tr>
                  </thead>
                  <tbody>
                    {selected.d.lines.map((l, i) => (
                      <tr key={i}>
                        <td>{l.entry}</td>
                        <td>
                          <button
                            className="link"
                            onClick={() => {
                              showModal(undefined);
                              account(byCode.get(l.account)!);
                            }}
                          >
                            {l.account}
                          </button>
                        </td>
                        <td>{byCode.get(l.account)?.name}</td>
                        <td className="num">{money(Math.max(l.paise, 0))}</td>
                        <td className="num">{money(Math.max(-l.paise, 0))}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          ) : (
            <>
              <h3>
                {selected.name} · {selectedParty}
              </h3>
              <p>
                {modal === "statement" && f.from
                  ? dateText(f.from)
                  : "Inception"}{" "}
                – {f.through ? dateText(f.through) : "All dates"} · INR
              </p>
              {modal === "statement" && (
                <p>
                  Opening balance ₹{money(opening)} · All movements for this
                  party for the selected dates
                </p>
              )}
              <div className="scroll">
                <table>
                  <thead>
                    <tr>
                      {[
                        "Posting Date",
                        "Document Type",
                        "Document No.",
                        "Reversed",
                        "Applied to",
                        "Debit",
                        "Credit",
                        "Balance",
                      ].map((s) => (
                        <th key={s}>{s}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {(modal === "statement" ? statementDocs : history).map(
                      (d, i, list) => (
                        <tr key={d.number}>
                          <td>{dateText(d.posting_date)}</td>
                          <td>{kindText(d)}</td>
                          <td>
                            <button
                              className="link"
                              onClick={() => {
                                showModal(undefined);
                                open(current(d));
                              }}
                            >
                              {documentNo(d)}
                            </button>
                          </td>
                          <td>{reversedText(d)}</td>
                          <td>{appliesTo(d)}</td>
                          <td className="num">
                            {money(Math.max(d.movement ?? 0, 0))}
                          </td>
                          <td className="num">
                            {money(Math.max(0, -(d.movement ?? 0)))}
                          </td>
                          <td className="num">
                            {money(
                              modal === "statement"
                                ? (running.get(d.number + "-0") ?? 0)
                                : list
                                    .slice(0, i + 1)
                                    .reduce((n, x) => n + (x.movement ?? 0), 0),
                            )}
                          </td>
                        </tr>
                      ),
                    )}
                  </tbody>
                </table>
              </div>
              <h3>
                Closing balance ₹
                {money(
                  (modal === "statement" ? statementDocs : history).reduce(
                    (n, x) => n + (x.movement ?? 0),
                    modal === "statement" ? opening : 0,
                  ),
                )}
              </h3>
              <footer>
                <button onClick={() => window.print()}>
                  <Printer />
                  Print
                </button>
                <button
                  onClick={() =>
                    exportRows((selectedParty ?? "Ledger") + "-" + modal, [
                      [
                        selectedParty ?? "",
                        selected.name,
                        f.through || "All dates",
                      ],
                      ["Opening", modal === "statement" ? opening / 100 : 0],
                      [
                        "Date",
                        "Type",
                        "Document No.",
                        "Reversed",
                        "Description",
                        "Applied to",
                        "Debit",
                        "Credit",
                      ],
                      ...(modal === "statement" ? statementDocs : history).map(
                        (d) => [
                          d.posting_date,
                          kindText(d),
                          documentNo(d),
                          reversedText(d),
                          d.memo,
                          appliesTo(d),
                          Math.max(d.movement ?? 0, 0) / 100,
                          Math.max(0, -(d.movement ?? 0)) / 100,
                        ],
                      ),
                    ])
                  }
                >
                  <Download />
                  Export CSV
                </button>
              </footer>
            </>
          )}
        </Dialog>
      )}
      {choose && (
        <Dialog title="Personalize columns" close={() => customize(false)}>
          <p>
            Choose the fields shown in this list and its CSV export. Your
            selection is saved on this device.
          </p>
          <div className="fields">
            {cols.map((c) => {
              const shown = !prefs.hidden.includes(c.title);
              return (
                <label className="inlineCheck" key={c.title}>
                  <input
                    type="checkbox"
                    checked={shown}
                    disabled={shown && visible.length === 1}
                    onChange={() =>
                      preferences({
                        ...prefs,
                        hidden: shown
                          ? [...prefs.hidden, c.title]
                          : prefs.hidden.filter((x) => x !== c.title),
                      })
                    }
                  />
                  {c.title}
                </label>
              );
            })}
          </div>
          <footer>
            <button onClick={() => preferences({ hidden: [], freeze: false })}>
              Restore defaults
            </button>
            <button className="primary" onClick={() => customize(false)}>
              Done
            </button>
          </footer>
        </Dialog>
      )}
      <div className="ledgerBody">
        {side && (
          <section className="views">
            <div>
              <b>Views</b>
              <button
                title="Save this view on this device"
                onClick={() => {
                  const name = window
                    .prompt("Save this view on this device as")
                    ?.trim();
                  if (name) save({ ...saved, [name]: f });
                }}
              >
                <BookmarkPlus />
              </button>
              <button title="Hide views" onClick={() => toggle(false)}>
                <X />
              </button>
            </div>
            {Object.keys(views).map((v) => (
              <button
                key={v}
                className={f.view === v ? "picked" : ""}
                onClick={() => set({ ...f, view: v })}
              >
                {v}
              </button>
            ))}
            {Object.entries(saved).map(([name, filters]) => (
              <div key={name}>
                <button onClick={() => set(filters)}>{name}</button>
                <button
                  title="Remove saved view"
                  onClick={() => {
                    const next = { ...saved };
                    delete next[name];
                    save(next);
                  }}
                >
                  <Trash2 />
                </button>
              </div>
            ))}
            <details open>
              <summary>Filter list by…</summary>
              <label>
                {gl ? "G/L Account No." : "Control account"}
                <select
                  value={f.account}
                  onChange={(e) => set({ ...f, account: e.target.value })}
                >
                  <option value="">All accounts</option>
                  {data.accounts
                    .filter(
                      (a) =>
                        gl || a.purpose === (vendor ? "Payable" : "Receivable"),
                    )
                    .map((a) => (
                      <option key={a.code} value={a.code}>
                        {a.code} · {a.name}
                      </option>
                    ))}
                </select>
              </label>
              <label>
                {gl ? "Source" : vendor ? "Vendor" : "Customer"}
                <select
                  value={f.source}
                  onChange={(e) => set({ ...f, source: e.target.value })}
                >
                  <option value="">All</option>
                  {sources.map((s) => (
                    <option key={s.number} value={s.number}>
                      {s.number} · {s.name}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Field
                <select
                  value={field}
                  onChange={(e) => changeField(e.target.value)}
                >
                  {fieldNames.map((c) => (
                    <option key={c.title}>{c.title}</option>
                  ))}
                </select>
              </label>
              <label>
                {field}
                <input
                  type="search"
                  placeholder={
                    fieldNames.find((c) => c.title === field)?.cash
                      ? "e.g. 100..500 or >0"
                      : "e.g. INV*|REC*"
                  }
                  value={f.fields?.[field] ?? ""}
                  onChange={(e) =>
                    set({
                      ...f,
                      fields: { ...f.fields, [field]: e.target.value },
                    })
                  }
                />
              </label>
              {constraints.map(([name, value]) => (
                <button
                  className="filterTag"
                  key={name}
                  title="Remove filter"
                  onClick={() =>
                    set({ ...f, fields: { ...f.fields, [name]: "" } })
                  }
                >
                  {name} · {value}
                  <X />
                </button>
              ))}
            </details>
            <details open={!!f.from || !!f.through}>
              <summary>Filter totals by…</summary>
              <label>
                From
                <input
                  type="date"
                  value={f.from}
                  onChange={(e) => set({ ...f, from: e.target.value })}
                />
              </label>
              <label>
                Through
                <input
                  type="date"
                  value={f.through}
                  onChange={(e) => set({ ...f, through: e.target.value })}
                />
              </label>
            </details>
            <button onClick={() => set(empty)}>Clear filters</button>
          </section>
        )}
        <section className="ledgerMain">
          {f.through && f.from > f.through && (
            <p role="alert">Starting date must be on or before ending date.</p>
          )}
          <div
            className={prefs.freeze ? "ledgerScroll frozen" : "ledgerScroll"}
            tabIndex={0}
            onKeyDown={(e) => {
              if (!selected) return;
              if (e.key === "Enter" && e.target === e.currentTarget)
                show(selected);
              if (e.key === "ArrowDown" || e.key === "ArrowUp") {
                e.preventDefault();
                const next =
                  shown[
                    shown.indexOf(selected) + (e.key === "ArrowDown" ? 1 : -1)
                  ];
                if (next) {
                  select(next.id);
                  e.currentTarget
                    .querySelectorAll("tbody tr")
                    [shown.indexOf(next)]?.scrollIntoView({ block: "nearest" });
                }
              }
            }}
          >
            <table aria-label={page}>
              <thead>
                <tr>
                  {gl && mode && (
                    <th>
                      <input
                        type="checkbox"
                        aria-label="Select visible unreviewed entries"
                        checked={
                          !!reviewable.length &&
                          checked.length === reviewable.length
                        }
                        onChange={(e) =>
                          mark(
                            e.target.checked
                              ? reviewable.map((r) => r.info.entry!)
                              : [],
                          )
                        }
                      />
                    </th>
                  )}
                  {visible.map((c) => (
                    <th key={c.title}>
                      <button
                        onClick={() =>
                          order({
                            index: cols.indexOf(c),
                            dir: cols.indexOf(c) === sort.index ? -sort.dir : 1,
                          })
                        }
                      >
                        {c.title}
                        {cols.indexOf(c) === sort.index &&
                          (sort.dir < 0 ? <ArrowDown /> : <ArrowUp />)}
                      </button>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {shown.map((r) => (
                  <tr
                    key={r.id}
                    data-record={gl ? String(r.info.entry) : r.d.number}
                    aria-selected={r.id === selected?.id}
                    onClick={() => select(r.id)}
                    onDoubleClick={() => show(r)}
                  >
                    {gl && mode && (
                      <td className="reviewCheck">
                        {r.info.review ? (
                          <button
                            title="Show review"
                            onClick={() => {
                              warn("");
                              showModal("undo");
                            }}
                          >
                            <CheckCheck />
                          </button>
                        ) : (
                          <input
                            type="checkbox"
                            aria-label={"Select entry " + r.info.entry}
                            checked={marked.includes(r.info.entry!)}
                            onChange={(e) =>
                              mark(
                                e.target.checked
                                  ? [...marked, r.info.entry!]
                                  : marked.filter((n) => n !== r.info.entry),
                              )
                            }
                          />
                        )}
                      </td>
                    )}
                    {visible.map((c) => {
                      const v = c.get(r);
                      const label = c.cash
                        ? money(Number(v) || 0)
                        : c.date
                          ? dateText(String(v))
                          : String(v);
                      return (
                        <td
                          key={c.title}
                          title={label}
                          className={c.cash ? "num" : ""}
                        >
                          {c.click && label ? (
                            <button onClick={() => c.click?.(r)}>
                              {label}
                            </button>
                          ) : (
                            label
                          )}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
            {!shown.length && (
              <p className="empty">
                {rows.length
                  ? "No entries match these filters."
                  : "No entries have been posted yet."}
              </p>
            )}
          </div>
          <div className="sums">
            {shown.length} entries · Debit ₹{money(debit)} · Credit ₹
            {money(debit - total)} · Net ₹{money(total)}
            {!gl &&
              " · Outstanding ₹" +
                money(remaining) +
                (f.through ? " as of " + dateText(f.through) : "")}{" "}
            · Running balance by{" "}
            {gl ? "account" : vendor ? "vendor" : "customer"}
          </div>
        </section>
        {detail && selected && (
          <section className="views facts">
            <div>
              <b>Entry details</b>
              <button onClick={() => inspect(false)}>
                <X />
              </button>
            </div>
            {cols
              .filter((c) => c.get(selected) !== "")
              .map((c) => (
                <p key={c.title}>
                  {c.title}
                  <br />
                  <b>
                    {c.cash ? money(Number(c.get(selected))) : c.get(selected)}
                  </b>
                </p>
              ))}
          </section>
        )}
      </div>
    </section>
  );
}
