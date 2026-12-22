import { DimensionFields } from "./dimensions";
import { useState, useMemo, useRef } from "react";
import {
  ArrowRight,
  BookOpen,
  Check,
  ClipboardPaste,
  Copy,
  FileSearch,
  FilePlus2,
  ListChecks,
  Plus,
  RotateCcw,
  Save,
  Send,
  Trash2,
  Scale,
  Settings2,
  PanelTop,
  Maximize2,
  Minimize2,
} from "lucide-react";
import type { Batch, Row, Sheet } from "./batches";
import {
  journalAccounts,
  directEnabled,
  isControlAccount,
  settingsPage,
  type Template,
} from "./accounting";
import { Dialog } from "./controls";
import {
  message,
  money,
  named,
  paise,
  type Account,
  type Named,
  type Workspace,
} from "./model";
import { availableAmounts, dateIssue } from "./settlement";

const gl = "G/L Account",
  bank = "Bank Account";
export const freshJournalRow = (): Row => ({
  type: gl,
  account: "",
  side: "Debit",
  amount: 0,
});
const signed = (r: Row) => (r.side === "Credit" ? -r.amount : r.amount);
const kindOf = (r: Row) =>
  r.type === "Customer"
    ? r.side === "Credit"
      ? "Receipt"
      : "Invoice"
    : r.type === "Vendor"
      ? r.side === "Credit"
        ? "Purchase"
        : "Payment"
      : "Journal";
const accountType = (a: { purpose: string }) =>
  a.purpose === "Bank" ? bank : gl;
// The chart is a lookup. Posting eligibility is checked separately on the
// selected side, including when a customer or vendor supplies the other side.
function restriction(a: Account, data: Workspace, side?: string) {
  if (a.blocked) return "Blocked";
  if (!directEnabled(a)) return "Direct posting off";
  if (!isControlAccount(a)) return "";
  if (a.direct_owner !== false && data.role !== "Owner") return "Owner only";
  if (side && a.direct_side && a.direct_side !== "Both" && a.direct_side !== side)
    return "allows " + a.direct_side.toLowerCase() + " entries only.";
  return "";
}

function journalLookup(data: Workspace) {
  const eligible = journalAccounts(data);
  const chart = data.accounts.filter(a => data.banks || a.purpose !== "Bank").map(a => {
    const reason = restriction(a, data);
    const trade = a.purpose === "Payable" ? "Trade payables" :
      a.purpose === "Receivable" ? "Trade receivables" : "";
    const label = trade && !a.name.toLowerCase().includes(trade.toLowerCase()) ? " · " + trade : "";
    const policy = reason || (isControlAccount(a)
      ? "G/L only" + (a.direct_side && a.direct_side !== "Both" ? " · " + a.direct_side + " only" : "")
      : "");
    return { ...a, purpose: "G/L", name: a.name + label + (policy ? " · " + policy : "") };
  });
  chart.sort((a,b) => a.code.localeCompare(b.code, "en", {numeric:true}));
  return { eligible, all: [...chart, ...eligible.filter(a => a.purpose === "Bank")] };
}

