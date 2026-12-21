import { documentNo, reversedText } from "./model";
import { dateLabel, money, today, type Workspace, type Posted } from "./model";
import { applications } from "./history";
import { bankLedgerPage, reviewPage } from "./accounting";
import { unlinkedJournal } from "./reversal";
import { apPage, arPage } from "./trade";

type Props = {
  data: Workspace;
  selected: Posted;
  open: (d: Posted) => void;
  drill: (
    page: string,
    options: {
      account?: string;
      through?: string;
      fields?: Record<string, string>;
      source?: string;
    },
  ) => void;
};
export function traceRows(docs: Posted[], selected: Posted) {
  const byId = new Map(docs.map((d) => [d.number, d]));
  const base = byId.get(selected.reverses ?? "") ?? selected;
  const invoice = base.allocations ? base : (byId.get(base.applies_to ?? "") ?? base);
  const isTrade = invoice.kind === "Invoice" || invoice.kind === "Purchase";
  let open = 0;
  const docsInOrder = applications(docs, selected).sort(
    (a, b) =>
      a.posting_date.localeCompare(b.posting_date) ||
      a.posted_at.localeCompare(b.posted_at) ||
      (a.number === invoice.number
        ? -1
        : b.number === invoice.number
          ? 1
          : 0) ||
      Number(!!a.reverses) - Number(!!b.reverses) ||
      a.number.localeCompare(b.number),
  );
  const rows = docsInOrder.map((d) => {
    const adjustment =
      d.number === invoice.number
        ? d.amount
        : d.reverses === invoice.number
          ? -d.amount
          : d.applies_to
            ? -d.amount
            : d.reverses
              ? d.amount
              : 0;
    open += adjustment;
    return {
      d,
      open: isTrade && !invoice.allocations ? open : null,
      banks: [
        ...new Set(d.lines.flatMap((l) => (l.bank_no ? [l.bank_no] : []))),
      ],
    };
  });
  return { invoice, isTrade, rows };
}
export function DocumentTrace({ data, selected, drill, open }: Props) {
  const { invoice, isTrade, rows } = traceRows(data.documents, selected);
  const movements = selected.lines.filter((l) => l.bank_no);
  const showBank = (d: Posted, number: string) =>
    drill(bankLedgerPage, {
      account: number,
      through: rows.reduce(
        (end, row) =>
          documentNo(row.d) === documentNo(d) && row.d.posting_date > end
            ? row.d.posting_date
            : end,
        today(),
      ),
      fields: { "Document No.": "=" + documentNo(d) },
    });
  const unlinked = unlinkedJournal(data, selected) && !selected.reversed_by;
  if (!isTrade && !movements.length && rows.length <= 1 && !unlinked)
    return null;
  return (
    <section className="postingTrace">
      {unlinked && (
        <div className="duplicateNotice">
          <strong>Unlinked historical journal</strong>
          <p>
            This posting has no party ledger entry. Check its supporting
            documents before reversing it.
          </p>
          <button
            className="link"
            onClick={() =>
              drill(reviewPage, {
                through:
                  selected.posting_date > today()
                    ? selected.posting_date
                    : today(),
              })
            }
          >
            Accounting Review
          </button>
        </div>
      )}
      {movements.length > 0 && (
        <>
          <h3>Bank movements</h3>
          {movements.map((l) => {
            const bank = data.banks?.find((b) => b.number === l.bank_no);
            const statement = data.statements?.find(
              (s) =>
                s.account === l.bank_no &&
                !s.reopened_at &&
                !!l.entry &&
                s.cleared.includes(l.entry),
            );
            return (
              <button
                key={l.entry ?? l.bank_no}
                className="traceBank"
                onClick={() => showBank(selected, l.bank_no!)}
              >
                <span>
                  {l.bank_no} · {bank?.name}
                  <small>
                    {l.bank_group} → G/L {l.account} · Entry {l.entry}
                  </small>
                </span>
                <span>
                  {statement
                    ? "Cleared " + dateLabel(statement.through_date)
                    : "Uncleared"}
                </span>
                <b>
                  {l.paise > 0 ? "Dr" : "Cr"} ₹{money(Math.abs(l.paise))}
                </b>
              </button>
            );
          })}
        </>
      )}
      {!!invoice.allocations?.length && (
        <>
          <h3>Application history · {invoice.number}</h3>
          <div className="scroll">
            <table className="dayRows">
              <thead><tr><th>Date</th><th>Source</th><th>Invoice</th><th>Reason</th><th>Applied (₹)</th><th>Open after (₹)</th></tr></thead>
              <tbody>{invoice.allocations.map((a,i,list)=>
                <tr key={a.id}><td>{dateLabel(a.posting_date)}</td><td>{a.source}</td><td>{a.invoice}</td><td>{a.reason}</td>
                <td className="num">{money(a.amount)}</td>
                <td className="num">{money(invoice.amount-list.slice(0,i+1).reduce((n,e)=>n+e.amount,0))}</td></tr>
              )}</tbody>
            </table>
          </div>
        </>
      )}
      {(isTrade || rows.length > 1) && (
        <>
          <h3>{isTrade ? "Invoice and applications" : "Related documents"}</h3>
          {isTrade && (
            <div className="traceHeader">
              <span>
                {invoice.number} ·{" "}
                {invoice.reversed_by
                  ? "Reversed"
                  : invoice.remaining === 0
                    ? "Fully applied"
                    : invoice.remaining === invoice.amount
                      ? "Open"
                      : "Partially applied"}
              </span>
              <button
                className="link"
                onClick={() =>
                  drill(invoice.vendor ? apPage : arPage, {
                    source: (invoice.vendor ?? invoice.customer)!,
                  })
                }
              >
                {invoice.vendor ? "Vendor" : "Customer"} ledger
              </button>
            </div>
          )}
          <div className="scroll">
            <table className="dayRows">
              <thead>
                <tr>
                  <th>Posting date</th>
                  <th>Document No.</th>
                  <th>Reversed</th>
                  <th>Type</th>
                  <th>Bank No.</th>
                  <th className="num">Amount (₹)</th>
                  {isTrade && !invoice.allocations && <th className="num">Open after (₹)</th>}
                </tr>
              </thead>
              <tbody>
                {rows.map(({ d, banks, open: remaining }) => (
                  <tr
                    key={d.number}
                    aria-selected={selected.number === d.number}
                  >
                    <td>{dateLabel(d.posting_date)}</td>
                    <td>
                      {d.number === selected.number ? (
                        <strong>{documentNo(d)}</strong>
                      ) : (
                        <button className="link" onClick={() => open(d)}>
                          {documentNo(d)}
                        </button>
                      )}
                    </td>
                    <td>{reversedText(d)}</td>
                    <td>
                      {d.reverses
                        ? "Reversal"
                        : d.kind === "Purchase"
                          ? "Purchase invoice"
                          : d.kind}
                    </td>
                    <td>
                      {banks.length
                        ? banks.map((n) => (
                            <button
                              className="link"
                              key={n}
                              onClick={() => showBank(d, n)}
                            >
                              {n}
                            </button>
                          ))
                        : "—"}
                    </td>
                    <td className="num">{money(d.amount)}</td>
                    {remaining !== null && (
                      <td className="num">{money(remaining)}</td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </section>
  );
}
