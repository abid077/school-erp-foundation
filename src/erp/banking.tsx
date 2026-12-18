import { useState, type FormEvent } from "react";
import { Plus, Printer, BookOpen, FileCheck2 } from "lucide-react";
import { Grid, PostingGrid, Dialog } from "./controls";
import {
  call,
  documentNo as businessNo,
  dateLabel,
  message,
  money,
  named,
  today,
  type BankAccount,
  type Posted,
  type Workspace,
} from "./model";
import {
  bankPage,
  bankLedgerPage,
  bankAccountsPage,
  bankCheckPage,
  bankControls,
  bankRegister,
} from "./accounting";
import { glPage } from "./trade";

type Filter = {
  fields?: Record<string, string>;
  account?: string;
  source?: string;
  from?: string;
  through?: string;
};
type Props = {
  data: Workspace;
  company: string;
  page: string;
  initial: Filter;
  done: (s: string) => void;
  drill: (p: string, f: Filter) => void;
  open: (d: Posted) => void;
};
function BankCard({
  bank,
  data,
  company,
  done,
  close,
}: { bank: BankAccount | undefined; close: () => void } & Pick<
  Props,
  "data" | "company" | "done"
>) {
  const [error, fail] = useState(""),
    [busy, lock] = useState(false);
  const used = new Set(
    data.documents.flatMap((d) => d.lines.map((l) => l.account)),
  );
  const options = data.accounts.filter((a) =>
    bank
      ? a.code === bank.account
      : a.category === "Asset" &&
        !a.blocked &&
        (a.purpose === "Bank" ||
          (a.purpose === "General" && !used.has(a.code))),
  );
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy) return;
    const f = new FormData(e.currentTarget);
    lock(true);
    fail("");
    try {
      const result = await call<{ number: string }>("save_bank", company, {
        number: bank?.number ?? f.get("number"),
        name: f.get("name"),
        account: bank?.account ?? f.get("account"),
        revision: bank?.revision ?? 0,
        blocked: f.has("blocked"),
      });
      close();
      done("Bank account " + result.number + " saved.");
    } catch (err) {
      fail(message(err));
    } finally {
      lock(false);
    }
  }
  return (
    <Dialog
      title={bank ? "Bank Account Card · " + bank.number : "New Bank Account"}
      close={close}
      locked={busy}
    >
      <form onSubmit={submit}>
        <fieldset disabled={busy}>
          <div className="fields">
            <label>
              Bank No.
              <input
                name="number"
                placeholder="BANK-01"
                defaultValue={bank?.number}
                readOnly={!!bank}
                required
                maxLength={20}
                pattern={"[A-Za-z][A-Za-z0-9_\\-]{0,19}"}
                title="Start with a letter. Use letters, digits, underscores or hyphens."
              />
            </label>
            <label>
              Account name
              <input
                name="name"
                defaultValue={bank?.name}
                required
                maxLength={90}
              />
            </label>
            <label>
              G/L control account
              <select
                name="account"
                required
                disabled={!!bank}
                defaultValue={bank?.account ?? ""}
              >
                <option value="" disabled>
                  Choose a control or unused asset…
                </option>
                {options.map((a) => (
                  <option key={a.code} value={a.code}>
                    {named(a)}
                  </option>
                ))}
              </select>
            </label>
            {bank && (
              <label className="inlineCheck">
                <input
                  type="checkbox"
                  name="blocked"
                  defaultChecked={bank.blocked}
                />
                Block new postings
              </label>
            )}
          </div>
        </fieldset>
        <p>
          {bank
            ? "Posting group " +
              bank.posting_group +
              " is fixed to preserve the posting history."
            : "Multiple bank accounts can share one control. Linking an unused asset makes it a bank control and disables direct G/L posting."}
        </p>
        {error && <p role="alert">{error}</p>}
        <footer>
          <button className="primary" disabled={busy}>
            {busy ? "Saving…" : "Save"}
          </button>
        </footer>
      </form>
    </Dialog>
  );
}
export function Banking({
  page,
  data,
  company,
  initial,
  drill,
  open,
  done,
}: Props) {
  const banks = data.banks ?? [],
    owner = data.role === "Owner";
  const [card, edit] = useState<BankAccount | "new" | null>(null);
  const [from, start] = useState(initial.from ?? ""),
    [through, end] = useState(initial.through ?? today());
  const [account, choose] = useState(initial.account ?? ""),
    [control, selectControl] = useState(initial.source ?? "");
  const [documentNo, selectDocument] = useState(
    initial.fields?.["Document No."]?.replace(/^=/, "") ?? "",
  );
  const [status, setStatus] = useState("All");
  const ledger = page === bankLedgerPage,
    checking = page === bankCheckPage;
  const scoped = banks.filter(
    (b) =>
      (!account || account === b.number) && (!control || control === b.account),
  );
  const book = scoped.map((b) => ({
    b,
    ...bankRegister(data, b.number, ledger ? from : "", through),
  }));
  const total = (key: "opening" | "debit" | "credit" | "balance") =>
    book.reduce((n, x) => n + x[key], 0);
  const byNo = new Map(banks.map((b) => [b.number, b]));
  const entries = book
    .flatMap((x) => x.rows)
    .filter((r) => !documentNo || businessNo(r.d) === documentNo)
    .filter((r) => status === "All" || (status === "Cleared") === !!r.cleared)
    .sort(
      (a, b) => b.d.posting_date.localeCompare(a.d.posting_date) || b.id - a.id,
    );
  const controls = bankControls(data, through);
  const issues = controls.filter((c) => c.exceptions || c.bank !== c.gl);
  const goLedger = (number: string) =>
    drill(bankLedgerPage, { account: number, through });
  return (
    <section className="financeBook bankBook">
      <div className="command">
        {owner && page === bankAccountsPage && (
          <button onClick={() => edit("new")}>
            <Plus />
            New Bank Account
          </button>
        )}
        {page !== bankAccountsPage && (
          <button onClick={() => drill(bankAccountsPage, { through })}>
            Bank Accounts
          </button>
        )}
        {!ledger && (
          <button onClick={() => goLedger("")}>
            <BookOpen />
            Bank Ledger Entries
          </button>
        )}
        {!checking && (
          <button onClick={() => drill(bankCheckPage, { through })}>
            Control Reconciliation
          </button>
        )}
        {!checking && (
          <button onClick={() => drill(bankPage, account ? { account } : {})}>
            <FileCheck2 />
            Reconcile bank
          </button>
        )}
        <button onClick={() => window.print()}>
          <Printer />
          Print
        </button>
      </div>
      <div className="reportFilters">
        {ledger && (
          <>
            {documentNo && (
              <button
                onClick={() => selectDocument("")}
                className="link"
                title="Show all documents"
              >
                {documentNo} ×
              </button>
            )}
            <label>
              Bank account
              <select
                value={account}
                onChange={(e) => {
                  choose(e.target.value);
                  selectControl("");
                }}
              >
                <option value="">All banks</option>
                {banks.map((b) => (
                  <option key={b.number} value={b.number}>
                    {b.number} · {b.name}
                  </option>
                ))}
              </select>
            </label>
            <label>
              G/L control
              <select
                value={control}
                onChange={(e) => {
                  selectControl(e.target.value);
                  choose("");
                }}
              >
                <option value="">All controls</option>
                {controls.map(({ a }) => (
                  <option key={a.code} value={a.code}>
                    {named(a)}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Statement status
              <select
                value={status}
                onChange={(e) => setStatus(e.target.value)}
              >
                <option>All</option>
                <option>Outstanding</option>
                <option>Cleared</option>
              </select>
            </label>
            <label>
              From
              <input
                type="date"
                value={from}
                max={through}
                onChange={(e) => start(e.target.value)}
              />
            </label>
          </>
        )}
        <label>
          Through
          <input
            type="date"
            value={through}
            min={ledger ? from : ""}
            required
            onChange={(e) => end(e.target.value)}
          />
        </label>
      </div>
      {!through || (ledger && from > through) ? (
        <p role="alert">Select a valid date range.</p>
      ) : checking ? (
        <>
          <div className="bookTotals">
            <span>
              G/L balance
              <strong>₹{money(controls.reduce((n, c) => n + c.gl, 0))}</strong>
            </span>
            <span>
              Bank ledger
              <strong>
                ₹{money(controls.reduce((n, c) => n + c.bank, 0))}
              </strong>
            </span>
            <span>
              Controls to review
              <strong className={issues.length ? "bad" : "good"}>
                {issues.length}
              </strong>
            </span>
          </div>
          <Grid
            title={page}
            columns={[
              "G/L Account No.",
              "Name",
              "Bank accounts",
              "G/L Balance (₹)",
              "Bank Ledger (₹)",
              "Difference (₹)",
              "Unmatched lines",
            ]}
            rows={controls.map((c) => [
              c.a.code,
              c.a.name,
              String(c.count),
              c.gl,
              c.bank,
              c.gl - c.bank,
              String(c.exceptions),
            ])}
            open={(r) => drill(glPage, { account: String(r[0]), through })}
          />
          <div className="actions">
            {controls.map((c) => (
              <button
                key={c.a.code}
                onClick={() =>
                  drill(bankLedgerPage, { source: c.a.code, through })
                }
              >
                Bank entries · {c.a.code}
              </button>
            ))}
          </div>
        </>
      ) : ledger ? (
        <>
          <div className="bookTotals">
            <span>
              Opening<strong>₹{money(total("opening"))}</strong>
            </span>
            <span>
              Debits<strong>₹{money(total("debit"))}</strong>
            </span>
            <span>
              Credits<strong>₹{money(total("credit"))}</strong>
            </span>
            <span>
              Closing<strong>₹{money(total("balance"))}</strong>
            </span>
            <span>
              Shown movements<strong>{entries.length}</strong>
            </span>
          </div>
          <small>
            Balances include all movements in the selected accounts through{" "}
            {dateLabel(through)}. Running balances are per bank.
          </small>
          <PostingGrid
            title={page}
            columns={[
              "Posting date",
              "Bank No.",
              "Entry No.",
              "Type",
              "Description",
              "G/L Account",
              "Posting Group",
              "Debit (₹)",
              "Credit (₹)",
              "Running Balance (₹)",
              "Cleared through",
            ]}
            rows={entries.map((x) => [
              x.d,
              dateLabel(x.d.posting_date),
              x.number,
              String(x.id),
              x.d.kind,
              x.d.memo,
              byNo.get(x.number)!.account,
              byNo.get(x.number)!.posting_group,
              Math.max(x.amount, 0),
              Math.max(-x.amount, 0),
              x.balance,
              x.cleared ? dateLabel(x.cleared) : "Outstanding",
            ])}
            open={open}
            empty="No bank movements in this view."
          />
        </>
      ) : (
        <>
          <div className="bookTotals">
            <span>
              Bank balance<strong>₹{money(total("balance"))}</strong>
            </span>
            <span>
              Bank accounts<strong>{banks.length}</strong>
            </span>
            <span>
              Outstanding entries
              <strong>{entries.filter((r) => !r.cleared).length}</strong>
            </span>
          </div>
          <div className="scroll">
            <table className="dayRows">
              <thead>
                <tr>
                  {[
                    "Bank No.",
                    "Name",
                    "Posting Group",
                    "G/L Control",
                    "Balance (₹)",
                    "Uncleared",
                    "Last statement",
                    "Status",
                    "Actions",
                  ].map((h) => (
                    <th key={h}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {book.map(({ b, balance, rows }) => {
                  const last = data.statements
                    ?.filter(
                      (s) =>
                        !s.reopened_at &&
                        s.account === b.number &&
                        s.through_date <= through,
                    )
                    .map((s) => s.through_date)
                    .sort()
                    .at(-1);
                  return (
                    <tr key={b.number}>
                      <td>
                        <button
                          className="link"
                          onClick={() => goLedger(b.number)}
                        >
                          {b.number}
                        </button>
                      </td>
                      <td>{b.name}</td>
                      <td>{b.posting_group}</td>
                      <td>
                        <button
                          className="link"
                          onClick={() =>
                            drill(glPage, { account: b.account, through })
                          }
                        >
                          {b.account}
                        </button>
                      </td>
                      <td className="num">{money(balance)}</td>
                      <td>{rows.filter((r) => !r.cleared).length}</td>
                      <td>{last ? dateLabel(last) : "—"}</td>
                      <td>{b.blocked ? "Blocked" : "Open"}</td>
                      <td>
                        <button
                          className="link"
                          onClick={() => drill(bankPage, { account: b.number })}
                        >
                          Reconcile
                        </button>
                        {owner && (
                          <button className="link" onClick={() => edit(b)}>
                            Edit
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {!banks.length && <p>No bank accounts yet.</p>}
        </>
      )}
      {card && owner && (
        <BankCard
          bank={card === "new" ? undefined : card}
          data={data}
          company={company}
          close={() => edit(null)}
          done={done}
        />
      )}
    </section>
  );
}
