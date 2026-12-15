import { useState, useRef, type FormEvent } from "react";
import {
  ArrowRight,
  ArrowDownLeft,
  ArrowUpRight,
  ArrowLeftRight,
  BookOpen,
  Check,
} from "lucide-react";
import { Dialog, Lines } from "./controls";
import {
  message,
  money,
  today,
  dateLabel,
  call,
  named,
  type Posted,
  type Workspace,
  type Preview,
  type Body,
} from "./model";
import {
  formats,
  accountOptions,
  quickLines,
  startingAccounts,
  type Format,
} from "./accounting";

const icons = [ArrowUpRight, ArrowDownLeft, ArrowLeftRight, BookOpen];
const prompts = {
  Expense: [
    "Expense account",
    "Paid from",
    "Use for expenses already paid. Record supplier bills through Purchase Invoice.",
  ],
  Income: [
    "Received in",
    "Income account",
    "Use for direct income. Apply an existing invoice through Cash Receipt Journals.",
  ],
  Transfer: [
    "To account",
    "From account",
    "Move funds between cash and bank accounts in the books.",
  ],
  Journal: [
    "Debit account",
    "Credit account",
    "For a split or a party entry, use General Journals.",
  ],
};
export function QuickEntry({
  data,
  company,
  branch,
  initial,
  copy,
  close,
  done,
  go,
}: {
  data: Workspace;
  company: string;
  branch: string;
  initial: Format;
  copy: Posted | undefined;
  close: () => void;
  done: (number: string) => void;
  go: (title: string) => void;
}) {
  const [format, change] = useState<Format>(initial);
  const start = startingAccounts(data, initial);
  const templates = data.finance?.templates ?? [];
  const [dr, debit] = useState(
    copy?.lines.find((l) => l.paise > 0)?.account ?? start.dr,
  );
  const [cr, credit] = useState(
    copy?.lines.find((l) => l.paise < 0)?.account ?? start.cr,
  );
  const [amount, setAmount] = useState(
    copy ? (copy.amount / 100).toFixed(2) : "",
  );
  const [date, postDate] = useState(today);
  const [memo, describe] = useState(copy?.memo ?? "");
  const [campus, setBranch] = useState(
    copy?.branch ||
      branch ||
      (data.branches.length === 1 ? data.branches[0]!.code : ""),
  );
  const [review, preview] = useState<{ body: Body; result: Preview }>();
  const [busy, setBusy] = useState(false),
    [error, warn] = useState("");
  const lock = useRef(false);
  const [left, right] = accountOptions(data.accounts, format);
  const [drName, crName, hint] = prompts[format];
  const duplicate =
    review &&
    data.documents.find(
      (d) =>
        d.kind === "Journal" &&
        !d.reversed_by &&
        d.posting_date === date &&
        d.branch === campus &&
        d.amount === review.result.amount &&
        d.lines.length === 2 &&
        d.lines.some((l) => l.paise > 0 && l.account === dr) &&
        d.lines.some((l) => l.paise < 0 && l.account === cr),
    );
  const period = data.periods.find((p) => p.starts <= date && p.ends >= date);
  const dateError = !period
    ? "Outside the configured accounting periods."
    : period.closed
      ? "This accounting period is closed."
      : "";
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    warn("");
    try {
      if (review) {
        const r = await call<{ number: string }>("post", company, review.body);
        done(r.number);
      } else {
        if (dateError || !memo.trim() || !campus)
          throw Error(dateError || "Enter the branch and description.");
        const lines = quickLines(data, format, dr, cr, amount);
        const body = {
          kind: "Journal",
          branch: campus,
          date,
          memo: memo.trim(),
          request: crypto.randomUUID(),
          lines,
        };
        const result = await call<Preview>("preview", company, body);
        preview({ body, result });
      }
    } catch (e) {
      warn(message(e));
    } finally {
      setBusy(false);
      lock.current = false;
    }
  };
  const select = (side: "Dr" | "Cr") => {
    const isDebit = side === "Dr",
      label = isDebit ? drName : crName,
      items = isDebit ? left : right;
    return (
      <label>
        {label}
        <select
          required
          value={isDebit ? dr : cr}
          onChange={(e) => (isDebit ? debit : credit)(e.target.value)}
        >
          <option value="">Choose account…</option>
          {items.map((a) => (
            <option key={a.code} value={a.code}>
              {named(a)}
            </option>
          ))}
        </select>
      </label>
    );
  };
  return (
    <Dialog
      title={
        review
          ? "Review transaction"
          : copy
            ? "Copy as new journal"
            : "New Transaction"
      }
      close={close}
      locked={busy}
    >
      <form className="quickForm" onSubmit={submit}>
        {review ? (
          <>
            <h3>
              {format} · ₹{money(review.result.amount)}
            </h3>
            <p>
              {dateLabel(date)} · {campus} · {memo}
            </p>
            <Lines lines={review.result.lines} accounts={data.accounts} />
            {duplicate && (
              <p role="alert">
                A similar posting exists under {duplicate.number}. Check that
                this transaction is separate before posting.
              </p>
            )}
            <p>
              Posting creates a journal entry. No funds will move through your
              bank.
            </p>
          </>
        ) : (
          <fieldset disabled={busy}>
            <div className="entryTabs">
              {formats.map((f, i) => {
                const Icon = icons[i]!;
                return (
                  <button
                    type="button"
                    aria-pressed={format === f}
                    key={f}
                    onClick={() => {
                      if (f !== format) {
                        const next = startingAccounts(data, f);
                        change(f);
                        debit(next.dr);
                        credit(next.cr);
                        warn("");
                      }
                    }}
                  >
                    <Icon />
                    {f}
                  </button>
                );
              })}
            </div>
            {templates.length > 0 && (
              <label>
                Journal template
                <select
                  value=""
                  onChange={(e) => {
                    const t = templates[Number(e.target.value)]!;
                    change("Journal");
                    debit(t.debit);
                    credit(t.credit);
                    describe(t.memo);
                    warn("");
                  }}
                >
                  <option value="" disabled>
                    Use saved accounts and description…
                  </option>
                  {templates.map((t, i) => (
                    <option key={i} value={i}>
                      {t.name} · {t.debit} / {t.credit}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <p>{hint}</p>
            <div className="fields">
              <label>
                Posting date
                <input
                  type="date"
                  required
                  value={date}
                  onChange={(e) => postDate(e.target.value)}
                />
              </label>
              <label>
                Branch
                <select
                  value={campus}
                  onChange={(e) => setBranch(e.target.value)}
                  required
                >
                  <option value="">Choose branch…</option>
                  {data.branches.map((b) => (
                    <option key={b.code} value={b.code}>
                      {named(b)}
                    </option>
                  ))}
                </select>
              </label>
              {select(format === "Transfer" ? "Cr" : "Dr")}
              {select(format === "Transfer" ? "Dr" : "Cr")}
              <label>
                Amount (₹)
                <input
                  inputMode="decimal"
                  placeholder="0.00"
                  required
                  value={amount}
                  onChange={(e) => setAmount(e.target.value)}
                />
              </label>
              <label>
                Description
                <input
                  required
                  value={memo}
                  maxLength={180}
                  onChange={(e) => describe(e.target.value)}
                  placeholder="Purpose or reference"
                />
              </label>
            </div>
            {dateError && <p role="alert">{dateError}</p>}
            {dr && cr && dr === cr && (
              <p role="alert">Choose two different accounts.</p>
            )}
            <button
              type="button"
              className="link"
              onClick={() => {
                if (
                  (!amount && !memo) ||
                  window.confirm("Leave this transaction without saving?")
                )
                  go("General Journals");
              }}
            >
              Open General Journals <ArrowRight />
            </button>
          </fieldset>
        )}
        {error && <p role="alert">{error}</p>}
        <footer>
          <button
            disabled={busy}
            type="button"
            onClick={() => {
              if (review) {
                preview(undefined);
                warn("");
              } else close();
            }}
          >
            {review ? "Edit" : "Cancel"}
          </button>
          <button
            key={review ? "post" : "preview"}
            type="submit"
            disabled={busy || !!dateError || (!!dr && dr === cr)}
            className="primary"
          >
            {busy ? (
              "Working…"
            ) : review ? (
              <>
                <Check />
                Post transaction
              </>
            ) : (
              "Preview posting"
            )}
          </button>
        </footer>
      </form>
    </Dialog>
  );
}
