import { useState, type FormEvent } from "react";
import { Plus, Trash2 } from "lucide-react";
import { Dialog, Lines } from "./controls";
import {
  call,
  message,
  money,
  named,
  paise,
  studentName,
  today,
  type Workspace,
  type Kind,
  type Body,
  type Preview,
} from "./model";
export type Draft = { kind: Kind; reference?: string; student?: string };
export const labels = {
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
  const invoices = data.documents.filter((d) => (d.remaining ?? 0) > 0);
  const [reference, setReference] = useState(draft.reference ?? "");
  const invoice = invoices.find((d) => d.number === reference);
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      if (preview) {
        const posted = await call<{ number: string }>(
          "post",
          company,
          preview.body,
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
      if (kind === "Invoice" || kind === "Journal") {
        if (kind === "Invoice") body["student"] = get("student");
        else body["branch"] = get("branch");
        body["lines"] = ids.map((id) => ({
          ...(kind === "Invoice"
            ? { fee: get("code" + id) }
            : { account: get("code" + id), side: get("side" + id) }),
          amount: paise(get("amount" + id)),
        }));
      } else {
        body["reference"] = reference;
        if (kind === "Receipt") {
          body["amount"] = paise(get("amount"));
          body["account"] = get("account");
        }
      }
      const result = await call<Preview>("preview", company, body);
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
      title={labels[kind] + (kind === "Reversal" ? " · " + reference : "")}
      locked={busy}
      close={close}
    >
      <form onSubmit={submit}>
        <fieldset disabled={busy || !!preview}>
          <div className="fields">
            <label>
              Posting date
              <input type="date" name="date" defaultValue={today()} required />
            </label>
            <label>
              {kind === "Reversal" ? "Reason" : "Description"}
              <input
                required
                maxLength={180}
                name="memo"
                placeholder={
                  isInvoice
                    ? "April fees"
                    : kind === "Receipt"
                      ? "Payment reference"
                      : "Enter description"
                }
              />
            </label>
            {isInvoice && (
              <label>
                Student
                <select
                  name="student"
                  required
                  defaultValue={draft.student ?? ""}
                >
                  <option value="" disabled>
                    Select student…
                  </option>
                  {data.students.map((s) => (
                    <option key={s.number} value={s.number}>
                      {studentName(s)}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {kind === "Journal" && (
              <label>
                Branch
                <select name="branch" required>
                  {data.branches.map((b) => (
                    <option key={b.code} value={b.code}>
                      {named(b)}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {kind === "Receipt" && (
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
                        {
                          data.students.find((s) => s.number === d.student)
                            ?.name
                        }{" "}
                        · ₹{money(d.remaining!)}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  Receive into
                  <select name="account" required>
                    {data.accounts
                      .filter((a) => ["Bank", "Cash"].includes(a.purpose))
                      .map((a) => (
                        <option key={a.code} value={a.code}>
                          {named(a)}
                        </option>
                      ))}
                  </select>
                </label>
                <label>
                  Received (₹)
                  <input
                    key={reference}
                    name="amount"
                    inputMode="decimal"
                    required
                    defaultValue={
                      invoice ? (invoice.remaining! / 100).toFixed(2) : ""
                    }
                  />
                </label>
                {invoice && <p>Outstanding ₹{money(invoice.remaining!)}</p>}
              </>
            )}
          </div>
          {(isInvoice || kind === "Journal") && (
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
                      {isInvoice ? "Select fee head…" : "Select G/L account…"}
                    </option>
                    {(isInvoice
                      ? data.fees
                      : data.accounts.filter((a) => a.purpose !== "Receivable")
                    ).map((a) => (
                      <option key={a.code} value={a.code}>
                        {named(a)}
                      </option>
                    ))}
                  </select>
                  {!isInvoice && (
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
                    disabled={ids.length <= (isInvoice ? 1 : 2)}
                    aria-label="Remove line"
                    onClick={() => setIds(ids.filter((v) => v !== id))}
                  >
                    <Trash2 />
                  </button>
                </div>
              ))}
              <button
                type="button"
                disabled={ids.length >= (isInvoice ? 99 : 100)}
                onClick={() => setIds([...ids, Math.max(...ids) + 1])}
              >
                <Plus />
                Add line
              </button>
            </>
          )}
        </fieldset>
        {preview && (
          <>
            <h3>Posting preview · {preview.result.branch}</h3>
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
          <button className="primary" disabled={busy}>
            {busy ? "Processing…" : preview ? "Post" : "Preview posting"}
          </button>
        </footer>
      </form>
    </Dialog>
  );
}
