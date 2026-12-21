import { Ledger } from "./ledger";
import { Banking } from "./banking";
import { tableCatalog } from "./inspection";
import { arPage } from "./trade";
import { atDate } from "./history";
import { reversedText } from "./model";
import { Worksheet, type Batch } from "./batches";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { it, expect, vi } from "vitest";
import { call, type Workspace, type Posted } from "./model";
import { availableAmounts, dateIssue, reviewedBody } from "./settlement";
import { traceRows, DocumentTrace } from "./trace";
import { AccountingReview, type ReviewResult } from "./review";
import { bankLedgerPage } from "./accounting";
import { apPage, glPage } from "./trade";
vi.mock("./model", async (orig) => ({
  ...(await orig<typeof import("./model")>()),
  call: vi.fn(),
}));
const bill: Posted = {
  number: "PI-1",
  kind: "Purchase",
  vendor: "V1",
  customer: null,
  amount: 10000,
  remaining: 8000,
  lines: [],
  posting_date: "2026-05-01",
  posted_at: "2026-05-01T10:00:00Z",
  memo: "Fees",
  applies_to: null,
  reversed_by: null,
  reverses: null,
};
const payment: Posted = {
  ...bill,
  kind: "Payment",
  number: "PAY-1",
  amount: 8000,
  posting_date: "2026-05-04",
  remaining: null,
  applies_to: bill.number,
  reversed_by: "RV-1",
  lines: [{ account: "110200", bank_no: "B1", entry: 9, paise: -8000 }],
};
const reversal: Posted = {
  ...payment,
  kind: "Reversal",
  number: "RV-1",
  posting_date: "2026-05-06",
  applies_to: null,
  reversed_by: null,
  reverses: payment.number,
  lines: [{ account: "110200", bank_no: "B1", entry: 10, paise: 8000 }],
};
const later: Posted = {
  ...payment,
  number: "PAY-2",
  posting_date: "2026-05-08",
  amount: 2000,
  reversed_by: null,
  lines: [{ account: "110200", bank_no: "B1", entry: 11, paise: -2000 }],
};
const docs = [later, payment, bill, reversal];
const data: Workspace = {
  role: "Owner",
  documents: docs,
  periods: [{ starts: "2026-05-01", ends: "2026-05-31", closed: false }],
  series: [],
  accounts: [],
  groups: [],
  vendors: [],

  customers: [],
  members: [],
  statements: [
    {
      account: "B1",
      id: "S",
      through_date: "2026-05-05",
      opening: 0,
      closing: -8000,
      book_balance: -8000,
      cleared: [9],
      outstanding: [],
      reopened_at: null,
    },
  ],
};
it("reserves future applications and restores capacity only on their reversal date", () => {
  const available = (day: string) =>
    availableAmounts(docs, day).get(bill.number);
  expect(available("2026-04-30")).toBeUndefined();
  expect(available("2026-05-01")).toBe(2000);
  expect(available("2026-05-05")).toBe(2000);
  expect(available("2026-05-06")).toBe(8000);
  expect(available("2026-05-09")).toBe(8000);
  expect(availableAmounts([{ ...bill, remaining: 0 }], "2026-05-10").size).toBe(
    0,
  );
  expect(
    availableAmounts([{ ...bill, reversed_by: "R" }], "2026-05-10").size,
  ).toBe(0);
});
it("reconstructs the same invoice and running balance from every point in an application chain", () => {
  for (const doc of docs) {
    const result = traceRows(docs, doc);
    expect(result.invoice).toBe(bill);
    expect(result.rows.map((r) => [r.d.number, r.open])).toEqual([
      ["PI-1", 10000],
      ["PAY-1", 2000],
      ["RV-1", 10000],
      ["PAY-2", 8000],
    ]);
  }
});
it("checks only the selected bank and excludes reopened statements", () => {
  expect(dateIssue(data, "2026-05-05", ["B1"])).toMatch(/reconciled/);
  expect(dateIssue(data, "2026-05-05", ["B2"])).toBe("");
  expect(
    dateIssue(
      {
        ...data,
        statements: data.statements!.map((s) => ({
          ...s,
          reopened_at: "2026-05-07",
        })),
      },
      "2026-05-05",
      ["B1"],
    ),
  ).toBe("");
  expect(dateIssue(data, "2026-04-30", [])).toMatch(/open accounting period/);
  expect(
    dateIssue(
      { ...data, periods: [{ ...data.periods[0]!, closed: true }] },
      "2026-05-30",
      [],
    ),
  ).toMatch(/open accounting period/);
});
it("binds explicit duplicate confirmation to the matching document and preview", () => {
  const preview = { ...bill, duplicate: "PAY-1", review_key: "check" };
  const request = { request: "unique" };
  expect(() => reviewedBody(request, preview, false)).toThrow(
    /separate transaction/,
  );
  expect(reviewedBody(request, preview, true)).toEqual({
    ...request,
    review_key: "check",
    confirm_duplicate: "PAY-1",
  });
  expect(reviewedBody(request, { ...preview, duplicate: null }, true)).toEqual({
    ...request,
    review_key: "check",
  });
});
async function mount(
  run: (
    host: HTMLElement,
    render: (node: React.ReactNode) => Promise<void>,
    click: (label: string) => Promise<void>,
  ) => Promise<void>,
) {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const render = async (node: React.ReactNode) => {
    await act(async () => {
      root.render(node);
    });
  };
  const click = async (label: string) => {
    await act(async () => {
      const btn = Array.from(host.querySelectorAll("button")).find(
        (b) => b.textContent?.trim() === label,
      );
      expect(btn, label).toBeDefined();
      btn!.click();
    });
  };
  const proto = HTMLDialogElement.prototype;
  const modal = proto.showModal,
    close = proto.close;
  proto.showModal = function () {
    this.open = true;
  };
  proto.close = function () {
    this.open = false;
  };
  try {
    await run(host, render, click);
  } finally {
    await act(async () => root.unmount());
    host.remove();
    proto.showModal = modal;
    proto.close = close;
    vi.unstubAllGlobals();
    vi.mocked(call).mockReset();
  }
}
it("links a cleared payment to its exact bank ledger entries and the vendor ledger", async () => {
  await mount(async (host, render, click) => {
    const open = vi.fn(),
      drill = vi.fn();
    await render(
      <DocumentTrace
        selected={payment}
        data={data}
        drill={drill}
        open={open}
      />,
    );
    expect(host.textContent).toContain("Cleared");
    await click("B1");
    expect(drill).toHaveBeenCalledWith(
      bankLedgerPage,
      expect.objectContaining({
        account: "B1",
        fields: { "Document No.": "=PAY-1" },
      }),
    );
    await click("Vendor ledger");
    expect(drill).toHaveBeenCalledWith(apPage, { source: "V1" });
    await click("PI-1");
    expect(open).toHaveBeenCalledWith(bill);
  });
});
const clean: ReviewResult = {
  date: "2026-05-31",
  documents: 4,
  lines: 8,
  debits: 28000,
  credits: 28000,
  receipts: 2,
  reversals: 1,
  statements: 1,
  controls: [
    {
      code: "210100",
      name: "Vendor payables",
      purpose: "Payable",
      gl: 8000,
      ledger: 8000,
      outstanding: 8000,
    },
  ],
  differences: 0,
  can_close: true,
  issues: [],
};
it("blocks closing when debits equal credits but party lines are missing and opens the exception", async () => {
  await mount(async (host, render, click) => {
    const open = vi.fn(),
      drill = vi.fn();
    vi.mocked(call).mockResolvedValueOnce({
      ...clean,
      can_close: false,
      issues: [
        {
          area: "Control entry",
          document: "PI-1",
          account: "210100",
          reason: "Missing vendor line",
        },
      ],
    });
    await render(
      <AccountingReview
        initial={clean.date}
        data={data}
        company="C"
        open={open}
        drill={drill}
        done={vi.fn()}
        go={vi.fn()}
      />,
    );
    expect(host.textContent).toContain("Missing vendor line");
    await click("Close period");
    expect(call).toHaveBeenCalledTimes(1);
    await click("210100");
    expect(drill).toHaveBeenCalledWith(glPage, {
      account: "210100",
      through: clean.date,
    });
    await click("PI-1");
    expect(open).toHaveBeenCalledWith(bill);
  });
});
it("restricts closing to owners, requires confirmation and passes the reviewed balances", async () => {
  await mount(async (host, render, click) => {
    const done = vi.fn(),
      props = {
        company: "C",
        initial: clean.date,
        open: vi.fn(),
        drill: vi.fn(),
        done,
        go: vi.fn(),
      };
    vi.mocked(call)
      .mockResolvedValueOnce(clean)
      .mockResolvedValueOnce(clean)
      .mockResolvedValueOnce({});
    await render(
      <AccountingReview {...props} data={{ ...data, role: "Viewer" }} />,
    );
    expect(host.textContent).not.toContain("Close period");
    await render(<AccountingReview {...props} data={data} />);
    await click("Close period");
    expect(call).toHaveBeenCalledTimes(2);
    await click("Confirm close");
    expect(call).toHaveBeenLastCalledWith("lock", "C", {
      starts: data.periods[0]!.starts,
      closed: true,
      review: clean,
    });
    expect(done).toHaveBeenCalledOnce();
  });
});

