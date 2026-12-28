import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { beforeEach, expect, vi, it } from "vitest";
import { Operations, OperationsBar, opPages } from "./operations";
import { operations } from "./operations-api";
import { findCommands } from "./navigation";
import { pageAt, pagePath } from "./shell";
import type { Workspace } from "./model";
vi.mock("./operations-api", () => ({ operations: vi.fn() }));
const row = {
  kind: "Sales Orders",
  id: "example",
  seq: 42,
  revision: 3,
  stage: "Fulfilled",
  title: "Training",
  dated: "2026-05-04",
  amount: 25000,
  party: "CUS-01",
  details: { lines: [{ qty: 2, description: "Course", rate: 12500 }] },
  children: [],
};
function setup(page: string, role: Workspace["role"] = "Owner", approval = false) {
  const bill = vi.fn();
  const data = {
    role,
    customers: [{ number: "CUS-01", name: "North School" }],
    vendors: [],
    accounts: [],
    documents: [],
    rules: { require_approval: approval },
  } as unknown as Workspace;
  render(
    <Operations page={page} data={data} company="org" go={vi.fn()} open={vi.fn()} bill={bill} />,
  );
  return bill;
}
beforeEach(() => {
  vi.mocked(operations).mockReset().mockResolvedValue([row]);
  Object.assign(HTMLDialogElement.prototype, {
    showModal(this: HTMLDialogElement) {
      this.open = true;
    },
    close(this: HTMLDialogElement) {
      this.open = false;
    },
  });
});
it("opens all registers from search and stable page addresses", () => {
  expect(opPages).toHaveLength(17);
  for (const page of opPages) {
    expect(pageAt(pagePath(page))).toBe(page);
    expect(findCommands("Viewer", page, "Profit & Loss").some((x) => x.page === page)).toBe(true);
  }
  const go = vi.fn();
  render(<OperationsBar go={go} />);
  fireEvent.click(screen.getByText("Sales & CRM"));
  expect(go).toHaveBeenCalledWith("Leads");
});
it("routes the original party, amount and revision into invoice preview", async () => {
  const bill = setup("Sales Orders");
  fireEvent.click(await screen.findByText("Create invoice"));
  expect(bill).toHaveBeenCalledWith(
    expect.objectContaining({
      kind: "Invoice",
      customer: "CUS-01",
      order: expect.objectContaining({ id: "example", revision: 3, amount: 25000 }),
    }),
  );
});
it("respects read-only and approval-required sessions", async () => {
  setup("Sales Orders", "Accountant", true);
  await screen.findByText("An owner must post this invoice.");
  expect(screen.queryByText("Create invoice")).toBeNull();
});
it("keeps viewers out of creation and billing", async () => {
  setup("Sales Orders", "Viewer");
  await screen.findByText("History");
  expect(screen.queryByText("New sales order")).toBeNull();
  expect(screen.queryByText("Create invoice")).toBeNull();
});
it("saves a lead in the selected company and displays the persisted record", async () => {
  const lead = {
    ...row,
    kind: "Leads",
    stage: "New",
    title: "Aditi",
    details: { contact: "aditi@example.invalid" },
  };
  vi.mocked(operations)
    .mockResolvedValueOnce([])
    .mockResolvedValueOnce(lead)
    .mockResolvedValue([lead]);
  setup("Leads");
  fireEvent.click(await screen.findByText("Create your first lead"));
  fireEvent.change(screen.getByLabelText("Subject"), { target: { value: "Aditi" } });
  fireEvent.change(screen.getByLabelText("Contact / email"), {
    target: { value: "aditi@example.invalid" },
  });
  fireEvent.click(screen.getByText("Save lead"));
  await waitFor(() =>
    expect(operations).toHaveBeenCalledWith(
      "save",
      "org",
      expect.objectContaining({ title: "Aditi", kind: "Leads", revision: 0 }),
    ),
  );
  expect(await screen.findByText("LD-00042 saved.")).toBeInTheDocument();
});
