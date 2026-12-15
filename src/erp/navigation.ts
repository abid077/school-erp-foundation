import type { Workspace } from "./model";
import { dayBook, bankPage, quick, settingsPage } from "./accounting";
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
  quick,
  "New G/L Account",
  "New Purchase Invoice",
  "New Vendor",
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
        "Chart of Accounts",
        glPage,
        "General Journals",
        "Journal Batches",
        "G/L Registers",
        "Posted Documents",
      ),
      list("Cash & bank", dayBook, "Cash & Bank Book", bankPage),
      reports(
        "Trial Balance",
        "Income & Expenditure",
        "Balance Sheet",
        agingPage,
        reconciliation,
      ),
      list(
        "Setup",
        settingsPage,
        tradeGroups,
        "Accounting Periods",
        "Number Series",
        "User Setup",
      ),
      actions(quick, "New G/L Account"),
    ],
  },
  {
    name: "Receivable",
    sections: [
      list(
        "Receivables",
        arPage,
        "Open Invoices",
        "Cash Receipt Journals",
        "Posted Receipts",
        "Received Today",
      ),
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
  [bankPage]: "brs reconcile bank",
  [settingsPage]: "customise customize preferences templates",
  "New Purchase Invoice": "purchase bill",
  Vendors: "suppliers",
};
export function navigation(role: Workspace["role"]) {
  return departments.map((m) => ({
    ...m,
    sections: m.sections
      .map((s) => ({
        ...s,
        pages: s.pages.filter((page) => {
          if (["User Setup", "New G/L Account"].includes(page))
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