it("requires the operator to review batch matches again after reopening preview", async () => {
  await mount(async (host, render, click) => {
    const saved: Batch = {
      id: "B",
      batch_no: 1,
      revision: 2,
      title: "Bills",
      state: "Open",
      changed_at: "2026-05-11",
      submitted_by: null,
      prepared_by: "P",
      posted_by: null,
      payload: {
        title: "Bills",
        kind: "Journal",
        style: "Split",
        date: "2026-05-11",
        memo: "Bills",
        party: "",
        bank: "",
        total: 0,
        due: "",
        rows: [
          { side: "Debit", account: "510300", amount: 1000 },
          { side: "Credit", account: "110100", amount: 1000 },
        ],
      },
    };
    const preview = {
      items: [
        {
          duplicate: "GJ-001",
          customer: null,
          amount: 1000,
          lines: [
            { account: "510300", paise: 1000 },
            { account: "110100", paise: -1000 },
          ],
        },
      ],
      amount: 1000,
    };
    vi.mocked(call).mockResolvedValue(preview);
    await render(
      <Worksheet
        initial={saved}
        company="C"
        page="General Journals"
        initialStatus=""
        data={{
          ...data,
          accounts: [
            {
              code: "510300",
              name: "Electricity",
              purpose: "General",
              category: "Expense",
            },
            {
              code: "110100",
              name: "Cash",
              purpose: "Cash",
              category: "Asset",
            },
          ],
        }}
        view={vi.fn()}
        go={vi.fn()}
        done={vi.fn()}
        start={vi.fn()}
      />,
    );
    const confirm = async () =>
      act(async () => {
        host.querySelector<HTMLInputElement>(".duplicateNotice input")!.click();
      });
    await click("Preview Posting");
    expect(host.textContent).toContain("Row 1 matches GJ-001");
    await confirm();
    await click("Close");
    await click("Preview Posting");
    await click("Post Batch");
    expect(call).toHaveBeenCalledTimes(2);
    await confirm();
    await click("Post Batch");
    expect(call).toHaveBeenLastCalledWith("batch_post", "C", {
      id: "B",
      revision: 2,
      preview: preview.items,
      confirm_duplicates: true,
    });
  });
});

