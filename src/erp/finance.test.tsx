import { journalIssue } from "./journal";
import { balanceHistory } from "./finance";
import { describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot } from "react-dom/client";
import {
  bankRows,
  bookRows,
  period,
  signedAmount,
  sharedDefaults,
  personalDefaults,
} from "./accounting";
import { Settings } from "./settings";
import { call, type Workspace, type Posted } from "./model";

vi.mock("./model", async (original) => ({
  ...(await original<typeof import("./model")>()),
  call: vi.fn(),
}));

const demo: Workspace = {
  role: "Owner",
  documents: [],
  students: [],
  series: [],
  members: [],
  fees: [],
  vendors: [],
  groups: [],
  periods: [{ starts: "2026-07-01", ends: "2027-06-30", closed: false }],
  accounts: [
    {
      code: "AR",
      name: "Receivables",
      category: "Asset",
      purpose: "Receivable",
    },
    { code: "AP", name: "Payables", category: "Liability", purpose: "Payable" },
    { code: "C", name: "Cash", category: "Asset", purpose: "Cash" },
    { code: "B", name: "Bank", category: "Asset", purpose: "Bank" },
    { code: "I", name: "Interest", category: "Income", purpose: "General" },
    { code: "X", name: "Charges", category: "Expense", purpose: "General" },
    {
      code: "Y",
      name: "Blocked",
      category: "Expense",
      purpose: "General",
      blocked: true,
    },
  ],
  finance: { ...sharedDefaults, bank: "B", expense: "X", income: "I" },
};
function doc(
  number: string,
  day: string,
  dr: string,
  cr: string,
  amount: number,
  entry: number,
): Posted {
  return {
    number,
    kind: "Journal",
    memo: "Test",
    student: null,
    amount,
    applies_to: null,
    reverses: null,
    reversed_by: null,
    remaining: null,
    posting_date: day,
    posted_at: day,
    lines: [
      { entry, account: dr, paise: amount },
      { entry: entry + 1, account: cr, paise: -amount },
    ],
  };
}
const docs = [
  doc("1", "2026-06-01", "B", "I", 10000, 1),
  doc("2", "2026-07-01", "C", "B", 2500, 3),
  doc("3", "2026-07-02", "X", "B", 400, 5),
  doc("4", "2026-09-01", "B", "I", 200, 7),
];
describe("Finance", () => {
  it("uses company fiscal dates and handles month and year boundaries", () => {
    expect(period("Financial year", demo, "2026-12-10")).toEqual({
      from: "2026-07-01",
      through: "2026-12-10",
    });
    expect(period("Last month", demo, "2027-01-12")).toEqual({
      from: "2026-12-01",
      through: "2026-12-31",
    });
    expect(period("Last month", demo, "2024-03-01").through).toEqual(
      "2024-02-29",
    );
  });
  it("keeps controls, identical accounts and blocked accounts out of general journals", () => {
    const issue = (account: string) =>
      journalIssue(
        {
          kind: "Journal",
          style: "Vouchers",
          date: "2026-07-12",
          memo: "Electricity",
          title: "Bills",
          bank: "",
          fee: "",
          party: "",
          total: 0,
          due: "",
          rows: [
            {
              type: "G/L Account",
              account,
              balType: "G/L Account",
              bal: "C",
              side: "Debit",
              amount: 1234,
            },
          ],
        },
        demo,
      );
    for (const code of ["AP", "AR", "Y", "C", "B"])
      expect(issue(code)).toBeTruthy();
    expect(issue("X")).toBe("");
  });
  it("does not inflate combined cash movements with an internal transfer", () => {
    const range = { from: "2026-07-01", through: "2026-07-31" };
    expect(bookRows([...docs].reverse(), demo.accounts, range)).toMatchObject({
      opening: 10000,
      incoming: 0,
      outgoing: 400,
      closing: 9600,
    });
    expect(
      bookRows(docs, demo.accounts, { ...range, account: "B" }),
    ).toMatchObject({ opening: 10000, outgoing: 2900, closing: 7100 });
  });
  it("restores cleared entries when reopened and excludes later bank movements", () => {
    const statement = {
      id: "1",
      account: "B",
      through_date: "2026-06-30",
      opening: 0,
      closing: 10000,
      book_balance: 10000,
      cleared: [1],
      outstanding: [],
      reopened_at: null,
    };
    const data = { ...demo, documents: docs, statements: [statement] };
    const bank = bankRows(data, "B", "2026-07-31");
    expect(bank.book).toBe(7100);
    expect(bank.unmatched.map((x) => x.id)).toEqual([4, 6]);
    expect(
      bankRows(
        { ...data, statements: [{ ...statement, reopened_at: "2026-08-01" }] },
        "B",
        "2026-07-31",
      ).unmatched.length,
    ).toBe(3);
    expect(["-12.35", "0", "25.40", "12.132", ""].map(signedAmount)).toEqual([
      -1235,
      0,
      2540,
      null,
      null,
    ]);
  });
  it("saves a changed shortcut list for the active company and hides shared settings for viewers", async () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const host = document.createElement("div"),
      root = createRoot(host),
      done = vi.fn();
    vi.mocked(call).mockResolvedValueOnce({ revision: 1 });
    try {
      await act(async () =>
        root.render(
          <Settings
            data={{ ...demo, role: "Viewer" }}
            company="test"
            pages={personalDefaults.shortcuts}
            done={done}
          />,
        ),
      );
      expect(host.textContent).not.toContain("Company defaults");
      await act(async () =>
        host
          .querySelector<HTMLButtonElement>('[title="Remove Trial Balance"]')!
          .click(),
      );
      const save = [...host.querySelectorAll("button")].find(
        (b) => b.textContent === "Save my workspace",
      )!;
      await act(async () => save.click());
      expect(call).toHaveBeenCalledWith("personalize", "test", {
        revision: 0,
        config: expect.objectContaining({
          shortcuts: personalDefaults.shortcuts.filter(
            (x) => x !== "Trial Balance",
          ),
        }),
      });
      expect(done).toHaveBeenCalledOnce();
    } finally {
      await act(async () => root.unmount());
      vi.unstubAllGlobals();
    }
  });
});

it("uses opening cash and only the selected period's profit in the dashboard trends", () => {
  const dates = { from: "2026-07-01", through: "2026-07-31" };
  const history = balanceHistory({ ...demo, documents: docs }, dates);
  expect(history[0]).toEqual([10000, 0, 0, 0]);
  expect(history.at(-1)).toEqual([9600, 0, 0, -400]);
  expect(balanceHistory(demo, { ...dates, from: dates.through })).toEqual([]);
});
