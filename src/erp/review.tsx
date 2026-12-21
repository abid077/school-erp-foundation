import { documentNo, reversedText } from "./model";
import { useEffect, useState } from "react";
import {
  ArrowRight,
  CheckCircle2,
  AlertTriangle,
  Download,
  Lock,
  RefreshCw,
  Printer,
} from "lucide-react";
import {
  call,
  dateLabel,
  money,
  message,
  today,
  type Workspace,
  type Posted,
} from "./model";
import { Dialog, exportRows } from "./controls";
import { apPage, arPage, glPage, reconciliation, agingPage } from "./trade";
import {
  bankCheckPage,
  bankLedgerPage,
  bankPage,
  reviewPage,
} from "./accounting";
import { tb } from "./reports";

export type ReviewResult = {
  date: string;
  documents: number;
  lines: number;
  debits: number;
  credits: number;
  receipts: number;
  reversals: number;
  statements: number;
  controls: {
    code: string;
    name: string;
    purpose: string;
    gl: number;
    ledger: number;
    outstanding: number | null;
    adjustments?: number | null;
  }[];
  differences: number;
  can_close: boolean;
  issues: {
    area: string;
    document: string | null;
    account: string | null;
    reason: string;
  }[];
};
type Props = {
  company: string;
  data: Workspace;
  initial: string;
  drill: (
    p: string,
    f: {
      from?: string;
      through?: string;
      account?: string;
      source?: string;
      view?: string;
    },
  ) => void;
  open: (d: Posted) => void;
  done: (note: string) => void;
  go: (page: string) => void;
};
const columns = [
  "G/L No.",
  "Control account",
  "G/L balance (₹)",
  "Ledger (₹)",
  "Open invoices (₹)",
  "Other open entries (₹)",
  "G/L difference (₹)",
  "Open difference (₹)",
];
const value = (n: number | null) => (n === null ? "—" : money(n));
export function AccountingReview({
  company,
  data,
  initial,
  drill,
  open,
  done,
  go,
}: Props) {
  const [day, setDay] = useState(initial || today());
  const [report, setReport] = useState<ReviewResult>(),
    [error, fail] = useState(""),
    [confirm, ask] = useState(false),
    [busy, wait] = useState(false);
  useEffect(() => {
    let current = true;
    setReport(undefined);
    fail("");
    ask(false);
    if (day)
      call<ReviewResult>("book_review", company, { through: day })
        .then((r) => {
          if (current) setReport(r);
        })
        .catch((e) => {
          if (current) fail(message(e));
        });
    return () => {
      current = false;
    };
  }, [company, day, data]);
  const r = report?.date === day ? report : undefined;
  const period = data.periods.find((p) => p.starts <= day && p.ends >= day);
  const atEnd = period?.ends === day;
  const showClose = data.role === "Owner" && period && !period.closed && atEnd;
  const earlierOpen = showClose
    ? data.periods.filter((p) => !p.closed && p.ends < day)
        .sort((a, b) => a.ends.localeCompare(b.ends))[0]
    : undefined;
  const currentDocs = new Map(
    data.documents
      .filter((d) => d.posting_date <= day)
      .map((d) => [d.number, d]),
  );
  const outdated = !!r && currentDocs.size !== r.documents;
  const drafts =
    data.batches?.filter(
      (b) =>
        b.state !== "Posted" &&
        (b.payload.rows.some((row) => (row.date || b.payload.date) <= day) ||
          b.payload.date <= day),
    ) ?? [];
  async function closePeriod() {
    if (busy || error || !period || !r?.can_close || !showClose || earlierOpen || outdated)
      return;
    wait(true);
    try {
      await call("lock", company, {
        starts: period.starts,
        closed: true,
        review: r,
      });
      ask(false);
      setReport(undefined);
      done("Period closed through " + dateLabel(day) + ".");
    } catch (e) {
      fail(message(e));
      ask(false);
    } finally {
      wait(false);
    }
  }
  function download() {
    if (!r) return;
    exportRows(reviewPage + " " + day, [
      ["Through", day],
      ["Documents", String(r.documents)],
      ["G/L lines", String(r.lines)],
      ["Total debits (INR)", r.debits / 100],
      ["Total credits (INR)", r.credits / 100],
      [],
      columns,
      ...r.controls.map((x) => [
        x.code,
        x.name,
        x.gl / 100,
        x.ledger / 100,
        x.outstanding === null ? "" : x.outstanding / 100,
        x.adjustments == null ? "" : x.adjustments / 100,
        (x.gl - x.ledger) / 100,
        x.outstanding === null
          ? ""
          : (x.ledger - x.outstanding - (x.adjustments ?? 0)) / 100,
      ]),
      [],
      ["Area", "Document No.", "Reversed", "Account", "Reason"],
      ...r.issues.map((i) => {
        const d = i.document ? currentDocs.get(i.document) : undefined;
        return [
          i.area,
          d ? documentNo(d) : (i.document ?? ""),
          d ? reversedText(d) : "",
          i.account ?? "",
          i.reason,
        ];
      }),
    ]);
  }
  return (
    <section className="accountReview">
      <div className="command">
        <button
          onClick={() => {
            setReport(undefined);
            fail("");
            done("");
          }}
          disabled={busy}
        >
          <RefreshCw />
          Refresh
        </button>
        <button disabled={!r} onClick={download}>
          <Download />
          Export CSV
        </button>
        <button disabled={!r} onClick={() => window.print()}>
          <Printer />
          Print
        </button>
        <button onClick={() => go("Accounting Periods")}>
          Accounting Periods
        </button>
        {showClose && (
          <button
            className="primary"
            disabled={!r?.can_close || busy || outdated || !!earlierOpen || !!error}
            onClick={() => ask(true)}
          >
            <Lock />
            Close period
          </button>
        )}
      </div>
      <div className="reportFilters">
        <label>
          Review through
          <input
            type="date"
            value={day}
            onChange={(e) => setDay(e.target.value)}
          />
        </label>
        <label>
          Period end
          <select
            value={atEnd ? day : ""}
            onChange={(e) => setDay(e.target.value)}
          >
            <option value="" disabled>
              Choose a period…
            </option>
            {data.periods.map((p) => (
              <option key={p.starts} value={p.ends}>
                {dateLabel(p.ends)} · {p.closed ? "Closed" : "Open"}
              </option>
            ))}
          </select>
        </label>
        {day !== today() && (
          <button className="link" onClick={() => setDay(today())}>
            Today
          </button>
        )}
      </div>
      {earlierOpen && (
        <p role="status">
          Close earlier periods first to protect opening balances.{" "}
          <button className="link" onClick={() => setDay(earlierOpen.ends)}>
            Review period ending {dateLabel(earlierOpen.ends)} <ArrowRight />
          </button>
        </p>
      )}
      {error && <p role="alert">{error}</p>}
      {!day ? (
        <p>Choose a review date.</p>
      ) : !r && !error ? (
        <p role="status">Checking entries and balances…</p>
      ) : null}
      {r && (
        <>
          <div
            className={
              "reviewBanner " + (!r.can_close || outdated ? "attention" : "")
            }
          >
            {!r.can_close || outdated ? <AlertTriangle /> : <CheckCircle2 />}
            <div>
              <strong>
                {outdated
                  ? "Refresh the workspace before reviewing"
                  : !r.can_close
                    ? "Resolve ledger differences before closing"
                    : period?.closed
                      ? "Period closed · ledger checks passed"
                      : "Ledger checks passed"}
              </strong>
              <small>
                {dateLabel(day)} · {r.documents} documents · {r.lines} G/L lines
                · {r.receipts} applications · {r.reversals} reversals ·{" "}
                {r.statements} active statements
              </small>
            </div>
            <button
              className="link"
              onClick={() => drill(tb, { from: "", through: day })}
            >
              Trial Balance <ArrowRight />
            </button>
          </div>
          <div className="reviewTotals">
            {[
              ["Debits", money(r.debits)],
              ["Credits", money(r.credits)],
              ["Trial balance difference", money(r.debits - r.credits)],
              ["Control differences", String(r.differences)],
              ["Exceptions", String(r.issues.length)],
            ].map(([title, total]) => (
              <div key={title}>
                <small>{title}</small>
                <strong>{total}</strong>
              </div>
            ))}
          </div>
          <h3>Control accounts</h3>
          <div className="scroll">
            <table className="dayRows">
              <thead>
                <tr>
                  {columns.map((h, i) => (
                    <th className={i > 1 ? "num" : ""} key={h}>
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {r.controls.map((x) => {
                  const ledger =
                    x.purpose === "Bank"
                      ? bankLedgerPage
                      : x.purpose === "Payable"
                        ? apPage
                        : arPage;
                  const bank = x.purpose === "Bank";
                  const check = () =>
                    drill(bank ? bankCheckPage : reconciliation, {
                      through: day,
                    });
                  const gl = () =>
                    drill(glPage, { account: x.code, through: day });
                  const link = (openOnly: boolean) =>
                    drill(ledger, {
                      through: day,
                      ...(bank ? { source: x.code } : { account: x.code }),
                      ...(openOnly ? { view: "Open entries" } : {}),
                    });
                  return (
                    <tr key={x.code}>
                      <td>
                        <button className="link" onClick={gl}>
                          {x.code}
                        </button>
                      </td>
                      <td>{x.name}</td>
                      <td className="num">
                        <button className="link" onClick={gl}>
                          {money(x.gl)}
                        </button>
                      </td>
                      <td className="num">
                        <button className="link" onClick={() => link(false)}>
                          {money(x.ledger)}
                        </button>
                      </td>
                      <td className="num">
                        {x.outstanding !== null ? (
                          <button className="link" onClick={() => link(true)}>
                            {value(x.outstanding)}
                          </button>
                        ) : (
                          "—"
                        )}
                      </td>
                      <td className="num">
                        {x.adjustments == null ? (
                          "—"
                        ) : (
                          <button className="link" onClick={() => link(false)}>
                            {money(x.adjustments)}
                          </button>
                        )}
                      </td>
                      <td className="num">
                        <button
                          className={x.gl !== x.ledger ? "reviewBad" : "link"}
                          onClick={check}
                        >
                          {money(x.gl - x.ledger)}
                        </button>
                      </td>
                      <td className="num">
                        {x.outstanding !== null ? (
                          <button
                            className={
                              x.ledger !== x.outstanding + (x.adjustments ?? 0)
                                ? "reviewBad"
                                : "link"
                            }
                            onClick={check}
                          >
                            {money(
                              x.ledger - x.outstanding - (x.adjustments ?? 0),
                            )}
                          </button>
                        ) : (
                          "—"
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <small>
            All amounts in INR through the review date. Payables are shown as
            positive amounts owed. Select any balance to open its entries.
          </small>
          <h3>Exceptions · {r.issues.length}</h3>
          {!r.issues.length ? (
            <p>
              No document, application, bank statement or reversal exceptions
              found.
            </p>
          ) : (
            <div className="scroll">
              <table className="dayRows">
                <thead>
                  <tr>
                    <th>Check</th>
                    <th>Document No.</th>
                    <th>Reversed</th>
                    <th>Account</th>
                    <th>Finding</th>
                    <th>Review</th>
                  </tr>
                </thead>
                <tbody>
                  {r.issues.map((x, i) => {
                    const d = x.document ? currentDocs.get(x.document) : null;
                    return (
                      <tr key={i}>
                        <td>{x.area}</td>
                        <td>
                          {d ? (
                            <button className="link" onClick={() => open(d)}>
                              {documentNo(d)}
                            </button>
                          ) : (
                            (x.document ?? "—")
                          )}
                        </td>
                        <td>{d ? reversedText(d) : "—"}</td>
                        <td>{x.account ?? "—"}</td>
                        <td className="finding">{x.reason}</td>
                        <td>
                          <button
                            className="link"
                            onClick={() =>
                              x.area === "Bank statement"
                                ? drill(bankPage, { account: x.account ?? "" })
                                : x.area === "Control entry"
                                  ? drill(reconciliation, { through: day })
                                  : d
                                    ? open(d)
                                    : drill(glPage, { through: day })
                            }
                          >
                            {x.area === "Bank statement"
                              ? "Bank reconciliation"
                              : x.area === "Control entry"
                                ? "Reconcile"
                                : "View entries"}{" "}
                            <ArrowRight />
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
          <div className="reviewLinks">
            <button onClick={() => go("Journal Batches")}>
              Unposted batches · {drafts.length}
            </button>
            <button onClick={() => drill(agingPage, { through: day })}>
              Aged balances
            </button>
            <button onClick={() => go(bankPage)}>Reconcile bank</button>
            <button onClick={() => drill(bankCheckPage, { through: day })}>
              Bank controls
            </button>
          </div>
          <small>
            The book balance includes uncleared bank entries. Check them and any
            unposted batches separately before closing.
          </small>
          {confirm && period && (
            <Dialog
              title="Close accounting period?"
              close={() => ask(false)}
              locked={busy}
            >
              <p>
                Closing {dateLabel(period.starts)} – {dateLabel(period.ends)}{" "}
                prevents new postings and reversals dated in this period. An
                owner can reopen it in Accounting Periods.
              </p>
              {drafts.length > 0 && (
                <p role="alert">
                  {drafts.length} unposted batch(es) dated on or before this
                  cutoff. Check their posting dates before closing.
                </p>
              )}
              <footer>
                <button onClick={() => ask(false)} disabled={busy}>
                  Cancel
                </button>
                <button
                  className="primary"
                  disabled={busy}
                  onClick={closePeriod}
                >
                  Confirm close
                </button>
              </footer>
            </Dialog>
          )}
        </>
      )}
    </section>
  );
}
