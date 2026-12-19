import { voucherAmount } from "./account-picker";
import {
  ApplicationsPreview,
  availableAmounts,
  dateIssue,
  DuplicateCheck,
  reviewedBody,
} from "./settlement";
import { reversalIssue, unlinkedJournal } from "./reversal";
import { postingAccounts, canDirect } from "./accounting";
import { useState, type FormEvent } from "react";
import { Plus, Trash2 } from "lucide-react";
import { Dialog, Lines } from "./controls";
import {
  call,
  message,
  money,
  named,
  paise,
  today,
  type Workspace,
  type Kind,
  type Body,
  type Preview,
} from "./model";
export type Draft = {
  kind: Kind;
  reference?: string;
  vendor?: string;
  student?: string;
  customer?: string;
};
export const labels = {
  Purchase: "Purchase Invoice",
  Payment: "Payment Journal",
  Invoice: "Fee Invoice",
  Receipt: "Cash Receipt Journal",
  Journal: "General Journal",
  Reversal: "Reverse Transaction",
};
export function Posting({
  company,
  data,
  draft,
  close,
  done,
}: {
  company: string;
  data: Workspace;
  draft: Draft;
  close: () => void;
  done: (number: string) => void;
}) {
  const { kind } = draft;
  const [ids, setIds] = useState(kind === "Journal" ? [1, 2] : [1]);
  const [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const [preview, setPreview] = useState<{
    body: Body;
    result: Preview;
  } | null>(null);
  const [confirmed, confirm] = useState(false);
  const purchase = kind === "Purchase";
  const customerBill = kind === "Invoice" && draft.customer !== undefined;
  const direct = postingAccounts(data).filter(canDirect);
  const [party, selectParty] = useState(draft.customer ?? draft.student ?? "");
  const paying = kind === "Payment";
  const [vendor, setVendor] = useState(draft.vendor ?? "");
  const invoices = data.documents.filter(
    (d) =>
      d.kind === (paying ? "Purchase" : "Invoice") && (d.remaining ?? 0) > 0,
  );
  const supplier = data.vendors?.find((v) => v.number === vendor);
  const [reference, setReference] = useState(draft.reference ?? "");
  const [postingDate, setPostingDate] = useState(today);
  const original =
    kind === "Reversal"
      ? data.documents.find((d) => d.number === reference)
      : undefined;

  const invoice = invoices.find((d) => d.number === reference);
  const liquid = direct.filter((a) => ["Cash", "Bank"].includes(a.purpose));
  const [payAccount, payFrom] = useState(
    liquid.find((a) => a.code === data.finance?.bank)?.code ?? "",
  );
  const settling = paying || kind === "Receipt";
  const limit = invoice
    ? (availableAmounts(data.documents, postingDate).get(invoice.number) ?? 0)
    : 0;
  const issue =
    kind === "Reversal"
      ? reversalIssue(data, original, postingDate)
      : dateIssue(data, postingDate, settling ? [payAccount] : []) ||
        (settling && reference && (!invoice || !limit)
          ? "This invoice has no available balance on the selected date. Check its posting date and applications."
          : "");
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy || issue) return;
    setBusy(true);
    setError("");
    try {
      if (preview) {
        const posted = await call<{ number: string }>(
          "post",
          company,
          reviewedBody(preview.body, preview.result, confirmed),
        );
        done(posted.number);
        return;
      }
      const form = new FormData(e.currentTarget);
      const get = (key: string) => String(form.get(key) ?? "");
      const body: Body = {
        kind,
        date: get("date"),
        memo: get("memo"),
        request: crypto.randomUUID(),
      };
      if (purchase || kind === "Invoice" || kind === "Journal") {
        if (get("due")) body["due"] = get("due");
        if (purchase) {
          body["vendor"] = vendor;
          body["external"] = get("external");
        }
        if (kind === "Invoice")
          body[customerBill ? "customer" : "student"] = get("student");
        body["lines"] = ids.map((id) => ({
          ...(kind === "Invoice" && !customerBill
            ? { fee: get("code" + id) }
            : { account: get("code" + id), side: get("side" + id) }),
          amount: paise(voucherAmount(get("amount" + id))),
        }));
      } else {
        body["reference"] = reference;
        if (kind === "Receipt" || paying) {
          body["amount"] = paise(voucherAmount(get("amount")));
          body["account"] = get("account");
          if (!invoice || Number(body["amount"]) > limit)
            throw Error(
              "Amount exceeds the available balance of ₹" + money(limit) + ".",
            );
        }
      }
      const result = await call<Preview>("preview", company, body);
      if (result.control) body["expectedControl"] = result.control;
      if (result.control_impact) body["expectedImpact"] = result.control_impact;
      confirm(false);
      setPreview({ body, result });
    } catch (err) {
      setError(message(err));
    } finally {
      setBusy(false);
    }
  }
  const isInvoice = kind === "Invoice";
  return (
    <Dialog
      title={
        (customerBill ? "Customer Invoice" : labels[kind]) +
        (kind === "Reversal" ? " · " + reference : "")
      }
      locked={busy}
      close={close}
    >
      <form onSubmit={submit}>
        <fieldset disabled={busy || !!preview}>
          <div className="fields">
            <label>
              Posting date
              <input
                type="date"
                name="date"
                value={postingDate}
                onChange={(e) => {
                  setPostingDate(e.target.value);
                  setError("");
                }}
                required
              />
            </label>
            <label>
              {kind === "Reversal" ? "Reason" : "Description"}
              <input
                required
                maxLength={180}
                name="memo"
                data-entry-focus={settling}
                placeholder={
                  isInvoice && !customerBill
                    ? "April fees"
                    : kind === "Receipt"
                      ? "Payment reference"
                      : "Enter description"
                }
              />
            </label>
            {isInvoice && (
              <label>
                {customerBill ? "Customer" : "Student"}
                <select
                  name="student"
                  required
                  value={party}
                  onChange={(e) => selectParty(e.target.value)}
                >
                  <option value="" disabled>
                    Select {customerBill ? "customer" : "student"}…
                  </option>
                  {(customerBill ? (data.customers ?? []) : data.students).map(
                    (s) => (
                      <option key={s.number} value={s.number}>
                        {s.number + " · " + s.name}
                      </option>
                    ),
                  )}
                </select>
              </label>
            )}
            {purchase && (
              <>
                <label>
                  Buy-from Vendor
                  <select
                    value={vendor}
                    onChange={(e) => setVendor(e.target.value)}
                    required
                  >
                    <option disabled value="">
                      Select a vendor…
                    </option>
                    {data.vendors.map((v) => (
                      <option key={v.number} value={v.number}>
                        {v.number} · {v.name}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  Vendor Invoice No.
                  <input name="external" maxLength={50} required />
                </label>
              </>
            )}
            {(purchase || isInvoice) && (
              <label>
                Due Date
                <input name="due" type="date" />
                <small>
                  Default ·{" "}
                  {purchase
                    ? (supplier?.terms ?? data.rules?.vendor_terms ?? 30) +
                      " days from posting"
                    : ((data.customers ?? []).find((c) => c.number === party)
                        ?.terms ??
                        data.rules?.customer_terms ??
                        0) + " days from posting"}
                </small>
              </label>
            )}
            {(paying || kind === "Receipt") && (
              <>
                <label>
                  Open invoice
                  <select
                    required
                    value={reference}
                    onChange={(e) => setReference(e.target.value)}
                  >
                    <option value="" disabled>
                      Select invoice…
                    </option>
                    {invoices.map((d) => (
                      <option key={d.number} value={d.number}>
                        {d.number} ·{" "}
                        {paying
                          ? data.vendors.find((v) => v.number === d.vendor)
                              ?.name
                          : (data.customers ?? data.students).find(
                              (s) => s.number === d.student,
                            )?.name}{" "}
                        · ₹{money(d.remaining!)}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  {paying ? "Pay from" : "Receive into"}
                  <select
                    name="account"
                    value={payAccount}
                    onChange={(e) => {
                      payFrom(e.target.value);
                      setError("");
                    }}
                    required
                  >
                    <option value="" disabled>
                      Choose cash or bank…
                    </option>
                    {liquid.map((a) => (
                      <option key={a.code} value={a.code}>
                        {named(a)}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  {paying ? "Payment (₹)" : "Received (₹)"}
                  <input
                    key={reference + "-" + limit}
                    name="amount"
                    inputMode="decimal"
                    required
                    defaultValue={invoice ? (limit / 100).toFixed(2) : ""}
                  />
                </label>
                {invoice && (
                  <p>
                    Open ₹{money(invoice.remaining!)}
                    {limit !== invoice.remaining && (
                      <> · Available on this date ₹{money(limit)}</>
                    )}
                  </p>
                )}
              </>
            )}
          </div>
          {(purchase || isInvoice || kind === "Journal") && (
            <>
              <h3>Lines</h3>
              {ids.map((id, i) => (
                <div key={id} className="line">
                  <select
                    name={"code" + id}
                    required
                    aria-label={"Account or fee " + (i + 1)}
                    defaultValue=""
                  >
                    <option disabled value="">
                      {isInvoice && !customerBill
                        ? "Select fee head…"
                        : "Select G/L account…"}
                    </option>
                    {(isInvoice && !customerBill
                      ? data.fees
                      : direct.filter((a) =>
                          customerBill
                            ? a.category === "Income"
                            : purchase
                              ? a.purpose === "General" &&
                                ["Asset", "Expense"].includes(a.category)
                              : !["Receivable", "Payable"].includes(a.purpose),
                        )
                    ).map((a) => (
                      <option key={a.code} value={a.code}>
                        {named(a)}
                      </option>
                    ))}
                  </select>
                  {kind === "Journal" && (
                    <select
                      name={"side" + id}
                      aria-label={"Side " + (i + 1)}
                      defaultValue={i === 1 ? "Credit" : "Debit"}
                    >
                      <option>Debit</option>
                      <option>Credit</option>
                    </select>
                  )}
                  <input
                    name={"amount" + id}
                    aria-label={"Amount " + (i + 1)}
                    required
                    inputMode="decimal"
                    placeholder="Amount (₹)"
                  />
                  <button
                    type="button"
                    disabled={ids.length <= (kind === "Journal" ? 2 : 1)}
                    aria-label="Remove line"
                    onClick={() => setIds(ids.filter((v) => v !== id))}
                  >
                    <Trash2 />
                  </button>
                </div>
              ))}
              <button
                type="button"
                disabled={ids.length >= (kind === "Journal" ? 100 : 99)}
                onClick={() => setIds([...ids, Math.max(...ids) + 1])}
              >
                <Plus />
                Add line
              </button>
            </>
          )}
        </fieldset>
        {issue && <p role="alert">{issue}</p>}
        {original && unlinkedJournal(data, original) && (
          <p>
            This journal has no customer or vendor entry. Reversing it offsets
            only its original G/L and bank lines. Other journals stay posted.
          </p>
        )}
        {preview && (
          <>
            <h3>Posting preview</h3>
            {kind === "Reversal" && (
              <p>
                Document No.{" "}
                <strong>{preview.result.document_no ?? reference}</strong> · The
                opposite lines will use the original document number. Both
                postings will show <strong>Reversed = Yes</strong>.
              </p>
            )}
            {preview.result.duplicate && (
              <DuplicateCheck
                number={preview.result.duplicate}
                confirmed={confirmed}
                set={confirm}
              />
            )}
            <ApplicationsPreview items={[preview.result]} />
            {preview.result.control_impact?.map((x) => (
              <p key={x.account} role={x.after !== 0 ? "alert" : "status"}>
                <strong>
                  {x.purpose === "Payable" ? "Payables" : "Receivables"} · G/L{" "}
                  {x.account}
                </strong>
                <br />
                G/L difference from the{" "}
                {x.purpose === "Payable" ? "vendor" : "customer"} ledger changes
                from ₹{money(x.before)} to ₹{money(x.after)} on this date.
              </p>
            ))}
            {preview.result.control && (
              <p>
                {preview.result.student
                  ? isInvoice && !customerBill
                    ? "Student"
                    : "Customer"
                  : "Vendor"}{" "}
                {preview.result.student || preview.result.vendor} ·{" "}
                {preview.result.posting_group} → G/L {preview.result.control}{" "}
                {preview.result.due_date && " · Due " + preview.result.due_date}
              </p>
            )}
            <Lines lines={preview.result.lines} accounts={data.accounts} />
            <p>
              Balanced · ₹{money(preview.result.amount)} on each side. Posted
              entries require a reversal to correct.
            </p>
          </>
        )}
        {error && <p role="alert">{error}</p>}
        <footer>
          {preview && (
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                setPreview(null);
                setError("");
              }}
            >
              Edit
            </button>
          )}
          <button
            className="primary"
            disabled={
              busy || !!issue || (!!preview?.result.duplicate && !confirmed)
            }
          >
            {busy
              ? "Processing…"
              : preview
                ? kind === "Reversal"
                  ? "Post reversal"
                  : "Post"
                : "Preview posting"}
          </button>
        </footer>
      </form>
    </Dialog>
  );
}
