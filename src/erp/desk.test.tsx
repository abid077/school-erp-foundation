import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { RoleCenter } from "./workspace";
import { call, paise, type Workspace, type Posted } from "./model";
import { ledgerIndex } from "./desk";
import { findCommands } from "./navigation";
import { sharedDefaults, personalDefaults, voucherAmount } from "./accounting";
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
  customer: null,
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
it("opens a filtered vendor ledger and routes F5 and F6 to the appropriate journal", async () =>
  run(books, async (h) => {
    expect(await key("F5")).toBe(false);
    await key("a", window, true);
    expect(h.querySelectorAll('[aria-label="Journals"] button')).toHaveLength(
      3,
    );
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
    for (const [keyName, page] of [
      ["F5", "Payment Journals"],
      ["F6", "Cash Receipt Journals"],
    ] as const) {
      expect(await key(keyName)).toBe(true);
      expect(h.querySelector("main")?.dataset["screen"]).toBe(page);
      expect(h.querySelector(".worksheet")).not.toBeNull();
      expect(h.querySelector("dialog")).toBeNull();
      await key("a", window, true);
    }
    expect(vi.mocked(call).mock.calls.map((c) => c[0])).toEqual(["workspace"]);
  }));
it("keeps voucher shortcuts out of read-only sessions and ledger data out of Tell Me", async () =>
  run({ ...books, role: "Viewer" }, async (h) => {
    await key("a", window, true);
    expect(h.querySelector('[aria-label="Journals"]')).toBeNull();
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
it("does not restore quick posting from old dashboard settings, menus or shortcuts", async () =>
  run(
    {
      ...books,
      personal: {
        ...personalDefaults,
        sections: ["Quick actions", "Balances"],
        shortcuts: ["New Transaction", "Record expense", "General Journals"],
      },
    },
    async (h) => {
      expect(h.querySelector(".financeMetrics")).not.toBeNull();
      expect(h.querySelector(".financeActions")).toBeNull();
      expect(h.querySelector(".bcShortcuts")?.textContent).toContain(
        "General Journals",
      );
      const retired = [
        "New transaction",
        "Record expense",
        "Record income",
        "Contra voucher",
        "Payment voucher",
        "Receipt voucher",
        "Journal voucher",
        "Apply receipt",
        "Pay bills",
        "Transfer",
      ];
      const labels = Array.from(h.querySelectorAll("button")).map((b) =>
        b.textContent?.trim().toLowerCase(),
      );
      for (const label of retired)
        expect(labels).not.toContain(label.toLowerCase());
      await key("a", window, true);
      for (const hotkey of ["F4", "F8", "F9"])
        expect(await key(hotkey)).toBe(false);
      expect(h.querySelector("dialog")).toBeNull();
      expect(vi.mocked(call).mock.calls.map((c) => c[0])).toEqual([
        "workspace",
      ]);
    },
  ));
it("opens the customer matching the account type", async () =>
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
          customer: "V01",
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
it("opens the full worksheet from the Accounting Desk and inserts a standard journal without posting", async () =>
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
      await click(h, '[aria-label="Journals"] button');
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

it("credits a balancing customer without applying an invoice and preserves the main debit", async () =>
  run(books, async (h) => {
    await key("a", window, true);
    await key("F7");
    await choose(h, "Account 1", "EXP");
    await choose(h, "Balancing account type 1", "Customer");
    const list = h.querySelector<HTMLSelectElement>(
      '[aria-label="Balancing account 1"]',
    )!;
    expect(list.textContent).toContain("Sun");
    expect(list.textContent).not.toContain("Paper House");
    await choose(h, "Balancing account 1", "V01");
    await type(h, '[aria-label="Description 1"]', "Customer adjustment");
    await type(h, '[aria-label="Amount 1"]', "50.25");
    expect(h.querySelector('[aria-label="Apply to 1"]')).toBeNull();
    expect(h.querySelector(".jFoot div:last-child strong")?.textContent).toBe(
      "0.00",
    );
    vi.mocked(call).mockImplementation(async (op) =>
      op === "batch_save"
        ? {
            id: "saved",
            batch_no: 10,
            revision: 1,
            state: "Open",
            title: "DEFAULT",
          }
        : op === "batch_preview"
          ? { items: [], amount: 5025 }
          : books,
    );
    await pressLabel(h, "Preview Posting");
    expect(call).toHaveBeenCalledWith(
      "batch_save",
      "test",
      expect.objectContaining({
        payload: expect.objectContaining({
          rows: [
            expect.objectContaining({
              side: "Debit",
              account: "EXP",
              amount: 5025,
              balType: "Customer",
              bal: "V01",
              partyJournal: true,
            }),
          ],
        }),
      }),
    );
    expect(call).toHaveBeenCalledWith(
      "batch_preview",
      "test",
      expect.objectContaining({ revision: 1 }),
    );
  }));
it("uses the balancing vendor to select a bill and the primary bank to pay it", async () =>
  run(books, async (h) => {
    await key("a", window, true);
    await key("F7");
    await choose(h, "Account type 1", "Bank Account");
    await choose(h, "Account 1", "B1");
    await choose(h, "Balancing account type 1", "Vendor");
    await choose(h, "Balancing account 1", "V01");
    await choose(h, "Document type 1", "Payment");
    await choose(h, "Apply to 1", "PI-101");
    expect(
      h.querySelector<HTMLInputElement>('[aria-label="Amount 1"]')?.value,
    ).toBe("-125.00");
    expect(
      h.querySelector<HTMLSelectElement>('[aria-label="Account 1"]')?.value,
    ).toBe("B1");
    await choose(h, "Document type 1", "Journal");
    expect(h.querySelector('[aria-label="Apply to 1"]')).toBeNull();
    expect(
      h.querySelector<HTMLSelectElement>('[aria-label="Balancing account 1"]')
        ?.value,
    ).toBe("V01");
  }));
it("enforces a debit-only control on the opposite side and keeps bank numbers separate", async () => {
  const enabled = {
    ...books,
    accounts: books.accounts.map((a) =>
      a.code === "B"
        ? {
            ...a,
            direct: true,
            direct_owner: true,
            direct_side: "Debit" as const,
          }
        : a,
    ),
  };
  for (const role of ["Owner", "Accountant"] as const)
    await run({ ...enabled, role }, async (h) => {
      await key("a", window, true);
      await key("F7");
      const list = h.querySelector<HTMLSelectElement>(
        '[aria-label="Balancing account 1"]',
      )!;
      expect(list.textContent?.includes("G/L only")).toBe(role === "Owner");
      expect(list.textContent).not.toContain("Savings");
      expect(list.textContent).toContain("Receivables");
      expect(list.textContent).toContain("Direct posting off");
      if (role === "Accountant") expect(list.textContent).toContain("Owner only");
      if (role === "Accountant") return;
      await choose(h, "Account 1", "EXP");
      await choose(h, "Balancing account 1", "B");
      await type(h, '[aria-label="Description 1"]', "Control adjustment");
      await type(h, '[aria-label="Amount 1"]', "10");
      await pressLabel(h, "Preview Posting");
      expect(h.querySelector("[role=alert]")?.textContent).toContain(
        "allows debit entries only",
      );
      expect(call).toHaveBeenCalledTimes(1);
    });
});

it("opens a control card from the chart and saves the owner's posting limits with its revision", async () =>
  run(
    {
      ...books,
      accounts: books.accounts.map((a) => ({
        ...a,
        revision: 4,
        review_mode: "Allow",
      })),
    },
    async (h) => {
      await pressLabel(h, "Chart of Accounts");
      const row = h.querySelector('[data-record="AR"]')!;
      await act(async () => {
        row.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
      });
      expect(h.querySelector("dialog")?.textContent).toContain(
        "G/L Account Card",
      );
      await pressLabel(h.querySelector("dialog")!, "Edit Account");
      const direct = h.querySelector<HTMLInputElement>('input[name="direct"]')!;
      expect(direct.disabled).toBe(false);
      expect(direct.checked).toBe(false);
      await click(h, 'input[name="direct"]');
      expect(h.querySelector("dialog")?.textContent).toContain(
        "bypass the subledger",
      );
      const policy = h.querySelector<HTMLSelectElement>(
        'select[name="direct_side"]',
      )!;
      await act(async () => {
        policy.value = "Credit";
        policy.dispatchEvent(new Event("change", { bubbles: true }));
      });
      await pressLabel(h.querySelector("dialog")!, "Save");
      expect(call).toHaveBeenCalledWith(
        "account_settings",
        "test",
        expect.objectContaining({
          code: "AR",
          direct: true,
          direct_side: "Credit",
          direct_owner: true,
          revision: 4,
          blocked: false,
        }),
      );
    },
  ));

it("loads student data on demand and creates a school record without any accounting call", async () =>
  run(books, async (h) => {
    const rpc = vi.mocked(call);
    expect(rpc.mock.calls.map(c => c[0])).toEqual(["workspace"]);
    rpc.mockImplementation(async op => {
      if (op === "school_read") return { students: [], heads: [], charges: [] };
      if (op === "school_student") return { number: "STU-000001" };
      return books;
    });
    await pressLabel(h, "Students");
    await pressLabel(h, "New Student");
    expect(h.querySelector('dialog [name="group"]')).toBeNull();
    await type(h, 'dialog [name="name"]', "Test pupil");
    await type(h, 'dialog [name="grade"]', "IX");
    await type(h, 'dialog [name="session"]', "2026");
    await click(h, "dialog form .primary");
    expect(rpc.mock.calls.map(c => c[0])).toEqual([
      "workspace", "school_read", "school_student", "school_read",
    ]);
    expect(h.textContent).toContain("Student STU-000001 created.");
    await pressLabel(h, "Customers");
    expect(h.querySelector("main")?.textContent).not.toContain("Test pupil");
    expect(h.querySelector("main")?.textContent).toContain("Sun");
  }));

it("shows every G/L on customer journals, opens the card in place and previews with the saved permission", async () => {
  const data = {
    ...books,
    groups: [{code: "AR", party: "Customer" as const, name: "Customers", account: "AR"}],
    accounts: books.accounts.map(a => ({ ...a, revision: 1, review_mode: "Allow" })),
  };
  await run(data, async h => {
    await key("a", window, true);
    await key("F7");
    await choose(h, "Account type 1", "Customer");
    await choose(h, "Account 1", "V01");
    const options = (name: string) => Array.from(h.querySelector<HTMLSelectElement>(
      '[aria-label="' + name + ' 1"]')!.options).map(o => o.value).filter(Boolean).sort();
    expect(options("Balancing account")).toEqual(data.accounts.map(a => a.code).sort());
    expect(h.querySelector<HTMLSelectElement>('[aria-label="Document type 1"]')!.value).toBe("Journal");
    await choose(h, "Balancing account 1", "AR");
    await type(h, '[aria-label="Description 1"]', "Allocate");
    await type(h, '[aria-label="Amount 1"]', "25");
    expect(h.querySelector(".journalPolicy")?.textContent).toContain("Direct posting off");
    await pressLabel(h, "Preview Posting");
    expect(call).toHaveBeenCalledTimes(1);
    vi.mocked(call).mockImplementation(async op =>
      op === "workspace" ? {...data, accounts: data.accounts.map(a => a.code === "AR" ? {...a, direct:true} : a)}
      : op === "batch_save" ? {id:"test", revision:1, batch_no:1, state:"Open"}
      : op === "batch_preview" ? {items:[], amount:2500} : {});
    await pressLabel(h, "Edit G/L Account");
    await click(h, 'dialog input[name="direct"]');
    await pressLabel(h.querySelector("dialog")!, "Save");
    expect(h.querySelector(".journalPolicy")?.textContent).toContain("net change is zero");
    await pressLabel(h, "Preview Posting");
    expect(call).toHaveBeenCalledWith("batch_save", "test", expect.objectContaining({
      payload: expect.objectContaining({rows:[expect.objectContaining({
        account:"V01", bal:"AR", partyJournal:true, side:"Debit", amount:2500, memo:"Allocate",
      })]})
    }));
  });
});
it("shows the complete chart opposite a balancing vendor and checks the selected G/L side", async () =>
  run({...books, accounts:books.accounts.map(a => a.code === "AP" ?
    {...a, direct:true, direct_side:"Credit" as const} : a)}, async h => {
    await key("a", window, true);
    await key("F7");
    await choose(h, "Balancing account type 1", "Vendor");
    await choose(h, "Balancing account 1", "V01");
    const list = h.querySelector<HTMLSelectElement>('[aria-label="Account 1"]')!;
    expect(list.options).toHaveLength(books.accounts.length + 1);
    await choose(h, "Account 1", "AP");
    expect(h.querySelector(".journalPolicy")?.textContent).toContain("allows credit entries only");
    await type(h, '[aria-label="Amount 1"]', "-1");
    expect(h.querySelector(".journalPolicy")?.textContent).not.toContain("allows credit entries only");
    await choose(h, "Account 1", "E3");
    expect(h.querySelector(".journalPolicy")?.textContent).toContain("Blocked");
  }));
