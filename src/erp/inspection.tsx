import { documentNo, reversedText } from "./model";
import { useMemo, useState } from "react";
import { Database, Download, ChevronLeft, ChevronRight } from "lucide-react";
import { Dialog, exportRows } from "./controls";
import type { Workspace } from "./model";
import { glPage, arPage, apPage } from "./trade";
import {
  bankAccountsPage,
  bankLedgerPage,
  bankCheckPage,
  bankPage,
  dayBook,
  rulesPage,
  auditPage,
  settingsPage,
} from "./accounting";

export const tablesPage = "Table View",
  packagePage = "Configuration Packages";
type Row = Record<string, string>;
export type Target = { page: string; table?: string; record?: string };
const render = (v: unknown) =>
  v === null || v === undefined
    ? ""
    : typeof v === "object"
      ? JSON.stringify(v)
      : String(v);
function table(
  name: string,
  title: string,
  primary: string,
  fields: string,
  source: object[],
  pages: string[],
) {
  const keys = fields.split(" ");
  const rows = source.map(
    (r) =>
      Object.fromEntries(
        keys.map((k) => [k, render((r as Record<string, unknown>)[k])]),
      ) as Row,
  );
  return { name, title, primary, keys, rows, pages };
}
// Only named fields from the signed-in company's workspace are visible. No SQL input or catalog access.
export function tableCatalog(d: Workspace) {
  const docs = d.documents;
  const entries = docs.flatMap((x) =>
    x.lines.map((l, i) => ({
      ...l,
      document: documentNo(x),
      posting_id: x.number,
      reversed: reversedText(x),
      line_no: i + 1,
      posting_date: x.posting_date,
    })),
  );
  const related = docs
    .filter((x) => x.control)
    .map((x) => ({
      document: documentNo(x),
      posting_id: x.number,
      reversed: reversedText(x),
      posting_date: x.posting_date,
      party: x.vendor ? "Vendor" : "Customer",
      customer_no: x.student,
      vendor_no: x.vendor,
      posting_group: x.posting_group,
      account: x.control,
      paise: x.movement,
      remaining: x.remaining,
      due_date: x.due_date,
    }));
  const list = [
    table(
      "accounts",
      "G/L Accounts",
      "code",
      "code name category purpose subgroup direct blocked review_mode revision",
      d.accounts,
      [
        "Chart of Accounts",
        "Trial Balance",
        "Balance Sheet",
        "Income & Expenditure",
        "Role Center",
        "New G/L Account",
      ],
    ),
    table(
      "entries",
      "General Ledger Entries",
      "entry",
      "entry document reversed posting_id line_no posting_date account paise fee bank_no review reviewed_at",
      entries,
      [
        glPage,
        "Cash & Bank Book",
        "G/L Registers",
        "Control Account Reconciliation",
      ],
    ),
    table(
      "documents",
      "Posted Documents",
      "posting_id",
      "document_no reversed posting_id kind posting_date memo customer_no vendor amount due_date remaining applies_to reverses reversed_by batch posted_at",
      docs.map((x) => ({
        ...x,
        document_no: documentNo(x),
        reversed: reversedText(x),
        posting_id: x.number,
        customer_no: x.student,
      })),
      [
        dayBook,
        "Posted Documents",
        "Posted Customer Invoices",
        "Posted Purchase Invoices",
        "Open Purchase Invoices",
        "Open Invoices",
        "Posted Fee Invoices",
        "Posted Receipts",
        "Posted Payments",
        "Received Today",
        "Payments Today",
        "Aged Balances",
      ],
    ),
    table(
      "customers",
      "Customers",
      "number",
      "number name posting_group terms",
      d.customers ?? d.students,
      ["Customers", "New Customer"],
    ),
    table(
      "vendors",
      "Vendors",
      "number",
      "number name posting_group terms",
      d.vendors,
      ["Vendors", "New Vendor"],
    ),
    table(
      "party_entries",
      "Customer and Vendor Entries",
      "posting_id",
      "document reversed posting_id posting_date party customer_no vendor_no posting_group account paise remaining due_date",
      related,
      [arPage, apPage],
    ),
    table(
      "posting_groups",
      "Posting Groups",
      "code",
      "code name party account",
      d.groups,
      ["Posting Groups"],
    ),
    table(
      "bank_accounts",
      "Bank Accounts",
      "number",
      "number name posting_group account blocked revision",
      d.banks ?? [],
      [bankAccountsPage, bankCheckPage],
    ),
    table(
      "bank_entries",
      "Bank Ledger Entries",
      "entry",
      "entry document reversed posting_id posting_date line_no bank_no bank_group account bank_amount",
      entries.filter((l) => l.bank_no),
      [bankLedgerPage],
    ),
    table(
      "bank_statements",
      "Bank Statements",
      "id",
      "id account through_date opening closing book_balance cleared outstanding reopened_at",
      d.statements ?? [],
      [bankPage],
    ),
    table(
      "batches",
      "Journal Batches",
      "batch_no",
      "batch_no title state revision changed_at",
      d.batches ?? [],
      [
        "Journal Batches",
        "General Journals",
        "Cash Receipt Journals",
        "Payment Journals",
        "Fee Generation Worksheet",
      ],
    ),
    table(
      "periods",
      "Accounting Periods",
      "starts",
      "starts ends closed",
      d.periods,
      ["Accounting Periods"],
    ),
    table("series", "Number Series", "kind", "kind prefix next_no", d.series, [
      "Number Series",
    ]),
    table(
      "student_profiles",
      "Student Profiles",
      "customer_no",
      "customer_no grade session",
      d.students.map((x) => ({ ...x, customer_no: x.number })),
      ["Students", "New Student"],
    ),
    table("fees", "Fee Heads", "code", "code name income", d.fees, [
      "Fee Posting Setup",
    ]),
    table(
      "finance_settings",
      "Accounting Settings",
      "revision",
      "revision bank income expense statement result incomeLabel expenseLabel",
      d.finance ? [d.finance] : [],
      [settingsPage],
    ),
  ];
  if (d.role === "Owner")
    list.push(
      table(
        "posting_rules",
        "Posting Rules",
        "revision",
        "revision allow_from allow_to allow_future require_approval owner_reverse owner_reconcile customer_terms vendor_terms",
        d.rules ? [d.rules] : [],
        [rulesPage],
      ),
      table(
        "changes",
        "Recent Changes",
        "changed_at",
        "changed_at actor action reference",
        d.events ?? [],
        [auditPage],
      ),
    );
  return list;
}
export function Inspector({
  data,
  target,
  close,
  full = false,
}: {
  data: Workspace;
  target: Target;
  close: () => void;
  full?: boolean;
}) {
  const catalog = useMemo(() => tableCatalog(data), [data]);
  const source = catalog.find((t) =>
    target.table ? t.name === target.table : t.pages.includes(target.page),
  );
  const [name, pick] = useState(source?.name ?? (full ? "accounts" : ""));
  const [expanded, expand] = useState(full),
    [q, search] = useState(""),
    [field, filter] = useState(""),
    [sort, order] = useState(""),
    [desc, reverse] = useState(false),
    [query, find] = useState("");
  const t = catalog.find((x) => x.name === name);
  const [cursor, jump] = useState(
    Math.max(
      0,
      source?.rows.findIndex((r) => r[source.primary] === target.record) ?? 0,
    ),
  );
  const visible = (t?.rows ?? []).filter(
    (r) =>
      !q ||
      (field ? (r[field] ?? "") : Object.values(r).join(" "))
        .toLowerCase()
        .includes(q.trim().toLowerCase()),
  );
  if (sort)
    visible.sort(
      (a, b) =>
        (desc ? -1 : 1) *
        (a[sort] ?? "").localeCompare(b[sort] ?? "", undefined, {
          numeric: true,
        }),
    );
  const row = visible[cursor];
  const offset = Math.floor(cursor / 50) * 50;
  const content = (
    <section
      className="inspectContent"
      data-source={name}
      data-record={row && t ? row[t.primary] : ""}
    >
      {!full && (
        <>
          <small>Page · {data.role}</small>
          <h3>{target.page}</h3>
          {!source && (
            <p>This page has no single source table. Choose a table below.</p>
          )}
        </>
      )}
      <div className="reportFilters">
        <label>
          Source table
          <select
            value={name}
            onChange={(e) => {
              pick(e.target.value);
              jump(0);
              search("");
              order("");
              filter("");
              find("");
            }}
          >
            {!t && <option value="">Select table…</option>}
            {catalog.map((x) => (
              <option key={x.name} value={x.name}>
                {x.title} ({x.rows.length})
              </option>
            ))}
          </select>
        </label>
        {t && (
          <>
            <label>
              Field
              <select
                value={field}
                onChange={(e) => {
                  filter(e.target.value);
                  jump(0);
                }}
              >
                <option value="">All fields</option>
                {t.keys.map((k) => (
                  <option key={k}>{k}</option>
                ))}
              </select>
            </label>
            <label>
              Filter records
              <input
                type="search"
                placeholder="Contains…"
                value={q}
                onChange={(e) => {
                  search(e.target.value);
                  jump(0);
                }}
              />
            </label>
          </>
        )}
      </div>
      {t && (
        <>
          <div className="command">
            {!full && (
              <button onClick={() => expand(!expanded)}>
                <Database />
                {expanded ? "Show fields" : "View table"}
              </button>
            )}
            <button
              disabled={!visible.length}
              onClick={() =>
                exportRows(t.name, [
                  t.keys,
                  ...visible.map((r) => t.keys.map((k) => r[k] ?? "")),
                ])
              }
            >
              <Download />
              Export CSV
            </button>
            <button
              aria-label="Previous record"
              disabled={!cursor}
              onClick={() => jump(cursor - 1)}
            >
              <ChevronLeft />
            </button>
            {visible.length ? cursor + 1 : 0} / {visible.length}
            <button
              aria-label="Next record"
              disabled={cursor + 1 >= visible.length}
              onClick={() => jump(cursor + 1)}
            >
              <ChevronRight />
            </button>
          </div>
          <small>
            school.{t.name} · Key {t.primary} · Read only · Amounts in paise
          </small>
          {!visible.length ? (
            <p>No records match this view.</p>
          ) : expanded ? (
            <>
              <div className="scroll">
                <table className="dayRows">
                  <thead>
                    <tr>
                      {t.keys.map((k) => (
                        <th key={k}>
                          <button
                            onClick={() => {
                              order(k);
                              reverse(k === sort && !desc);
                              jump(0);
                            }}
                          >
                            {k}
                            {sort === k ? (desc ? " ↓" : " ↑") : ""}
                          </button>
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {visible.slice(offset, offset + 50).map((r, i) => (
                      <tr
                        key={offset + i}
                        aria-selected={cursor === offset + i}
                        onClick={() => jump(offset + i)}
                      >
                        {t.keys.map((k) => (
                          <td key={k} title={r[k]}>
                            {k === t.primary ? (
                              <button
                                className="link"
                                onClick={() => {
                                  jump(offset + i);
                                  if (!full) expand(false);
                                }}
                              >
                                {r[k]}
                              </button>
                            ) : (
                              r[k]
                            )}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="actions">
                <button disabled={!offset} onClick={() => jump(offset - 50)}>
                  Previous 50
                </button>
                <button
                  disabled={offset + 50 >= visible.length}
                  onClick={() => jump(offset + 50)}
                >
                  Next 50
                </button>
              </div>
            </>
          ) : null}
          {row && (!expanded || full) && (
            <>
              <h3>Table fields</h3>
              <input
                type="search"
                aria-label="Find field"
                placeholder="Search field names…"
                value={query}
                onChange={(e) => find(e.target.value)}
              />
              <dl>
                {t.keys
                  .filter((k) => k.toLowerCase().includes(query.toLowerCase()))
                  .map((k) => (
                    <div key={k}>
                      <dt>{k}</dt>
                      <dd>{row[k] || "—"}</dd>
                    </div>
                  ))}
              </dl>
            </>
          )}
        </>
      )}
    </section>
  );
  return full ? (
    content
  ) : (
    <Dialog title="Page Inspection" close={close}>
      {content}
    </Dialog>
  );
}
