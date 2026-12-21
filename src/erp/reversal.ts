import { liveApplications } from "./open-items";
import { dateLabel, today, type Posted, type Workspace } from "./model";
import { isControl } from "./trade";

export function unlinkedJournal(data: Workspace, source: Posted) {
  return (
    source.kind === "Journal" &&
    !source.customer &&
    !source.vendor &&
    !source.control &&
    source.lines.some((l) =>
      data.accounts.some((a) => l.account === a.code && isControl(a)),
    )
  );
}

export function appliedDocuments(docs: Posted[], source: Posted) {
  if (source.allocations) {
    const active=new Set(liveApplications(source.allocations).map(a=>a.source));
    return docs.filter(d=>d.number!==source.number && active.has(d.number));
  }
  return docs.filter((d) => d.applies_to === source.number && !d.reversed_by);
}

// Give immediate feedback. The server checks the current state again when posting.
export function reversalIssue(
  data: Workspace,
  source: Posted | undefined,
  date: string,
) {
  if (!source) return "Refresh the workspace to load the original document.";
  if (source.kind === "Reversal") return "Reversal entries cannot be reversed.";
  if (source.reversed_by)
    return "Already reversed by " + source.reversed_by + ".";
  if (
    data.role === "Viewer" ||
    (data.role === "Accountant" &&
      (data.rules?.owner_reverse || data.rules?.require_approval))
  )
    return "Only the owner can reverse this transaction.";
  if (!date) return "Choose a posting date.";
  if (date < source.posting_date)
    return (
      "Choose a date on or after " +
      dateLabel(source.posting_date) +
      ", the original posting date."
    );
  const rules = data.rules;
  if (
    (rules?.allow_from && date < rules.allow_from) ||
    (rules?.allow_to && date > rules.allow_to) ||
    (rules?.allow_future === false && date > today())
  )
    return "Choose a date allowed in Accounting → Posting Rules.";
  if (
    !data.periods.some((p) => p.starts <= date && date <= p.ends && !p.closed)
  )
    return "Choose a date in an open accounting period.";
  if (data.periods.some((p) => p.closed && p.ends >= date))
    return "Reopen later closed periods before reversing on this date.";
  if (source.allocations) {
    if (source.allocations.some(a=>a.posting_date>date))
      return "Choose a date on or after the last application change.";
    if (liveApplications(source.allocations).some(a=>a.id!=="posting/"+source.number))
      return "Unapply the linked entries in Open Entries before reversing this document.";
  }
  const applied = appliedDocuments(data.documents, source);
  if (applied.length)
    return (
      "Reverse the applied " +
      (source.vendor ? "payment" : "receipt") +
      " first · " +
      applied.map((d) => d.number).join(", ")
    );
  const related = new Set(
    data.documents
      .filter((d) => d.applies_to === source.number)
      .map((d) => d.number),
  );
  const later = data.documents.find(
    (d) => d.reverses && related.has(d.reverses) && d.posting_date > date,
  );
  if (later)
    return (
      "Choose a date on or after the reversal of " +
      later.reverses +
      " on " +
      dateLabel(later.posting_date) +
      "."
    );
  const banks = new Set(source.lines.map((l) => l.bank_no).filter(Boolean));
  const closed = data.statements
    ?.filter(
      (s) => !s.reopened_at && banks.has(s.account) && date <= s.through_date,
    )
    .sort((a, b) => b.through_date.localeCompare(a.through_date))[0];
  if (closed)
    return (
      closed.account +
      " is reconciled through " +
      dateLabel(closed.through_date) +
      ". Choose a later date."
    );
  return "";
}
