import { act } from "react";
import { createRoot } from "react-dom/client";
import { it, vi, expect } from "vitest";
import { Posting } from "./posting";
import { call, type Workspace } from "./model";

vi.mock("./model", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./model")>()),
  call: vi.fn(),
}));

it("previews an invoice and posts the same request only on explicit confirmation", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  Object.assign(HTMLDialogElement.prototype, {
    showModal(this: HTMLDialogElement) {
      this.open = true;
    },
    close(this: HTMLDialogElement) {
      this.open = false;
    },
  });
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const done = vi.fn();
  const data: Workspace = {
    role: "Owner", groups: [], vendors: [],
    periods: [],
    members: [],
    documents: [],
    branches: [],
    series: [],
    students: [
      {
        number: "STU",
        branch: "MAIN",
        name: "Test",
        grade: "X",
        session: "2026",
      },
    ],
    fees: [{ code: "T", name: "Tuition", income: "410" }],
    accounts: [
      { code: "410", purpose: "General", category: "Income", name: "Tuition" },
    ],
  };
  vi.mocked(call)
    .mockResolvedValueOnce({
      branch: "MAIN",
      amount: 115,
      lines: [
        { account: "110", paise: 115 },
        { account: "410", paise: -115 },
      ],
    })
    .mockResolvedValueOnce({ number: "INV-1" });
  try {
    await act(async () =>
      root.render(
        <Posting
          data={data}
          company="school"
          draft={{ kind: "Invoice", student: "STU" }}
          close={() => {}}
          done={done}
        />,
      ),
    );
    const form = host.querySelector("form")!;
    function put(key: string, v: string) {
      (form.elements.namedItem(key) as HTMLInputElement).value = v;
    }
    put("memo", "April");
    put("code1", "T");
    put("amount1", "1.15");
    await act(async () =>
      form.querySelector<HTMLButtonElement>(".primary")!.click(),
    );
    expect(call).toHaveBeenCalledWith(
      "preview",
      "school",
      expect.objectContaining({
        student: "STU",
        lines: [{ fee: "T", amount: 115 }],
      }),
    );
    await act(async () =>
      form.querySelector<HTMLButtonElement>("th button")!.click(),
    );
    expect(call).toHaveBeenCalledTimes(1);
    await act(async () =>
      form.querySelector<HTMLButtonElement>(".primary")!.click(),
    );
    expect(call).toHaveBeenCalledWith(
      "post",
      "school",
      vi.mocked(call).mock.calls[0]![2],
    );
    expect(done).toHaveBeenCalledWith("INV-1");
  } finally {
    await act(async () => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});