function onLine(
  r: Row,
  paired: boolean,
  lookup: ReturnType<typeof journalLookup>,
  data: Workspace,
) {
  const direct = lookup.eligible;
  const type = paired
    ? (r.type ?? gl)
    : direct.find((a) => a.code === r.account)?.purpose === "Bank"
      ? bank
      : (r.type ?? gl);
  const balType =
    r.balType ??
    (direct.find((a) => a.code === r.bal)?.purpose === "Bank" ? bank : gl);
  const balParty = paired && (balType === "Customer" || balType === "Vendor");
  const partyType = balParty ? balType : type;
  const customer = paired && partyType === "Customer",
    vendor = paired && partyType === "Vendor",
    party = customer || vendor;
  const partyNo = balParty ? r.bal : r.account;
  const kind =
    party && !r.partyJournal
      ? kindOf(
          balParty
            ? {
                ...r,
                type: balType,
                side: r.side === "Credit" ? "Debit" : "Credit",
              }
            : r,
        )
      : "Journal";
  const applying = kind === "Receipt" || kind === "Payment";
  const parties = customer ? (data.customers) : data.vendors;
  const names = party
    ? parties.filter((p) => applying || !p.blocked).map((p) => ({ code: p.number, name: p.name }))
    : [];
  const options = kind !== "Journal"
    ? direct.filter((a) => {
        if (a.purpose === "Direct control") return false;
        if (applying) return a.purpose === "Bank" || a.purpose === "Cash";
        if (kind === "Invoice") return a.category === "Income";
        if (kind === "Purchase")
          return (
            a.purpose === "General" && ["Asset", "Expense"].includes(a.category)
          );
        return true;
      })
    : lookup.all;
  const selected = kind === "Journal" ? [
    { code: type === gl ? r.account : undefined, side: r.side ?? "Debit" },
    { code: paired && balType === gl ? r.bal : undefined, side: r.side === "Credit" ? "Debit" : "Credit" },
  ].flatMap(({code,side}) => {
    const a = code && data.accounts.find(item => item.code === code);
    if (!a || (a.purpose === "Bank" && !data.banks)) return [];
    const reason = restriction(a, data, side);
    return reason || isControlAccount(a) ? [{ a, reason, side }] : [];
  }) : [];
  const accounts =
    party && !balParty ? names : options.filter((a) => accountType(a) === type);
  const balance = balParty
    ? names
    : options.filter(
        (a) => accountType(a) === balType && (party || a.code !== r.account),
      );
  const master = party ? parties.find((p) => p.number === partyNo) : undefined;
  const control = master
    ? data.groups.find(
        (g) => g.party === partyType && g.code === master.posting_group,
      )?.account
    : undefined;
  return {
    customer,
    vendor,
    party,
    partyNo,
    balParty,
    applying,
    type,
    accounts,
    kind,
    balType,
    balance,
    control,
    selected,
  };
}
export function journalIssue(form: Sheet, data: Workspace) {
  const paired = form.style === "Vouchers";
  const lookup = journalLookup(data);
  if (!form.rows.length) return "Add a journal line.";
  const applied = new Set<string>();
  const netByAccount = new Map<string, number>();
  for (const [i, r] of form.rows.entries()) {
    const line = onLine(r, paired, lookup, data);
    const date = paired ? (r.date ?? form.date) : form.date;
    const problem = dateIssue(data, date, [r.account ?? "", r.bal ?? ""]);
    const prefix = "Line " + (i + 1) + " · ";
    if (problem) return prefix + problem;
    if (line.party && !line.applying &&
        (line.customer ? data.customers : data.vendors).some((p) => p.number === line.partyNo && p.blocked))
      return prefix + line.partyNo + " is blocked for new transactions.";
    if (!line.accounts.some((a) => a.code === r.account))
      return prefix + "Select an available account.";
    if (!(paired ? r.memo?.trim() || form.memo.trim() : form.memo.trim()))
      return prefix + "Enter a description.";
    if (!r.amount) return prefix + "Enter an amount.";
    if (!Number.isSafeInteger(r.amount) || r.amount < 0 || r.amount > 999999999999)
      return prefix + "Check the amount and decimal places.";
    if (r.side !== "Debit" && r.side !== "Credit")
      return prefix + "Choose a debit or credit.";
    const denied = line.selected.find(item => item.reason);
    if (denied) return prefix + denied.a.code + " " + denied.reason;
    if (!paired) {
      // Keep each bank number separate even when banks share a G/L control.
      netByAccount.set(r.account!, (netByAccount.get(r.account!) ?? 0) + signed(r));
      continue;
    }
    if (!line.balance.some((a) => a.code === r.bal))
      return prefix + "Choose a valid balancing account.";
    if (!line.applying && r.reference)
      return prefix + "Use Receipt or Payment to apply an invoice.";
    if (line.kind === "Purchase" && !r.external?.trim())
      return prefix + "Enter the vendor’s external document number.";
    if (line.party && !line.applying && r.due && r.due < date)
      return prefix + "Due date cannot precede the posting date.";
    if (line.applying) {
      const invoice = data.documents.find(
        (d) =>
          d.number === r.reference &&
          d.kind === (line.customer ? "Invoice" : "Purchase") &&
          (line.customer ? d.customer : d.vendor) === line.partyNo,
      );
      if (
        !invoice ||
        r.amount >
          (availableAmounts(data.documents, date).get(invoice.number) ?? 0)
      )
        return (
          prefix + "Select an open invoice and check the available amount."
        );
      if (applied.has(invoice.number))
        return prefix + "This invoice is already applied in this batch.";
      applied.add(invoice.number);
    }
  }
  if (!paired && form.rows.reduce((n, r) => n + signed(r), 0) !== 0)
    return "The split journal must balance before posting.";
  if (!paired && [...netByAccount.values()].every((amount) => amount === 0))
    return "The split journal has no net movement on any account.";
  return "";
}
function AccountSelect({
  items,
  label,
  value,
  set,
}: {
  items: Named[];
  label: string;
  value: string;
  set: (v: string) => void;
}) {
  const current = items.find((a) => a.code === value);
  return (
    <select
      aria-label={label}
      title={current ? named(current) : ""}
      value={value}
      onChange={(e) => set(e.target.value)}
    >
      <option value=""></option>
      {value && !current && (
        <option disabled value={value}>
          {value} · Unavailable
        </option>
      )}
      {items.map((a) => (
        <option key={a.code} value={a.code}>
          {named(a)}
        </option>
      ))}
    </select>
  );
}
function AmountCell({
  row,
  index,
  party,
  set,
}: {
  row: Row;
  index: number;
  party: boolean;
  set: (v: Partial<Row>) => void;
}) {
  const [raw, write] = useState<string>();
  const credit = row.side === "Credit";
  return (
    <input
      className="jAmount"
      inputMode="decimal"
      aria-label={"Amount " + index}
      title={
        party
          ? "Sign follows document type"
          : "Positive for debit, negative for credit"
      }
      placeholder="0.00"
      value={raw ?? (row.amount ? money(signed(row)) : "")}
      onFocus={(e) => {
        write(row.amount ? (signed(row) / 100).toFixed(2) : "");
        e.target.select();
      }}
      onBlur={() => write(undefined)}
      onKeyDown={(e) => {
        if (e.key === "F8" && index > 1) write(undefined);
      }}
      onChange={(e) => {
        const value = e.target.value;
        if (!/^-?\d{0,10}(\.\d{0,2})?$/.test(value)) {
          write(value);
          set({ amount: 0 });
          return;
        }
        const digits = value.replace(/^-/, "");
        const negative = party ? credit : value.startsWith("-");
        const amount =
          Number(digits) > 0
            ? paise(digits.replace(/^\./, "0.").replace(/\.$/, ""))
            : 0;
        write((negative && value ? "-" : "") + digits);
        set({ amount, side: negative ? "Credit" : "Debit" });
      }}
    />
  );
}

