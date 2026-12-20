import {
  paise,
  today,
  type Account,
  type Posted,
  type Workspace,
} from "./model";
import { historicalOffsets, isControl } from "./trade";
export const isControlAccount = (a: Account) =>
  isControl(a) || a.purpose === "Bank";
export const directEnabled = (a: Account) =>
  isControlAccount(a) ? a.direct === true : a.direct !== false;

// Keep G/L-only controls out of invoices, cash settlement and ordinary template defaults.
export function journalAccounts(data: Workspace): Account[] {
  const standard = postingAccounts(data).filter(canDirect);
  const controls = data.accounts.filter(
    (a) =>
      isControlAccount(a) &&
      directEnabled(a) &&
      (data.role === "Owner" || a.direct_owner === false) &&
      !a.blocked &&
      (a.purpose !== "Bank" || !!data.banks),
  );
  return [
    ...standard,
    ...controls.map((a) => ({
      ...a,
      purpose: "Direct control",
      name:
        a.name +
        " · G/L only" +
        (a.direct_side && a.direct_side !== "Both"
          ? " · " + a.direct_side + " only"
          : ""),
    })),
  ];
}
export const canDirect = (a: Account) =>
  !a.blocked && !isControl(a) && a.direct !== false;

// Bank account numbers resolve to control accounts inside the posting transaction.
export const bankAccountsPage = "Bank Accounts",
  bankLedgerPage = "Bank Ledger Entries",
  bankCheckPage = "Bank Control Reconciliation",
  rulesPage = "Posting Rules",
  auditPage = "Change Log";
export function postingAccounts(data: Workspace): Account[] {
  if (!data.banks) return data.accounts;
  const controls = new Map(
    data.accounts.filter((a) => a.purpose === "Bank").map((a) => [a.code, a]),
  );
  return [
    ...data.accounts.filter((a) => a.purpose !== "Bank"),
    ...data.banks.map((b) => ({
      code: b.number,
      name: b.name + " · G/L " + b.account,
      category: "Asset",
      purpose: "Bank",
      direct: true,
      blocked:
        b.blocked ||
        !controls.has(b.account) ||
        !!controls.get(b.account)?.blocked,
    })),
  ];
}
export const needsApproval = (data: Workspace) =>
  data.role === "Accountant" && !!data.rules?.require_approval;
export const reviewPage = "Accounting Review";
export const dayBook = "Day Book",
  bankPage = "Bank Reconciliation";
export type Dates = { from: string; through: string };
export type Range = Dates & { account?: string };
export const periods = [
  "Today",
  "This month",
  "Last month",
  "Financial year",
  "All dates",
];
export function period(label: string, data: Workspace, day = today()): Dates {
  const [year, month] = day.split("-").map(Number) as [number, number];
  const date = (y: number, m: number, d: number) =>
    new Date(Date.UTC(y, m, d)).toISOString().slice(0, 10);
  switch (label) {
    case "Today":
      return { from: day, through: day };
    case "This month":
      return { from: day.slice(0, 7) + "-01", through: day };
    case "Last month":
      return {
        from: date(year, month - 2, 1),
        through: date(year, month - 1, 0),
      };
    case "Financial year":
      return {
        from:
          data.periods.find((p) => p.starts <= day && p.ends >= day)?.starts ??
          date(year - (month < 4 ? 1 : 0), 3, 1),
        through: day,
      };
    default:
      return { from: "", through: "" };
  }
}
export function liquid(a: Account) {
  return ["Bank", "Cash"].includes(a.purpose);
}
export function bookRows(docs: Posted[], accounts: Account[], range: Range) {
  const codes = new Set(
    accounts
      .filter((a) => liquid(a) && (!range.account || range.account === a.code))
      .map((a) => a.code),
  );
  let opening = 0,
    incoming = 0,
    outgoing = 0;
  const ordered = docs
    .filter((d) => !range.through || d.posting_date <= range.through)
    .sort(
      (a, b) =>
        a.posting_date.localeCompare(b.posting_date) ||
        a.posted_at.localeCompare(b.posted_at) ||
        a.number.localeCompare(b.number),
    );
  const rows = ordered.flatMap((d) => {
    const lines = d.lines.filter((l) => codes.has(l.account));
    if (!lines.length) return [];
    const net = lines.reduce((n, l) => n + l.paise, 0);
    if (range.from && d.posting_date < range.from) {
      opening += net;
      return [];
    }
    incoming += Math.max(0, net);
    outgoing += Math.max(0, -net);
    return [
      {
        d,
        net,
        balance: opening + incoming - outgoing,
        accounts: [...new Set(lines.map((l) => l.account))],
      },
    ];
  });
  return {
    rows,
    opening,
    incoming,
    outgoing,
    closing: opening + incoming - outgoing,
  };
}
export type Statement = {
  id: string;
  account: string;
  through_date: string;
  opening: number;
  closing: number;
  book_balance: number;
  cleared: number[];
  outstanding: number[];
  reopened_at: string | null;
};
export function bankRows(data: Workspace, account: string, cutoff: string) {
  const statements = (data.statements ?? []).filter(
    (x) => x.account === account,
  );
  const active = statements.filter((s) => !s.reopened_at);
  const cleared = new Set(active.flatMap((x) => x.cleared));
  const lines = data.documents
    .flatMap((d) =>
      d.lines
        .filter((l) => (data.banks ? l.bank_no : l.account) === account)
        .map((l) => ({ d, id: l.entry!, amount: l.bank_amount ?? l.paise })),
    )
    .sort(
      (a, b) => a.d.posting_date.localeCompare(b.d.posting_date) || a.id - b.id,
    );
  const through = lines.filter((x) => x.d.posting_date <= cutoff);
  return {
    statements,
    last: active[0],
    lines,
    book: through.reduce((n, x) => n + x.amount, 0),
    unmatched: through.filter((l) => !cleared.has(l.id)),
  };
}
// Preserve strict paise precision. Only strip separators in complete Indian or international groupings.
export function voucherAmount(value: string) {
  const clean = value.trim().replace(/^₹\s*/, "");
  return /^(?:\d{1,3}(?:,\d{3})+|\d{1,2}(?:,\d{2})+,\d{3})(?:\.\d{1,2})?$/.test(
    clean,
  )
    ? clean.replaceAll(",", "")
    : clean;
}

