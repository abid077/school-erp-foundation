import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { rulesPage } from "./accounting";
import { journalIssue } from "./journal";
import { call, type Posted, type Workspace } from "./model";
import { OpenEntries } from "./open-entries";
import { compatible } from "./open-items";
import { Policies } from "./policies";
import { Posting } from "./posting";
import { Setup } from "./setup";
import { RoleCenter } from "./workspace";

vi.mock("./model", async (orig) => ({
  ...(await orig<typeof import("./model")>()),
  call: vi.fn(),
  today: () => "2026-04-20",
}));
const done = vi.fn();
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
const dialog = () => within(screen.getByRole("dialog"));

const advance: Posted = {
  kind: "Journal",
  trade_type: "Advance",
  posting_date: "2026-04-01",
  posted_at: "2026-04-01T09:00:00Z",
  number: "GJ1",
  memo: "Advance",
  customer: "C1",
  control: "AR",
  posting_group: "Trade",
  movement: -7000,
  lines: [{ account: "AR", paise: -7000 }],
  amount: 7000,
  reverses: null,
  reversed_by: null,
  remaining: null,
  applies_to: null,
  allocations: [],
};
const opening: Posted = {
  ...advance,
  number: "GJ0",
  trade_type: null,
  movement: 5000,
  amount: 5000,
  lines: [{ account: "AR", paise: 5000 }],
};
const party = { posting_group: "Trade", terms: 0, revision: 3 };
const data: Workspace = {
  role: "Owner",
  open_entries: true,
  accounts: [
    { code: "AR", name: "Receivables", category: "Asset", purpose: "Receivable" },
    { code: "AP", name: "Payables", category: "Liability", purpose: "Payable" },
    { code: "CASH", name: "Cash", category: "Asset", purpose: "Cash" },
    { code: "INC", name: "Fees", category: "Income", purpose: "General" },
  ],
  documents: [advance],
  customers: [
    { ...party, number: "C1", name: "Blocked parent", blocked: true },
    { ...party, number: "C2", name: "Active parent", blocked: false },
  ],
  vendors: [{ ...party, number: "V1", name: "Books", blocked: false }],
  periods: [],
  groups: [
    { code: "Trade", name: "Trade", party: "Customer", account: "AR" },
    { code: "Trade", name: "Trade", party: "Vendor", account: "AP" },
  ],
  members: [
    { email: "me@example.invalid", role: "Owner" },
    { email: "books@example.invalid", role: "Accountant" },
  ],
  series: [],
  rules: {
    revision: 4,
    allow_from: null,
    allow_to: null,
    allow_future: true,
    require_approval: false,
    owner_reverse: false,
    owner_reconcile: false,
    block_negative_cash: false,
    customer_terms: 0,
    vendor_terms: 30,
  },
};
const entries = (d: Workspace) =>
  render(<OpenEntries company="c" data={d} open={() => {}} done={done} />);

it("refunds part of a customer advance and names the credit it repays", async () => {
  vi.mocked(call)
    .mockResolvedValueOnce({ amount: 2500, review_key: "k", posting_group: "Trade", lines: [] })
    .mockResolvedValueOnce({ number: "GJ2" });
  entries(data);
  fireEvent.click(screen.getByText("Refund"));
  expect(dialog().getByLabelText(/Amount/)).toHaveValue("70.00");
  // Only cash and bank accounts can return money.
  expect(within(dialog().getByLabelText(/Cash or bank/)).queryByText(/Fees/)).toBeNull();
  change(dialog().getByLabelText(/Cash or bank/), "CASH");
  change(dialog().getByLabelText(/Description/), "Left school");
  change(dialog().getByLabelText(/Amount/), "70.01");
  fireEvent.click(dialog().getByText("Preview"));
  expect(await dialog().findByRole("alert")).toHaveTextContent("₹70.00");
  expect(call).not.toHaveBeenCalled();
  change(dialog().getByLabelText(/Amount/), "25");
  fireEvent.click(dialog().getByText("Preview"));
  fireEvent.click(await dialog().findByText("Post"));
  await waitFor(() => expect(done).toHaveBeenCalledWith("Refund posted · GJ2"));
  expect(call).toHaveBeenNthCalledWith(
    1,
    "preview",
    "c",
    expect.objectContaining({
      kind: "Journal",
      trade_type: "Refund",
      refunds: "GJ1",
      journal_party: "Customer",
      party_no: "C1",
      party_side: "Debit",
      account: "CASH",
      amount: 2500,
    }),
  );
});

