import { useState, useEffect, useMemo } from "react";
import {
  RefreshCw,
  Search,
  Plus,
  Printer,
  ArrowRight,
  FileText,
  BookOpen,
  Wallet,
  ChevronDown,
  Undo2,
  ArrowLeft,
} from "lucide-react";
import {
  Grid,
  Dialog,
  Lines,
  FormCard,
  field,
  choices,
  type Cell,
} from "./controls";
import {
  balances,
  call,
  message,
  money,
  named,
  dateLabel,
  today,
  yearStart,
  type Workspace,
  type Company,
  type Posted,
  type Student,
  type Account,
} from "./model";
import { Posting, labels, type Draft } from "./posting";
import { Setup } from "./setup";

const home = "Role Center",
  students = "Students",
  accounts = "Chart of Accounts",
  posted = "Posted Documents",
  trial = "Trial Balance",
  gl = "G/L Entries",
  outstanding = "Open Invoices",
  ledger = "Student Ledger Entries";
const groups = [
  {
    name: "Students & Fees",
    pages: [students, outstanding, ledger, "Fee Posting Setup"],
  },
  { name: "Finance", pages: [accounts, gl, posted, trial] },
  {
    name: "Setup",
    pages: ["Branches", "Accounting Periods", "Number Series", "User Setup"],
  },
];
type Panel =
  | { type: "draft"; draft: Draft }
  | { type: "student"; student: Student }
  | { type: "account"; account: Account }
  | { type: "document"; number: string }
  | { type: "newStudent" | "newAccount" | "search" };

