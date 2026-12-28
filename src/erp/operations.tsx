import { operations } from "./operations-api";
import { useEffect, useState, type FormEvent } from "react";
import {
  BriefcaseBusiness,
  ArrowRight,
  ShoppingBag,
  Headphones,
  Wallet,
  FolderKanban,
  Building2,
  FileDown,
  RefreshCw,
  Plus,
  Search,
  History,
  Trash2,
  Printer,
} from "lucide-react";
import flows from "./workflows.json";
import { Dialog, exportRows } from "./controls";
import { money, today, paise, dateLabel, message, type Workspace, type Posted } from "./model";
import { needsApproval } from "./accounting";
import type { Draft } from "./posting";

type Kind = keyof typeof flows;
type Link = { kind: Kind; seq: number; title: string };
type Line = { description: string; qty: number; rate: number };
type Details = {
  contact?: string;
  assignee?: string;
  notes?: string;
  priority?: string;
  minutes?: number;
  months?: number;
  account?: string;
  lines?: Line[];
};
type Work = Link & {
  id: string;
  revision: number;
  stage: string;
  dated: string;
  due: string | null;
  amount: number;
  party: string | null;
  details: Details;
  invoice: string | null;
  reversal: string | null;
  parent: string | null;
  source: Link | null;
  children: (Link & { stage: string; id: string })[];
  actual: number | null;
};
type Change = { when: string; actor: string; revision: number; snapshot: Work };
type Props = {
  company: string;
  data: Workspace;
  go: (page: string) => void;
  bill: (draft: Draft) => void;
  open: (doc: Posted) => void;
  page: string;
};
const groups = [
  {
    label: "Sales & CRM",
    icon: BriefcaseBusiness,
    items: ["Leads", "Opportunities", "Quotations", "Sales Orders"],
  },
  {
    label: "Purchasing",
    icon: ShoppingBag,
    items: [
      "Purchase Requests",
      "Requests for Quotation",
      "Supplier Quotations",
      "Purchase Orders",
    ],
  },
  { label: "Projects", icon: FolderKanban, items: ["Projects", "Tasks", "Timesheets"] },
  { label: "Support", icon: Headphones, items: ["Support Tickets", "Service Agreements"] },
  { label: "Assets", icon: Building2, items: ["Fixed Assets", "Maintenance"] },
  { label: "Spending", icon: Wallet, items: ["Expense Claims", "Budgets"] },
] as const;
export const opPages = Object.keys(flows);
const code = (r: Link) => flows[r.kind].prefix + "-" + String(r.seq).padStart(5, "0");
const cash = (n: number) => "₹" + money(n);
const has = (k: Kind, f: string) => flows[k].fields.includes(f);
const note = (r: Work) => (r.reversal ? "Invoice reversed" : r.stage);
const finished = (r: Work) =>
  r.stage === "Cancelled" ||
  r.stage === "Invoiced" ||
  (!has(r.kind, "order") && r.stage === flows[r.kind].stages.at(-1));
