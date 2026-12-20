import { describe, it, expect } from "vitest";
import { balances, paise, money, type Posted } from "./model";

describe("School finance", () => {
  it("converts rupees to integer paise without floating point multiplication", () => {
    expect(paise("1.15")).toBe(115);
    expect(paise("0.5")).toBe(50);
    expect(paise("0.01")).toBe(1);
    expect(money(150000)).toBe("1,500.00");
  });
  it("rejects zero, signs, invalid precision and exponent notation", () => {
    for (const v of ["0.00", "-1", "1.009", "1e4", "NaN", "1,000", ""])
      expect(() => paise(v)).toThrow();
  });
  it("reconciles a split invoice, a partial receipt and a reversal", () => {
    const invoice = {
      customer: "A",
      lines: [
        { account: "AR", paise: 400000 },
        { account: "Tuition", paise: -300000 },
        { account: "Transport", paise: -100000 },
      ],
    } as Posted;
    const receipt = {
      customer: "A",
      lines: [
        { account: "Bank", paise: 250000 },
        { account: "AR", paise: -250000 },
      ],
    } as Posted;
    const report = balances([invoice, receipt], "AR");
    expect(report.customers.get("A")).toBe(150000);
    expect(report.accounts.get("AR")).toEqual({
      debit: 400000,
      credit: 250000,
    });
    expect(
      [...report.accounts.values()].reduce((n, x) => n + x.debit - x.credit, 0),
    ).toBe(0);
    const undo = {
      ...receipt,
      lines: receipt.lines.map((l) => ({ ...l, paise: -l.paise })),
    };
    expect(balances([invoice, receipt, undo], "AR").customers.get("A")).toBe(
      400000,
    );
  });
});
