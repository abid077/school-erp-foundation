import { journalIssue } from "./journal";
import { it, expect, vi } from "vitest";
import { act } from "react";
import { createRoot } from "react-dom/client";
import {
  bankControls,
  bankRegister,
  bankRows,
  postingAccounts,
  needsApproval,
} from "./accounting";
import { findCommands } from "./navigation";
import { tableCatalog, packagePage } from "./inspection";
import { decodeCsv, decodePackage } from "./package-data";
import { Packages } from "./packages";
import { type Workspace, call } from "./model";
vi.mock("./model", async (original) => ({
  ...(await original<typeof import("./model")>()),
  call: vi.fn(),
}));

const data: Workspace = {
  role: "Owner",
  series: [],
  students: [],
  customers: [],
  groups: [],
  members: [],
  vendors: [],
  periods: [],
  fees: [],
  accounts: [
    {
      code: "110",
      purpose: "Bank",
      category: "Asset",
      name: "Bank control",
      direct: false,
    },
  ],
  banks: ["MAIN", "AUX"].map((number) => ({
    number,
    account: "110",
    name: number,
    revision: 1,
    blocked: false,
    posting_group: "BG-110",
  })),
  statements: [
    {
      id: "A",
      account: "MAIN",
      through_date: "2026-07-31",
      opening: 0,
      closing: 20000,
      book_balance: 20000,
      cleared: [1],
      outstanding: [],
      reopened_at: null,
    },
  ],
  documents: [
    {
      number: "GJ-1",
      amount: 20000,
      posting_date: "2026-07-12",
      kind: "Journal",
      memo: "Transfer",
      posted_at: "2026-07-12",
      applies_to: null,
      remaining: null,
      reverses: null,
      reversed_by: null,
      student: null,
      lines: [
        {
          entry: 1,
          account: "110",
          bank_no: "MAIN",
          bank_group: "BG-110",
          bank_amount: 20000,
          paise: 20000,
        },
        {
          entry: 2,
          account: "110",
          bank_no: "AUX",
          bank_group: "BG-110",
          bank_amount: -20000,
          paise: -20000,
        },
      ],
    },
  ],
  rules: {
    revision: 1,
    allow_from: null,
    allow_to: null,
    allow_future: true,
    require_approval: true,
    owner_reverse: true,
    owner_reconcile: false,
    customer_terms: 0,
    vendor_terms: 30,
  },
};
it("separates two bank cards even for a transfer on the same control account", () => {
  expect(postingAccounts(data).map((x) => x.code)).toEqual(["MAIN", "AUX"]);
  const transfer = (account: string) =>
    journalIssue(
      {
        kind: "Journal",
        style: "Vouchers",
        date: "2026-08-02",
        memo: "Transfer",
        title: "Cash",
        bank: "",
        fee: "",
        party: "",
        total: 0,
        due: "",
        rows: [
          {
            type: "Bank Account",
            account,
            balType: "Bank Account",
            bal: "MAIN",
            side: "Debit",
            amount: 500,
          },
        ],
      },
      data,
    );
  expect(transfer("110")).toContain("available account");
  expect(transfer("AUX")).toBe("");
  expect(bankRows(data, "AUX", "2026-07-31").unmatched).toHaveLength(1);
  expect(
    bankRegister(data, "MAIN", "", "2026-07-30").rows[0]?.cleared,
  ).toBeUndefined();
  expect(bankRegister(data, "MAIN", "", "2026-07-31").rows[0]?.cleared).toBe(
    "2026-07-31",
  );
  expect(bankRegister(data, "MAIN", "2026-08-01", "2026-08-31").opening).toBe(
    20000,
  );
  expect(bankControls(data, "2026-08-31")[0]).toMatchObject({
    count: 2,
    bank: 0,
    gl: 0,
    exceptions: 0,
  });
  const broken = structuredClone(data);
  broken.documents[0]!.lines.forEach((l) => {
    delete l.bank_no;
  });
  expect(bankControls(broken, "2026-08-31")[0]?.exceptions).toBe(2);
});
it("keeps owner setup and change history out of accountant and viewer tools", () => {
  for (const role of ["Accountant", "Viewer"] as const) {
    const d = { ...data, role };
    expect(
      tableCatalog(d).some((t) =>
        ["changes", "posting_rules", "members", "config_packages"].includes(
          t.name,
        ),
      ),
    ).toBe(false);
    expect(findCommands(role, "config packages", "Profit & Loss")).toHaveLength(
      0,
    );
  }
  expect(
    findCommands("Owner", "config packages", "Profit & Loss")[0]?.page,
  ).toBe(packagePage);
  expect(needsApproval(data)).toBe(false);
  expect(needsApproval({ ...data, role: "Accountant" })).toBe(true);
});
it("accepts quoted CSV with reordered columns and rejects unknown tables and extra fields", () => {
  expect(
    decodeCsv(
      'name,account,number\r\n"Branch, ""A""",110,BANK-01',
      "bank_accounts",
    )[0],
  ).toEqual({
    table: "bank_accounts",
    number: "BANK-01",
    name: 'Branch, "A"',
    account: "110",
  });
  expect(() => decodeCsv("number,amount\n01,10", "accounts")).toThrow();
  expect(() => decodePackage('[{"table":"entries"}]')).toThrow();
  expect(() =>
    decodePackage(
      '[{"table":"customers","group":"X","name":"A","terms":"1","company":"B"}]',
    ),
  ).toThrow();
});
it("requires validation before apply and invalidates preview on every edit", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.mocked(call).mockImplementation(async (op) =>
    op === "packages"
      ? []
      : { errors: 0, stamp: "preview", results: [{ row: 1, key: "123" }] },
  );
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const button = (text: string) =>
    Array.from(host.querySelectorAll("button")).find(
      (x) => x.textContent === text,
    )!;
  const change = async (input: HTMLInputElement, v: string) => {
    await act(async () => {
      Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        "value",
      )!.set!.call(input, v);
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
  };
  try {
    await act(async () =>
      root.render(<Packages company="A" data={data} done={vi.fn()} />),
    );
    await change(host.querySelector('input[placeholder="SETUP-01"]')!, "A");
    await change(
      host.querySelector('input[placeholder="Opening setup"]')!,
      "New setup",
    );
    await act(async () => button("Add row").click());
    await change(host.querySelector('input[aria-label="name 1"]')!, "Asset");
    await change(host.querySelector('input[aria-label="code 1"]')!, "123");
    expect(button("Apply package").disabled).toBe(true);
    await act(async () => button("Validate package").click());
    expect(button("Apply package").disabled).toBe(false);
    await change(host.querySelector('input[aria-label="code 1"]')!, "124");
    expect(button("Apply package").disabled).toBe(true);
  } finally {
    await act(async () => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});
