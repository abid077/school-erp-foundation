import { Worksheet } from "./batches";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { RoleCenter } from "./workspace";
import { call, type Workspace, type Posted } from "./model";

vi.mock("./model", async (original) => ({
  ...(await original<typeof import("./model")>()),
  call: vi.fn(),
}));

const bill: Posted = {
  number: "PI-1",
  kind: "Purchase",
  memo: "Electricity",
  posting_date: "2026-01-01",
  posted_at: "2026-01-01T12:00:00Z",
  due_date: "2026-01-07",
  applies_to: null,
  reverses: null,
  reversed_by: null,
  vendor: "VEN-1",
  customer: null,
  posting_group: "TRADE-AP",
  control: "210100",
  movement: -10000,
  amount: 10000,
  remaining: 10000,
  lines: [
    { account: "510300", paise: 10000 },
    { account: "210100", paise: -10000 },
  ],
};
const books: Workspace = {
  role: "Owner",
  documents: [bill],

  customers: [],
  periods: [],
  series: [],
  members: [],
  accounts: [
    {
      code: "110300",
      name: "Receivables",
      category: "Asset",
      purpose: "Receivable",
    },
    {
      code: "210100",
      name: "Vendor payables",
      category: "Liability",
      purpose: "Payable",
    },
    {
      code: "510300",
      name: "Utilities",
      category: "Expense",
      purpose: "General",
    },
  ],
  groups: [
    {
      code: "TRADE-AP",
      account: "210100",
      name: "Trade payables",
      party: "Vendor",
    },
  ],
  vendors: [
    {
      number: "VEN-1",
      name: "Power Supply",
      terms: 6,
      posting_group: "TRADE-AP",
    },
  ],
};
it("drills from overdue vendor bills to the vendor card, purchase and payment journal", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-01-21T12:00:00Z"));
  Object.assign(HTMLDialogElement.prototype, { showModal() {}, close() {} });
  vi.mocked(call).mockResolvedValue(books);
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  async function click(selector: string, name: string) {
    const button = Array.from(
      host.querySelectorAll<HTMLButtonElement>(selector),
    ).find((el) => el.textContent?.includes(name));
    expect(button, name).toBeTruthy();
    await act(async () => button!.click());
  }
  try {
    await act(async () =>
      root.render(
        <RoleCenter
          company={{ id: "school", name: "School" }}
          userName="Finance"
          userId="1"
        />,
      ),
    );
    await click(".activityTile", "Overdue Bills");
    expect(host.querySelector(".ledgerScroll")?.textContent).toContain(
      "Power Supply",
    );
    await click("tbody button", "VEN-1");
    expect(host.querySelector("dialog")?.textContent).toContain(
      "Trade payables",
    );
    async function inspect() {
      await act(async () => {
        window.dispatchEvent(
          new KeyboardEvent("keydown", {
            key: "F1",
            ctrlKey: true,
            altKey: true,
            cancelable: true,
          }),
        );
      });
    }
    await inspect();
    const inspector = host.querySelector(
      'dialog[aria-label="Page Inspection"]',
    )!;
    expect(inspector.textContent).toContain("school.vendors");
    expect(inspector.textContent).toContain("Power Supply");
    await click(".inspectContent button", "View table");
    expect(inspector.querySelector("tbody")?.textContent).toContain("VEN-1");
    await inspect();
    expect(host.querySelector(".inspectContent")).toBeNull();
    await click("dialog tbody button", "PI-1");
    await click("dialog footer button", "Pay Vendor");
    expect(
      host.querySelector<HTMLInputElement>('input[name="amount"]')?.value,
    ).toBe("100.00");
  } finally {
    await act(async () => root.unmount());
    host.remove();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  }
});
it("allocates a payment to oldest open bills and posts exactly the previewed lines", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  Object.assign(HTMLDialogElement.prototype, { showModal() {}, close() {} });
  const data = {
    ...books,
    accounts: [
      ...books.accounts,
      { code: "110200", category: "Asset", purpose: "Bank", name: "Bank" },
    ],
    documents: [{ ...bill, number: "PI-2", due_date: "2026-01-12" }, bill],
  };
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const go = vi.fn(),
    done = vi.fn();
  const result = {
    items: [
      { source: "PI-1", lines: bill.lines },
      { source: "PI-2", lines: bill.lines },
    ],
    amount: 15000,
  };
  vi.mocked(call)
    .mockReset()
    .mockResolvedValueOnce({
      id: "saved",
      revision: 1,
      batch_no: 1,
      state: "Open",
      title: "Vendor run",
    })
    .mockResolvedValueOnce(result)
    .mockResolvedValueOnce(result);
  async function press(label: string) {
    const button = Array.from(host.querySelectorAll("button")).find((el) =>
      el.textContent?.includes(label),
    );
    expect(button, label).toBeTruthy();
    await act(async () => button!.click());
  }
  async function enter(selector: string, value: string) {
    const el = host.querySelector<HTMLInputElement | HTMLSelectElement>(
      selector,
    )!;
    const proto =
      el.tagName === "INPUT"
        ? HTMLInputElement.prototype
        : HTMLSelectElement.prototype;
    await act(async () => {
      Object.getOwnPropertyDescriptor(proto, "value")!.set!.call(el, value);
      el.dispatchEvent(
        new Event(el.tagName === "INPUT" ? "input" : "change", {
          bubbles: true,
        }),
      );
    });
  }
  try {
    await act(async () =>
      root.render(
        <Worksheet
          data={data}
          initialStatus=""
          company="school"
          page="Payment Journals"
          done={done}
          go={go}
          view={vi.fn()}
          start={vi.fn()}
        />,
      ),
    );
    await enter('input[placeholder="Enter a batch name"]', "Vendor run");
    await enter(
      'input[aria-label="Batch description"]',
      "Payment for utilities",
    );
    await enter('select[aria-label="Vendor"]', "VEN-1");
    await enter('input[aria-label="Total amount"]', "150");
    await press("Apply Oldest First");
    await press("Preview Posting");
    expect(vi.mocked(call).mock.calls[0]?.[2]).toMatchObject({
      payload: {
        kind: "Payment",
        party: "VEN-1",
        bank: "110200",
        total: 15000,
        rows: [
          { reference: "PI-1", amount: 10000 },
          { reference: "PI-2", amount: 5000 },
        ],
      },
    });
    expect(host.querySelector("dialog")?.textContent).toContain("PI-2");
    await press("Post Batch");
    expect(vi.mocked(call).mock.calls[2]).toMatchObject([
      "batch_post",
      "school",
      { revision: 1, preview: result.items },
    ]);
    expect(go).toHaveBeenCalledWith("G/L Registers");
  } finally {
    await act(async () => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});

it("keeps the global menu separate from ledger records and opens the GL by alias", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  Object.assign(HTMLDialogElement.prototype, { showModal() {}, close() {} });
  vi.mocked(call).mockReset().mockResolvedValue(books);
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  try {
    await act(async () =>
      root.render(
        <RoleCenter
          company={{ id: "school", name: "ABC School" }}
          userName="Tester"
          userId="1"
        />,
      ),
    );
    expect(
      [...host.querySelectorAll("nav summary")].map((x) => x.textContent),
    ).toEqual(["Operations", "Purchase", "Accounting", "Receivable", "Payable", "School"]);
    expect(host.textContent).not.toMatch(/Branch|Campus/i);
    await act(async () =>
      host.querySelector<HTMLButtonElement>("button.tell")!.click(),
    );
    const input = host.querySelector<HTMLInputElement>(
      'input[aria-label="Tell Me"]',
    )!;
    async function search(value: string) {
      await act(async () => {
        Object.getOwnPropertyDescriptor(
          HTMLInputElement.prototype,
          "value",
        )!.set!.call(input, value);
        input.dispatchEvent(new Event("input", { bubbles: true }));
      });
    }
    for (const term of ["PI-1", "Utilities", "Power Supply", "510300"]) {
      await search(term);
      expect(host.querySelector(".navResults button")).toBeNull();
    }
    await search("gl");
    const result = host.querySelector<HTMLButtonElement>(".navResults button")!;
    expect(result.textContent).toContain("General Ledger Entries");
    await act(async () => result.click());
    expect(host.querySelector(".ledgerScroll")?.textContent).toContain("PI-1");
    expect(host.textContent).not.toMatch(/Branch Code|All branches/);
  } finally {
    await act(async () => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});