function pairedBooks(customer = false): Workspace {
  const control = customer ? "110300" : "210100";
  const sign = customer ? -1 : 1;
  return {
    ...data,
    banks: [
      {
        number: "B1",
        account: "110200",
        name: "Bank",
        posting_group: "BANK",
        blocked: false,
        revision: 1,
      },
    ],
    accounts: [
      { code: "110200", name: "Bank", purpose: "Bank", category: "Asset" },
      {
        code: control,
        name: "Trade",
        purpose: customer ? "Receivable" : "Payable",
        category: customer ? "Asset" : "Liability",
      },
    ],
    documents: [payment, reversal, later].map((d, i) => {
      const movement = sign * (d.reverses ? -d.amount : d.amount);
      return {
        ...d,
        customer_no: customer ? "C" : null,
        customer: customer ? "C" : null,
        vendor: customer ? null : "V1",
        kind: customer && d.kind === "Payment" ? "Receipt" : d.kind,
        control,
        movement,
        document_no: d.reverses ?? d.number,
        reversed: !!(d.reverses || d.reversed_by),
        lines: [
          {
            entry: 9 + i,
            account: "110200",
            bank_no: "B1",
            bank_group: "BANK",
            bank_amount: -movement,
            paise: -movement,
          },
          { entry: 21 + i, account: control, paise: movement },
        ],
      };
    }),
  };
}
it.each([glPage, apPage, arPage])(
  "shows both sides under one Document No. and keeps exact posting links in %s",
  async (page) => {
    await mount(async (host, render) => {
      const books = pairedBooks(page === arPage),
        open = vi.fn();
      const props = {
        company: "C",
        page,
        scope: "check-" + page,
        data: books,
        open,
        party: vi.fn(),
        account: vi.fn(),
        actions: null,
        done: vi.fn(),
        settle: vi.fn(),
        related: vi.fn(),
      };
      const table = () =>
        host.querySelector<HTMLTableElement>(
          'table[aria-label="' + page + '"]',
        )!;
      const rows = () => Array.from(table().tBodies[0]!.rows);
      const column = (title: string) =>
        Array.from(table().tHead!.rows[0]!.cells).findIndex(
          (c) => c.textContent === title,
        );
      const cells = (title: string) =>
        rows().map((r) => r.cells[column(title)]!.textContent);
      await render(
        <Ledger
          {...props}
          initial={{ fields: { "Document No.": "=PAY-1" } }}
        />,
      );
      const count = page === glPage ? 4 : 2;
      expect(cells("Document No.")).toEqual(Array(count).fill("PAY-1"));
      expect(cells("Reversed")).toEqual(Array(count).fill("Yes"));
      expect(cells("Entry No.").filter(Boolean)).toHaveLength(count);
      expect(new Set(cells("Entry No.")).size).toBe(count);
      expect(cells("Debit Amount (₹)").sort()).toEqual(
        cells("Credit Amount (₹)").sort(),
      );
      const opposite = rows().find(
        (r) => r.cells[column("Document Type")]!.textContent === "Reversal",
      )!;
      await act(async () =>
        opposite.cells[column("Document No.")]!.querySelector(
          "button",
        )!.click(),
      );
      expect(open).toHaveBeenCalledWith(books.documents[1]);
      await render(
        <Ledger
          key="other"
          {...props}
          initial={{ fields: { Reversed: "=No" } }}
        />,
      );
      expect(cells("Document No.")).toEqual(Array(count / 2).fill("PAY-2"));
      expect(cells("Reversed")).toEqual(Array(count / 2).fill("No"));
    });
  },
);
it("opens the right bank movement after sorting two entries with the same document number", async () => {
  await mount(async (host, render, click) => {
    const books = pairedBooks(),
      open = vi.fn();
    await render(
      <Banking
        page={bankLedgerPage}
        data={books}
        company="C"
        done={vi.fn()}
        open={open}
        drill={vi.fn()}
        initial={{
          through: "2026-05-31",
          fields: { "Document No.": "=PAY-1" },
        }}
      />,
    );
    await click("Posting date");
    const rows = Array.from(
      host.querySelectorAll<HTMLTableRowElement>("tbody tr"),
    );
    expect(
      rows.map((r) => [r.cells[0]?.textContent, r.cells[1]?.textContent]),
    ).toEqual([
      ["PAY-1", "Yes"],
      ["PAY-1", "Yes"],
    ]);
    for (const [i, r] of rows.entries()) {
      await act(async () => r.querySelector("button")!.click());
      expect(open).toHaveBeenLastCalledWith(books.documents[i]);
    }
  });
});
it("keeps audit identifiers distinct in inspection and balances effective at the selected date", () => {
  const books = pairedBooks();
  const catalog = tableCatalog(books);
  for (const name of [
    "entries",
    "party_entries",
    "bank_entries",
    "documents",
  ]) {
    const table = catalog.find((t) => t.name === name)!;
    const pair = table.rows.filter(
      (r) => (r["document_no"] ?? r["document"]) === "PAY-1",
    );
    expect(pair).toHaveLength(name === "entries" ? 4 : 2);
    expect(pair.every((r) => r["reversed"] === "Yes")).toBe(true);
    expect(new Set(pair.map((r) => r["posting_id"]))).toEqual(
      new Set(["RV-1", "PAY-1"]),
    );
  }
  const earlier = atDate(books.documents, "2026-05-04");
  expect(earlier).toHaveLength(1);
  expect(earlier[0]?.reversed_by).toBeNull();
  expect(reversedText(earlier[0]!)).toBe("Yes");
  expect(earlier[0]?.movement).toBe(8000);
});

it("directs the owner to the oldest open period before closing a later one", async () => {
  await mount(async (host, render, click) => {
    const workspace = { ...data, periods: [...data.periods,
      { starts: "2026-04-01", ends: "2026-04-30", closed: false }] };
    vi.mocked(call).mockResolvedValueOnce(clean)
      .mockResolvedValueOnce({ ...clean, date: "2026-04-30", documents: 0 });
    await render(<AccountingReview company="C" initial={clean.date} open={vi.fn()} go={vi.fn()}
      drill={vi.fn()} done={vi.fn()} data={workspace} />);
    await click("Close period");
    expect(host.querySelector("dialog")).toBeNull();
    await click("Review period ending 30/04/2026");
    expect(call).toHaveBeenLastCalledWith("book_review", "C", { through: "2026-04-30" });
    expect(call).toHaveBeenCalledTimes(2);
  });
});
