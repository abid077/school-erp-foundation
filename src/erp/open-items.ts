import type { Posted, Allocation } from "./model";

export const openPage = "Open Entries";

export function liveApplications(events: Allocation[]) {
  const undone = new Set(events.map((a) => a.undoes));
  return events.filter((a) => a.amount > 0 && !undone.has(a.id));
}

export function usedAt(d: Posted, cutoff = "") {
  return (d.allocations ?? []).reduce(
    (n, a) => n + (!cutoff || a.posting_date <= cutoff ? a.amount : 0),
    0,
  );
}

// Signed like the party entry. A credit on a customer or debit on a vendor
// can settle invoices. Other journals remain on the statement as adjustments.
export function openMovement(d: Posted) {
  if (d.reverses || d.reversed_by) return 0;
  if (d.kind === "Invoice" || d.kind === "Purchase")
    return (d.vendor ? -1 : 1) * (d.remaining ?? 0);
  if (!d.movement || (!d.allocations && d.kind !== "Journal")) return 0;
  return d.movement - Math.sign(d.movement) * usedAt(d);
}

export function capacityAt(d: Posted, day: string) {
  if (!day || d.posting_date > day || d.reversed_by || d.reverses) return 0;
  const daily = new Map<string, number>();
  for (const a of d.allocations ?? []) {
    const key = a.posting_date < day ? day : a.posting_date;
    daily.set(key, (daily.get(key) ?? 0) + a.amount);
  }
  let available = d.amount,
    left = d.amount;
  for (const key of [...daily.keys()].sort()) {
    left -= daily.get(key)!;
    available = Math.min(left, available);
  }
  return Math.max(available, 0);
}

export function creditSource(d: Posted) {
  return (
    ["Journal", "Receipt", "Payment"].includes(d.kind) && openMovement(d) * (d.vendor ? -1 : 1) < 0
  );
}

// The target is an open invoice or an opposite journal, such as an opening balance.
export function compatible(source: Posted, invoice: Posted) {
  return (
    creditSource(source) &&
    [source.vendor ? "Purchase" : "Invoice", "Journal"].includes(invoice.kind) &&
    openMovement(invoice) * (source.vendor ? -1 : 1) > 0 &&
    source.control === invoice.control &&
    source.posting_group === invoice.posting_group &&
    (source.customer ?? null) === (invoice.customer ?? null) &&
    (source.vendor ?? null) === (invoice.vendor ?? null)
  );
}