const late = (r: Work) => !!r.due && r.due < today() && !finished(r);
const time = (m: number) => Math.floor(m / 60) + "h " + (m % 60) + "m";
export function OperationsBar({ go }: { go: (s: string) => void }) {
  return (
    <section className="opLaunch" aria-label="Business operations">
      {groups.map(({ label, icon: Icon, items }) => (
        <button key={label} onClick={() => go(items[0])}>
          <Icon size={19} />
          <span>{label}</span>
          <ArrowRight size={14} />
        </button>
      ))}
    </section>
  );
}
export function Operations(props: Props) {
  const kind = props.page as Kind;
  const [rows, setRows] = useState<Work[]>([]);
  const [focus, select] = useState<string>(() => window.history.state?.operationsId ?? "");
  function follow(destination: Kind, id: string) {
    props.go(destination);
    window.history.replaceState({ ...window.history.state, operationsId: id }, "");
  }
  const [filter, setFilter] = useState("");
  const [search, query] = useState("");
  const [version, reload] = useState(0);
  const [busy, lock] = useState(false);
  const [loading, wait] = useState(true);
  const [error, fail] = useState("");
  const [edit, editor] = useState<{ kind: Kind; existing?: Work; source?: Work } | null>(null);
  const [history, see] = useState<Change[] | null>(null);
  const [notice, say] = useState("");
  const { company, data, go } = props;
  const cfg = flows[kind];
  const write = data.role !== "Viewer";
  const parties = has(kind, "customer") ? data.customers : data.vendors;
  const names = new Map(parties.map((p) => [p.number, p.name]));
  const group = groups.find((g) => g.items.some((x) => x === kind))!;
  useEffect(() => {
    let live = true;
    wait(true);
    fail("");
    operations<Work[]>("list", company, { kind })
      .then((list) => {
        if (live) setRows(list);
      })
      .catch((e) => {
        if (live) fail(message(e));
      })
      .finally(() => {
        if (live) wait(false);
      });
    return () => {
      live = false;
    };
  }, [kind, company, version, data]);
  const stages = [...cfg.stages, ...(has(kind, "order") ? ["Invoiced"] : []), "Cancelled"];
  const matched = rows.filter((r) =>
    [
      r.title,
      code(r),
      r.party,
      names.get(r.party ?? ""),
      r.details.contact,
      r.details.assignee,
      r.invoice,
      r.details.notes,
      r.source?.title,
    ]
      .join(" ")
      .toLowerCase()
      .includes(search.trim().toLowerCase()),
  );
  const visible = matched.filter(
    (r) => !filter || (filter === "Overdue" ? late(r) : r.stage === filter),
  );
  const row = visible.find((r) => r.id === focus) ?? visible[0];
  const total = visible.reduce((s, r) => s + (r.stage === "Cancelled" ? 0 : r.amount), 0);
  const showAmount = has(kind, "amount") || has(kind, "lines");
  const duration = visible.reduce(
    (s, r) => s + (r.stage === "Cancelled" ? 0 : Number(r.details.minutes ?? 0)),
    0,
  );
  const showTime = has(kind, "minutes");
  const refresh = () => reload((n) => n + 1);
  async function change(r: Work, action: string) {
    if (
      busy ||
      (action === "cancel" && !confirm("Cancel " + code(r) + "? Its history will be kept."))
    )
      return;
    lock(true);
    fail("");
    say("");
    try {
      const next = await operations<Work>("change", company, {
        id: r.id,
        revision: r.revision,
        action,
      });
      setFilter("");
      select(r.id);
      refresh();
      say(code(r) + " · " + next.stage);
    } catch (e) {
      fail(message(e));
    } finally {
      lock(false);
    }
  }
  function download() {
    exportRows(kind, [
      [
        "No.",
        "Subject",
        "Stage",
        "Date",
        "Due date",
        "Party",
        "Assignee",
        "Contact",
        "Priority",
        "INR",
        "Minutes",
        "Invoice",
        "Source",
        "Actual INR",
        "Notes",
      ],
      ...visible.map((r) => [
        code(r),
        r.title,
        note(r),
        r.dated,
        r.due ?? "",
        names.get(r.party ?? "") ?? "",
        r.details.assignee ?? "",
        r.details.contact ?? "",
        r.details.priority ?? "",
        r.amount / 100,
        r.details.minutes ?? "",
        r.invoice ?? "",
        r.source ? code(r.source) : "",
        r.actual == null ? "" : r.actual / 100,
        r.details.notes ?? "",
      ]),
    ]);
  }
  function detail(r: Work) {
    const pos = cfg.stages.indexOf(r.stage),
      next = pos < 0 ? undefined : cfg.stages[pos + 1];
    const doc = data.documents.find((d) => d.number === r.invoice);
    const approval = next === "Approved" && data.role !== "Owner";
    const active = write && pos >= 0;
    const repeated = [
      "Projects",
      "Tasks",
      "Support Tickets",
      "Service Agreements",
      "Fixed Assets",
    ].includes(kind);
    const convert =
      active && (repeated || !next)
        ? cfg.next.filter(
            (k) => repeated || !r.children.some((a) => a.kind === k && a.stage !== "Cancelled"),
          )
        : [];
    const lines = r.details.lines ?? [];
    return (
      <article className="opDetail" key={r.id}>
        <div className="opRow">
          <strong>{code(r)}</strong>
          <span className="opTag">{note(r)}</span>
          <button title="Print record" aria-label="Print record" onClick={() => window.print()}>
            <Printer size={16} />
          </button>
        </div>
        <h2>{r.title}</h2>
        <dl>
          {[
            ["Date", dateLabel(r.dated)],
            ["Due", r.due && dateLabel(r.due)],
            ["Contact", r.details.contact],
            ["Assigned to", r.details.assignee],
            ["Priority", r.details.priority],
            ["Party", names.get(r.party ?? "")],
            ["Time", r.details.minutes && time(r.details.minutes)],
            ["Expense account", r.details.account],
          ].map(([key, value]) =>
            value ? (
              <div key={key}>
                <dt>{key}</dt>
                <dd>{value}</dd>
              </div>
            ) : null,
          )}
        </dl>
        {r.source && (
          <p>
            From{" "}
            <button className="link" onClick={() => follow(r.source!.kind, r.parent!)}>
              {code(r.source)} · {r.source.title}
            </button>
          </p>
        )}
        {lines.map((l, i) => (
          <div className="opLine" key={i}>
            <span>
              {l.description}
              <small>
                {l.qty} × {cash(l.rate)}
              </small>
            </span>
            <b>{cash(l.qty * l.rate)}</b>
          </div>
        ))}
        {showAmount && (
          <div className="opLine">
            <strong>{kind === "Budgets" ? "Budget" : "Total"}</strong>
            <strong>{cash(r.amount)}</strong>
          </div>
        )}
        {r.actual != null && (
          <>
            <div className="opLine">
              <span>Posted expenses</span>
              <b>{cash(r.actual)}</b>
            </div>
            <div className="opLine">
              <span>{r.actual > r.amount ? "Over budget" : "Available"}</span>
              <b>{cash(Math.abs(r.amount - r.actual))}</b>
            </div>
          </>
        )}
        {r.details.months && (
          <details>
            <summary>Straight-line estimate · {r.details.months} months</summary>
            <p>Zero residual value. No depreciation is posted.</p>
            {Array.from({ length: r.details.months }, (_, i) => {
              const base = Math.floor(r.amount / r.details.months!);
              const n = i === r.details.months! - 1 ? r.amount - i * base : base;
              return (
                <div key={i} className="opLine">
                  <span>Month {i + 1}</span>
                  <span>{cash(n)}</span>
                  <small>Book value {cash(r.amount - i * base - n)}</small>
                </div>
              );
            })}
          </details>
        )}
        {r.details.notes && <p className="opNotes">{r.details.notes}</p>}
        {r.children.map((child) => (
          <p key={child.id}>
            <button className="link" onClick={() => follow(child.kind, child.id)}>
              {code(child)} · {child.title}
            </button>{" "}
            · {child.stage}
          </p>
        ))}
        {r.invoice && (
          <p>
            Invoice{" "}
            {doc ? (
              <button className="link" onClick={() => props.open(doc)}>
                {r.invoice}
              </button>
            ) : (
              r.invoice
            )}
            {r.reversal && " · Reversed by " + r.reversal}
          </p>
        )}
        {approval && <p>Awaiting owner approval.</p>}
        {has(kind, "approve") && !r.invoice && (
          <p className="opHint">
            Approval records authorisation only. It does not post to the ledger.
          </p>
        )}
        <div className="opRow">
          {active && next && !approval && (
            <button className="opPrimary" disabled={busy} onClick={() => change(r, "advance")}>
              {next === "Approved" ? "Approve" : next === "Submitted" ? "Submit" : "Mark " + next}
            </button>
          )}
          {active &&
            !next &&
            has(kind, "order") &&
            (needsApproval(data) ? (
              <small>An owner must post this invoice.</small>
            ) : (
              <button
                className="opPrimary"
                onClick={() =>
                  props.bill({
                    ...(kind === "Sales Orders"
                      ? { kind: "Invoice", customer: r.party! }
                      : { kind: "Purchase", vendor: r.party! }),
                    order: {
                      id: r.id,
                      revision: r.revision,
                      memo: (code(r) + " · " + r.title).slice(0, 180),
                      amount: r.amount,
                    },
                  })
                }
              >
                Create invoice
              </button>
            ))}
          {convert.map((k) => (
            <button
              className="opPrimary"
              key={k}
              onClick={() => editor({ kind: k as Kind, source: r })}
            >
              Create {flows[k as Kind].noun.toLowerCase()}
            </button>
          ))}
          {active && pos === 0 && (
            <button onClick={() => editor({ kind, existing: r })}>Edit</button>
          )}
          {active && pos === 1 && (
            <button disabled={busy} onClick={() => change(r, "return")}>
              Return to {cfg.stages[0]}
            </button>
          )}
          {active && (pos === 0 || data.role === "Owner") && (
            <button disabled={busy} onClick={() => change(r, "cancel")}>
              Cancel record
            </button>
          )}
          <button
            disabled={busy}
            onClick={async () => {
              lock(true);
              try {
                see(await operations<Change[]>("history", company, { id: r.id }));
              } catch (e) {
                fail(message(e));
              } finally {
                lock(false);
              }
            }}
          >
            <History size={15} />
            History
          </button>
        </div>
      </article>
    );
  }
  return (
    <div className="opDesk">
      <div className="opTabs">
        {group.items.map((p) => (
          <button key={p} aria-current={p === kind ? "page" : undefined} onClick={() => go(p)}>
            {p}
          </button>
        ))}
      </div>
      <div className="opTools">
        {write && (
          <button className="opPrimary" onClick={() => editor({ kind })}>
            <Plus size={17} />
            New {cfg.noun.toLowerCase()}
          </button>
        )}
        <label>
          <Search size={16} />
          <input
            type="search"
            aria-label="Search records"
            placeholder="Number, subject or party"
            value={search}
            onChange={(e) => query(e.target.value)}
          />
        </label>
        <button onClick={refresh} disabled={busy || loading}>
          <RefreshCw size={15} />
          Refresh
        </button>
        <button onClick={download} disabled={!visible.length}>
          <FileDown size={15} />
          Export CSV
        </button>
      </div>
      {notice && <p role="status">{notice}</p>}
      {error && <p role="alert">{error}</p>}
      <div className="opStages">
        {["", ...stages, "Overdue"].map((s) => (
          <button key={s} aria-pressed={s === filter} onClick={() => setFilter(s)}>
            {s || "All"}{" "}
            <b>{matched.filter((r) => !s || (s === "Overdue" ? late(r) : r.stage === s)).length}</b>
          </button>
        ))}
      </div>
      {loading ? (
        <p role="status">Loading {kind.toLowerCase()}…</p>
      ) : (
        <div className="opSplit">
          <section>
            <div className="opSummary">
              <span>
                {visible.length} {visible.length === 1 ? "record" : "records"}
              </span>
              {(showAmount || showTime) && (
                <span>
                  Excluding cancelled · <b>{showTime ? time(duration) : cash(total)}</b>
                </span>
              )}
            </div>
            {visible.length ? (
              <div className="opTable">
                <table>
                  <thead>
                    <tr>
                      <th>No. / Subject</th>
                      <th>Stage</th>
                      <th>Due</th>
                      {(showAmount || showTime) && <th>{showTime ? "Time" : "Value (₹)"}</th>}
                    </tr>
                  </thead>
                  <tbody>
                    {visible.map((r) => (
                      <tr key={r.id} aria-selected={r.id === row?.id} onClick={() => select(r.id)}>
                        <td>
                          <button className="link">{code(r)}</button>
                          <strong>{r.title}</strong>
                          <small>
                            {names.get(r.party ?? "") ||
                              r.details.contact ||
                              r.details.assignee ||
                              r.details.priority}
                          </small>
                        </td>
                        <td>
                          <span className="opTag">{note(r)}</span>
                        </td>
                        <td className={late(r) ? "opLate" : ""}>
                          <span className="opMobileLabel">Due </span>
                          {r.due ? dateLabel(r.due) : "—"}
                        </td>
                        {(showAmount || showTime) && (
                          <td>
                            {showTime ? (
                              time(r.details.minutes ?? 0)
                            ) : (
                              <>
                                <span className="opMobileLabel">₹</span>
                                {money(r.amount)}
                              </>
                            )}
                          </td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              !error && (
                <div className="opEmpty">
                  <group.icon size={32} />
                  <h3>
                    {filter || search ? "No matching records" : "No " + kind.toLowerCase() + " yet"}
                  </h3>
                  {filter || search ? (
                    <button
                      onClick={() => {
                        setFilter("");
                        query("");
                      }}
                    >
                      Clear filters
                    </button>
                  ) : (
                    write && (
                      <button onClick={() => editor({ kind })}>
                        Create your first {cfg.noun.toLowerCase()}
                      </button>
                    )
                  )}
                </div>
              )
            )}
          </section>
          {row && detail(row)}
        </div>
      )}
      {edit && (
        <Editor
          {...edit}
          company={company}
          data={data}
          close={() => editor(null)}
          saved={(r) => {
            editor(null);
            if (r.kind !== kind) {
              follow(r.kind, r.id);
              return;
            }
            query("");
            setFilter("");
            select(r.id);
            refresh();
            say(code(r) + " saved.");
          }}
        />
      )}
      {history && (
        <Dialog title="Change history" close={() => see(null)}>
          <div className="opHistory">
            {history.map((h) => (
              <details key={h.revision}>
                <summary>
                  v{h.revision} · {h.snapshot.stage} · {h.actor} ·{" "}
                  {new Date(h.when).toLocaleString("en-IN")}
                </summary>
                <pre>{JSON.stringify(h.snapshot, null, 2)}</pre>
              </details>
            ))}
          </div>
        </Dialog>
      )}
    </div>
  );
}

function Editor({
  kind,
  existing,
  source,
  company,
  data,
  close,
  saved,
}: {
  kind: Kind;
  existing?: Work;
  source?: Work;
  company: string;
  data: Workspace;
  close: () => void;
  saved: (r: Work) => void;
}) {
  const cfg = flows[kind],
    field = (f: string) => has(kind, f);
  const from = existing ?? source;
  const related = [
    "Projects",
    "Tasks",
    "Support Tickets",
    "Fixed Assets",
    "Service Agreements",
  ].includes(source?.kind ?? "");
  const [id] = useState(() => existing?.id ?? crypto.randomUUID());
  const [busy, lock] = useState(false),
    [error, fail] = useState(""),
    [dirty, mark] = useState(false);
  const leave = () => {
    if (!dirty || confirm("Discard unsaved changes?")) close();
  };
  const empty = () => ({ description: "", qty: "1", rate: "", key: crypto.randomUUID() });
  const [lines, setLines] = useState(
    () =>
      from?.details.lines?.map((l) => ({
        description: l.description,
        qty: String(l.qty),
        rate: (l.rate / 100).toFixed(2),
        key: crypto.randomUUID(),
      })) ?? [
        {
          ...empty(),
          description: source?.title ?? "",
          rate: source?.amount ? (source.amount / 100).toFixed(2) : "",
        },
      ],
  );
  const sum = lines.reduce((s, l) => s + Number(l.qty) * Math.round(Number(l.rate) * 100), 0);
  const options = (field("customer") ? data.customers : data.vendors).filter((p) => !p.blocked);
  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy) return;
    lock(true);
    fail("");
    try {
      const form = new FormData(e.currentTarget),
        get = (name: string) => String(form.get(name) ?? "").trim();
      if (!get("title")) throw Error("Enter a subject.");
      if (get("due") && get("due") < get("dated"))
        throw Error("End date cannot precede start date.");
      const details: Details = { notes: get("notes"), assignee: get("assignee") };
      if (field("contact")) details.contact = get("contact");
      if (field("priority")) details.priority = get("priority");
      if (field("minutes")) details.minutes = Number(get("minutes"));
      if (field("asset")) details.months = Number(get("months"));
      if (field("account")) details.account = get("account");
      if (field("lines"))
        details.lines = lines.map((l) => ({
          description: l.description.trim(),
          qty: Number(l.qty),
          rate: paise(l.rate),
        }));
      const row = await operations<Work>("save", company, {
        id,
        kind,
        title: get("title"),
        dated: get("dated"),
        due: get("due"),
        party: get("party"),
        amount: get("value") ? paise(get("value")) : 0,
        revision: existing?.revision ?? 0,
        parent: source?.id ?? null,
        details,
      });
      saved(row);
    } catch (e) {
      fail(message(e));
    } finally {
      lock(false);
    }
  }
  return (
    <Dialog
      title={(existing ? "Edit " : "New ") + cfg.noun.toLowerCase()}
      locked={busy}
      close={leave}
    >
      <form className="opForm" onSubmit={save} onChange={() => mark(true)}>
        {source && (
          <p>
            From {code(source)} · {source.title}
          </p>
        )}
        <fieldset disabled={busy}>
          <label>
            Subject
            <input
              name="title"
              required
              maxLength={150}
              data-entry-focus="true"
              defaultValue={related ? "" : (from?.title ?? "")}
            />
          </label>
          <div className="opFields">
            <label>
              {kind === "Fixed Assets" ? "In service from" : "Date"}
              <input type="date" name="dated" required defaultValue={existing?.dated ?? today()} />
            </label>
            <label>
              {kind === "Budgets" ? "Period end" : "Due / end date"}
              <input
                type="date"
                name="due"
                required={field("account")}
                defaultValue={existing?.due ?? ""}
              />
            </label>
            {(field("customer") || field("vendor")) && (
              <label>
                {field("customer") ? "Customer" : "Vendor"}
                <select name="party" required defaultValue={from?.party ?? ""}>
                  <option value="">Select…</option>
                  {options.map((p) => (
                    <option key={p.number} value={p.number}>
                      {p.number} · {p.name}
                    </option>
                  ))}
                </select>
                {!options.length && (
                  <small>Create an active {field("customer") ? "customer" : "vendor"} first.</small>
                )}
              </label>
            )}
            {field("contact") && (
              <label>
                Contact / email
                <input
                  name="contact"
                  required
                  maxLength={150}
                  defaultValue={from?.details.contact ?? ""}
                />
              </label>
            )}
            <label>
              {kind === "Expense Claims"
                ? "Claimant"
                : kind === "Fixed Assets"
                  ? "Custodian"
                  : "Assigned to"}
              <input
                name="assignee"
                maxLength={110}
                required={["Timesheets", "Expense Claims"].includes(kind)}
                defaultValue={from?.details.assignee ?? ""}
              />
            </label>
            {field("priority") && (
              <label>
                Priority
                <select name="priority" defaultValue={from?.details.priority ?? "Normal"}>
                  {["Low", "Normal", "High", "Urgent"].map((p) => (
                    <option key={p}>{p}</option>
                  ))}
                </select>
              </label>
            )}
            {field("amount") && (
              <label>
                {kind === "Fixed Assets"
                  ? "Acquisition cost"
                  : kind === "Budgets"
                    ? "Budget"
                    : kind === "Opportunities"
                      ? "Expected value"
                      : "Amount"}{" "}
                (₹)
                <input
                  name="value"
                  inputMode="decimal"
                  required={["Budgets", "Expense Claims", "Fixed Assets"].includes(kind)}
                  defaultValue={from?.amount && !related ? (from.amount / 100).toFixed(2) : ""}
                />
              </label>
            )}
            {field("minutes") && (
              <label>
                Time spent (minutes)
                <input
                  name="minutes"
                  type="number"
                  required
                  min={1}
                  max={1440}
                  defaultValue={existing?.details.minutes}
                />
              </label>
            )}
            {field("asset") && (
              <label>
                Useful life (months)
                <input
                  name="months"
                  type="number"
                  required
                  min={1}
                  max={600}
                  defaultValue={existing?.details.months ?? 60}
                />
              </label>
            )}
            {field("account") && (
              <label>
                Expense account
                <select name="account" required defaultValue={existing?.details.account ?? ""}>
                  <option value="">Select…</option>
                  {data.accounts
                    .filter((a) => a.category === "Expense" && !a.blocked)
                    .map((a) => (
                      <option key={a.code} value={a.code}>
                        {a.code} · {a.name}
                      </option>
                    ))}
                </select>
              </label>
            )}
          </div>
          {field("lines") && (
            <>
              <h3>Services</h3>
              {lines.map((l, i) => (
                <div className="opService" key={l.key}>
                  {(["description", "qty", "rate"] as const).map((f) => (
                    <label key={f}>
                      {{ description: "Description", qty: "Qty", rate: "Rate (₹)" }[f]}
                      <input
                        required
                        type={f === "qty" ? "number" : "text"}
                        min={1}
                        max={1000000}
                        maxLength={f === "description" ? 180 : 14}
                        inputMode={f === "description" ? "text" : "decimal"}
                        value={l[f]}
                        onChange={(e) =>
                          setLines(lines.map((x) => (x === l ? { ...x, [f]: e.target.value } : x)))
                        }
                      />
                    </label>
                  ))}
                  <button
                    type="button"
                    disabled={lines.length === 1}
                    aria-label={"Remove service " + (i + 1)}
                    onClick={() => {
                      mark(true);
                      setLines(lines.filter((x) => x !== l));
                    }}
                  >
                    <Trash2 size={16} />
                  </button>
                </div>
              ))}
              <div className="opRow">
                <button
                  type="button"
                  disabled={lines.length >= 50}
                  onClick={() => {
                    mark(true);
                    setLines([...lines, empty()]);
                  }}
                >
                  <Plus size={15} />
                  Add service
                </button>
                <strong>Total {Number.isFinite(sum) ? cash(sum) : "—"}</strong>
              </div>
            </>
          )}
          <label>
            Notes / terms
            <textarea
              name="notes"
              maxLength={2000}
              rows={3}
              defaultValue={related ? "" : (from?.details.notes ?? "")}
            />
          </label>
        </fieldset>
        {error && <p role="alert">{error}</p>}
        <div className="opRow">
          <button disabled={busy} type="submit" className="opPrimary">
            {busy ? "Saving…" : "Save " + cfg.noun.toLowerCase()}
          </button>
          <button type="button" disabled={busy} onClick={leave}>
            Cancel
          </button>
        </div>
      </form>
    </Dialog>
  );
}