it("receives a vendor refund as a vendor credit and shows the server's refusal", async () => {
  vi.mocked(call).mockRejectedValueOnce(Error("Refund exceeds the open credit"));
  const { customer: _, ...rest } = advance;
  entries({
    ...data,
    documents: [{ ...rest, customer: null, vendor: "V1", control: "AP", movement: 7000 }],
  });
  change(screen.getByLabelText("Ledger"), "Vendor");
  fireEvent.click(screen.getByText("Refund"));
  change(dialog().getByLabelText(/Cash or bank/), "CASH");
  change(dialog().getByLabelText(/Description/), "Overpaid");
  fireEvent.click(dialog().getByText("Preview"));
  expect(await dialog().findByRole("alert")).toHaveTextContent("Refund exceeds");
  expect(vi.mocked(call).mock.calls[0]![2]).toMatchObject({
    journal_party: "Vendor",
    party_no: "V1",
    party_side: "Credit",
  });
});

it("hides refunds from viewers and from accountants who need approval", () => {
  entries({ ...data, role: "Viewer" });
  expect(screen.queryByText("Refund")).toBeNull();
  cleanup();
  entries({ ...data, role: "Accountant", rules: { ...data.rules!, require_approval: true } });
  expect(screen.queryByText("Refund")).toBeNull();
  cleanup();
  entries({ ...data, role: "Accountant" });
  expect(screen.getByText("Refund")).toBeInTheDocument();
});

it("applies an advance to an opposite opening journal", async () => {
  expect(compatible(advance, opening)).toBe(true);
  expect(compatible(advance, { ...advance, number: "GJ9" })).toBe(false);
  expect(compatible(advance, { ...opening, customer: "C2" })).toBe(false);
  vi.mocked(call).mockResolvedValue({ invoice: "GJ0" });
  entries({ ...data, documents: [advance, opening] });
  fireEvent.click(screen.getByText("Apply"));
  change(dialog().getByLabelText(/open entry/), "GJ0");
  expect(dialog().getByLabelText(/Amount/)).toHaveValue("50.00");
  change(dialog().getByLabelText(/Reason/), "Opening balance");
  fireEvent.click(dialog().getByText("Preview"));
  fireEvent.click(await dialog().findByText("Confirm Apply"));
  await waitFor(() => expect(done).toHaveBeenCalledWith("Applied to GJ0"));
  expect(call).toHaveBeenCalledWith(
    "application",
    "c",
    expect.objectContaining({ invoice: "GJ0", expected_invoice: 5000, expected_source: 7000 }),
  );
});

it("saves the cash rule first and retries other rules with the new revision", async () => {
  vi.mocked(call)
    .mockResolvedValueOnce({ ...data.rules, revision: 5, block_negative_cash: true })
    .mockRejectedValueOnce(Error("Connection lost"))
    .mockResolvedValueOnce({});
  render(<Policies company="c" data={data} page={rulesPage} done={done} />);
  fireEvent.click(screen.getByLabelText("Do not allow cash to go negative"));
  fireEvent.click(screen.getByText("Save changes"));
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "The cash rule was saved. Other changes were not: Connection lost",
  );
  fireEvent.click(screen.getByText("Save changes"));
  await waitFor(() => expect(done).toHaveBeenCalledWith("Posting rules saved."));
  expect(vi.mocked(call).mock.calls.map(([op, , p]) => [op, p!["revision"]])).toEqual([
    ["cash_control", 4],
    ["posting_rules", 5],
    ["posting_rules", 5],
  ]);
  cleanup();
  render(
    <Policies company="c" data={{ ...data, role: "Accountant" }} page={rulesPage} done={done} />,
  );
  expect(screen.queryByText("Cash control")).toBeNull();
});

