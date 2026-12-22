import { expect, it, vi, beforeEach, afterEach } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { atDate } from "./history";
import { availableAmounts } from "./settlement";
import { reconcile } from "./trade";
import { capacityAt, compatible, liveApplications, openMovement } from "./open-items";
import { OpenEntries } from "./open-entries";
import { call, type Allocation, type Posted, type Workspace } from "./model";
import { fireEvent, render, screen, within, waitFor, cleanup } from "@testing-library/react";
import { Dimensions } from "./dimensions";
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

vi.mock("./model", async (orig) => ({
  ...(await orig<typeof import("./model")>()),
  call: vi.fn(),
  today: () => "2026-04-20",
}));
beforeEach(() => {
  Object.assign(HTMLDialogElement.prototype, {
    showModal(this: HTMLDialogElement) {
      this.open = true;
    },
    close(this: HTMLDialogElement) {
      this.open = false;
    },
  });
  vi.mocked(call).mockReset();
  done.mockReset();
});
afterEach(cleanup);
const change = (el: HTMLElement, value: string) => fireEvent.change(el, { target: { value } });
const done = vi.fn();
const dimension = {
  name: "Department",
  code: "DEPT",
  choices: ["SALES", "ADMIN"],
  required: true,
  revision: 2,
};
it("previews the advance, includes its dimension and confirms the original request", async () => {
  const enabled = {
    ...data,
    dimensions: [dimension],
    accounts: [
      ...data.accounts,
      { code: "CASH", name: "Cash", category: "Asset", purpose: "Cash" },
    ],
  };
  vi.mocked(call)
    .mockResolvedValueOnce({
      amount: 15001,
      review_key: "preview1",
      posting_group: "Trade",
      dimensions: { DEPT: "SALES" },
      lines: [
        { account: "CASH", paise: 15001 },
        { account: "AR", paise: -15001 },
      ],
    })
    .mockResolvedValueOnce({ number: "GJ2" });
  render(<OpenEntries company="c" data={enabled} open={() => {}} done={done} />);
  fireEvent.click(screen.getByText("Receive advance"));
  const dlg = within(screen.getByRole("dialog"));
  change(dlg.getByLabelText(/Department/), "SALES");
  change(dlg.getByLabelText(/Customer/), "C");
  change(dlg.getByLabelText(/Cash or bank/), "CASH");
  change(dlg.getByLabelText(/Amount/), "150.01");
  change(dlg.getByLabelText(/Description/), "Retainer");
  fireEvent.click(dlg.getByText("Preview"));
  const submit = await dlg.findByText("Post");
  expect(call).toHaveBeenCalledTimes(1);
  const body = vi.mocked(call).mock.calls[0]![2];
  expect(body).toMatchObject({
    kind: "Journal",
    trade_type: "Advance",
    account: "CASH",
    amount: 15001,
    party_no: "C",
    party_side: "Credit",
    dimensions: { DEPT: "SALES" },
  });
  fireEvent.click(submit);
  await waitFor(() => expect(done).toHaveBeenCalledWith("Advance posted · GJ2"));
  expect(call).toHaveBeenLastCalledWith("post", "c", { ...body, review_key: "preview1" });
});
it("applies credit only on confirmation and never generates another cash receipt", async () => {
  vi.mocked(call).mockResolvedValue({ invoice: "INV1" });
  render(<OpenEntries company="c" data={data} open={() => {}} done={done} />);
  fireEvent.click(screen.getByText("Apply"));
  const dlg = within(screen.getByRole("dialog"));
  change(dlg.getByLabelText(/Invoice/), "INV1");
  change(dlg.getByLabelText(/Amount/), "50");
  change(dlg.getByLabelText(/Reason/), "Remittance");
  fireEvent.click(dlg.getByText("Preview"));
  expect(call).not.toHaveBeenCalled();
  expect(dlg.getByText(/Invoice balance after application/)).toHaveTextContent("₹50.00");
  fireEvent.click(dlg.getByText("Confirm Apply"));
  await waitFor(() => expect(done).toHaveBeenCalledWith("Applied to INV1"));
  expect(call).toHaveBeenCalledTimes(1);
  expect(call).toHaveBeenCalledWith(
    "application",
    "c",
    expect.objectContaining({
      source: "GJ1",
      invoice: "INV1",
      expected_source: 7000,
      expected_invoice: 10000,
      amount: 5000,
    }),
  );
});
it("reopens an allocation using only its original ID, date and reason", async () => {
  vi.mocked(call).mockResolvedValue({ invoice: "INV1" });
  render(
    <OpenEntries
      company="c"
      data={{
        ...data,
        documents: [
          { ...source, allocations: [a] },
          { ...invoice, allocations: [a], remaining: 4000 },
        ],
      }}
      open={() => {}}
      done={done}
    />,
  );
  fireEvent.click(screen.getByText("Unapply"));
  const dlg = within(screen.getByRole("dialog"));
  change(dlg.getByLabelText("Reason"), "Correct match");
  fireEvent.click(dlg.getByText("Preview"));
  expect(call).not.toHaveBeenCalled();
  fireEvent.click(dlg.getByText("Confirm Unapply"));
  await waitFor(() => expect(done).toHaveBeenCalledWith("Unapplied from INV1"));
  expect(call).toHaveBeenCalledWith("application", "c", {
    undoes: "one",
    date: "2026-04-20",
    request: expect.any(String),
    reason: "Correct match",
  });
});
it("edits dimension choices using the displayed revision", async () => {
  vi.mocked(call).mockResolvedValue({});
  render(<Dimensions company="c" data={{ ...data, dimensions: [dimension] }} done={done} />);
  fireEvent.click(screen.getByText("DEPT"));
  const dlg = within(screen.getByRole("dialog"));
  change(dlg.getByLabelText(/Values separated/), "SALES, OPS");
  fireEvent.click(dlg.getByText("Save dimension"));
  await waitFor(() => expect(done).toHaveBeenCalledWith("Dimension saved."));
  expect(call).toHaveBeenCalledWith("dimension", "c", { ...dimension, choices: ["SALES", "OPS"] });
});
