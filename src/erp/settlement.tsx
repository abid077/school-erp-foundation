import { capacityAt } from "./open-items";
import {
  dateLabel,
  today,
  money,
  type Workspace,
  type Posted,
  type Preview,
  type Body,
} from "./model";

// A later void can restore today's outstanding amount without restoring the
// capacity on an earlier date. Group same-day entries just like the database.
export function availableAmounts(docs: Posted[], day: string) {
  const eventDates = new Map<string, Map<string, number>>();
  const byId = new Map(docs.map((d) => [d.number, d]));
  for (const d of docs) {
    const invoice =
      d.applies_to ?? (d.reverses ? byId.get(d.reverses)?.applies_to : null);
    if (!invoice) continue;
    const events = eventDates.get(invoice) ?? new Map<string, number>();
    const when = d.posting_date > day ? d.posting_date : day;
    events.set(
      when,
      (events.get(when) ?? 0) + (d.reverses ? -d.amount : d.amount),
    );
    eventDates.set(invoice, events);
  }
  const capacity = new Map<string, number>();
  for (const d of docs) {
    if (!d.remaining || day < d.posting_date || d.reversed_by) continue;
    if (d.allocations) {
      const value = Math.min(d.remaining, capacityAt(d,day));
      if (value>0) capacity.set(d.number,value);
      continue;
    }
    let left = d.amount,
      available = d.remaining;
    const dates = eventDates.get(d.number);
    if (dates)
      for (const key of [...dates.keys()].sort()) {
        left -= dates.get(key)!;
        available = Math.min(left, available);
      }
    if (available > 0) capacity.set(d.number, available);
  }
  return capacity;
}
export function dateIssue(data: Workspace, day: string, accounts: string[]) {
  if (!day) return "Choose a posting date.";
  const rules = data.rules;
  if (rules?.allow_future === false && day > today())
    return "Future dates are disabled in Posting Rules.";
  if (
    (rules?.allow_from && day < rules.allow_from) ||
    (rules?.allow_to && day > rules.allow_to)
  )
    return "Choose a date inside the posting window.";
  if (
    data.periods.length &&
    !data.periods.some((p) => !p.closed && p.starts <= day && p.ends >= day)
  )
    return "Choose a date in an open accounting period.";
  if (data.periods.some((p) => p.closed && p.ends >= day))
    return "Reopen later closed periods before posting on this date.";
  const closed = data.statements
    ?.filter(
      (s) =>
        !s.reopened_at && accounts.includes(s.account) && s.through_date >= day,
    )
    .sort((a, b) => b.through_date.localeCompare(a.through_date))[0];
  return closed
    ? closed.account +
        " is reconciled through " +
        dateLabel(closed.through_date) +
        ". Choose a later posting date."
    : "";
}
export function reviewedBody(
  body: Body,
  result: Preview,
  confirmed: boolean,
): Body {
  if (result.duplicate && !confirmed)
    throw Error("Confirm that this is a separate transaction.");
  return {
    ...body,
    ...(result.review_key ? { review_key: result.review_key } : {}),
    ...(result.duplicate ? { confirm_duplicate: result.duplicate } : {}),
  };
}
export function DuplicateCheck({
  number,
  confirmed,
  set,
}: {
  number: string;
  confirmed: boolean;
  set: (v: boolean) => void;
}) {
  return (
    <div className="duplicateNotice">
      <strong>Possible duplicate · {number}</strong>
      <p>
        A posted document has the same date, description, amount and posting
        lines.
      </p>
      <label className="inlineCheck">
        <input
          type="checkbox"
          checked={confirmed}
          onChange={(e) => set(e.target.checked)}
        />
        I checked {number} and this is a separate transaction.
      </label>
    </div>
  );
}
export function ApplicationsPreview({ items }: { items: Preview[] }) {
  const rows = items.flatMap((x) => (x.application ? [x.application] : []));
  if (!rows.length) return null;
  return (
    <>
      <h3>Invoice application</h3>
      <div className="scroll">
        <table className="dayRows">
          <thead>
            <tr>
              <th>Invoice No.</th>
              <th>Original (₹)</th>
              <th>Open before (₹)</th>
              <th>Applied (₹)</th>
              <th>Open after (₹)</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.number}>
                <td>{r.number}</td>
                <td className="num">{money(r.original)}</td>
                <td className="num">{money(r.before)}</td>
                <td className="num">{money(r.before - r.after)}</td>
                <td className="num">
                  <strong>{money(r.after)}</strong>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {rows.some((r) => r.available < r.before) && (
        <small>
          Available amounts reflect payment and reversal dates. Open balances
          include all posted applications.
        </small>
      )}
    </>
  );
}
