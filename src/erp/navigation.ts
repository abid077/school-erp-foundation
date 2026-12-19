import { desk } from "./desk";
import { tablesPage, packagePage } from "./inspection";
import type { Workspace } from "./model";
import {
  reviewPage,
  bankAccountsPage,
  bankLedgerPage,
  bankCheckPage,
  rulesPage,
  auditPage,
  dayBook,
  bankPage,
  quick,
  settingsPage,
} from "./accounting";
import {
  glPage,
  apPage,
  arPage,
  tradeGroups,
  agingPage,
  reconciliation,
} from "./trade";

export const home = "Role Center";
export const commands = [
  "Find a ledger",
  "Payment voucher",
  "Receipt voucher",
  "Contra voucher",
  "Journal voucher",
  "Record expense",
  "Record income",
  quick,
  "New G/L Account",
  "New Purchase Invoice",
  "New Vendor",
  "New Customer",
  "New Customer Invoice",
  "New Student",
  "New Fee Invoice",
];
type ItemType = "Lists" | "Reports" | "Actions";
type Section = { label: string; type: ItemType; pages: string[] };
const list = (label: string, ...pages: string[]): Section => ({
  label,
  type: "Lists",
  pages,
});
const actions = (...pages: string[]): Section => ({
  label: "Actions",
  type: "Actions",
  pages,
});
const reports = (...pages: string[]): Section => ({
  label: "Reports",
  type: "Reports",
  pages,
});

const departments = [
  {
    name: "Purchase",
    sections: [
      actions("New Purchase Invoice", "New Vendor"),
      list(
        "Purchasing",
        "Vendors",
        "Open Purchase Invoices",
        "Posted Purchase Invoices",
      ),
    ],
  },
  {
    name: "Accounting",
    sections: [
      list(
        "General ledger",
        desk,
        "Find a ledger",
        "Chart of Accounts",
        glPage,
        "General Journals",
        "Journal Batches",
        "G/L Registers",
        dayBook,
        "Posted Documents",
      ),
      list(
        "Cash & bank",
        bankAccountsPage,
        bankLedgerPage,
        "Cash & Bank Book",
        bankPage,
      ),
      reports(
        reviewPage,
        "Trial Balance",
        "Income & Expenditure",
        "Balance Sheet",
        agingPage,
        reconciliation,
        bankCheckPage,
      ),
      list(
        "Setup",
        settingsPage,
        rulesPage,
        auditPage,
        tradeGroups,
        "Accounting Periods",
        "Number Series",
        "User Setup",
      ),
      list("Administration", tablesPage, packagePage),
      actions(
        quick,
        "Payment voucher",
        "Receipt voucher",
        "Contra voucher",
        "Journal voucher",
        "Record expense",
        "Record income",
        "New G/L Account",
      ),
    ],
  },
  {
    name: "Receivable",
    sections: [
      list(
        "Receivables",
        "Customers",
        "Posted Customer Invoices",
        arPage,
        "Open Invoices",
        "Cash Receipt Journals",
        "Posted Receipts",
        "Received Today",
      ),
      actions("New Customer", "New Customer Invoice"),
    ],
  },
  {
    name: "Payable",
    sections: [
      list(
        "Payables",
        apPage,
        "Open Purchase Invoices",
        "Payment Journals",
        "Posted Payments",
        "Payments Today",
      ),
    ],
  },
  {
    name: "School",
    sections: [
      actions("New Student", "New Fee Invoice"),
      list(
        "Students & fees",
        "Students",
        "Fee Generation Worksheet",
        "Posted Fee Invoices",
        "Fee Posting Setup",
      ),
    ],
  },
];
const aliases: Record<string, string> = {
  [desk]: "gateway vouchers accounting home alt a",
  "Find a ledger": "lookup account party balance alt l",
  "Payment voucher": "f5 pay vendor bill",
  "Receipt voucher": "f6 receive money collect",
  "Journal voucher": "f7 debit credit",
  "Contra voucher": "f4 bank transfer cash deposit withdrawal",
  "New Customer Invoice": "sales voucher f8",
  [reviewPage]: "period closing ledger checks reconciliation integrity",
  [glPage]: "gl gle g/l ledger entries",
  "Chart of Accounts": "coa accounts",
  [arPage]: "ar customer ledger receivable cle",
  [apPage]: "ap payable vle supplier ledger",
  "General Journals": "gj journal voucher",
  "Trial Balance": "tb",
  "Balance Sheet": "bs",
  "Cash Receipt Journals": "apply receipt receive payment",
  "Payment Journals": "pay bills vendor payment",
  "Income & Expenditure": "p&l profit and loss pnl",
  [tablesPage]: "tables view page inspection ctrl alt f1",
  [packagePage]: "config packages import export csv setup",
  [bankLedgerPage]: "ble bank movements register",
  [bankCheckPage]: "bank control reconciliation tie out",
  [rulesPage]: "approval security posting dates terms",
  [bankPage]: "brs reconcile bank",
  [settingsPage]: "customise customize preferences templates",
  "New Purchase Invoice": "purchase bill voucher f9",
  Vendors: "suppliers",
};
export function navigation(role: Workspace["role"]) {
  return departments.map((m) => ({
    ...m,
    sections: m.sections
      .map((s) => ({
        ...s,
        pages: s.pages.filter((page) => {
          if (
            [
              "User Setup",
              "New G/L Account",
              rulesPage,
              auditPage,
              packagePage,
            ].includes(page)
          )
            return role === "Owner";
          if (s.type === "Actions") return role !== "Viewer";
          return true;
        }),
      }))
      .filter((s) => s.pages.length),
  }));
}
const normalize = (s: string) =>
  s
    .toLowerCase()
    .replace(/\bp\s*&\s*l\b/g, "pnl")
    .replace(/g\s*\/\s*l\b/g, "gl")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
export function findCommands(
  role: Workspace["role"],
  query: string,
  statement: string,
) {
  const seen = new Set<string>();
  const q = normalize(query);
  const words = q.split(" ").filter(Boolean);
  if (query.trim() && !q) return [];
  const results = navigation(role).flatMap((m) =>
    m.sections.flatMap((s) =>
      s.pages.flatMap((page) => {
        if (seen.has(page)) return [];
        seen.add(page);
        const label = page === "Income & Expenditure" ? statement : page;
        const text = normalize(
          [label, page, aliases[page] ?? "", m.name].join(" "),
        );
        if (
          !words.every((w) =>
            text.split(" ").some((token) => token.startsWith(w)),
          )
        )
          return [];
        const rank = !q
          ? 0
          : normalize(label) === q
            ? 3
            : normalize(aliases[page] ?? "")
                  .split(" ")
                  .includes(q)
              ? 2
              : normalize(label).startsWith(q)
                ? 1
                : 0;
        return [{ page, label, module: m.name, type: s.type, rank }];
      }),
    ),
  );
  return results.sort((a, b) => b.rank - a.rank);
}
