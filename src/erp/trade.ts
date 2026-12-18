import { type Account, type Posted } from "./model";

export const glPage = "General Ledger Entries";
export const arPage = "Customer Ledger Entries";
export const apPage = "Vendor Ledger Entries";
export const reconciliation = "Control Account Reconciliation";
export const tradeGroups = "Posting Groups";
export const agingPage = "Aged Balances";
export const isControl = (a: Account) =>
  ["Receivable", "Payable"].includes(a.purpose);
export const partyOf = (d: Posted) =>
  d.vendor ? "Vendor" : d.student ? "Customer" : "G/L Account";
export const dateText = (date: string) => date.split("-").reverse().join("-");
export const kindText = (d: Posted) =>
  d.kind === "Purchase" ? "Invoice" : d.kind === "Receipt" ? "Payment" : d.kind;
export const isOpen = (d: Posted) => (d.remaining ?? 0) > 0;
export const overdue = (d: Posted, day: string) =>
  isOpen(d) && !!d.due_date && d.due_date < day;

export function reconcile(accounts: Account[], docs: Posted[]) {
  return accounts.filter(isControl).map((a) => {
    const factor = a.purpose === "Receivable" ? 1 : -1;
    let gl = 0,
      subledger = 0,
      outstanding = 0;
    const exceptions: Posted[] = [];
    for (const d of docs) {
      const matches = d.lines.filter((l) => l.account === a.code);
      const booked = matches.reduce((sum, l) => sum + l.paise, 0);
      const movement = d.control === a.code ? (d.movement ?? 0) : 0;
      gl += booked * factor;
      subledger += movement * factor;
      if (d.control === a.code) outstanding += d.remaining ?? 0;
      if (booked !== movement || (matches.length > 0 && !movement))
        exceptions.push(d);
    }
    return { a, gl, subledger, outstanding, exceptions };
  });
}

// Reconstruct balances at the cutoff. Later applications or reversals must not
// change a report for an earlier date.
export function ageInvoices(docs: Posted[], cutoff: string) {
  const through = docs.filter((d) => d.posting_date <= cutoff);
  const reversed = new Set(through.map((d) => d.reverses).filter(Boolean));
  const applied = new Map<string, number>();
  for (const d of through)
    if (d.applies_to && !reversed.has(d.number)) {
      applied.set(d.applies_to, (applied.get(d.applies_to) ?? 0) + d.amount);
    }
  return through
    .filter(
      (d) =>
        ["Invoice", "Purchase"].includes(d.kind) && !reversed.has(d.number),
    )
    .map((d) => {
      const amount = d.amount - (applied.get(d.number) ?? 0);
      const days = Math.round(
        (Date.parse(cutoff) - Date.parse(d.due_date || d.posting_date)) /
          86400000,
      );
      const bucket =
        days <= 0 ? 0 : days <= 30 ? 1 : days <= 60 ? 2 : days <= 90 ? 3 : 4;
      return { d, amount, days, bucket };
    })
    .filter((x) => x.amount > 0);
}
