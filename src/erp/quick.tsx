import { dateIssue, DuplicateCheck, reviewedBody } from "./settlement";
import { postingAccounts } from "./accounting";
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
  initial,
  copy,
  close,
  done,
  go,
}: {
  data: Workspace;
  company: string;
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
    copy?.lines.find((l) => l.paise > 0)?.bank_no ??
      copy?.lines.find((l) => l.paise > 0)?.account ??
      start.dr,
  );
  const [cr, credit] = useState(
    copy?.lines.find((l) => l.paise < 0)?.bank_no ??
      copy?.lines.find((l) => l.paise < 0)?.account ??
      start.cr,
  );
  const [amount, setAmount] = useState(
    copy ? (copy.amount / 100).toFixed(2) : "",
  );
  const [date, postDate] = useState(today);
  const [memo, describe] = useState(copy?.memo ?? "");
  const [review, preview] = useState<{ body: Body; result: Preview }>();
  const [busy, setBusy] = useState(false),
    [error, warn] = useState("");
  const lock = useRef(false);
  const [left, right] = accountOptions(postingAccounts(data), format);
  const [drName, crName, hint] = prompts[format];
  const [confirmed, confirm] = useState(false);
  const duplicate =
    review &&
    data.documents.find(
      (d) =>
        d.kind === "Journal" &&
        !d.reversed_by &&
        d.posting_date === date &&
        d.amount === review.result.amount &&
        d.lines.length === 2 &&
        d.lines.some((l) => l.paise > 0 && (l.bank_no ?? l.account) === dr) &&
        d.lines.some((l) => l.paise < 0 && (l.bank_no ?? l.account) === cr),
    );
  const dateError = dateIssue(data, date, [dr, cr]);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    warn("");
    try {
      if (review) {
        const r = await call<{ number: string }>(
          "post",
          company,
          reviewedBody(review.body, review.result, confirmed),
        );
        done(r.number);
      } else {
        if (dateError || !memo.trim())
          throw Error(dateError || "Enter a description.");
        const lines = quickLines(data, format, dr, cr, amount);
        const body = {
          kind: "Journal",
          date,
          memo: memo.trim(),
          request: crypto.randomUUID(),
          lines,
        };
        const result = await call<Preview>("preview", company, body);
        confirm(false);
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
              {dateLabel(date)} · {memo}
            </p>
            <Lines lines={review.result.lines} accounts={data.accounts} />
            {review.result.duplicate && (
              <DuplicateCheck
                number={review.result.duplicate}
                confirmed={confirmed}
                set={confirm}
              />
            )}
            {duplicate && !review.result.duplicate && (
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
            disabled={
              busy ||
              (!!review?.result.duplicate && !confirmed) ||
              !!dateError ||
              (!!dr && dr === cr)
            }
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