export function RoleCenter({ company }: { company: Company }) {
  const [data, setData] = useState<Workspace>();
  const [revision, refresh] = useState(0);
  const [error, setError] = useState(""),
    [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState(""),
    [page, setPage] = useState(home);
  const [panel, show] = useState<Panel | null>(null);
  useEffect(() => {
    let live = true;
    setLoading(true);
    setError("");
    call<Workspace>("workspace", company.id)
      .then((result) => {
        if (live) setData(result);
      })
      .catch((err) => {
        if (live) {
          setError(message(err));
          setData(undefined);
          show(null);
        }
      })
      .finally(() => {
        if (live) setLoading(false);
      });
    return () => {
      live = false;
    };
  }, [company.id, revision]);
  useEffect(() => {
    function key(e: KeyboardEvent) {
      if (
        e.altKey &&
        e.key.toLowerCase() === "q" &&
        !document.querySelector("dialog[open]")
      ) {
        e.preventDefault();
        show({ type: "search" });
      }
    }
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, []);
  const done = (note: string) => {
    show(null);
    setNotice(note);
    refresh((v) => v + 1);
  };
  function go(target: string) {
    setPage(target);
    setNotice("");
    show(null);
    window.scrollTo(0, 0);
  }
  if (!data)
    return (
      <section className="first">
        {error ? (
          <>
            <p role="alert">{error}</p>
            <button onClick={() => refresh((v) => v + 1)}>Retry</button>
          </>
        ) : (
          "Loading workspace…"
        )}
      </section>
    );
  const menu = groups.map((g) => ({
    ...g,
    pages: g.pages.filter((p) => p !== "User Setup" || data.role === "Owner"),
  }));
  return (
    <>
      <nav aria-label="Departments">
        <button
          className={page === home ? "active" : ""}
          onClick={() => go(home)}
        >
          {home}
        </button>
        {menu.map((g) => (
          <details
            key={g.name}
            name="departments"
            onBlur={(e) => {
              if (!e.currentTarget.contains(e.relatedTarget))
                e.currentTarget.open = false;
            }}
          >
            <summary className={g.pages.includes(page) ? "active" : ""}>
              {g.name}
              <ChevronDown />
            </summary>
            <div>
              {g.pages.map((p) => (
                <button
                  key={p}
                  onClick={(e) => {
                    e.currentTarget.closest("details")!.open = false;
                    go(p);
                  }}
                >
                  {p}
                </button>
              ))}
            </div>
          </details>
        ))}
        <button
          className="tell"
          title="Tell Me (Alt+Q)"
          onClick={() => show({ type: "search" })}
        >
          <Search />
          Tell Me
        </button>
        <button
          aria-label="Refresh workspace"
          title="Refresh"
          disabled={loading}
          onClick={() => done("Refreshed.")}
        >
          <RefreshCw />
        </button>
      </nav>
      <main className="work">
        {notice && (
          <div role="status">
            {notice}
            <button onClick={() => setNotice("")}>Dismiss</button>
          </div>
        )}
        <div className="heading">
          {page !== home && (
            <button aria-label="Role Center" onClick={() => go(home)}>
              <ArrowLeft />
            </button>
          )}
          <h1>{page === home ? company.name : page}</h1>
          <span>{data.role} · INR</span>
        </div>
        <Books
          {...{ company, data, page, go, panel, show, done, loading }}
          pages={menu.flatMap((g) => g.pages)}
        />
      </main>
    </>
  );
}

function Books({
  company,
  data,
  page,
  go,
  panel,
  show,
  done,
  pages,
  loading,
}: {
  company: Company;
  data: Workspace;
  page: string;
  go: (p: string) => void;
  panel: Panel | null;
  show: (p: Panel | null) => void;
  done: (note: string) => void;
  pages: string[];
  loading: boolean;
}) {
  const [query, setQuery] = useState("");
  const [branch, filterBranch] = useState("");
  const [asOf, setAsOf] = useState("");
  const canPost = data.role !== "Viewer";
  const control = data.accounts.find((a) => a.purpose === "Receivable")!.code;
  const docs = useMemo(
    () => data.documents.filter((d) => !branch || d.branch === branch),
    [data.documents, branch],
  );
  const pupils = data.students.filter((s) => !branch || s.branch === branch);
  const open = docs.filter((d) => (d.remaining ?? 0) > 0);
  const totals = useMemo(() => balances(docs, control), [docs, control]);
  const report = useMemo(
    () =>
      asOf
        ? balances(
            docs.filter((d) => d.posting_date <= asOf),
            control,
          )
        : totals,
    [docs, asOf, control, totals],
  );
  const studentById = new Map(data.students.map((s) => [s.number, s]));
  const docById = new Map(data.documents.map((d) => [d.number, d]));
  const close = () => show(null);
  const draft = (d: Draft) => show({ type: "draft", draft: d });
  const view = (r: Cell[]) => show({ type: "document", number: String(r[0]) });
  const studentCard = (s: Student) => show({ type: "student", student: s });
  const accountCard = (a: Account) => show({ type: "account", account: a });
  const nameOf = (d: Posted) => studentById.get(d.student ?? "")?.name ?? "";
  function documentGrid(list: Posted[], compact = false) {
    return (
      <Grid
        title={posted}
        compact={compact}
        columns={[
          "Document No.",
          "Posting date",
          "Type",
          "Description",
          "Student",
          "Branch",
          "Amount (₹)",
          "Status",
        ]}
        rows={list.map((d) => [
          d.number,
          dateLabel(d.posting_date),
          d.kind,
          d.memo,
          nameOf(d),
          d.branch,
          d.amount,
          d.reversed_by
            ? "Reversed"
            : d.remaining === 0
              ? "Paid"
              : d.remaining
                ? "Open"
                : "Posted",
        ])}
        open={view}
        empty="Posted invoices, receipts and journals will appear here."
      />
    );
  }
  function entries(account?: string) {
    return (
      <Grid
        title={gl}
        compact={!!account}
        columns={[
          "Document No.",
          "Posting date",
          "Account",
          "Description",
          "Branch",
          "Debit (₹)",
          "Credit (₹)",
        ]}
        rows={docs.flatMap((d) =>
          d.lines
            .filter((l) => !account || l.account === account)
            .map((l) => [
              d.number,
              dateLabel(d.posting_date),
              l.account,
              d.memo,
              d.branch,
              Math.max(0, l.paise),
              Math.max(0, -l.paise),
            ]),
        )}
        open={view}
      />
    );
  }
  function studentEntries(student?: string) {
    return (
      <Grid
        title={ledger}
        compact={!!student}
        columns={[
          "Document No.",
          "Posting date",
          "Student",
          "Name",
          "Type",
          "Applies to",
          "Amount (₹)",
        ]}
        rows={docs
          .filter((d) => d.student && (!student || student === d.student))
          .map((d) => [
            d.number,
            dateLabel(d.posting_date),
            d.student!,
            nameOf(d),
            d.kind,
            d.applies_to ?? d.reverses ?? "",
            d.lines.find((l) => l.account === control)!.paise,
          ])}
        open={view}
      />
    );
  }
  const due = open.reduce((n, d) => n + d.remaining!, 0);
  const day = today();
  const receipts = docs.filter(
    (d) => d.kind === "Receipt" && !d.reversed_by && d.posting_date === day,
  );
  const received = receipts.reduce((n, d) => n + d.amount, 0);
  const chart = data.accounts.map((a) => {
    const { debit, credit } = (page === trial ? report : totals).accounts.get(
      a.code,
    ) ?? { debit: 0, credit: 0 };
    return { a, debit, credit, net: debit - credit };
  });
  const selected =
    panel?.type === "document" ? docById.get(panel.number) : undefined;
  const isBook = [
    "Received Today",
    home,
    accounts,
    students,
    posted,
    ledger,
    gl,
    trial,
    outstanding,
  ].includes(page);
  const newStudent = (
    <button onClick={() => show({ type: "newStudent" })}>
      <Plus />
      New Student
    </button>
  );
  const invoice = (
    <button
      disabled={!data.students.length}
      title={data.students.length ? "Bill a student" : "Add a student first"}
      onClick={() => draft({ kind: "Invoice" })}
    >
      <FileText />
      Fee Invoice
    </button>
  );
  const receipt = (
    <button
      disabled={!data.documents.some((d) => d.remaining)}
      title="Apply a payment to an open invoice"
      onClick={() => draft({ kind: "Receipt" })}
    >
      <Wallet />
      Receive Payment
    </button>
  );
  const journal = (
    <button onClick={() => draft({ kind: "Journal" })}>
      <BookOpen />
      General Journal
    </button>
  );
  const needle = query.toLowerCase().trim();
  return (
    <>
      {isBook && (
        <div className="actions">
          {canPost && (
            <>
              {[home, students].includes(page) && newStudent}
              {[home, students, posted, outstanding].includes(page) && invoice}
              {[home, ledger, posted, outstanding].includes(page) && receipt}
              {[home, accounts, gl, posted].includes(page) && journal}
              {page === accounts && data.role === "Owner" && (
                <button onClick={() => show({ type: "newAccount" })}>
                  <Plus />
                  New Account
                </button>
              )}
            </>
          )}
          <label>
            Branch
            <select
              value={branch}
              onChange={(e) => filterBranch(e.target.value)}
            >
              <option value="">All branches</option>
              {data.branches.map((b) => (
                <option key={b.code} value={b.code}>
                  {b.name}
                </option>
              ))}
            </select>
          </label>
          {page === trial && (
            <>
              <label>
                Through
                <input
                  type="date"
                  value={asOf}
                  onChange={(e) => setAsOf(e.target.value)}
                />
              </label>
              <button onClick={() => window.print()}>
                <Printer />
                Print
              </button>
            </>
          )}
        </div>
      )}
      {page === home && (
        <>
          <div className="quick">
            {[students, accounts, gl, trial, posted].map((p) => (
              <button key={p} onClick={() => go(p)}>
                {p}
              </button>
            ))}
          </div>
          <h2>Activities</h2>
          <section className="cues">
            {(
              [
                [students, "Students", pupils.length],
                [outstanding, "Open invoices", open.length],
                [outstanding, "Outstanding", "₹" + money(due)],
                ["Received Today", "Received today", "₹" + money(received)],
              ] as const
            ).map(([target, label, value]) => (
              <button key={label} onClick={() => go(target)}>
                <span>
                  {label}
                  <ArrowRight />
                </span>
                <strong>{value}</strong>
              </button>
            ))}
          </section>
          <div className="parts">
            <section>
              <div className="heading">
                <h2>Recent documents</h2>
                <button className="link" onClick={() => go(posted)}>
                  View all
                </button>
              </div>
              {documentGrid(docs.slice(0, 8), true)}
            </section>
            <aside>
              <h2>Accounting periods</h2>
              {data.periods.slice(0, 3).map((p) => (
                <p key={p.starts}>
                  {dateLabel(p.starts)} – {dateLabel(p.ends)}
                  <b>{p.closed ? "Closed" : "Open"}</b>
                </p>
              ))}
              <button className="link" onClick={() => go("Accounting Periods")}>
                View periods <ArrowRight />
              </button>
              <h2>Setup</h2>
              {["Fee Posting Setup", "Number Series", "Branches"].map((p) => (
                <button key={p} className="link" onClick={() => go(p)}>
                  {p}
                </button>
              ))}
            </aside>
          </div>
        </>
      )}
      {page === students && (
        <Grid
          title={page}
          columns={[
            "No.",
            "Name",
            "Class / section",
            "Session",
            "Branch",
            "Balance (₹)",
          ]}
          rows={pupils.map((s) => [
            s.number,
            s.name,
            s.grade,
            s.session,
            s.branch,
            totals.students.get(s.number) ?? 0,
          ])}
          open={(r) => studentCard(studentById.get(String(r[0]))!)}
          empty="No students in this view."
        />
      )}
      {page === posted && documentGrid(docs)}
      {page === ledger && studentEntries()}
      {page === "Received Today" && documentGrid(receipts)}
      {page === gl && entries()}
      {page === outstanding && (
        <>
          <p>Outstanding · ₹{money(due)}</p>
          <Grid
            title={page}
            columns={[
              "Invoice No.",
              "Posting date",
              "Student",
              "Name",
              "Original (₹)",
              "Remaining (₹)",
            ]}
            rows={open.map((d) => [
              d.number,
              dateLabel(d.posting_date),
              d.student!,
              nameOf(d),
              d.amount,
              d.remaining!,
            ])}
            open={view}
            empty="No invoices outstanding."
          />
        </>
      )}
      {page === accounts && (
        <Grid
          title={page}
          columns={[
            "No.",
            "Name",
            "Category",
            "Posting purpose",
            "Direct posting",
            "Balance (₹)",
          ]}
          rows={chart.map(({ a, net }) => [
            a.code,
            a.name,
            a.category,
            a.purpose,
            a.code === control ? "No" : "Yes",
            net,
          ])}
          open={(r) => accountCard(data.accounts.find((a) => a.code === r[0])!)}
        />
      )}
      {page === trial && (
        <>
          <p>
            {company.name} · {branch || "All branches"} ·{" "}
            {asOf ? "Through " + dateLabel(asOf) : "All posting dates"} · INR
          </p>
          <Grid
            title={trial}
            compact
            columns={["No.", "Account", "Debit (₹)", "Credit (₹)"]}
            rows={[
              ...chart.map(({ a, net }) => [
                a.code,
                a.name,
                Math.max(net, 0),
                Math.max(-net, 0),
              ]),
              [
                "Total",
                "",
                chart.reduce((v, x) => v + Math.max(x.net, 0), 0),
                chart.reduce((v, x) => v + Math.max(-x.net, 0), 0),
              ],
            ]}
          />
        </>
      )}
      {!isBook && (
        <Setup
          key={page}
          data={data}
          company={company.id}
          page={page}
          done={done}
        />
      )}

      {panel?.type === "newStudent" && (
        <FormCard
          title="New Student"
          fields={[
            { name: "name", label: "Student name" },
            { name: "grade", label: "Class / section", pattern: ".{1,40}" },
            {
              name: "session",
              label: "Academic session",
              pattern: ".{1,30}",
              initial:
                yearStart().slice(0, 4) +
                "-" +
                String(Number(yearStart().slice(0, 4)) + 1).slice(-2),
            },
            {
              ...field(
                "branch",
                "Branch",
                data.branches.map((b) => [b.code, named(b)]),
              ),
              initial: branch || "MAIN",
            },
          ]}
          save={async (v) => {
            const s = await call<{ number: string }>("student", company.id, v);
            done("Student " + s.number + " created.");
          }}
          close={close}
        />
      )}
      {panel?.type === "newAccount" && (
        <FormCard
          title="New G/L Account"
          fields={[
            {
              name: "code",
              label: "Account No. (3–12 digits)",
              pattern: "[0-9]{3,12}",
            },
            { name: "name", label: "Account name", pattern: ".{1,100}" },
            field(
              "category",
              "Category",
              choices("Asset", "Liability", "Fund", "Income", "Expense"),
            ),
            {
              ...field(
                "purpose",
                "Posting purpose",
                choices("General", "Bank", "Cash"),
              ),
              initial: "General",
              hint: "Bank and Cash require the Asset category.",
            },
          ]}
          save={async (v) => {
            await call("account", company.id, v);
            done("G/L account created.");
          }}
          close={close}
        />
      )}
      {panel?.type === "student" && (
        <Dialog title={"Student Card · " + panel.student.number} close={close}>
          <h2>{panel.student.name}</h2>
          <p>
            Class {panel.student.grade} · {panel.student.session} ·{" "}
            {panel.student.branch}
          </p>
          <p>
            Balance ₹{money(totals.students.get(panel.student.number) ?? 0)}
          </p>
          {canPost && (
            <button
              className="primary"
              onClick={() =>
                draft({ kind: "Invoice", student: panel.student.number })
              }
            >
              New Fee Invoice
            </button>
          )}
          <h3>{ledger}</h3>
          {studentEntries(panel.student.number)}
        </Dialog>
      )}
      {panel?.type === "account" && (
        <Dialog
          title={"G/L Account Card · " + panel.account.code}
          close={close}
        >
          <h2>{panel.account.name}</h2>
          <p>
            {panel.account.category} · {panel.account.purpose} ·{" "}
            {branch || "All branches"}
          </p>
          <h3>G/L Entries</h3>
          {entries(panel.account.code)}
        </Dialog>
      )}
      {panel?.type === "draft" && (
        <Posting
          draft={panel.draft}
          data={data}
          company={company.id}
          close={close}
          done={(number) => {
            done("Posted " + number + ".");
            show({ type: "document", number });
          }}
        />
      )}
      {panel?.type === "document" && !selected && (
        <Dialog title={panel.number} close={close}>
          <p>
            {loading
              ? "Loading posted document…"
              : "Refresh to view the posted document."}
          </p>
        </Dialog>
      )}
      {selected && (
        <Dialog
          title={
            (selected.kind === "Receipt"
              ? "Fee Receipt"
              : selected.kind === "Reversal"
                ? "Reversal"
                : labels[selected.kind]) +
            " · " +
            selected.number
          }
          close={close}
        >
          <h2>{company.name}</h2>
          <p>
            {dateLabel(selected.posting_date)} · {selected.branch} ·{" "}
            {selected.memo}
          </p>
          {selected.student && (
            <p>
              {selected.student} · {nameOf(selected)}{" "}
              {selected.applies_to && " · Applied to " + selected.applies_to}
            </p>
          )}
          {selected.reverses && <p>Reverses {selected.reverses}</p>}
          {selected.reversed_by && (
            <p role="alert">Reversed by {selected.reversed_by}</p>
          )}
          <h3>
            Amount ₹{money(selected.amount)}
            {selected.remaining !== null &&
              " · Remaining ₹" + money(selected.remaining)}
          </h3>
          {selected.kind === "Receipt" ? (
            <p>
              Received in{" "}
              {
                data.accounts.find((a) => a.code === selected.lines[0]?.account)
                  ?.name
              }
            </p>
          ) : (
            <Lines lines={selected.lines} accounts={data.accounts} />
          )}
          <footer>
            <button onClick={() => window.print()}>
              <Printer />
              Print
            </button>
            {canPost &&
              selected.kind !== "Reversal" &&
              !selected.reversed_by && (
                <button
                  onClick={() =>
                    draft({ kind: "Reversal", reference: selected.number })
                  }
                >
                  <Undo2 />
                  Reverse
                </button>
              )}
            {canPost && !!selected.remaining && (
              <button
                className="primary"
                onClick={() =>
                  draft({ kind: "Receipt", reference: selected.number })
                }
              >
                Receive Payment
              </button>
            )}
          </footer>
        </Dialog>
      )}
      {panel?.type === "search" && (
        <Dialog
          title="Tell Me"
          close={() => {
            setQuery("");
            close();
          }}
        >
          <input
            autoFocus
            type="search"
            aria-label="Tell Me"
            placeholder="Find a page, student, account or document"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          <div className="results">
            {[home, ...pages]
              .filter((p) => p.toLowerCase().includes(needle))
              .map((p) => (
                <button
                  key={p}
                  onClick={() => {
                    setQuery("");
                    go(p);
                  }}
                >
                  {p}
                </button>
              ))}
            {needle &&
              pupils
                .filter((s) =>
                  (s.number + " " + s.name).toLowerCase().includes(needle),
                )
                .slice(0, 8)
                .map((s) => (
                  <button
                    key={s.number}
                    onClick={() => {
                      setQuery("");
                      studentCard(s);
                    }}
                  >
                    {s.number} · {s.name}
                  </button>
                ))}
            {needle &&
              data.accounts
                .filter((a) => named(a).toLowerCase().includes(needle))
                .slice(0, 8)
                .map((a) => (
                  <button
                    key={a.code}
                    onClick={() => {
                      setQuery("");
                      accountCard(a);
                    }}
                  >
                    {named(a)}
                  </button>
                ))}
            {needle &&
              docs
                .filter((d) =>
                  (d.number + " " + d.memo).toLowerCase().includes(needle),
                )
                .slice(0, 8)
                .map((d) => (
                  <button
                    key={d.number}
                    onClick={() => {
                      setQuery("");
                      view([d.number]);
                    }}
                  >
                    {d.number} · {d.memo}
                  </button>
                ))}
          </div>
        </Dialog>
      )}
    </>
  );
}
