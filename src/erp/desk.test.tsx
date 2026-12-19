import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { RoleCenter } from "./workspace";
import { call, paise, type Workspace, type Posted } from "./model";
import { ledgerIndex } from "./desk";
import { voucherAmount } from "./account-picker";
import { findCommands } from "./navigation";
import { sharedDefaults } from "./accounting";
vi.mock("./model", async (original) => ({
  ...(await original<typeof import("./model")>()),
  call: vi.fn(),
}));

const bill: Posted = {
  number: "PI-101",
  kind: "Purchase",
  posting_date: "2025-04-05",
  posted_at: "2025-04-05T12:00:00Z",
  memo: "Library",
  external_no: "B-988",
  student: null,
  vendor: "V01",
  control: "AP",
  movement: -12500,
  amount: 12500,
  remaining: 12500,
  applies_to: null,
  reverses: null,
  reversed_by: null,
  lines: [
    { account: "AP", paise: -12500 },
    { account: "EXP", paise: 12500 },
  ],
};
const books: Workspace = {
  role: "Owner",
  periods: [],
  groups: [],
  students: [],
  fees: [],
  series: [],
  members: [],
  customers: [{ number: "V01", name: "Sun", posting_group: "AR", terms: 14 }],
  vendors: [
    { number: "V01", name: "Paper House", posting_group: "AP", terms: 10 },
  ],
  accounts: [
    {
      code: "AR",
      name: "Receivables",
      category: "Asset",
      purpose: "Receivable",
    },
    { code: "AP", name: "Payables", category: "Liability", purpose: "Payable" },
    { code: "B", name: "Bank control", category: "Asset", purpose: "Bank" },
    { code: "C", name: "Cash", category: "Asset", purpose: "Cash" },
    { code: "EXP", name: "Printing", category: "Expense", purpose: "General" },
    {
      code: "E2",
      name: "Office supplies",
      category: "Expense",
      purpose: "General",
    },
    {
      code: "E3",
      name: "Blocked expense",
      category: "Expense",
      purpose: "General",
      blocked: true,
    },
  ],
  banks: [
    {
      number: "B1",
      name: "Savings",
      account: "B",
      posting_group: "BANK",
      blocked: false,
      revision: 1,
    },
  ],
  documents: [bill],
  finance: { ...sharedDefaults, bank: "B1", expense: "EXP" },
};
it("keeps control and subledger balances separate and applies the date cutoff to reversals", () => {
  const payment: Posted = {
    ...bill,
    number: "P1",
    kind: "Payment",
    posting_date: "2025-04-06",
    remaining: null,
    applies_to: bill.number,
    movement: 12500,
    lines: [
      { account: "AP", paise: 12500 },
      { account: "B", paise: -12500, bank_no: "B1", bank_amount: -12500 },
    ],
    reversed_by: "R1",
  };
  const reversal: Posted = {
    ...payment,
    kind: "Reversal",
    number: "R1",
    posting_date: "2025-04-07",
    applies_to: null,
    reverses: "P1",
    reversed_by: null,
    movement: -12500,
    lines: [
      { account: "AP", paise: -12500 },
      { account: "B", paise: 12500, bank_no: "B1", bank_amount: 12500 },
    ],
  };
  const at = (day: string) =>
    Object.fromEntries(
      ledgerIndex(
        { ...books, documents: [bill, payment, reversal] },
        "2025-04-" + day,
      ).map((r) => [r.kind + r.code, r.balance]),
    );
  expect(at("05")).toMatchObject({
    VendorV01: -12500,
    CustomerV01: 0,
    "G/LAP": -12500,
    BankB1: 0,
  });
  expect(at("06")).toMatchObject({
    VendorV01: 0,
    "G/LAP": 0,
    "G/LB": -12500,
    BankB1: -12500,
  });
  expect(at("07")).toEqual(at("05"));
});
it("accepts grouped rupees and rejects malformed or sub-paise amounts", () => {
  for (const v of ["₹1,23,456.70", "123,456.70", "123456.7"])
    expect(paise(voucherAmount(v))).toBe(12345670);
  for (const v of ["1,23", "120,12,000", "1.345", "-10", "0"])
    expect(() => paise(voucherAmount(v))).toThrow();
});
async function run(
  data: Workspace,
  check: (h: HTMLDivElement) => Promise<void>,
) {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("scrollTo", vi.fn());
  const storage = new Map();
  vi.stubGlobal("localStorage", {
    getItem: (k: string) => storage.get(k) ?? null,
    setItem: (k: string, v: string) => storage.set(k, v),
  });
  const old = HTMLDialogElement.prototype;
  const restore = [old.showModal, old.close] as const;
  Object.assign(old, {
    showModal(this: HTMLDialogElement) {
      this.open = true;
    },
    close(this: HTMLDialogElement) {
      this.open = false;
    },
  });
  vi.mocked(call).mockReset().mockResolvedValue(data);
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  try {
    await act(async () =>
      root.render(
        <RoleCenter
          company={{ id: "test", name: "School" }}
          userId="1"
          userName="Test"
        />,
      ),
    );
    await check(host);
  } finally {
    await act(async () => root.unmount());
    host.remove();
    [old.showModal, old.close] = restore;
    vi.unstubAllGlobals();
  }
}
async function key(key: string, target: EventTarget = window, altKey = false) {
  const event = new KeyboardEvent("keydown", {
    key,
    altKey,
    bubbles: true,
    cancelable: true,
  });
  await act(async () => {
    target.dispatchEvent(event);
  });
  return event.defaultPrevented;
}
async function type(h: HTMLElement, selector: string, text: string) {
  const input = h.querySelector<HTMLInputElement>(selector)!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value",
    )!.set!.call(input, text);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  return input;
}
async function click(h: HTMLElement, selector: string) {
  await act(async () => h.querySelector<HTMLButtonElement>(selector)!.click());
}
it("opens a filtered vendor ledger, then picks the bill by external number with F5", async () =>
  run(books, async (h) => {
    expect(await key("F5")).toBe(false);
    await key("a", window, true);
    expect(h.querySelectorAll(".voucherGrid button")).toHaveLength(6);
    const input = await type(h, ".desk input[type=search]", "paper");
    expect(await key("F5", input)).toBe(false);
    expect(h.querySelector(".deskList")?.textContent).toContain("125.00 Cr");
    await key("ArrowDown", input);
    expect(document.activeElement).toBe(h.querySelector(".deskList button"));
    await key("ArrowUp", document.activeElement!);
    expect(document.activeElement).toBe(input);
    await key("Enter", input);
    expect(h.querySelector("main")?.dataset["screen"]).toBe(
      "Vendor Ledger Entries",
    );
    expect(h.querySelector(".ledgerScroll")?.textContent).toContain("PI-101");
    await key("a", window, true);
    expect(await key("F5")).toBe(true);
    expect(await key("F9")).toBe(false);
    expect(document.activeElement).toBe(
      h.querySelector("dialog input[type=search]"),
    );
    const search = await type(h, "dialog input[type=search]", "b-988");
    await key("Enter", search);
    expect(
      h.querySelector<HTMLInputElement>("dialog input[name=amount]")?.value,
    ).toBe("125.00");
    expect(vi.mocked(call).mock.calls.map((c) => c[0])).toEqual(["workspace"]);
  }));
