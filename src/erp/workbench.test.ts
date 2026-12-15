import { it, expect } from "vitest";
import { parseJournal } from "./batches";
import { atDate, balancesByEntry, applications } from "./history";
import { canDirect, rangeFilter } from "./chart";
import { calculate } from "./reports";
import type { Workspace, Posted } from "./model";

const accounts = [
  { code: "110100", name: "Bank", category: "Asset", purpose: "Bank" },
  {
    code: "110300",
    name: "Trade receivables",
    category: "Asset",
    purpose: "Receivable",
  },
  {
    code: "510100",
    name: "Electricity",
    category: "Expense",
    purpose: "General",
  },
  {
    code: "510200",
    name: "Blocked",
    category: "Expense",
    purpose: "General",
    blocked: true,
  },
  {
    code: "510300",
    name: "Automatic only",
    category: "Expense",
    purpose: "General",
    direct: false,
  },
];
const data: Workspace = {
  accounts, role: "Owner", branches: [], documents: [], series: [], groups: [],
  fees: [], students: [], vendors: [], members: [], periods: []
};
const base = {
  branch: "MAIN", memo: "Tuition", posted_at: "2026-04-01T00:00:00Z",
  applies_to: null, reversed_by: null, reverses: null, remaining: null,
  control: "110300"
};
const docs: Posted[] = [
  {
    ...base,
    number: "INV-1",
    kind: "Invoice",
    posting_date: "2026-04-01",
    amount: 10000,
    student: "S1",
    remaining: 10000,
    branch: "MAIN",
    movement: 10000,
    lines: [{ account: "110300", paise: 10000 }],
  },
  {
    ...base,
    number: "REC-1",
    kind: "Receipt",
    posting_date: "2026-05-01",
    amount: 7000,
    student: "S1",
    movement: -7000,
    applies_to: "INV-1",
    reversed_by: "REV-1",
    lines: [{ account: "110300", paise: -7000 }],
  },
  {
    ...base,
    number: "REV-1",
    kind: "Reversal",
    posting_date: "2026-06-01",
    amount: 7000,
    student: "S1",
    movement: 7000,
    reverses: "REC-1",
    lines: [{ account: "110300", paise: 7000 }],
  },
];
it("reconstructs old outstanding amounts without applying later reversals", () => {
  expect(atDate(docs, "2026-04-30")[0]?.remaining).toBe(10000);
  const may = atDate(docs, "2026-05-31");
  expect(may[0]?.remaining).toBe(3000);
  expect(may[1]?.reversed_by).toBe(null);
  expect(atDate(docs, "2026-06-01")[0]?.remaining).toBe(10000);
  expect(applications(docs, docs[2]!).map((d) => d.number)).toEqual([
    "INV-1",
    "REC-1",
    "REV-1",
  ]);
});
it("keeps running balances chronological even if the list is sorted backwards", () => {
  for (const gl of [true, false]) {
    const map = balancesByEntry([...docs].reverse(), gl);
    expect(map.get("REC-1-0")).toBe(3000);
    expect(map.get("REV-1-0")).toBe(10000);
  }
});
it("drills into the exact opening, debit and closing ranges", () => {
  const list = calculate(accounts, docs, "2026-05-01", "2026-05-31").all;
  const drill = (i: number) =>
    rangeFilter([list[1]!], "2026-05-01", "2026-05-31", i);
  expect(drill(0)).toMatchObject({
    account: "110300",
    from: "",
    through: "2026-04-30",
  });
  expect(drill(1).fields).toEqual({ "Debit Amount (₹)": ">0" });
  expect(drill(4)).toMatchObject({ from: "", through: "2026-05-31" });
  expect(rangeFilter(list.slice(0, 2), "", "", 3).fields).toEqual({
    "G/L Account No.": "=110100|=110300",
  });
});
it("parses Excel debit and credit columns without losing paise", () => {
  expect(parseJournal("510100\t1,010.34\t\n110100\t0\t1010.34", data)).toEqual([
    { account: "510100", side: "Debit", amount: 101034 },
    { account: "110100", side: "Credit", amount: 101034 },
  ]);
});
it("rejects invalid two-sided entries, blocked accounts and control accounts", () => {
  expect(accounts.filter(canDirect).map((a) => a.code)).toEqual([
    "110100",
    "510100",
  ]);
  for (const s of [
    "110100\t2\t5",
    "110300\t0\t10",
    "510200\t10",
    "510300\t10",
    "510100\t3.001",
  ])
    expect(() => parseJournal(s, data)).toThrow();
});