type Props = {
  form: Sheet;
  data: Workspace;
  edit: (patch: Partial<Sheet>) => void;
  locked: boolean;
  busy: boolean;
  dirty: boolean;
  batch: Batch | undefined;
  other: Batch[];
  act: (op: string) => void;
  go: (page: string) => void;
  error: string;
  canPost: boolean;
  editAccount: (a: Account) => void;
  parse: (text: string, data: Workspace) => Row[];
  switchBatch: (next?: Batch) => void;
};
export function JournalSheet({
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
  parse,
  editAccount,
  switchBatch,
}: Props) {
  const [tab, setTab] = useState("Home"),
    [focus, select] = useState(0),
    [dialog, open] = useState(""),
    [feedback, notify] = useState(""),
    [wide, expand] = useState(false);
  const grid = useRef<HTMLDivElement>(null);
  const paired = form.style === "Vouchers",
    rows = form.rows,
    row = rows[focus],
    viewer = data.role === "Viewer",
    pending = batch?.state === "Pending Approval",
    disabled = busy || locked;
  const lookup = useMemo(() => journalLookup(data), [data]);
  const direct = lookup.eligible;
  const templates = data.finance?.templates ?? [];
  const info = rows.map((r) => onLine(r, paired, lookup, data));
  const current = info[focus];
  const count = new Map<string, number>(),
    capacities = new Map<string, Map<string, number>>();
  const numbers = info.map((l) => {
    const series = data.series.find((s) => s.kind === l.kind);
    const offset = count.get(l.kind) ?? 0;
    if (paired) count.set(l.kind, offset + 1);
    return series
      ? series.prefix + "-" + String(series.next_no + offset).padStart(6, "0")
      : "Auto";
  });
  const dates = rows.map((r) => (paired ? (r.date ?? form.date) : form.date));
  for (const [i, l] of info.entries())
    if (l.applying && !capacities.has(dates[i]!))
      capacities.set(dates[i]!, availableAmounts(data.documents, dates[i]!));
  const difference = (r: Row, i: number) =>
    paired && info[i]?.balance.some((a) => a.code === r.bal) ? 0 : signed(r);
  const total = rows.reduce((n, r, i) => n + difference(r, i), 0);
  const balance =
    paired && row
      ? difference(row, focus)
      : rows.slice(0, focus + 1).reduce((n, r) => n + signed(r), 0);
  const lineCount = rows.filter(
    (r) =>
      r.account || r.amount || r.memo || r.bal || r.reference || r.external,
  ).length;
  const update = (i: number, p: Partial<Row>) =>
    edit({ rows: rows.map((r, j) => (i === j ? { ...r, ...p } : r)) });
  function focusLine(i: number, field = "select") {
    select(i);
    requestAnimationFrame(() =>
      grid.current
        ?.querySelectorAll("tbody tr")
        [i]?.querySelector<HTMLElement>(field)
        ?.focus(),
    );
  }
  function add(copy = false) {
    if (disabled || rows.length >= 100) return;
    const next = paired
      ? {
          ...freshJournalRow(),
          date: dates[focus] || form.date,
          bal: form.defaultBal ?? "",
        }
      : freshJournalRow();
    edit({ rows: [...rows, copy && row ? { ...row } : next] });
    focusLine(rows.length);
  }
  function remove(index = focus) {
    const left = rows.filter((_, i) => i !== index);
    edit({ rows: left.length ? left : [freshJournalRow()] });
    select(Math.max(0, index - 1));
  }
  function changeMode() {
    if (
      lineCount &&
      !window.confirm("Changing journal format clears the lines. Continue?")
    )
      return;
    edit({
      style: paired ? "Split" : "Vouchers",
      rows: paired
        ? [freshJournalRow(), { ...freshJournalRow(), side: "Credit" }]
        : [freshJournalRow()],
    });
    select(0);
    setTab("Home");
  }
  function autoBalance() {
    const i = rows.findIndex((r) => !r.amount);
    const patch = {
      side: total > 0 ? ("Credit" as const) : ("Debit" as const),
      amount: Math.abs(total),
    };
    if (i >= 0) update(i, patch);
    else edit({ rows: [...rows, { ...freshJournalRow(), ...patch }] });
    focusLine(i >= 0 ? i : rows.length);
  }
  function standard(t: Template) {
    const dr = direct.find((a) => a.code === t.debit),
      cr = direct.find((a) => a.code === t.credit);
    if (!dr || !cr || dr.code === cr.code) {
      notify("Check the posting accounts in Accounting Settings.");
      return;
    }
    const target =
      row && !row.account && !row.amount && !row.memo && !row.bal
        ? focus
        : rows.length;
    if (target >= 100) {
      notify("A batch can contain up to 100 lines.");
      return;
    }
    const next = [...rows];
    next[target] = {
      ...freshJournalRow(),
      date: dates[focus] || form.date,
      type: accountType(dr),
      account: dr.code,
      bal: cr.code,
      balType: accountType(cr),
      memo: t.memo,
    };
    edit({ rows: next });
    open("");
    focusLine(target, ".jAmount");
  }
  const buttons = (
    <>
      {!viewer && (
        <button disabled={busy} onClick={() => act("preview")}>
          <FileSearch />
          Preview Posting
        </button>
      )}
      {!locked && (
        <button disabled={busy || !dirty} onClick={() => act("save")}>
          <Save />
          Save
        </button>
      )}
    </>
  );
  const selectedAccount = current?.accounts.find(
    (a) => a.code === row?.account,
  );
  const balAccount = current?.balance.find((a) => a.code === row?.bal);
  const control =
    (row?.reference &&
      data.documents.find((d) => d.number === row.reference)?.control) ||
    current?.control;
  return (
    <div
      className={"generalJournal" + (wide ? " jWide" : "")}
      onKeyDown={(e) => {
        if (e.key === "Escape" && !dialog) expand(false);
      }}
    >
      <div className="jBatch">
        <label htmlFor="jTitle">Batch Name</label>
        <span />
        <div>
          <input
            id="jTitle"
            value={form.title}
            maxLength={80}
            disabled={disabled}
            onChange={(e) => edit({ title: e.target.value })}
          />
          <select
            aria-label="Select journal batch"
            value={batch?.id ?? ""}
            disabled={busy}
            onChange={(e) =>
              switchBatch(other.find((b) => b.id === e.target.value))
            }
          >
            <option value="">New batch</option>
            {other.map((b) => (
              <option key={b.id} value={b.id}>
                {b.batch_no} · {b.title}
              </option>
            ))}
          </select>
        </div>
      </div>
      <div className="jTabs">
        {["Manage", "Home", "Request Approval", "Line", "Page"].map((t) => (
          <button key={t} aria-pressed={tab === t} onClick={() => setTab(t)}>
            {t}
          </button>
        ))}
        <span role="status">
          {busy
            ? "Working…"
            : dirty
              ? "Unsaved"
              : batch
                ? batch.state + " · " + batch.batch_no
                : "New batch"}
        </span>
        <button
          title={wide ? "Exit focus mode" : "Focus mode"}
          aria-label={wide ? "Exit focus mode" : "Focus mode"}
          onClick={() => expand(!wide)}
        >
          {wide ? <Minimize2 /> : <Maximize2 />}
        </button>
      </div>
      <div className="jRibbon" aria-label={tab + " actions"}>
        {tab === "Home" && (
          <>
            {canPost && (
              <button
                disabled={busy}
                title="Review entries before confirming the post"
                onClick={() => act("preview")}
              >
                <Check />
                Post…
              </button>
            )}
            {buttons}
            {!locked && (
              <>
                {paired ? (
                  <button
                    disabled={busy}
                    onClick={() => {
                      open("Get Standard Journals");
                      notify("");
                    }}
                  >
                    <BookOpen />
                    Get Standard Journals…
                  </button>
                ) : (
                  <>
                    <button
                      disabled={
                        busy ||
                        !total ||
                        (rows.length >= 100 && rows.every((r) => r.amount))
                      }
                      onClick={autoBalance}
                    >
                      <Scale />
                      Balance Journal
                    </button>
                    <button
                      disabled={busy}
                      onClick={() => {
                        open("Paste G/L Lines");
                        notify("");
                      }}
                    >
                      <ClipboardPaste />
                      Paste from Excel
                    </button>
                  </>
                )}
                <button
                  disabled={busy || rows.length >= 100}
                  onClick={() => add()}
                >
                  <Plus />
                  New Line
                </button>
                <button disabled={busy} onClick={changeMode}>
                  <PanelTop />
                  {paired ? "Split G/L Entry" : "Balancing Accounts"}
                </button>
              </>
            )}
            <button disabled={busy} onClick={() => go("G/L Registers")}>
              <ListChecks />
              G/L Registers
            </button>
          </>
        )}
        {tab === "Manage" && (
          <>
            {!viewer && (
              <button disabled={busy} onClick={() => switchBatch()}>
                <FilePlus2 />
                New Batch
              </button>
            )}
            <button disabled={busy} onClick={() => go("Journal Batches")}>
              <ListChecks />
              Journal Batches
            </button>
            {paired && (
              <label>
                Default Bal. Account
                <select
                  disabled={disabled}
                  value={form.defaultBal ?? ""}
                  onChange={(e) => edit({ defaultBal: e.target.value })}
                >
                  <option value="">None</option>
                  {direct.map((a) => (
                    <option value={a.code} key={a.code}>
                      {named(a)}
                    </option>
                  ))}
                </select>
              </label>
            )}
          </>
        )}
        {tab === "Request Approval" && (
          <>
            {buttons}
            {!locked && data.role === "Accountant" && (
              <button disabled={busy} onClick={() => act("submit")}>
                <Send />
                Send for Approval
              </button>
            )}
            {pending && !viewer && (
              <button disabled={busy} onClick={() => act("reopen")}>
                <RotateCcw />
                Reopen
              </button>
            )}
            <span>
              {pending
                ? "Awaiting owner approval"
                : viewer
                  ? "Read only"
                  : data.role === "Owner"
                    ? "Owner posting enabled"
                    : "Review entries before submitting."}
            </span>
          </>
        )}
        {tab === "Line" && (
          <>
            <button
              disabled={disabled || rows.length >= 100}
              onClick={() => add()}
            >
              <Plus />
              New Line
            </button>
            <button
              disabled={disabled || !row || rows.length >= 100}
              onClick={() => add(true)}
            >
              <Copy />
              Copy Line
            </button>
            <button disabled={disabled || !row} onClick={() => remove()}>
              <Trash2 />
              Delete Line
            </button>
            {current?.applying && (
              <button
                disabled={disabled}
                onClick={() => focusLine(focus, ".jApply")}
              >
                Apply Entries…
              </button>
            )}
            <span>F8 copies the preceding line</span>
          </>
        )}
        {tab === "Page" && (
          <>
            <button onClick={() => go("G/L Registers")}>G/L Registers</button>
            <button onClick={() => go("Journal Batches")}>
              Journal Batches
            </button>
            <button onClick={() => go(settingsPage)}>
              <Settings2 />
              Accounting Settings
            </button>
          </>
        )}
      </div>
      {error && <p role="alert">{error}</p>}
      {current?.selected.map(({a, reason, side}) => (
        <div key={a.code} className="journalPolicy" role="status">
          <strong>{a.code} · {side}</strong>
          <span>
            {reason ? reason + (reason.endsWith(".") ? "" : ".") :
              a.code === control
                ? "Both sides use this G/L account. Its net change is zero, but the party balance changes."
                : "Direct G/L entry. This side has no linked subledger movement."}
          </span>
          {data.role === "Owner" && !disabled && (
            <button className="link" onClick={() => editAccount(a)}>
              <Settings2 /> Edit G/L Account
            </button>
          )}
        </div>
      ))}
      {!paired && (
        <div className="jShared">
          <label>
            Posting Date
            <input
              disabled={disabled}
              type="date"
              value={form.date}
              onChange={(e) => edit({ date: e.target.value })}
            />
          </label>
          <label>
            Description
            <input
              disabled={disabled}
              maxLength={180}
              value={form.memo}
              onChange={(e) => edit({ memo: e.target.value })}
            />
          </label>
        </div>
      )}
      {!!data.dimensions?.length && <div className="fasttab">
        <DimensionFields data={data} values={form.dimensions} disabled={disabled} change={dimensions=>edit({dimensions})}/>
      </div>}
      <div className="jViewport">
        <div
          className="jTable"
          ref={grid}
          onKeyDown={(e) => {
            if (disabled || e.nativeEvent.isComposing || e.repeat) return;
            if (e.key === "F8" && focus > 0) {
              e.preventDefault();
              update(focus, {
                ...freshJournalRow(),
                partyJournal: false,
                date: "",
                bal: "",
                balType: gl,
                memo: "",
                external: "",
                due: "",
                reference: "",
                ...rows[focus - 1],
                ...(paired
                  ? {
                      balType: info[focus - 1]!.balType,
                      date: dates[focus - 1]!,
                    }
                  : {}),
              });
              return;
            }
            if (e.key === "Enter" && e.target instanceof HTMLInputElement) {
              e.preventDefault();
              const fields = Array.from(
                e.currentTarget.querySelectorAll<HTMLElement>(
                  "input:enabled,select:enabled",
                ),
              );
              const next = fields[fields.indexOf(e.target) + 1];
              if (next) next.focus();
              else add();
            }
          }}
        >
          <fieldset disabled={disabled}>
            <table aria-label="General journal lines">
              <thead>
                <tr>
                  {[
                    "",
                    ...(paired ? ["Posting Date", "Document Type"] : []),
                    "Document No.",
                    "Account Type",
                    "Account No.",
                    ...(paired ? ["Description"] : []),
                    "Amount (₹)",
                    ...(paired
                      ? [
                          "Bal. Account Type",
                          "Bal. Account No.",
                          "External Document No.",
                          "Applies-to Doc. No.",
                          "Due Date",
                        ]
                      : []),
                    "Actions",
                  ].map((h) => (
                    <th key={h} scope="col">
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map((r, i) => {
                  const l = info[i]!,
                    n = i + 1,
                    limits = capacities.get(dates[i]!);
                  const set = (patch: Partial<Row>) => update(i, patch);
                  const invoices = l.applying
                    ? data.documents.filter(
                        (d) =>
                          limits?.has(d.number) &&
                          (l.customer ? d.customer : d.vendor) === l.partyNo &&
                          d.kind === (l.customer ? "Invoice" : "Purchase"),
                      )
                    : [];
                  const reset = {
                    partyJournal: false,
                    bal: "",
                    balType: gl,
                    reference: "",
                    external: "",
                    due: "",
                  };
                  const changeType = (type: string) => {
                    if (l.balParty && (type === gl || type === bank)) {
                      set({
                        type,
                        account: "",
                        reference: "",
                        external: "",
                        due: "",
                        partyJournal: true,
                      });
                      return;
                    }
                    if (l.kind === "Journal" && !l.balParty) {
                      set({ type, account: "", partyJournal: type === "Customer" || type === "Vendor" });
                      return;
                    }
                    set({
                      ...reset,
                      type,
                      account: "",
                      side:
                        type === "Vendor"
                          ? "Credit"
                          : type === "Customer"
                            ? "Debit"
                            : (r.side ?? "Debit"),
                    });
                  };
                  return (
                    <tr
                      key={i}
                      aria-selected={i === focus}
                      onFocus={() => select(i)}
                      onClick={() => select(i)}
                    >
                      <td>{i === focus ? <ArrowRight /> : n}</td>
                      {paired && (
                        <>
                          <td>
                            <input
                              type="date"
                              aria-label={"Posting date " + n}
                              value={dates[i]}
                              onChange={(e) => set({ date: e.target.value })}
                            />
                          </td>
                          <td>
                            <select
                              aria-label={"Document type " + n}
                              value={l.kind}
                              onChange={(e) => {
                                const kind = e.target.value;
                                if (kind === "Journal" && l.party) {
                                  set({
                                    partyJournal: true,
                                    reference: "",
                                    external: "",
                                    due: "",
                                  });
                                  return;
                                }
                                const type =
                                  kind === "Invoice" || kind === "Receipt"
                                    ? "Customer"
                                    : kind === "Purchase" || kind === "Payment"
                                      ? "Vendor"
                                      : gl;
                                if (l.balParty) {
                                  const otherType =
                                    kind === "Invoice" || kind === "Purchase"
                                      ? gl
                                      : l.type;
                                  set({
                                    ...reset,
                                    type: otherType,
                                    account:
                                      otherType === l.type
                                        ? (r.account ?? "")
                                        : "",
                                    balType: type,
                                    bal:
                                      type === l.balType ? (r.bal ?? "") : "",
                                    side:
                                      kind === "Receipt" || kind === "Purchase"
                                        ? "Debit"
                                        : "Credit",
                                  });
                                  return;
                                }
                                set({
                                  ...reset,
                                  type,
                                  account:
                                    type === l.type ? (r.account ?? "") : "",
                                  side:
                                    kind === "Receipt" || kind === "Purchase"
                                      ? "Credit"
                                      : "Debit",
                                });
                              }}
                            >
                              <option>Journal</option>
                              <option value="Invoice">Invoice</option>
                              <option>Receipt</option>
                              <option value="Purchase">Purchase Invoice</option>
                              <option>Payment</option>
                            </select>
                          </td>
                        </>
                      )}
                      <td
                        className="jNumber"
                        title="Estimated number. Assigned on posting."
                      >
                        {numbers[i]}
                      </td>
                      <td>
                        <select
                          aria-label={"Account type " + n}
                          value={l.type}
                          onChange={(e) => changeType(e.target.value)}
                        >
                          {(paired
                            ? [gl, "Customer", "Vendor", bank]
                            : [gl, bank]
                          ).map((t) => (
                            <option key={t}>{t}</option>
                          ))}
                        </select>
                      </td>
                      <td className="jAccount">
                        <AccountSelect
                          label={"Account " + n}
                          items={l.accounts}
                          value={r.account ?? ""}
                          set={(account) =>
                            set({
                              account,
                              reference: "",
                              external: "",
                              ...(!l.party && account === r.bal
                                ? { bal: "" }
                                : {}),
                            })
                          }
                        />
                      </td>
                      {paired && (
                        <td className="jMemo">
                          <input
                            aria-label={"Description " + n}
                            maxLength={180}
                            value={r.memo ?? ""}
                            placeholder={form.memo}
                            onChange={(e) => set({ memo: e.target.value })}
                          />
                        </td>
                      )}
                      <td>
                        <AmountCell
                          key={l.kind}
                          row={r}
                          index={n}
                          party={l.party && l.kind !== "Journal"}
                          set={set}
                        />
                      </td>
                      {paired && (
                        <>
                          <td>
                            <select
                              aria-label={"Balancing account type " + n}
                              value={l.balType}
                              onChange={(e) => {
                                const balType = e.target.value;
                                if (l.party && !l.balParty) {
                                  set({ balType, bal: "" });
                                  return;
                                }
                                set({
                                  ...reset,
                                  balType,
                                  partyJournal:
                                    balType === "Customer" ||
                                    balType === "Vendor",
                                });
                              }}
                            >
                              <option>{gl}</option>
                              {(!l.party || l.balParty) && (
                                <>
                                  <option>Customer</option>
                                  <option>Vendor</option>
                                </>
                              )}
                              {(!l.party ||
                                l.applying ||
                                l.balParty ||
                                l.kind === "Journal") && (
                                <option>{bank}</option>
                              )}
                            </select>
                          </td>
                          <td className="jAccount">
                            <AccountSelect
                              label={"Balancing account " + n}
                              value={r.bal ?? ""}
                              items={l.balance}
                              set={(bal) =>
                                set(
                                  l.balParty
                                    ? {
                                        bal,
                                        reference: "",
                                        external: "",
                                        due: "",
                                      }
                                    : { bal },
                                )
                              }
                            />
                          </td>
                          <td>
                            {l.kind === "Purchase" && (
                              <input
                                aria-label={"Vendor invoice " + n}
                                required
                                placeholder="Required"
                                value={r.external ?? ""}
                                maxLength={50}
                                onChange={(e) =>
                                  set({ external: e.target.value })
                                }
                              />
                            )}
                          </td>
                          <td className="jAccount">
                            {l.applying && (
                              <select
                                className="jApply"
                                aria-label={"Apply to " + n}
                                value={r.reference ?? ""}
                                onChange={(e) =>
                                  set({
                                    reference: e.target.value,
                                    amount: limits?.get(e.target.value) ?? 0,
                                  })
                                }
                              >
                                <option value="">
                                  {invoices.length
                                    ? "Choose invoice…"
                                    : "No open invoices"}
                                </option>
                                {invoices.map((d) => (
                                  <option key={d.number} value={d.number}>
                                    {d.number} · ₹
                                    {money(limits!.get(d.number)!)}
                                  </option>
                                ))}
                              </select>
                            )}
                          </td>
                          <td>
                            {l.party && !l.applying && l.kind !== "Journal" && (
                              <input
                                type="date"
                                aria-label={"Due date " + n}
                                value={r.due ?? ""}
                                onChange={(e) => set({ due: e.target.value })}
                              />
                            )}
                          </td>
                        </>
                      )}
                      <td>
                        <button
                          aria-label={"Delete line " + n}
                          onClick={(e) => {
                            e.stopPropagation();
                            remove(i);
                          }}
                        >
                          <Trash2 />
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            {rows.length < 100 && (
              <button className="jAdd" onClick={() => add()}>
                <Plus />
                New Line
              </button>
            )}
          </fieldset>
        </div>
      </div>
      <div className="jHint">
        <span>
          {selectedAccount
            ? named(selectedAccount)
            : "Positive amounts debit · Negative amounts credit"}
          {control ? " · Control " + control : ""}
          {paired && row?.amount
            ? row.side === "Credit"
              ? " · Cr ↔ Dr"
              : " · Dr ↔ Cr"
            : ""}
          {paired && balAccount ? "   " + named(balAccount) : ""}
        </span>
        <span>
          {current?.party
            ? current.kind === "Journal"
              ? "Unapplied journal · "
              : "Document type sets the sign · "
            : ""}
          {paired ? "One document per line" : "One document for all lines"} ·
          Numbers assigned on posting
        </span>
      </div>
      <div className="jFoot">
        {[
          ["Number of Lines", lineCount],
          ["Balance", money(balance)],
          ["Total Balance", money(total)],
        ].map(([label, value]) => (
          <div key={label}>
            <span>{label}</span>
            <strong>{value}</strong>
          </div>
        ))}
      </div>
      {dialog && (
        <Dialog title={dialog} close={() => open("")}>
          {dialog === "Get Standard Journals" ? (
            <>
              {templates.length ? (
                <div className="jTemplates">
                  {templates.map((t, i) => (
                    <button key={i} onClick={() => standard(t)}>
                      <BookOpen />
                      <span>
                        <b>{t.name}</b> · {t.debit} / {t.credit}
                        <br />
                        {t.memo}
                      </span>
                    </button>
                  ))}
                </div>
              ) : (
                <p>
                  No standard journals saved. Set up journal templates in
                  Accounting Settings.
                </p>
              )}
              <footer>
                <button onClick={() => open("")}>Close</button>
                {data.role === "Owner" && (
                  <button
                    onClick={() => {
                      open("");
                      go(settingsPage);
                    }}
                  >
                    Accounting Settings
                  </button>
                )}
              </footer>
            </>
          ) : (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                try {
                  edit({
                    rows: parse(
                      String(new FormData(e.currentTarget).get("lines")),
                      data,
                    ),
                  });
                  select(0);
                  open("");
                } catch (err) {
                  notify(message(err));
                }
              }}
            >
              <p>
                Paste account number, debit and credit columns without headings.
                This replaces the current split lines.
              </p>
              <textarea
                name="lines"
                rows={10}
                aria-label="Pasted journal lines"
                autoFocus
                required
              />
              <footer>
                <button type="button" onClick={() => open("")}>
                  Cancel
                </button>
                <button className="primary">Replace Lines</button>
              </footer>
            </form>
          )}
          {feedback && <p role="alert">{feedback}</p>}
        </Dialog>
      )}
    </div>
  );
}
