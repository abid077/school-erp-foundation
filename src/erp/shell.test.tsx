import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import { greeting } from "./finance";
import { call, type Workspace } from "./model";
import { home } from "./navigation";
import { pageAt, pagePath, pagesFor } from "./shell";
import { RoleCenter } from "./workspace";

vi.mock("./model", async (original) => ({
  ...(await original<typeof import("./model")>()),
  call: vi.fn(),
}));

const books = (role: Workspace["role"]): Workspace => ({
  role,
  documents: [],
  customers: [{ number: "CUS-1", name: "Asha Rao", posting_group: "AR", terms: 0 }],
  vendors: [],
  periods: [],
  series: [],
  members: [],
  groups: [{ code: "AR", account: "110300", name: "Receivables", party: "Customer" }],
  accounts: [
    { code: "110300", name: "Receivables", category: "Asset", purpose: "Receivable" },
    { code: "210100", name: "Payables", category: "Liability", purpose: "Payable" },
  ],
});
async function open(role: Workspace["role"] = "Owner") {
  vi.mocked(call).mockReset().mockResolvedValue(books(role));
  const view = render(
    <RoleCenter company={{ id: "school", name: "School" }} userName="Asha" userId="1" />,
  );
  await act(async () => {});
  return {
    ...view,
    page: () => view.container.querySelector("main")?.dataset["screen"],
    nav: within(screen.getByRole("navigation", { name: "Departments" })),
  };
}
async function back(path: string) {
  await act(async () => {
    window.history.replaceState(null, "", path);
    window.dispatchEvent(new PopStateEvent("popstate"));
  });
}
beforeEach(() => {
  localStorage.clear();
  Object.assign(HTMLDialogElement.prototype, {
    showModal(this: HTMLDialogElement) {
      this.open = true;
    },
    close(this: HTMLDialogElement) {
      this.open = false;
    },
  });
});

it("gives every page a unique address that leads back to it", () => {
  const pages = pagesFor("Owner");
  expect(new Set(pages.map(pagePath)).size).toBe(pages.length);
  for (const page of pages) expect(pageAt(pagePath(page))).toBe(page);
  expect(pageAt("#access_token=abc")).toBeUndefined();
  expect(pageAt("#/not-a-page")).toBeUndefined();
});

it("opens the page in the address and follows Back", async () => {
  window.history.replaceState(null, "", "#/trial-balance");
  const { page, nav } = await open();
  expect(page()).toBe("Trial Balance");
  fireEvent.click(nav.getAllByText("Day Book")[0]!);
  expect(page()).toBe("Day Book");
  expect(window.location.hash).toBe("#/day-book");
  await back("#/trial-balance");
  expect(page()).toBe("Trial Balance");
});

it("closes an open window on Back and stays on the page", async () => {
  window.history.replaceState(null, "", "#/customers");
  const { page } = await open();
  fireEvent.click(screen.getByText("CUS-1"));
  expect(screen.getByRole("dialog")).toBeInTheDocument();
  await back("#/");
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(page()).toBe("Customers");
  expect(window.location.hash).toBe("#/customers");
});

it("asks before Back drops unsaved work", async () => {
  window.history.replaceState(null, "", "#/customers");
  const { page, container } = await open();
  container.querySelector("main")!.setAttribute("data-unsaved", "true");
  const ask = vi.spyOn(window, "confirm").mockReturnValue(false);
  await back("#/");
  expect(ask).toHaveBeenCalledOnce();
  expect(page()).toBe("Customers");
  expect(window.location.hash).toBe("#/customers");
  ask.mockRestore();
});

it("does not open an owner page from an address for a viewer", async () => {
  window.history.replaceState(null, "", "#/posting-rules");
  const { page } = await open("Viewer");
  expect(page()).toBe(home);
  expect(screen.queryByLabelText("Create")).toBeNull();
});

it("keeps favourites for the same person and company", async () => {
  window.history.replaceState(null, "", "#/trial-balance");
  const first = await open();
  fireEvent.click(screen.getByLabelText("Favourite this page"));
  expect(first.nav.getByText("Favourites")).toBeInTheDocument();
  first.unmount();
  const second = await open();
  expect(second.nav.getByText("Favourites")).toBeInTheDocument();
});

it("hands a name that is not a page to the ledger search", async () => {
  await open();
  fireEvent.keyDown(window, { key: "k", ctrlKey: true });
  const input = screen.getByRole("searchbox", { name: "Tell Me" });
  fireEvent.change(input, { target: { value: "asha" } });
  fireEvent.keyDown(input, { key: "Enter" });
  const lookup = screen.getByRole("dialog", { name: "Ledger search" });
  expect(lookup).toHaveTextContent("Asha Rao");
});

it("greets by the time of day", () => {
  expect([8, 13, 20].map(greeting)).toEqual(["Good morning", "Good afternoon", "Good evening"]);
});
