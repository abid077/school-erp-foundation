import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { call, type Posted, type Workspace } from "./model";
import { Posting } from "./posting";
import { atDate } from "./history";
import { reconcile } from "./trade";
import { reversalIssue } from "./reversal";

vi.mock("./model", async (orig) => ({
  ...(await orig<typeof import("./model")>()),
  call: vi.fn(),
  today: () => "2026-12-18",
}));

const journal: Posted = {
  number: "GJ-2",
  kind: "Journal",
  posting_date: "2026-12-14",
  posted_at: "2026-12-14T10:00:00Z",
  memo: "Historic payment",
  amount: 100000,
  student: null,
  remaining: null,
  applies_to: null,
  reverses: null,
  reversed_by: "REV-1",
  lines: [
    { account: "210100", paise: 100000 },
    {
      account: "110200",
      bank_no: "B-110200",
      bank_group: "BG-110200",
      bank_amount: -100000,
      paise: -100000,
    },
  ],
};
const cost: Posted = {
  ...journal,
  number: "GJ-1",
  reversed_by: null,
  lines: [
    { account: "510300", paise: 100000 },
    { account: "210100", paise: -100000 },
  ],
};
const rev: Posted = {
  ...journal,
  number: "REV-1",
  kind: "Reversal",
  posting_date: "2026-12-18",
  reverses: journal.number,
  reversed_by: null,
  lines: [
    { account: "210100", paise: -100000 },
    {
      account: "110200",
      bank_no: "B-110200",
      bank_group: "BG-110200",
      bank_amount: 100000,
      paise: 100000,
    },
  ],
};
const original = { ...journal, reversed_by: null };
const data: Workspace = {
  role: "Owner",
  documents: [original, cost],
  accounts: [
    {
      code: "210100",
      category: "Liability",
      purpose: "Payable",
      name: "Payables",
      direct: false,
    },
    {
      code: "110200",
      category: "Asset",
      purpose: "Bank",
      name: "Bank",
      direct: false,
    },
    {
      code: "510300",
      category: "Expense",
      purpose: "General",
      name: "Electricity",
    },
  ],
  vendors: [],
  students: [],
  fees: [],
  groups: [],
  series: [],
  members: [],
  periods: [{ starts: "2026-04-01", ends: "2027-03-31", closed: false }],
  statements: [
    {
      id: "1",
      account: "B-110200",
      through_date: "2026-12-17",
      opening: 0,
      closing: -100000,
      book_balance: -100000,
      cleared: [1],
      outstanding: [],
      reopened_at: null,
    },
  ],
};

it("resolves only exact, linked journal offsets as of the reversal date", () => {
  const check = (r: Posted, date: string) =>
    reconcile(data.accounts, atDate([journal, cost, r], date))[0]!;
  const before = check(rev, "2026-12-17");
  expect(before.exceptions.map((d) => d.number)).toEqual(["GJ-2", "GJ-1"]);
  expect(before.gl).toBe(0);
  const after = check(rev, "2026-12-18");
  expect(after.exceptions.map((d) => d.number)).toEqual(["GJ-1"]);
  expect(after.cancelled.map((d) => d.number)).toEqual(["GJ-2", "REV-1"]);
  expect(after.gl - after.subledger).toBe(100000);
  expect(
    check(
      {
        ...rev,
        lines: rev.lines.map((l) =>
          l.bank_no ? { ...l, bank_no: "OTHER" } : l,
        ),
      },
      "2026-12-18",
    ).exceptions,
  ).toHaveLength(3);
  expect(
    check({ ...rev, reverses: null }, "2026-12-18").exceptions,
  ).toHaveLength(3);
});

it("identifies the specific reversal blocker before submitting", () => {
  expect(reversalIssue(data, original, "2026-12-17")).toContain("17/12/2026");
  expect(reversalIssue(data, original, "2026-12-18")).toBe("");
  expect(
    reversalIssue({ ...data, role: "Viewer" }, original, "2026-12-18"),
  ).toContain("owner");
  expect(reversalIssue(data, journal, "2026-12-18")).toContain("REV-1");
  const invoice = { ...cost, kind: "Purchase" as const, vendor: "V1" };
  const payment = {
    ...original,
    kind: "Payment" as const,
    applies_to: invoice.number,
  };
  expect(
    reversalIssue(
      { ...data, documents: [invoice, payment] },
      invoice,
      "2026-12-18",
    ),
  ).toContain(payment.number);
  expect(
    reversalIssue(
      {
        ...data,
        documents: [invoice, { ...payment, reversed_by: rev.number }, rev],
      },
      invoice,
      "2026-12-17",
    ),
  ).toContain("18/12/2026");
});

it("previews the G/L difference and posts the reviewed reference without allowing manual lines", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  Object.assign(HTMLDialogElement.prototype, { showModal() {}, close() {} });
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host),
    done = vi.fn();
  const impact = [
    { account: "210100", purpose: "Payable", before: 0, after: 100000 },
  ];
  vi.mocked(call)
    .mockResolvedValueOnce({
      amount: rev.amount,
      lines: rev.lines,
      control_impact: impact,
    })
    .mockResolvedValueOnce({ number: "REV-1" });
  try {
    await act(async () =>
      root.render(
        <Posting
          data={data}
          draft={{ kind: "Reversal", reference: original.number }}
          company="test"
          close={vi.fn()}
          done={done}
        />,
      ),
    );
    const form = host.querySelector("form")!;
    const date = form.querySelector<HTMLInputElement>('[name="date"]')!;
    const change = async (value: string) =>
      await act(async () => {
        Object.getOwnPropertyDescriptor(
          HTMLInputElement.prototype,
          "value",
        )!.set!.call(date, value);
        date.dispatchEvent(new Event("input", { bubbles: true }));
      });
    const primary = () =>
      form.querySelector<HTMLButtonElement>("button.primary")!;
    await change("2026-12-17");
    expect(primary().disabled).toBe(true);
    expect(form.textContent).toContain("reconciled through 17/12/2026");
    await change("2026-12-18");
    form.querySelector<HTMLInputElement>('[name="memo"]')!.value =
      "Correct historical payment";
    await act(async () => primary().click());
    expect(call).toHaveBeenCalledTimes(1);
    expect(form.textContent).toContain("₹0.00 to ₹1,000.00");
    expect(form.textContent).toContain("Document No. GJ-2");
    expect(form.textContent).toContain("Reversed = Yes");
    expect(primary().textContent).toBe("Post reversal");
    await act(async () => primary().click());
    const args = vi.mocked(call).mock.calls[1]!;
    expect(args[0]).toBe("post");
    expect(args[2]).toEqual({
      kind: "Reversal",
      reference: "GJ-2",
      date: "2026-12-18",
      memo: "Correct historical payment",
      request: expect.any(String),
      expectedImpact: impact,
    });
    expect(done).toHaveBeenCalledWith("REV-1");
  } finally {
    await act(async () => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});
