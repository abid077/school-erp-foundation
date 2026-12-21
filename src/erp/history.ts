import { isReversed, type Posted } from "./model";
import { ageInvoices } from "./trade";

// Rebuild open balances from movements effective by cutoff. Filtering the
// visible list must not change applications or the running account balance.
export function atDate(docs: Posted[], cutoff: string) {
  if (!cutoff) return docs;
  const eligible = docs.filter((d) => d.posting_date <= cutoff);
  const open = new Map(
    ageInvoices(eligible, cutoff).map((x) => [x.d.number, x.amount]),
  );
  const reversed = new Map(
    eligible.filter((d) => d.reverses).map((d) => [d.reverses, d.number]),
  );
  return eligible.map((d) => ({
    ...d,
    ...(d.allocations ? {allocations: d.allocations.filter(a=>a.posting_date<=cutoff)} : {}),
    // Reversed is a current audit flag. Balances and applications are as of the cutoff.
    reversed: isReversed(d),
    reversed_by: reversed.get(d.number) ?? null,
    remaining:
      ["Purchase", "Invoice"].includes(d.kind) && !reversed.has(d.number)
        ? (open.get(d.number) ?? 0)
        : null,
  }));
}
// Several documents in a batch can share a timestamp. The first registered
// entry number preserves posting order even across different number series.
export function postingOrder(x: Posted, y: Posted) {
  return x.posting_date.localeCompare(y.posting_date) ||
    (x.lines[0]?.entry != null && y.lines[0]?.entry != null
      ? x.lines[0].entry - y.lines[0].entry : 0) ||
    x.posted_at.localeCompare(y.posted_at) ||
    x.number.localeCompare(y.number);
}

export function balancesByEntry(docs: Posted[], gl: boolean) {
  const totals = new Map<string, number>(),
    entries = new Map<string, number>();
  for (const d of [...docs].sort(postingOrder)) {
    if (!gl && !d.vendor && !d.customer) continue;
    (gl ? d.lines : [{ account: d.control!, paise: d.movement! }]).forEach(
      (l, i) => {
        const key = gl ? l.account :
          d.vendor ? "Vendor/" + d.vendor : "Customer/" + d.customer;
        const amount = (totals.get(key) ?? 0) + l.paise;
        totals.set(key, amount);
        entries.set(d.number + "-" + i, amount);
      },
    );
  }
  return entries;
}
export function applications(docs: Posted[], doc: Posted) {
  const byNo = new Map(docs.map((d) => [d.number, d]));
  const base = byNo.get(doc.reverses ?? "") ?? doc;
  if (base.allocations) {
    const keys = new Set([base.number, ...base.allocations.flatMap(a=>[a.invoice,a.source])]);
    return docs.filter(d=>keys.has(d.number)||keys.has(d.reverses??"")).sort(postingOrder);
  }
  const target = byNo.get(base.applies_to ?? "") ?? base;
  const linked = new Set([
    target.number,
    ...docs.filter((d) => d.applies_to === target.number).map((d) => d.number),
  ]);
  return docs
    .filter((d) => linked.has(d.number) || linked.has(d.reverses ?? ""))
    .sort(postingOrder);
}