it("adds an owner only after a second confirmation", async () => {
  vi.mocked(call).mockRejectedValueOnce(Error("Choose another registered, verified user"));
  const setup = (d: Workspace) =>
    render(<Setup company="c" data={d} page="User Setup" review={() => {}} done={done} />);
  setup(data);
  fireEvent.click(screen.getByText("Add Owner"));
  change(dialog().getByLabelText("Email"), "ME@example.invalid");
  fireEvent.click(dialog().getByText("Save"));
  expect(await dialog().findByRole("alert")).toHaveTextContent("already an owner");
  change(dialog().getByLabelText("Email"), "books@example.invalid");
  fireEvent.click(dialog().getByText("Save"));
  expect(await dialog().findByText("Give books@example.invalid full control?")).toBeInTheDocument();
  expect(call).not.toHaveBeenCalled();
  fireEvent.click(dialog().getByText("Save"));
  expect(await dialog().findByRole("alert")).toHaveTextContent("registered, verified user");
  vi.mocked(call).mockResolvedValueOnce({});
  fireEvent.click(dialog().getByText("Save"));
  await waitFor(() => expect(done).toHaveBeenCalledWith("books@example.invalid is now an owner."));
  expect(call).toHaveBeenLastCalledWith("owner", "c", { email: "books@example.invalid" });
  cleanup();
  setup({ ...data, role: "Accountant" });
  expect(screen.queryByText("Add Owner")).toBeNull();
});

it("keeps blocked parties out of new invoices, advances and journals but not receipts", () => {
  entries(data);
  fireEvent.click(screen.getByText("Receive advance"));
  const options = () =>
    Array.from(dialog().getByLabelText<HTMLSelectElement>(/Customer/).options, (o) => o.value);
  expect(options()).toEqual(["", "C2"]);
  cleanup();
  render(
    <Posting company="c" data={data} draft={{ kind: "Invoice" }} close={() => {}} done={done} />,
  );
  expect(options()).toEqual(["", "C2"]);
  const issue = (side: "Debit" | "Credit") =>
    journalIssue(
      {
        kind: "Journal",
        style: "Vouchers",
        date: "2026-04-20",
        memo: "Fees",
        title: "",
        bank: "",
        party: "",
        total: 0,
        due: "",
        rows: [
          {
            type: "Customer",
            account: "C1",
            balType: "G/L Account",
            bal: side === "Debit" ? "INC" : "CASH",
            side,
            amount: 100,
          },
        ],
      },
      data,
    );
  expect(issue("Debit")).toBe("Line 1 · C1 is blocked for new transactions.");
  expect(issue("Credit")).toBe("Line 1 · Select an open invoice and check the available amount.");
});

it.each(["Owner", "Accountant"] as const)("customer card for %s", async (role) => {
  vi.mocked(call).mockImplementation(async (op) => {
    if (op === "party_edit")
      throw Error("This account changed or does not exist. Refresh before saving.");
    return { ...data, role };
  });
  render(<RoleCenter company={{ id: "c", name: "School" }} userName="U" userId="1" />);
  fireEvent.click((await screen.findAllByRole("button", { name: "Customers", hidden: true }))[0]!);
  fireEvent.click(await screen.findByText("C1"));
  expect(dialog().getByText("Blocked for new transactions")).toBeInTheDocument();
  expect(dialog().queryByText("New Customer Invoice")).toBeNull();
  if (role === "Accountant") {
    expect(dialog().queryByText("Edit or Block")).toBeNull();
    return;
  }
  fireEvent.click(dialog().getByText("Edit or Block"));
  change(dialog().getByLabelText("Customer Name"), "New name");
  change(dialog().getByLabelText("Status"), "Active");
  fireEvent.click(dialog().getByText("Save"));
  expect(await dialog().findByRole("alert")).toHaveTextContent("Refresh before saving");
  expect(call).toHaveBeenCalledWith("party_edit", "c", {
    party: "Customer",
    number: "C1",
    revision: 3,
    name: "New name",
    terms: 0,
    blocked: false,
  });
});