it("keeps voucher shortcuts out of read-only sessions and ledger data out of Tell Me", async () =>
  run({ ...books, role: "Viewer" }, async (h) => {
    await key("a", window, true);
    expect(h.querySelector(".voucherGrid")).toBeNull();
    expect(await key("F7")).toBe(false);
    await key("l", window, true);
    expect(h.querySelector("dialog .deskList")?.textContent).toContain(
      "Printing",
    );
    expect(findCommands("Viewer", "F5", "Profit & Loss")).toEqual([]);
    expect(findCommands("Owner", "Paper House", "Profit & Loss")).toEqual([]);
  }));
it("uses the approval worksheet instead of a direct voucher when required", async () =>
  run(
    {
      ...books,
      role: "Accountant",
      rules: {
        revision: 1,
        require_approval: true,
        owner_reverse: true,
        owner_reconcile: true,
        allow_from: null,
        allow_to: null,
        allow_future: false,
        customer_terms: 0,
        vendor_terms: 0,
      },
    },
    async (h) => {
      await key("a", window, true);
      await key("F7");
      expect(h.querySelector("main")?.dataset["screen"]).toBe(
        "General Journals",
      );
      expect(h.querySelector(".quickForm")).toBeNull();
      expect(await key("F8")).toBe(false);
    },
  ));
