import { JournalSheet, journalIssue, freshJournalRow } from "./journal";
import { ApplicationsPreview, availableAmounts, dateIssue } from "./settlement";
import { postingAccounts, journalAccounts, needsApproval } from "./accounting";
import { useEffect, useState } from "react";
import {
  Plus,
  Save,
  Send,
  FileSearch,
  Check,
  RotateCcw,
  Trash2,
  Copy,
  ListChecks,
} from "lucide-react";
import {
  call,
  dateLabel,
  message,
  money,
  named,
  paise,
  today,
  type Workspace,
  type Posted,
  type Preview,
} from "./model";
import { Grid, PostingGrid, Dialog, type PostingRow } from "./controls";
import { canDirect } from "./chart";

export const journals = [
  "General Journals",
  "Cash Receipt Journals",
  "Payment Journals",
  "Fee Generation Worksheet",
];
export const registersPage = "G/L Registers",
  queue = "Journal Batches";
const modes = ["Journal", "Receipt", "Payment", "Invoice"] as const;
type Mode = (typeof modes)[number];
export type Row = {
  balType?: string;
  partyJournal?: boolean;
  type?: string;
  date?: string;
  memo?: string;
  bal?: string;
  external?: string;
  due?: string;
  account?: string;
  side?: "Debit" | "Credit";
  reference?: string;
  student?: string;
  amount: number;
};
export type Sheet = {
  style?: "Split" | "Vouchers";
  defaultBal?: string;
  grade?: string;
  session?: string;
  kind: Mode;
  date: string;
  memo: string;
  rows: Row[];
  title: string;
  party: string;
  fee: string;
  bank: string;
  total: number;
  due: string;
};
export type Batch = {
  id: string;
  batch_no: number;
  state: "Posted" | "Open" | "Pending Approval";
  payload: Sheet;
  revision: number;
  title: string;
  changed_at: string;
  submitted_by: string | null;
  prepared_by: string;
  posted_by: string | null;
};
type Result = {
  items: (Preview & {
    kind?: string;
    posting_date?: string;
    memo?: string;
    source?: string;
    number?: string;
  })[];
  amount: number;
};
type Props = {
  company: string;
  initialStatus: string;
  data: Workspace;
  page: string;
  done: (s: string) => void;
  go: (p: string) => void;
  view: (d: Posted) => void;
  initial?: Batch | undefined;
  copyJournal?: Posted | undefined;
  start: (b: Batch) => void;
};
const numberText = (n: number) => (n ? (n / 100).toFixed(2) : "");
export const pageOf = (b: Batch) => journals[modes.indexOf(b.payload.kind)]!;
const modeOf = (page: string) => modes[journals.indexOf(page)]!;
const initialForm = (mode: Mode, data: Workspace): Sheet => ({
  kind: mode,
  title: mode === "Journal" ? "DEFAULT" : "",
  ...(mode === "Journal" ? { style: "Vouchers" as const } : {}),
  date: today(),
  due: "",
  memo: "",
  party: "",
  bank:
    data.finance?.bank ||
    postingAccounts(data).find((a) => a.purpose === "Bank" && canDirect(a))
      ?.code ||
    "",
  fee: data.fees[0]?.code ?? "",
  total: 0,
  rows: mode === "Journal" ? [freshJournalRow()] : [],
});
function Amount({
  value,
  set,
  label,
}: {
  value: number;
  set: (v: number) => void;
  label: string;
}) {
  const [raw, change] = useState(numberText(value));
  useEffect(() => {
    change((s) =>
      Math.round(Number(s || 0) * 100) === value ? s : numberText(value),
    );
  }, [value]);
  return (
    <input
      aria-label={label}
      inputMode="decimal"
      className="amt"
      placeholder="0.00"
      value={raw}
      onChange={(e) => {
        const next = e.target.value;
        if (/^\d{0,10}(\.\d{0,2})?$/.test(next)) {
          change(next);
          set(
            Number(next.replace(".", "")) > 0
              ? paise(
                  (next.startsWith(".") ? "0" : "") + next.replace(/\.$/, ""),
                )
              : 0,
          );
        }
      }}
      onBlur={() => change(numberText(value))}
    />
  );
}
export function parseJournal(text: string, data: Workspace): Row[] {
  const rows = text
    .trimEnd()
    .split(/\r?\n/)
    .filter((l) => l.trim())
    .map((l, i) => {
      const [account, dr = "", cr = "", ...extra] = l
        .split("\t")
        .map((x) => x.trim());
      if (
        !account ||
        extra.some(Boolean) ||
        !journalAccounts(data).some((a) => a.code === account)
      )
        throw Error(
          "Row " +
            (i + 1) +
            " · Enter an available G/L account and two amount columns.",
        );
      const value = (s: string) =>
        !s || /^0+(\.0{1,2})?$/.test(s) ? 0 : paise(s.replaceAll(",", ""));
      const debit = value(dr),
        credit = value(cr);
      if (!!debit === !!credit)
        throw Error("Row " + (i + 1) + " · Enter a debit or a credit.");
      return {
        account,
        amount: debit || credit,
        side: debit ? ("Debit" as const) : ("Credit" as const),
      };
    });
  if (!rows.length || rows.length > 100)
    throw Error("Paste between 1 and 100 journal lines.");
  return rows;
}
export function BatchList({
  data,
  page,
  view,
  start,
  go,
  initialStatus,
}: Props) {
  const [current, setCurrent] = useState<Batch | undefined>(() =>
    page === registersPage
      ? data.batches?.find(
          (b) => b.state === "Posted" && b.id === initialStatus,
        )
      : undefined,
  );
  const [filter, setFilter] = useState(
    page === registersPage ? "" : initialStatus,
  );
  const posted = page === registersPage;
  const batches = (data.batches ?? []).filter(
    (b) =>
      (posted ? b.state === "Posted" : b.state !== "Posted") &&
      (!filter || b.state === filter),
  );
  const list = data.documents.filter((d) => d.batch === current?.id);
  return (
    <>
      <div className="actions">
        {data.role !== "Viewer" &&
          journals.map((p) => (
            <button key={p} onClick={() => go(p)}>
              <Plus />
              {p}
            </button>
          ))}
        {!posted && (
          <label>
            Status
            <select value={filter} onChange={(e) => setFilter(e.target.value)}>
              <option value="">All</option>
              <option>Open</option>
              <option>Pending Approval</option>
            </select>
          </label>
        )}
      </div>
      <Grid
        title={page}
        columns={[
          "Batch No.",
          "Batch Name",
          "Template",
          "Posting date",
          "Lines",
          "Status",
          "Modified (IST)",
        ]}
        rows={batches.map((b) => [
          String(b.batch_no),
          b.title,
          pageOf(b),
          dateLabel(b.payload.date),
          String(b.payload.rows.length),
          b.state,
          new Date(b.changed_at).toLocaleString("en-IN", {
            timeZone: "Asia/Kolkata",
          }),
        ])}
        open={(row) => {
          const b = batches.find((x) => String(x.batch_no) === row[0])!;
          if (posted) setCurrent(b);
          else start(b);
        }}
        empty={
          posted
            ? "Posted batches appear here."
            : "No open batches. Choose a journal to create one."
        }
      />
      {posted && <h3>Document Register · All posted transactions</h3>}
      {posted && (
        <PostingGrid
          title="Document Register"
          columns={[
            "Posting date",
            "Type",
            "Description",
            "Batch No.",
            "Debit (₹)",
            "Credit (₹)",
            "Posted by",
            "Posted (IST)",
          ]}
          rows={data.documents.map((d) => [
            d,
            dateLabel(d.posting_date),
            d.kind,
            d.memo,
            String(batches.find((b) => b.id === d.batch)?.batch_no ?? "Single"),
            d.amount,
            d.amount,
            d.posted_by?.slice(0, 8) ?? "",
            new Date(d.posted_at).toLocaleString("en-IN", {
              timeZone: "Asia/Kolkata",
            }),
          ])}
          open={view}
        />
      )}
      {current && (
        <Dialog
          title={"Register " + current.batch_no + " · " + current.title}
          close={() => setCurrent(undefined)}
        >
          <p>
            {current.payload.memo} · {dateLabel(current.payload.date)}
          </p>
          <p>
            Prepared by {current.prepared_by.slice(0, 8)} · Posted by{" "}
            {current.posted_by?.slice(0, 8)}
          </p>
          <PostingGrid
            compact
            title="Register entries"
            columns={["Type", "Account", "Debit (₹)", "Credit (₹)"]}
            rows={list.flatMap((d) =>
              d.lines.map<PostingRow>((l) => [
                d,
                d.kind,
                l.account,
                Math.max(l.paise, 0),
                Math.max(0, -l.paise),
              ]),
            )}
            open={(d) => {
              setCurrent(undefined);
              view(d);
            }}
          />
        </Dialog>
      )}
    </>
  );
}
export function Worksheet({
  data,
  company,
  page,
  initial,
  copyJournal,
  done,
  go,
  start,
}: Props) {
  const kind = modeOf(page),
    journal = kind === "Journal",
    fee = kind === "Invoice",
    vendor = kind === "Payment",
    apply = !journal && !fee;
  const [form, change] = useState<Sheet>(
    initial?.payload ?? {
      ...initialForm(kind, data),
      ...(journal && copyJournal
        ? {
            style: "Split" as const,
            memo: copyJournal.memo,
            rows: copyJournal.lines.map((l) => ({
              account: l.bank_no ?? l.account,
              side: l.paise > 0 ? ("Debit" as const) : ("Credit" as const),
              amount: Math.abs(l.paise),
            })),
          }
        : {}),
    },
  );
  const [id] = useState(() => initial?.id ?? crypto.randomUUID());
  const [batch, setBatch] = useState<Batch | undefined>(initial);
  const [dirty, mark] = useState(!initial && (!journal || !!copyJournal));
  const grade = form.grade ?? "",
    session = form.session ?? "";
  const [error, warn] = useState("");
  const [busy, wait] = useState(false);
  const [preview, check] = useState<Result>();
  const [confirmedMatches, confirmMatches] = useState(false);
  const matches =
    preview?.items.flatMap((d, index) =>
      d.duplicate ? ["Row " + (index + 1) + " matches " + d.duplicate] : [],
    ) ?? [];
  const [version, bump] = useState(0);
  const pending = batch?.state === "Pending Approval",
    locked = data.role === "Viewer" || pending;
  const canPost =
    !needsApproval(data) &&
    data.role !== "Viewer" &&
    (!pending || data.role === "Owner");
  const pupils = data.students;
  const customers = data.customers ?? data.students;
  const cohort = pupils.filter((s) => !session || s.session === session);
  const parties = vendor ? data.vendors : customers;
  const party = (id: string) =>
    parties.find((p) => p.number === id)?.name ?? id;
  const capacity = apply
    ? availableAmounts(data.documents, form.date)
    : new Map<string, number>();
  const candidates = fee
    ? cohort
        .filter((s) => !grade || s.grade === grade)
        .map((s) => ({
          key: s.number,
          label: s.name,
          detail: s.grade + " · " + s.session,
          amount: form.total,
        }))
    : journal
      ? []
      : data.documents
          .filter(
            (d) =>
              d.kind === (vendor ? "Purchase" : "Invoice") &&
              (vendor ? d.vendor : d.student) === form.party &&
              capacity.has(d.number),
          )
          .sort((a, b) => String(a.due_date).localeCompare(String(b.due_date)))
          .map((d) => ({
            key: d.number,
            label: d.memo,
            detail: dateLabel(d.due_date ?? d.posting_date),
            amount: capacity.get(d.number)!,
          }));
  const paired = journal && form.style === "Vouchers";
  const sum = form.rows.reduce((n, l) => n + l.amount, 0);
  const diff = form.total - sum;
  const edit = (p: Partial<Sheet>) => {
    change({ ...form, ...p });
    mark(true);
    warn("");
    check(undefined);
  };
  const update = (i: number, p: Partial<Row>) =>
    edit({ rows: form.rows.map((l, j) => (i === j ? { ...l, ...p } : l)) });
  function fill() {
    let left = form.total;
    const rows: Row[] = [];
    for (const item of candidates) {
      const amount = fee ? form.total : Math.min(left, item.amount);
      if (amount > 0)
        rows.push(
          fee ? { student: item.key, amount } : { reference: item.key, amount },
        );
      left -= amount;
    }
    if (rows.length > 100) {
      warn("Select up to 100 entries per batch.");
      return;
    }
    edit({ rows });
    bump(version + 1);
  }
  const liquidOptions = postingAccounts(data).filter(
    (a) => canDirect(a) && ["Cash", "Bank"].includes(a.purpose),
  );
  const blocking = apply
    ? dateIssue(data, form.date, [form.bank]) ||
      (!liquidOptions.some((a) => a.code === form.bank)
        ? "Choose an available cash or bank account."
        : form.rows.some(
              (r) =>
                !r.reference ||
                !capacity.has(r.reference) ||
                r.amount > (capacity.get(r.reference) ?? 0),
            )
          ? "An application exceeds the available amount on this date. Review the selected invoices."
          : "")
    : "";
  async function act(op: string) {
    if (busy) return;
    if (blocking && ["post", "preview", "submit"].includes(op)) {
      warn(blocking);
      return;
    }
    if (journal && ["preview", "submit"].includes(op)) {
      const issue = journalIssue(form, data);
      if (issue) {
        warn(issue);
        return;
      }
    }
    wait(true);
    warn("");
    try {
      let saved = batch;
      if (dirty) {
        if (!form.title.trim() || !form.date)
          throw Error("Enter the batch name and posting date.");
        saved = await call<Batch>("batch_save", company, {
          id,
          revision: batch?.revision ?? 0,
          payload: paired
            ? {
                ...form,
                date: form.rows[0]?.date || form.date,
                rows: form.rows.map((r) => ({
                  ...r,
                  date: r.date || form.date,
                })),
              }
            : form,
        });
        setBatch(saved);
        mark(false);
        done("Batch " + saved.batch_no + " saved.");
      }
      if (!saved || op === "save") return;
      const params = { id, revision: saved.revision };
      if (op === "preview") {
        confirmMatches(false);
        check(await call<Result>("batch_preview", company, params));
        return;
      }
      if (op === "post") {
        const result = await call<Result>("batch_post", company, {
          ...params,
          preview: preview?.items,
          confirm_duplicates: matches.length > 0 && confirmedMatches,
        });
        check(undefined);
        go(registersPage);
        done(
          "Posted " +
            result.items.length +
            " document(s) · ₹" +
            money(result.amount),
        );
        return;
      }
      const r = await call<Batch>("batch_" + op, company, params);
      setBatch(r);
      done("Batch " + r.batch_no + " · " + r.state);
    } catch (e) {
      warn(message(e));
      check(undefined);
    } finally {
      wait(false);
    }
  }
  const other = (data.batches ?? []).filter(
    (b) => b.payload.kind === kind && b.state !== "Posted",
  );
  if (batch && !other.some((x) => x.id === id)) other.push(batch);
  const unsaved = dirty && (journal || !!(form.title || form.memo || sum));
  useEffect(() => {
    if (!unsaved) return;
    function protect(e: BeforeUnloadEvent) {
      e.preventDefault();
      e.returnValue = true;
    }
    window.addEventListener("beforeunload", protect);
    return () => window.removeEventListener("beforeunload", protect);
  }, [unsaved]);
  const confirmLeave = () =>
    !unsaved || window.confirm("Leave this worksheet without saving changes?");
  return (
    <section className="worksheet" data-unsaved={unsaved}>
      {journal ? (
        <JournalSheet
          {...{
            form,
            data,
            edit,
            locked,
            busy,
            batch,
            other,
            dirty,
            act,
            go,
            error,
            canPost,
          }}
          parse={parseJournal}
          switchBatch={(next) => {
            if (!confirmLeave()) return;
            if (next) start(next);
            else go(page);
          }}
        />
      ) : (
        <>
          <div className="command">
            <button
              onClick={() => {
                go(queue);
              }}
            >
              <ListChecks />
              Batches
            </button>
            {!locked && (
              <>
                <button disabled={busy || !dirty} onClick={() => act("save")}>
                  <Save />
                  Save
                </button>
                {data.role === "Accountant" && (
                  <button
                    disabled={busy || !!blocking}
                    onClick={() => act("submit")}
                  >
                    <Send />
                    Send for Approval
                  </button>
                )}
              </>
            )}
            {pending && data.role !== "Viewer" && (
              <button disabled={busy} onClick={() => act("reopen")}>
                <RotateCcw />
                Reopen
              </button>
            )}
            {data.role !== "Viewer" && (
              <button
                disabled={busy || !!blocking}
                className="primary"
                onClick={() => act("preview")}
              >
                <FileSearch />
                Preview Posting
              </button>
            )}
            <button
              onClick={() => {
                go(registersPage);
              }}
            >
              G/L Registers
            </button>
            <span>
              {busy
                ? "Working…"
                : dirty
                  ? "Unsaved"
                  : batch?.state + " · Rev. " + batch?.revision}
            </span>
          </div>
          {error && <p role="alert">{error}</p>}
          {blocking && <p role="alert">{blocking}</p>}
          {fee && (!grade || !session) && (
            <p role="status">
              Suggest Students includes{" "}
              {cohort.filter((s) => !grade || s.grade === grade).length}{" "}
              students in {grade || "all classes"} across{" "}
              {session || "all sessions"}.
            </p>
          )}
          {!journal &&
            form.rows.some(
              (r) =>
                !candidates.some((c) => c.key === (r.student ?? r.reference)),
            ) && (
              <p role="alert">
                Some saved entries are no longer available. Clear the selection
                and reapply before posting.
              </p>
            )}
          <div className="worksheetBody">
            <div>
              <div className="batchpick">
                <label>
                  Batch Name
                  <select
                    value={batch?.id ?? ""}
                    disabled={busy}
                    onChange={(e) => {
                      if (!confirmLeave()) return;
                      const target = other.find((b) => b.id === e.target.value);
                      if (target) start(target);
                      else go(page);
                    }}
                  >
                    <option value="">New batch</option>
                    {other.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.batch_no} · {b.title}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
              <fieldset disabled={busy || locked}>
                <div className="fasttab">
                  <label>
                    Batch Description
                    <input
                      maxLength={80}
                      value={form.title}
                      placeholder="Enter a batch name"
                      onChange={(e) => edit({ title: e.target.value })}
                    />
                  </label>
                  <label>
                    Posting Date
                    <input
                      type="date"
                      value={form.date}
                      onChange={(e) => edit({ date: e.target.value })}
                    />
                  </label>
                  <label>
                    Description
                    <input
                      aria-label="Batch description"
                      maxLength={180}
                      value={form.memo}
                      onChange={(e) => edit({ memo: e.target.value })}
                    />
                  </label>
                  {apply && (
                    <>
                      <label>
                        {vendor ? "Vendor" : "Customer"}
                        <select
                          aria-label={vendor ? "Vendor" : "Customer"}
                          value={form.party}
                          onChange={(e) =>
                            edit({ party: e.target.value, rows: [] })
                          }
                        >
                          <option value="">Select…</option>
                          {parties.map((s) => (
                            <option key={s.number} value={s.number}>
                              {s.number} · {s.name}
                            </option>
                          ))}
                        </select>
                      </label>
                      <label>
                        Bank / Cash Account
                        <select
                          value={form.bank}
                          onChange={(e) => edit({ bank: e.target.value })}
                        >
                          <option disabled value="">
                            Choose cash or bank…
                          </option>
                          {!liquidOptions.some((a) => a.code === form.bank) &&
                            form.bank && (
                              <option disabled value={form.bank}>
                                {form.bank} · unavailable
                              </option>
                            )}
                          {liquidOptions.map((a) => (
                            <option key={a.code} value={a.code}>
                              {named(a)}
                            </option>
                          ))}
                        </select>
                      </label>
                    </>
                  )}
                  {fee && (
                    <>
                      <label>
                        Academic Session
                        <select
                          value={session}
                          onChange={(e) =>
                            edit({
                              session: e.target.value,
                              grade: "",
                              rows: [],
                            })
                          }
                        >
                          <option value="">All sessions</option>
                          {Array.from(
                            new Set(pupils.map((s) => s.session)),
                          ).map((x) => (
                            <option key={x}>{x}</option>
                          ))}
                        </select>
                      </label>
                      <label>
                        Class / Section
                        <select
                          value={grade}
                          onChange={(e) =>
                            edit({ grade: e.target.value, rows: [] })
                          }
                        >
                          <option value="">All</option>
                          {Array.from(new Set(cohort.map((s) => s.grade))).map(
                            (g) => (
                              <option key={g}>{g}</option>
                            ),
                          )}
                        </select>
                      </label>
                      <label>
                        Fee Head
                        <select
                          value={form.fee}
                          onChange={(e) => edit({ fee: e.target.value })}
                        >
                          {data.fees.map((a) => (
                            <option key={a.code} value={a.code}>
                              {named(a)}
                            </option>
                          ))}
                        </select>
                      </label>
                      <label>
                        Due Date
                        <input
                          type="date"
                          value={form.due}
                          onChange={(e) => edit({ due: e.target.value })}
                        />
                      </label>
                    </>
                  )}
                  {!journal && (
                    <label>
                      {fee
                        ? "Default fee"
                        : vendor
                          ? "Payment total"
                          : "Receipt total"}{" "}
                      (₹)
                      <Amount
                        label="Total amount"
                        value={form.total}
                        set={(total) => edit({ total })}
                      />
                    </label>
                  )}
                </div>
                <h3>{fee ? "Fee Lines" : "Apply Entries"}</h3>
                {!journal && (
                  <div className="command">
                    <button
                      disabled={!form.total || !candidates.length}
                      onClick={fill}
                    >
                      <ListChecks />
                      {fee ? "Suggest Students" : "Apply Oldest First"}
                    </button>
                    <button
                      disabled={!form.rows.length}
                      onClick={() => edit({ rows: [] })}
                    >
                      Clear selection
                    </button>
                    <small>
                      {fee
                        ? "Suggest replaces the selection for this batch."
                        : "Each application posts a separate document in the same register."}
                    </small>
                  </div>
                )}
                {
                  <div className="scroll">
                    <table className="sheetGrid">
                      <thead>
                        <tr>
                          {[
                            "Select",
                            fee ? "Student No." : "Document No.",
                            fee ? "Student Name" : "Description",
                            fee ? "Class · Session" : "Due Date",
                            fee ? "Standard (₹)" : "Available (₹)",
                            fee ? "Bill (₹)" : "Amount to Apply (₹)",
                          ].map((h) => (
                            <th key={h}>{h}</th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {candidates.map((item) => {
                          const i = form.rows.findIndex(
                            (l) => (l.student ?? l.reference) === item.key,
                          );
                          return (
                            <tr key={item.key} aria-selected={i >= 0}>
                              <td>
                                <input
                                  type="checkbox"
                                  aria-label={item.key}
                                  checked={i >= 0}
                                  onChange={(e) =>
                                    edit({
                                      rows: e.target.checked
                                        ? [
                                            ...form.rows,
                                            fee
                                              ? {
                                                  student: item.key,
                                                  amount: item.amount,
                                                }
                                              : {
                                                  reference: item.key,
                                                  amount: item.amount,
                                                },
                                          ]
                                        : form.rows.filter((_, j) => i !== j),
                                    })
                                  }
                                />
                              </td>
                              <td>{item.key}</td>
                              <td>{item.label}</td>
                              <td>{item.detail}</td>
                              <td className="num">{money(item.amount)}</td>
                              <td>
                                {i >= 0 && (
                                  <Amount
                                    key={version}
                                    label={"Apply " + item.key}
                                    value={form.rows[i]!.amount}
                                    set={(amount) => update(i, { amount })}
                                  />
                                )}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                }
                {!journal && !candidates.length && (
                  <p>
                    {fee
                      ? "No students match this class."
                      : "Choose a party with open invoices."}
                  </p>
                )}
              </fieldset>
            </div>
            <aside>
              <h2>Batch Statistics</h2>
              <dl>
                {[
                  ["Lines", form.rows.length],
                  ["Total", money(sum)],
                  ...(!fee ? [["Unapplied", money(diff)]] : []),
                ].map(([k, v]) => (
                  <div key={k}>
                    <dt>{k}</dt>
                    <dd>{v}</dd>
                  </div>
                ))}
              </dl>
              {apply && (
                <>
                  <h3>{vendor ? "Vendor" : "Customer"} Details</h3>
                  <p>{party(form.party)}</p>
                  <p>
                    Available to apply ₹
                    {money(candidates.reduce((s, i) => s + i.amount, 0))}
                  </p>
                </>
              )}
              <h3>Posting</h3>
              <p>
                {fee
                  ? "One invoice per selected student."
                  : "The batch settles invoices for one party only."}
              </p>
              {pending && <p>Awaiting owner approval.</p>}
              {!pending && needsApproval(data) && (
                <p>Send this batch for owner approval after preview.</p>
              )}
            </aside>
          </div>
        </>
      )}
      {preview && (
        <Dialog
          title="Posting Preview"
          close={() => check(undefined)}
          locked={busy}
        >
          <h3>
            {form.title} · {form.date}
          </h3>
          {matches.length > 0 && (
            <div className="duplicateNotice" role="alert">
              <strong>Possible duplicates · {matches.length}</strong>
              <p>
                Check the date, description, amount and posting lines for these
                matches.
              </p>
              <ul>
                {matches.map((match) => (
                  <li key={match}>{match}</li>
                ))}
              </ul>
              {canPost && (
                <label className="inlineCheck">
                  <input
                    type="checkbox"
                    checked={confirmedMatches}
                    onChange={(e) => confirmMatches(e.target.checked)}
                  />
                  I checked each match and these are separate transactions.
                </label>
              )}
            </div>
          )}
          {preview.items.some((d) => d.lines.some((l) => l.direct_control)) && (
            <p role="alert">
              Direct G/L posting to{" "}
              {[
                ...new Set(
                  preview.items.flatMap((d) =>
                    d.lines
                      .filter((l) => l.direct_control)
                      .map((l) => l.account),
                  ),
                ),
              ].join(", ")}
              . No matching subledger entry will be created for these lines.
              Unresolved differences block period close.
            </p>
          )}
          {preview.items.some(
            (d) => d.kind === "Journal" && (d.student || d.vendor),
          ) && (
            <p>
              Party journals change the ledger balance without applying an
              invoice.
            </p>
          )}
          <ApplicationsPreview items={preview.items} />
          <Grid
            compact
            title="Preview"
            columns={[
              "Document",
              "Posting date",
              "Type",
              "Source",
              "Source Name",
              "Description",
              "Account",
              "Account Name",
              "Bank No.",
              "Debit (₹)",
              "Credit (₹)",
            ]}
            rows={preview.items.flatMap((d, i) =>
              d.lines.map((l) => [
                String(i + 1),
                dateLabel(d.posting_date || form.date),
                d.kind || kind,
                d.source ?? "",
                [...data.vendors, ...(data.customers ?? data.students)].find(
                  (p) => p.number === (d.vendor ?? d.student),
                )?.name ?? "",
                d.memo || form.memo,
                l.account,
                data.accounts.find((a) => a.code === l.account)?.name ?? "",
                l.bank_no ?? "",
                Math.max(0, l.paise),
                Math.max(0, -l.paise),
              ]),
            )}
          />
          <p>
            {preview.items.length} document(s) · Balanced at ₹
            {money(preview.amount)} per side
          </p>
          <footer>
            <button disabled={busy} onClick={() => check(undefined)}>
              Close
            </button>
            {canPost && (
              <button
                className="primary"
                disabled={busy || (matches.length > 0 && !confirmedMatches)}
                onClick={() => act("post")}
              >
                <Check />
                {pending ? "Approve and Post" : "Post Batch"}
              </button>
            )}
          </footer>
        </Dialog>
      )}
    </section>
  );
}
