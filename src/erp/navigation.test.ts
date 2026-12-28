import { expect, it } from "vitest";
import { navigation, findCommands } from "./navigation";
it("has six functional modules and a stable accounting catalogue", () => {
  const modules = navigation("Owner");
  expect(modules.map((x) => x.name)).toEqual([
    "Operations",
    "Purchase",
    "Accounting",
    "Receivable",
    "Payable",
    "School",
  ]);
  expect(
    modules.find((m) => m.name === "School")!.sections.flatMap((s) => s.pages),
  ).toContain("Fee Generation Worksheet");
  expect(
    modules
      .find((m) => m.name === "Purchase")!
      .sections.flatMap((s) => s.pages),
  ).toContain("New Purchase Invoice");
  expect(
    modules.find((m) => m.name === "Payable")!.sections.flatMap((s) => s.pages),
  ).toContain("Payment Journals");
});
it("finds page names and aliases while excluding record searches", () => {
  const search = (q: string) => findCommands("Owner", q, "Profit & Loss");
  expect(search("gl")[0]?.page).toBe("General Ledger Entries");
  expect(search("G/L entries")[0]?.page).toBe("General Ledger Entries");
  expect(search("coa")[0]?.page).toBe("Chart of Accounts");
  expect(search("P&L")[0]?.label).toBe("Profit & Loss");
  expect(search("new purchase")[0]?.type).toBe("Actions");
  for (const q of [
    "510100",
    "INV-000001",
    "STU-000001",
    "VEN-000001",
    "Branches",
    "Paper Kite Printworks",
  ])
    expect(search(q)).toEqual([]);
  const all = search("");
  expect(new Set(all.map((x) => x.page)).size).toBe(all.length);
  expect(new Set(all.map((x) => x.type))).toEqual(
    new Set(["Lists", "Reports", "Actions"]),
  );
  expect(
    findCommands("Viewer", "", "Income & Expenditure").some(
      (m) => m.type === "Actions" || m.page === "User Setup",
    ),
  ).toBe(false);
});

it("only exposes journal and module destinations for posting", () => {
  for (const role of ["Owner", "Accountant", "Viewer"] as const) {
    const all = findCommands(role, "", "Profit & Loss");
    for (const item of all)
      expect(item.page).not.toMatch(
        /voucher|^record (income|expense)$|^new transaction$/i,
      );
    for (const [page, mod] of [
      ["General Journals", "Accounting"],
      ["Cash Receipt Journals", "Receivable"],
      ["Payment Journals", "Payable"],
    ])
      expect(all).toContainEqual(
        expect.objectContaining({ page, module: mod }),
      );
  }
  expect(findCommands("Owner", "transfer", "Profit & Loss")[0]?.page).toBe(
    "General Journals",
  );
});
