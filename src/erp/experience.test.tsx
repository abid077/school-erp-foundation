import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { Campus } from "./campus";
import { useDisplay, Loading } from "./experience";

function Sample() {
  const display = useDisplay();
  return (
    <main className={display.className}>
      {display.motion}
      {display.density}
      <Campus />
      <Loading />
    </main>
  );
}
it("saves motion and density across visits, separately from the campus illustration", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const storage = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => storage.set(key, value),
  });
  const host = document.createElement("div");
  const root = createRoot(host);
  const control = (name: string) =>
    host.querySelector<HTMLButtonElement>('[aria-label="' + name + '"]')!;
  const names = ["Reduce motion", "Compact tables", "Night illustration"];
  try {
    await act(async () => root.render(<Sample />));
    expect(host.querySelector("[role=status]")?.textContent).toMatch(
      /Loading workspace/,
    );
    for (const name of names) {
      await act(async () => control(name).click());
      expect(control(name).getAttribute("aria-pressed")).toBe("true");
    }
    expect(host.querySelector(".campus.dusk")).toBeTruthy();
    await act(async () => root.render(null));
    await act(async () => root.render(<Sample />));
    expect(host.querySelector("main.still.dense")).toBeTruthy();
    expect(control(names[2]!).getAttribute("aria-pressed")).toBe("false");
  } finally {
    await act(async () => root.unmount());

    vi.unstubAllGlobals();
  }
});
