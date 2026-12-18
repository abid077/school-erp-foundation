import { documentNo, reversedText } from "./model";
import { postingAccounts } from "./accounting";
import { useState } from "react";
import { Check, Download, History, RotateCcw } from "lucide-react";
import { bankRows, signedAmount, type Statement } from "./accounting";
import {
  money,
  message,
  today,
  named,
  call,
  dateLabel,
  type Workspace,
  type Posted,
} from "./model";
import { Dialog, exportRows } from "./controls";

export function Bank({
  data,
  company,
  initial,
  done,
  open,
}: {
  data: Workspace;
  company: string;
  initial: string;
  done: (m: string) => void;
  open: (d: Posted) => void;
}) {
  const banks = postingAccounts(data).filter((a) => a.purpose === "Bank");
  const [account, choose] = useState(
    banks.some((a) => a.code === initial) ? initial : (banks[0]?.code ?? ""),
  );
  const [date, cutoff] = useState(today),
    [amount, setAmount] = useState("");
  const [selection, select] = useState<number[]>([]),
    [error, warn] = useState(""),
    [busy, wait] = useState(false);
  const [inspect, show] = useState<Statement>(),
    [confirm, ask] = useState<"finish" | "reopen">();
  const [q, find] = useState("");
  const { statements, lines, book, last, unmatched } = bankRows(
    data,
    account,
    date,
  );
  const start = last?.closing ?? 0,
    closing = signedAmount(amount);
  const selected = new Set(selection);
  const checked = unmatched.filter((l) => selected.has(l.id));
  const balance = checked.reduce((n, l) => n + l.amount, start);
  const diff = closing === null ? null : closing - balance;
  const allowed =
    data.role !== "Viewer" &&
    (data.role === "Owner" || !data.rules?.owner_reconcile);
  const validDate = date && (!last || last.through_date < date);
  const valid =
    allowed && validDate && diff === 0 && selection.length === checked.length;
  const reset = () => {
    select([]);
    setAmount("");
    find("");
    warn("");
  };
  const matches = unmatched.filter((l) =>
    [documentNo(l.d), l.d.number, reversedText(l.d), l.d.memo, money(l.amount)]
      .join(" ")
      .toLowerCase()
      .includes(q.toLowerCase().trim()),
  );
  function statementRows(x: Statement) {
    const cleared = new Set(x.cleared),
      pending = new Set(x.outstanding);
    return lines
      .filter((l) => cleared.has(l.id) || pending.has(l.id))
      .map((l) => [
        l.d.posting_date,
        documentNo(l.d),
        reversedText(l.d),
        l.d.kind,
        l.d.memo,
        l.amount / 100,
        cleared.has(l.id) ? "Cleared" : "Outstanding",
      ]);
  }
  async function submit() {
    if (busy || !confirm) return;
    const undo = confirm === "reopen";
    if (!undo && !valid) return;
    wait(true);
    warn("");
    try {
      await call(
        undo ? "bank_reopen" : "bank_finish",
        company,
        undo
          ? { account, id: inspect?.id }
          : {
              id: crypto.randomUUID(),
              account,
              through: date,
              entries: selection,
              previous: last?.id ?? null,
              closing,
              book,
            },
      );
      reset();
      show(undefined);
      done(
        undo
          ? "Statement reopened. Cleared entries are available again."
          : "Bank statement reconciled.",
      );
    } catch (e) {
      warn(message(e));
    } finally {
      ask(undefined);
      wait(false);
    }
  }
  if (!banks.length)
    return (
      <p>
        Create a bank account under Accounting → Bank Accounts to start
        reconciliation.
      </p>
    );
  return (
    <section className="financeBook bankSheet">
      <p>
        Match entries to your bank statement. Unchecked entries carry forward.
        This does not post a journal.
      </p>
      <div className="reportFilters">
        <label>
          Bank account
          <select
            value={account}
            onChange={(e) => {
              choose(e.target.value);
              reset();
            }}
          >
            {banks.map((a) => (
              <option key={a.code} value={a.code}>
                {named(a)}
              </option>
            ))}
          </select>
        </label>
        <label>
          Statement ending date
          <input
            type="date"
            value={date}
            onChange={(e) => {
              cutoff(e.target.value);
              select([]);
              warn("");
            }}
          />
        </label>
        {allowed && (
          <label>
            Closing balance (₹)
            <input
              inputMode="decimal"
              placeholder="As per bank statement"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
            />
          </label>
        )}
        {allowed && (
          <button
            className="primary"
            disabled={!valid || busy}
            onClick={() => ask("finish")}
          >
            <Check />
            Finish reconciliation
          </button>
        )}
      </div>
      <p className="reportCaption">
        {last
          ? "Last reconciled on " + dateLabel(last.through_date)
          : "First statement · Start at zero and include any opening bank balance entry."}
      </p>
      {!validDate && (
        <p role="alert">
          Select an ending date after the latest completed statement.
        </p>
      )}
      {amount && closing === null && (
        <p role="alert">
          Enter a signed amount in rupees with up to two decimal places.
        </p>
      )}
      {error && <p role="alert">{error}</p>}
      <div className="bookTotals">
        <span>
          Previous statement<strong>₹{money(start)}</strong>
        </span>
        <span>
          Book balance<strong>₹{money(book)}</strong>
        </span>
        <span>
          Cleared balance<strong>₹{money(balance)}</strong>
        </span>
        <span>
          Outstanding in books<strong>₹{money(book - balance)}</strong>
        </span>
        <span>
          Difference
          <strong className={diff ? "bad" : "good"}>
            {diff === null ? "–" : "₹" + money(diff)}
          </strong>
        </span>
      </div>
      <div className="activityTitle">
        <h2>
          Bank entries · {checked.length} of {unmatched.length} selected
        </h2>
        <input
          type="search"
          value={q}
          placeholder="Search entries"
          aria-label="Search bank entries"
          onChange={(e) => find(e.target.value)}
        />
      </div>
      <div className="scroll">
        <table className="dayRows">
          <thead>
            <tr>
              <th>Clear</th>
              <th>Posting Date</th>
              <th>Document No.</th>
              <th>Reversed</th>
              <th>Type</th>
              <th>Description</th>
              <th className="num">Money In</th>
              <th className="num">Money Out</th>
            </tr>
          </thead>
          <tbody>
            {matches.map(({ id, d, amount }) => (
              <tr key={id} aria-selected={selected.has(id)}>
                <td>
                  <input
                    type="checkbox"
                    disabled={!allowed || !validDate}
                    aria-label={"Clear " + documentNo(d) + " entry " + id}
                    checked={selected.has(id)}
                    onChange={(e) =>
                      select(
                        e.target.checked
                          ? [...selection, id]
                          : selection.filter((n) => n !== id),
                      )
                    }
                  />
                </td>
                <td>{dateLabel(d.posting_date)}</td>
                <td>
                  <button className="link" onClick={() => open(d)}>
                    {documentNo(d)}
                  </button>
                </td>
                <td>{reversedText(d)}</td>
                <td>{d.kind}</td>
                <td>{d.memo}</td>
                <td className="num">{amount > 0 ? money(amount) : "–"}</td>
                <td className="num">{amount < 0 ? money(-amount) : "–"}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {!matches.length && (
          <p className="empty">
            No matching uncleared entries through this date.
          </p>
        )}
      </div>
      <div className="activityTitle">
        <h2>Statement history</h2>
        <History />
      </div>
      {!statements.length && <p>No statements saved for this account.</p>}
      {statements.map((x) => (
        <button className="financeRow" key={x.id} onClick={() => show(x)}>
          <span>
            {dateLabel(x.through_date)} ·{" "}
            {x.reopened_at ? "Reopened" : "Reconciled"} · {x.cleared.length}{" "}
            cleared
          </span>
          <b>₹{money(x.closing)}</b>
        </button>
      ))}
      {inspect && !confirm && (
        <Dialog
          title={"Bank statement · " + dateLabel(inspect.through_date)}
          close={() => show(undefined)}
        >
          <p>
            {account} · Opening ₹{money(inspect.opening)} · Closing ₹
            {money(inspect.closing)} · Book balance ₹
            {money(inspect.book_balance)}
          </p>
          <div className="scroll">
            <table>
              <thead>
                <tr>
                  {[
                    "Date",
                    "Document No.",
                    "Reversed",
                    "Type",
                    "Description",
                    "Amount (₹)",
                    "Status",
                  ].map((h) => (
                    <th key={h}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {statementRows(inspect).map((r, i) => (
                  <tr key={i}>
                    {r.map((v, j) => (
                      <td key={j}>
                        {typeof v === "number" ? money(Math.round(v * 100)) : v}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <footer>
            {data.role === "Owner" && inspect.id === last?.id && (
              <button onClick={() => ask("reopen")}>
                <RotateCcw />
                Reopen
              </button>
            )}
            <button
              onClick={() =>
                exportRows(
                  "Bank statement " + account + " " + inspect.through_date,
                  [
                    [
                      account,
                      inspect.through_date,
                      inspect.reopened_at ? "Reopened" : "Reconciled",
                    ],
                    [
                      "Opening",
                      inspect.opening / 100,
                      "Closing",
                      inspect.closing / 100,
                      "Book balance",
                      inspect.book_balance / 100,
                    ],
                    [
                      "Date",
                      "Document No.",
                      "Reversed",
                      "Type",
                      "Description",
                      "Amount",
                      "Status",
                    ],
                    ...statementRows(inspect),
                  ],
                )
              }
            >
              <Download />
              Export CSV
            </button>
          </footer>
        </Dialog>
      )}
      {confirm && (
        <Dialog
          locked={busy}
          title={
            confirm === "finish"
              ? "Finish bank reconciliation?"
              : "Reopen statement?"
          }
          close={() => ask(undefined)}
        >
          {confirm === "finish" ? (
            <p>
              Account {account} · {dateLabel(date)} · {checked.length} cleared
              entries · Closing ₹{money(balance)}. The remaining{" "}
              {unmatched.length - checked.length} entries will carry forward.
            </p>
          ) : (
            <p>
              The cleared lines on {inspect && dateLabel(inspect.through_date)}{" "}
              will become available again. This statement will remain in
              history.
            </p>
          )}
          <footer>
            <button disabled={busy} onClick={() => ask(undefined)}>
              Cancel
            </button>
            <button disabled={busy} className="primary" onClick={submit}>
              {confirm === "finish" ? "Finish" : "Reopen"}
            </button>
          </footer>
        </Dialog>
      )}
    </section>
  );
}
