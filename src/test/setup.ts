import "@testing-library/jest-dom/vitest";

// Node 25 and later define their own localStorage. It is undefined without a
// file and hides the one that jsdom provides, so put the browser one back.
const { jsdom } = globalThis as unknown as { jsdom: { window: Window } };
Object.defineProperty(globalThis, "localStorage", {
  configurable: true,
  value: jsdom.window.localStorage,
});

Object.defineProperty(window, "scrollTo", {
  writable: true,
  value: () => {},
});

Object.defineProperty(window, "matchMedia", {
  writable: true,
  value: (query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addListener: () => {},
    removeListener: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: () => {},
  }),
});

// Pages have their own address. Start every test from the home address.
beforeEach(() => window.history.replaceState(null, "", "/"));