export function signedAmount(value: string) {
  const s = value.trim();
  if (/^-?0+(\.0{1,2})?$/.test(s)) return 0;
  try {
    return (s.startsWith("-") ? -1 : 1) * paise(s.replace(/^-/, ""));
  } catch {
    return null;
  }
}

export type Template = {
  name: string;
  memo: string;
  debit: string;
  credit: string;
};
export type FinanceSettings = {
  revision: number;
  bank: string;
  expense: string;
  income: string;
  statement: string;
  result: string;
  incomeLabel: string;
  expenseLabel: string;
  templates: Template[];
};
export type Preferences = {
  revision: number;
  period: string;
  shortcuts: string[];
  sections: string[];
  watch: string[];
};
export const sections = [
  "Balances",
  "Cash & bank",
  "Income & expenses",
  "To review",
  "Recent transactions",
  "Six-month trend",
];
export const personalDefaults: Preferences = {
  revision: 0,
  period: "Financial year",
  shortcuts: [
    "Chart of Accounts",
    "General Ledger Entries",
    "General Journals",
    dayBook,
    "Trial Balance",
  ],
  sections,
  watch: [],
};
export const sharedDefaults: FinanceSettings = {
  revision: 0,
  bank: "",
  expense: "",
  income: "",
  statement: "Profit & Loss",
  result: "Net profit / (loss)",
  incomeLabel: "Income",
  expenseLabel: "Expenses",
  templates: [],
};
export const titleFor = (page: string, data: Workspace) =>
  page === "Income & Expenditure" ? data.finance?.statement || sharedDefaults.statement : page;
export const settingsPage = "Accounting Settings";
// Keep older saved layouts usable after the retirement of the quick-entry forms.
export function workspacePreferences(data: Workspace): Preferences {
  const saved = data.personal ?? personalDefaults;
  const active = saved.sections.filter((section) => sections.includes(section));
  const retired = [
    "New Transaction",
    "Record expense",
    "Record income",
    "Payment voucher",
    "Receipt voucher",
    "Journal voucher",
    "Contra voucher",
  ];
  return {
    ...saved,
    sections: active.length || !saved.sections.length ? active : ["Balances"],
    shortcuts: saved.shortcuts.filter((page) => !retired.includes(page)),
  };
}

// Reconcile both totals and individual lines. Two unmatched offsets can net to zero.
export function bankControls(data: Workspace, through: string) {
  const controls = new Map(
    data.accounts
      .filter((a) => a.purpose === "Bank")
      .map((a) => [a.code, { a, gl: 0, bank: 0, exceptions: 0, count: 0 }]),
  );
  const banks = new Map(data.banks?.map((b) => [b.number, b]));
  const cancelled = historicalOffsets(
    data.documents.filter((d) => d.posting_date <= through),
  );
  for (const b of banks.values()) {
    const row = controls.get(b.account);
    if (row) row.count++;
  }
  for (const d of data.documents) {
    if (d.posting_date > through) continue;
    for (const l of d.lines) {
      const gl = controls.get(l.account);
      const bank = l.bank_no ? banks.get(l.bank_no) : undefined;
      const linked = bank && controls.get(bank.account);
      if (gl) gl.gl += l.paise;
      if (linked) linked.bank += l.bank_amount ?? 0;
      if (
        gl &&
        !(l.direct_control && cancelled.has(d.number)) &&
        (!linked ||
          gl !== linked ||
          bank?.posting_group !== l.bank_group ||
          l.paise !== l.bank_amount)
      )
        gl.exceptions++;
      if (linked && gl !== linked) linked.exceptions++;
    }
  }
  return [...controls.values()];
}
export function bankRegister(
  data: Workspace,
  number: string,
  from: string,
  through: string,
) {
  const byEntry = new Map<number, string>();
  for (const st of data.statements ?? []) {
    if (st.account === number && !st.reopened_at && st.through_date <= through)
      for (const id of st.cleared) byEntry.set(id, st.through_date);
  }
  let opening = 0,
    balance = 0,
    debit = 0,
    credit = 0;
  const rows = bankRows(data, number, through).lines.flatMap(
    ({ d, id, amount }) => {
      if (d.posting_date > through) return [];
      balance += amount;
      if (d.posting_date < from) {
        opening = balance;
        return [];
      }
      if (amount > 0) debit += amount;
      else credit -= amount;
      return [{ d, id, number, amount, balance, cleared: byEntry.get(id) }];
    },
  );
  return { opening, debit, credit, balance, rows };
}
