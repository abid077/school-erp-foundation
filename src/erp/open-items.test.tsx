import { expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { atDate } from "./history";
import { availableAmounts } from "./settlement";
import { reconcile } from "./trade";
import { capacityAt, compatible, liveApplications, openMovement } from "./open-items";
import { OpenEntries } from "./open-entries";
import type { Allocation, Posted, Workspace } from "./model";
const a: Allocation = {
  id: "one",
  source: "GJ1",
  invoice: "INV1",
  amount: 6000,
  posting_date: "2026-04-05",
  recorded_at: "2026-04-05T19:01:00Z",
  actor: "u",
  reason: "match",
  undoes: null,
};
const undo = { ...a, id: "two", undoes: a.id, amount: -6000, posting_date: "2026-04-09" };
const source: Posted = {
  kind: "Journal",
  trade_type: "Advance",
  posting_date: "2026-04-01",
  posted_at: "2026-04-01T09:00:00Z",
  number: "GJ1",
  memo: "Advance",
  customer: "C",
  control: "AR",
  posting_group: "Trade",
  movement: -7000,
  lines: [{ account: "AR", paise: -7000 }],
  amount: 7000,
  reverses: null,
  reversed_by: null,
  remaining: null,
  applies_to: null,
  allocations: [a, undo],
};
const invoice: Posted = {
  ...source,
  kind: "Invoice",
  trade_type: null,
  number: "INV1",
  amount: 10000,
  remaining: 10000,
  movement: 10000,
  lines: [{ account: "AR", paise: 10000 }],
};
const data: Workspace = {
  accounts: [{ code: "AR", purpose: "Receivable", category: "Asset", name: "Receivables" }],
  documents: [source, invoice],
  role: "Owner",
  open_entries: true,
  customers: [{ number: "C", name: "Client", posting_group: "Trade", terms: 0 }],
  vendors: [],
  periods: [],
  groups: [],
  members: [],
  series: [],
};
it("reconciles the same net balance before, during and after an allocation", () => {
  for (const [day, amount, credit] of [
    ["2026-04-03", 10000, -7000],
    ["2026-04-06", 4000, -1000],
    ["2026-04-09", 10000, -7000],
  ] as const) {
    const docs = atDate(data.documents, day);
    expect(openMovement(docs[0]!)).toBe(credit);
    expect(reconcile(data.accounts, docs)[0]).toMatchObject({
      gl: 3000,
      subledger: 3000,
      outstanding: amount,
      adjustments: credit,
    });
  }
  expect(liveApplications([a, undo])).toEqual([]);
  expect(availableAmounts(data.documents, "2026-04-02").get("INV1")).toBe(4000);
  expect(capacityAt(source, "2026-04-02")).toBe(1000);
  expect(capacityAt(source, "2026-04-09")).toBe(7000);
  expect(compatible(source, invoice)).toBe(true);
  expect(compatible(source, { ...invoice, customer: "other" })).toBe(false);
  expect(compatible(source, { ...invoice, posting_group: "Other" })).toBe(false);
});
it("shows net open credits with read-only history to viewers", () => {
  const page = (role: Workspace["role"]) =>
    renderToStaticMarkup(
      <OpenEntries company="c" data={{ ...data, role }} open={() => {}} done={() => {}} />,
    );
  expect(page("Owner")).toContain("Net receivable ₹30.00");
  expect(page("Owner")).toContain("New credit note");
  expect(page("Viewer")).not.toContain("New credit note");
  expect(page("Viewer")).toContain("Unapplication");
});
