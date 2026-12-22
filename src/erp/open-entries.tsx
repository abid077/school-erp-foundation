import { DimensionFields, DimensionSummary } from "./dimensions";
import { useState, type FormEvent } from "react";
import { canDirect, needsApproval, postingAccounts, voucherAmount } from "./accounting";
import { Dialog, Lines } from "./controls";
import {
  activeParties,
  call,
  dateLabel,
  message,
  money,
  named,
  paise,
  today,
  type Allocation,
  type Body,
  type Posted,
  type Preview,
  type Workspace,
} from "./model";
import { capacityAt, compatible, creditSource, liveApplications, openMovement } from "./open-items";
import { dateIssue, DuplicateCheck, reviewedBody } from "./settlement";

type Props = {
  data: Workspace;
  company: string;
  open: (d: Posted) => void;
  done: (s: string) => void;
};
type Action =
  | { kind: "Advance" | "Credit Note" }
  | { kind: "Apply" | "Refund"; source: Posted }
  | { kind: "Unapply"; entry: Allocation };
const partyNumber = (d: Posted) => d.vendor || d.customer;
const tradeLabel = (d: Posted) =>
  d.trade_type || (d.kind === "Purchase" ? "Purchase invoice" : d.kind);

export function OpenEntries({ data, company, open, done }: Props) {
  const [vendor, setVendor] = useState(false);
  const [party, pick] = useState("");
  const [action, show] = useState<Action>();
  if (!data.open_entries)
    return (
      <p role="status">
        Open Entries needs the accounting database update. Refresh after installation.
      </p>
    );
  const parties = vendor ? data.vendors : data.customers;
  const docs = data.documents.filter(
    (d) => (vendor ? d.vendor : d.customer) && (!party || partyNumber(d) === party),
  );
  const available = docs.filter((d) => openMovement(d));
  const factor = vendor ? -1 : 1;
  const net = available.reduce((n, d) => n + factor * openMovement(d), 0);
  const canPost = data.role !== "Viewer" && !needsApproval(data);
  const canUndo = canPost && (data.role === "Owner" || !data.rules?.owner_reverse);
  const rows = docs
    .flatMap((d) => d.allocations?.filter((a) => a.source === d.number) ?? [])
    .sort((a, b) => b.recorded_at.localeCompare(a.recorded_at));
  const active = new Set(liveApplications(rows).map((a) => a.id));
  const byNumber = new Map(docs.map((d) => [d.number, d]));
  return (
    <section className="openItems">
      <div className="actions">
        <label>
          Ledger
          <select
            value={vendor ? "Vendor" : "Customer"}
            onChange={(e) => {
              setVendor(e.target.value === "Vendor");
              pick("");
            }}
          >
            <option>Customer</option>
            <option>Vendor</option>
          </select>
        </label>
        <label>
          Account
          <select value={party} onChange={(e) => pick(e.target.value)}>
            <option value="">All accounts</option>
            {parties.map((x) => (
              <option key={x.number} value={x.number}>
                {x.number} · {x.name}
              </option>
            ))}
          </select>
        </label>
        {canPost && (
          <>
            <button onClick={() => show({ kind: "Advance" })}>
              {vendor ? "Pay advance" : "Receive advance"}
            </button>
            <button onClick={() => show({ kind: "Credit Note" })}>New credit note</button>
          </>
        )}
      </div>
      {needsApproval(data) && (
        <p>Owner approval is required. Ask the owner to record or apply a trade credit.</p>
      )}
      <h3>
        {vendor ? "Net payable" : "Net receivable"} ₹{money(net)} · {available.length} open entries
      </h3>
      <p>
        All posted dates. A negative amount represents an available credit or advance. Applying it
        leaves cash and the general ledger unchanged. Refunding it posts a cash or bank entry.
      </p>
      <div className="scroll">
        <table className="dayRows">
          <thead>
            <tr>
              {[
                "Date",
                "Document",
                "Account",
                "Type",
                "Posting group",
                "Original (₹)",
                "Open (₹)",
                "",
              ].map((t) => (
                <th key={t}>{t}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {available.map((d) => (
              <tr key={d.number}>
                <td>{dateLabel(d.posting_date)}</td>
                <td>
                  <button className="link" onClick={() => open(d)}>
                    {d.number}
                  </button>
                </td>
                <td>
                  {partyNumber(d)} · {parties.find((p) => p.number === partyNumber(d))?.name}
                </td>
                <td>{tradeLabel(d)}</td>
                <td>{d.posting_group}</td>
                <td className="num">{money(factor * d.movement!)}</td>
                <td className="num">
                  <strong>{money(factor * openMovement(d))}</strong>
                </td>
                <td style={{ whiteSpace: "nowrap" }}>
                  {canPost && creditSource(d) && (
                    <>
                      <button className="link" onClick={() => show({ kind: "Apply", source: d })}>
                        Apply
                      </button>{" "}
                      <button className="link" onClick={() => show({ kind: "Refund", source: d })}>
                        Refund
                      </button>
                    </>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {!available.length && <p className="empty">No open entries for this selection.</p>}
      <h3>Application history</h3>
      <div className="scroll">
        <table className="dayRows">
          <thead>
            <tr>
              {["Date", "Source", "Applied to", "Amount (₹)", "Reason", "Status", ""].map((t) => (
                <th key={t}>{t}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((a) => (
              <tr key={a.id}>
                <td>{dateLabel(a.posting_date)}</td>
                {[a.source, a.invoice].map((n) => (
                  <td key={n}>
                    <button className="link" onClick={() => open(byNumber.get(n)!)}>
                      {n}
                    </button>
                  </td>
                ))}
                <td className="num">{money(a.amount)}</td>
                <td>{a.reason}</td>
                <td>
                  {active.has(a.id)
                    ? "Applied"
                    : a.undoes
                      ? a.id.startsWith("reversal/")
                        ? "Reversal"
                        : "Unapplication"
                      : "Undone"}
                </td>
                <td>
                  {canUndo && active.has(a.id) && (
                    <button className="link" onClick={() => show({ kind: "Unapply", entry: a })}>
                      Unapply
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {!rows.length && <p className="empty">No applications recorded.</p>}
      {action && (
        <EntryAction
          {...{ data, company, vendor, party, action }}
          close={() => show(undefined)}
          done={(note) => {
            show(undefined);
            done(note);
          }}
        />
      )}
    </section>
  );
}

function EntryAction({
  data,
  company,
  vendor,
  party,
  action,
  close,
  done,
}: Omit<Props, "open"> & {
  vendor: boolean;
  party: string;
  action: Action;
  close: () => void;
}) {
  const [day, setDay] = useState(today);
  const [dimensions, choose] = useState<Record<string, string>>({});
  const [target, setTarget] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [confirmed, confirm] = useState(false);
  const [review, check] = useState<{ body: Body; result?: Preview; summary: string }>();
  const refund = action.kind === "Refund" ? action.source : undefined;
  const source = action.kind === "Apply" ? action.source : undefined;
  const undo = action.kind === "Unapply" ? action.entry : undefined;
  const candidates = source
    ? data.documents.filter((d) => compatible(source, d) && capacityAt(d, day) > 0)
    : [];
  const invoice = candidates.find((d) => d.number === target);
  const limit = refund
    ? capacityAt(refund, day)
    : invoice && source
      ? Math.min(capacityAt(invoice, day), capacityAt(source, day))
      : 0;
  const posting = !undo && !source;
  const options = postingAccounts(data).filter(
    (a) =>
      canDirect(a) &&
      (action.kind === "Advance" || refund
        ? ["Cash", "Bank"].includes(a.purpose)
        : a.purpose === "General" &&
          (vendor ? ["Asset", "Expense"].includes(a.category) : a.category === "Income")),
  );
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      if (review) {
        if (review.result) {
          const r = await call<{ number: string }>(
            "post",
            company,
            reviewedBody(review.body, review.result, confirmed),
          );
          done(action.kind + " posted · " + r.number);
        } else {
          const r = await call<{ invoice: string }>("application", company, review.body);
          done((undo ? "Unapplied from " : "Applied to ") + r.invoice);
        }
        return;
      }
      const form = new FormData(e.currentTarget);
      const get = (key: string) => String(form.get(key) ?? "").trim();
      const warning = dateIssue(data, day, posting ? [get("account")] : []);
      if (warning) throw Error(warning);
      const base = { request: crypto.randomUUID(), date: day };
      if (undo) {
        if (day < undo.posting_date)
          throw Error("The date must be on or after the original application.");
        check({
          body: { ...base, reason: get("reason"), undoes: undo.id },
          summary:
            "Reopen ₹" + money(undo.amount) + " on " + undo.invoice + " and " + undo.source + ".",
        });
      } else {
        const amount = paise(voucherAmount(get("amount")));
        if ((source || refund) && amount > limit)
          throw Error("The available amount is ₹" + money(limit) + ".");
        if (source) {
          if (!invoice) throw Error("Choose an open entry.");
          const owed = Math.abs(openMovement(invoice));
          check({
            body: {
              ...base,
              source: source.number,
              invoice: invoice.number,
              expected_invoice: owed,
              expected_source: Math.abs(openMovement(source)),
              amount,
              reason: get("reason"),
            },
            summary:
              "Apply ₹" +
              money(amount) +
              " from " +
              source.number +
              " to " +
              invoice.number +
              (invoice.kind === "Journal"
                ? ". Entry balance after application ₹"
                : ". Invoice balance after application ₹") +
              money(owed - amount) +
              ".",
          });
        } else {
          const number = refund ? partyNumber(refund)! : get("party");
          const body: Body = {
            ...base,
            kind: "Journal",
            trade_type: action.kind,
            journal_party: vendor ? "Vendor" : "Customer",
            party_no: number,
            party_side: vendor !== !!refund ? "Debit" : "Credit",
            ...(refund ? { refunds: refund.number } : {}),
            account: get("account"),
            amount,
            memo: get("reason"),
            ...(Object.keys(dimensions).length ? { dimensions } : {}),
          };
          const result = await call<Preview>("preview", company, body);
          check({
            body,
            result,
            summary:
              (refund ? "Refund ₹" : "Post ₹") +
              money(amount) +
              (refund ? " of " + refund.number : "") +
              (refund && vendor ? " from " : " to ") +
              number +
              " · " +
              result.posting_group,
          });
        }
      }
    } catch (err) {
      setError(message(err));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Dialog
      title={(vendor ? "Vendor" : "Customer") + " · " + action.kind}
      close={close}
      locked={busy}
    >
      <form onSubmit={submit}>
        {source && (
          <p>
            Apply {source.number} · {partyNumber(source)} · Available ₹
            {money(capacityAt(source, day))}
          </p>
        )}
        {refund && (
          <p>
            {vendor ? "Money returned by " : "Return money to "}
            {partyNumber(refund)} · {refund.number} · Available ₹{money(limit)}
          </p>
        )}
        {undo && (
          <p>
            {undo.source} → {undo.invoice} · ₹{money(undo.amount)}
          </p>
        )}
        <fieldset disabled={!!review || busy}>
          <div className="fields">
            <label>
              Posting date
              <input
                type="date"
                required
                value={day}
                onChange={(e) => {
                  setDay(e.target.value);
                  setTarget("");
                }}
              />
            </label>
            {posting && <DimensionFields data={data} values={dimensions} change={choose} />}
            {posting && (
              <>
                {!refund && (
                  <label>
                    {vendor ? "Vendor" : "Customer"}
                    <select required name="party" defaultValue={party}>
                      <option value="">Choose an account</option>
                      {activeParties(vendor ? data.vendors : data.customers).map((x) => (
                        <option key={x.number} value={x.number}>
                          {x.number} · {x.name}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
                <label>
                  {action.kind === "Advance" || refund
                    ? "Cash or bank"
                    : vendor
                      ? "Expense or asset"
                      : "Income account"}
                  <select required name="account" defaultValue="">
                    <option value="">Choose an account</option>
                    {options.map((a) => (
                      <option key={a.code} value={a.code}>
                        {named(a)}
                      </option>
                    ))}
                  </select>
                </label>
              </>
            )}
            {source && (
              <label>
                Invoice or open entry
                <select required value={target} onChange={(e) => setTarget(e.target.value)}>
                  <option value="">Choose an open entry</option>
                  {candidates.map((d) => (
                    <option key={d.number} value={d.number}>
                      {d.number} · {tradeLabel(d)} · ₹{money(capacityAt(d, day))}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {!undo && (
              <label>
                Amount (₹)
                <input
                  key={target + limit}
                  name="amount"
                  required
                  inputMode="decimal"
                  defaultValue={limit ? (limit / 100).toFixed(2) : ""}
                />
              </label>
            )}
            <label>
              {posting ? "Description" : "Reason"}
              <input name="reason" required maxLength={180} />
            </label>
          </div>
        </fieldset>
        {source && !candidates.length && (
          <p>No matching open entries for this date, party and posting group.</p>
        )}
        {review && (
          <>
            <p>
              <strong>{review.summary}</strong>
            </p>
            <DimensionSummary values={review.result?.dimensions} />
            {review.result ? (
              <Lines accounts={data.accounts} lines={review.result.lines} />
            ) : (
              <p>This changes open balances only. No cash or G/L entry will be posted.</p>
            )}
            {review.result?.duplicate && (
              <DuplicateCheck
                number={review.result.duplicate}
                confirmed={confirmed}
                set={confirm}
              />
            )}
          </>
        )}
        {error && <p role="alert">{error}</p>}
        <footer>
          {review && (
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                check(undefined);
                confirm(false);
                setError("");
              }}
            >
              Edit
            </button>
          )}
          <button
            type="submit"
            className="primary"
            disabled={busy || !!(review?.result?.duplicate && !confirmed)}
          >
            {review ? (posting ? "Post" : "Confirm " + action.kind) : "Preview"}
          </button>
        </footer>
      </form>
    </Dialog>
  );
}