it("resolves ledger codes before preview and only posts after confirmation", async () =>
  run(books, async (h) => {
    await key("a", window, true);
    await key("F5");
    await click(h, ".directEntry");
    await type(h, ".quickForm input[inputmode=decimal]", "₹1,250.50");
    const first = await type(h, ".quickForm input[role=combobox]", "Office");
    expect(h.querySelector("[role=option]")?.textContent).toContain(
      "Office supplies",
    );
    await key("Enter", first);
    await type(
      h,
      '.quickForm input[placeholder="Purpose or reference"]',
      "Paper",
    );
    const preview = {
      amount: 125050,
      lines: [
        { account: "E2", paise: 125050 },
        { account: "B", paise: -125050, bank_no: "B1" },
      ],
      review_key: "verified",
    };
    vi.mocked(call)
      .mockResolvedValueOnce(preview)
      .mockResolvedValueOnce({ number: "J1" });
    await click(h, ".quickForm .primary");
    expect(vi.mocked(call).mock.calls[1]).toMatchObject([
      "preview",
      "test",
      {
        lines: [
          { account: "E2", side: "Debit", amount: 125050 },
          { account: "B1", side: "Credit", amount: 125050 },
        ],
      },
    ]);
    expect(vi.mocked(call)).toHaveBeenCalledTimes(2);
    await click(h, ".quickForm .primary");
    expect(vi.mocked(call).mock.calls[2]).toEqual([
      "post",
      "test",
      { ...vi.mocked(call).mock.calls[1]![2], review_key: "verified" },
    ]);
  }));

it("keeps the amount when a user backs out of discard and opens the customer matching the account type", async () =>
  run(
    {
      ...books,
      documents: [
        bill,
        {
          ...bill,
          number: "S1",
          kind: "Invoice",
          vendor: null,
          student: "V01",
          movement: 12500,
          control: "AR",
          lines: [
            { account: "AR", paise: 12500 },
            { account: "EXP", paise: -12500 },
          ],
        },
      ],
    },
    async (h) => {
      await key("a", window, true);
      await key("F4");
      await type(h, ".quickForm input[inputmode=decimal]", "658.33");
      await click(h, ".quickForm footer button[type=button]");
      await click(h, "dialog footer .primary");
      expect(
        h.querySelector<HTMLInputElement>(".quickForm input[inputmode=decimal]")
          ?.value,
      ).toBe("658.33");
      await click(h, ".quickForm footer button[type=button]");
      await click(h, "dialog footer button:last-child");
      const input = await type(h, ".desk input[type=search]", "Sun");
      await key("Enter", input);
      expect(h.querySelector(".ledgerScroll")?.textContent).toContain("Sun");
      expect(h.querySelector(".ledgerScroll")?.textContent).not.toContain(
        "Paper House",
      );
    },
  ));

