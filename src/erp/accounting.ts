import {
  paise,
  today,
  type Account,
  type Posted,
  type Workspace,
} from "./model";
import { isControl } from "./trade";
export const canDirect = (a: Account) =>
  !a.blocked && !isControl(a) && a.direct !== false;

export const dayBook = "Day Book",
  bankPage = "Bank Reconciliation",
  quick = "New Transaction";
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
export const formats = ["Expense", "Income", "Transfer", "Journal"] as const;
export type Format = (typeof formats)[number];
export function accountOptions(accounts: Account[], format: Format) {
  const direct = accounts.filter(canDirect),
    bank = direct.filter(liquid);
  if (format === "Expense")
    return [direct.filter((a) => a.category === "Expense"), bank] as const;
  if (format === "Income")
    return [bank, direct.filter((a) => a.category === "Income")] as const;
  if (format === "Transfer") return [bank, bank] as const;
  return [direct, direct] as const;
}
export function quickLines(
  data: Workspace,
  format: Format,
  dr: string,
  cr: string,
  value: string,
) {
  const [left, right] = accountOptions(data.accounts, format);
  if (!left.some((a) => a.code === dr) || !right.some((a) => a.code === cr))
    throw Error("Choose two available posting accounts.");
  if (dr === cr) throw Error("Select different accounts.");
  const amount = paise(value.trim());
  return [
    { account: dr, side: "Debit", amount },
    { account: cr, side: "Credit", amount },
  ];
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
        .filter((l) => l.account === account)
        .map((l) => ({ d, id: l.entry!, amount: l.paise })),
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
  branch: string;
  shortcuts: string[];
  sections: string[];
  watch: string[];
};
export const sections = [
  "Balances",
  "Quick actions",
  "Cash & bank",
  "Income & expenses",
  "To review",
  "Recent transactions",
  "Six-month trend",
];
export const personalDefaults: Preferences = {
  revision: 0,
  period: "Financial year",
  branch: "",
  shortcuts: [
    "Chart of Accounts",
    "General Ledger Entries",
    "General Journals",
    dayBook,
    "Cash & Bank Book",
    "Trial Balance",
    "Income & Expenditure",
    "Balance Sheet",
  ],
  sections,
  watch: [],
};
export const sharedDefaults: FinanceSettings = {
  revision: 0,
  bank: "",
  expense: "",
  income: "",
  statement: "Income & Expenditure",
  result: "Surplus / (deficit)",
  incomeLabel: "Income",
  expenseLabel: "Expenses",
  templates: [],
};
export const titleFor = (page: string, data: Workspace) =>
  page === "Income & Expenditure" ? data.finance?.statement || page : page;
export const settingsPage = "Accounting Settings";
export function startingAccounts(data: Workspace, format: Format) {
  const c = data.finance ?? sharedDefaults;
  const [left, right] = accountOptions(data.accounts, format);
  const debit =
    format === "Expense" ? c.expense : format === "Income" ? c.bank : "";
  const credit =
    format === "Expense" || format === "Transfer"
      ? c.bank
      : format === "Income"
        ? c.income
        : "";
  return {
    dr: left.some((a) => a.code === debit) ? debit : "",
    cr: right.some((a) => a.code === credit) ? credit : "",
  };
}