async function choose(h: HTMLElement, label: string, value: string) {
  const el = h.querySelector<HTMLSelectElement>(
    'select[aria-label="' + label + '"]',
  )!;
  await act(async () => {
    el.value = value;
    el.dispatchEvent(new Event("change", { bubbles: true }));
  });
}
async function pressLabel(h: HTMLElement, label: string) {
  const button = Array.from(h.querySelectorAll("button")).find(
    (b) => b.textContent?.trim() === label,
  )!;
  await act(async () => button.click());
}
it("opens the full worksheet from New Transaction and inserts a standard journal without posting", async () =>
  run(
    {
      ...books,
      finance: {
        ...books.finance!,
        templates: [
          {
            name: "Stationery",
            memo: "Office supplies",
            debit: "EXP",
            credit: "B1",
          },
        ],
      },
    },
    async (h) => {
      await key("a", window, true);
      await key("F4");
      await pressLabel(h.querySelector(".quickForm")!, "Journal");
      expect(h.querySelector(".quickForm")).toBeNull();
      expect(h.querySelector<HTMLInputElement>("#jTitle")?.value).toBe(
        "DEFAULT",
      );
      expect(h.querySelector(".jTable thead")?.textContent).toContain(
        "Document No.",
      );
      await pressLabel(h, "Get Standard Journals…");
      await click(h, ".jTemplates button");
      expect(
        h.querySelector<HTMLSelectElement>('[aria-label="Account 1"]')?.value,
      ).toBe("EXP");
      expect(
        h.querySelector<HTMLSelectElement>(
          '[aria-label="Balancing account type 1"]',
        )?.value,
      ).toBe("Bank Account");
      expect(
        h.querySelector<HTMLInputElement>('[aria-label="Description 1"]')
          ?.value,
      ).toBe("Office supplies");
      expect(vi.mocked(call).mock.calls.map((c) => c[0])).toEqual([
        "workspace",
      ]);
    },
  ));
it("uses F7 for vendor applications, checks remaining balances and previews the persisted revision", async () =>
  run(books, async (h) => {
    await key("a", window, true);
    await key("F7");
    await choose(h, "Account type 1", "Vendor");
    await choose(h, "Account 1", "V01");
    await choose(h, "Document type 1", "Payment");
    await choose(h, "Balancing account type 1", "Bank Account");
    await choose(h, "Balancing account 1", "B1");
    await choose(h, "Apply to 1", "PI-101");
    await type(h, '[aria-label="Description 1"]', "Settle bill");
    await type(h, '[aria-label="Amount 1"]', "126");
    await pressLabel(h, "Preview Posting");
    expect(h.querySelector("[role=alert]")?.textContent).toContain(
      "available amount",
    );
    expect(call).toHaveBeenCalledTimes(1);
    await type(h, '[aria-label="Amount 1"]', "125");
    const rpc = vi.mocked(call);
    rpc.mockImplementation(async (op) =>
      op === "batch_save"
        ? {
            id: "saved",
            batch_no: 11,
            revision: 2,
            state: "Open",
            title: "DEFAULT",
          }
        : op === "batch_preview"
          ? { items: [], amount: 12500 }
          : books,
    );
    await pressLabel(h, "Preview Posting");
    expect(call).toHaveBeenCalledWith(
      "batch_save",
      "test",
      expect.objectContaining({
        payload: expect.objectContaining({
          style: "Vouchers",
          rows: [
            expect.objectContaining({
              account: "V01",
              side: "Debit",
              bal: "B1",
              reference: "PI-101",
              amount: 12500,
            }),
          ],
        }),
      }),
    );
    expect(call).toHaveBeenCalledWith(
      "batch_preview",
      "test",
      expect.objectContaining({ revision: 2 }),
    );
    expect(rpc.mock.calls.some((c) => c[0] === "batch_post")).toBe(false);
  }));
it("converts a negative amount to credit and balances a split document", async () =>
  run(books, async (h) => {
    await key("a", window, true);
    await key("F7");
    await pressLabel(h, "Split G/L Entry");
    await type(h, '[aria-label="Amount 1"]', "-251.75");
    expect(h.querySelector(".jFoot div:last-child strong")?.textContent).toBe(
      "-251.75",
    );
    await pressLabel(h, "Balance Journal");
    expect(
      h.querySelector<HTMLInputElement>('[aria-label="Amount 2"]')?.value,
    ).toBe("251.75");
    expect(h.querySelector(".jFoot div:last-child strong")?.textContent).toBe(
      "0.00",
    );
  }));
