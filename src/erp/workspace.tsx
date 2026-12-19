import {
  AccountingDesk,
  desk,
  LedgerLookup,
  SettlementPicker,
  vouchers,
  type Voucher,
} from "./desk";
import { Loading } from "./experience";
import {
  LayoutDashboard,
  ShoppingBag,
  Calculator,
  ArrowDownLeft,
  ArrowUpRight,
  GraduationCap,
  List,
  FileChartColumn,
  ArrowRight,
  CornerDownLeft,
  X,
} from "lucide-react";
const departmentIcons: Record<string, typeof List> = {
  Purchase: ShoppingBag,
  Accounting: Calculator,
  Receivable: ArrowDownLeft,
  Payable: ArrowUpRight,
  School: GraduationCap,
};
import { PostingGrid, type PostingRow } from "./controls";
import { AccountingReview } from "./review";
import { DocumentTrace } from "./trace";
import { reviewPage } from "./accounting";
import { appliedDocuments } from "./reversal";
import { Inspector, tablesPage, packagePage, type Target } from "./inspection";
import { Packages } from "./packages";
import { PanelRight } from "lucide-react";
import { Banking } from "./banking";
import { Policies } from "./policies";
import {
  bankAccountsPage,
  bankLedgerPage,
  bankCheckPage,
  rulesPage,
  auditPage,
  needsApproval,
  postingAccounts,
} from "./accounting";
import type { Customer } from "./model";
const financePages = [
  reviewPage,
  tablesPage,
  packagePage,
  bankAccountsPage,
  bankLedgerPage,
  bankCheckPage,
  rulesPage,
  auditPage,
];
import { Bank } from "./bank";
import { QuickEntry } from "./quick";
import { Settings } from "./settings";
import { Book, FinanceHome } from "./finance";
import {
  dayBook,
  bankPage,
  quick,
  period,
  personalDefaults,
  settingsPage,
  titleFor,
  canDirect,
  type Format,
} from "./accounting";
import { atDate } from "./history";
import { Chart } from "./chart";
import { Report, reports, pl, bs, cash } from "./reports";
import {
  Worksheet,
  BatchList,
  type Batch,
  journals,
  registersPage,
  queue,
  pageOf,
} from "./batches";
import { useState, useEffect, useMemo } from "react";
import {
  RefreshCw,
  Search,
  Plus,
  Printer,
  FileText,
  BookOpen,
  Wallet,
  ChevronDown,
  Undo2,
  ArrowLeft,
} from "lucide-react";
import {
  Grid,
  Dialog,
  Lines,
  FormCard,
  field,
  choices,
  type Cell,
} from "./controls";
import {
  balances,
  call,
  message,
  money,
  documentNo,
  reversedText,
  isReversed,
  named,
  dateLabel,
  today,
  yearStart,
  type Workspace,
  type Company,
  type Posted,
  type Student,
  type Account,
} from "./model";
import { Posting, labels, type Draft } from "./posting";
import { Setup } from "./setup";
import { Ledger } from "./ledger";
import {
  ageInvoices,
  reconcile,
  isControl,
  glPage,
  arPage,
  apPage,
  tradeGroups,
  reconciliation,
  agingPage,
  overdue,
} from "./trade";
import type { Vendor } from "./model";

import { navigation, findCommands, commands, home } from "./navigation";
const students = "Students",
  accounts = "Chart of Accounts",
  posted = "Posted Documents",
  trial = "Trial Balance",
  gl = glPage,
  outstanding = "Open Invoices",
  ledger = arPage,
  vendors = "Vendors",
  bills = "Open Purchase Invoices",
  payments = "Payments Today";
const registers: string[] = [gl, ledger, apPage];
type Panel =
  | { type: "lookup" }
  | { type: "settle"; kind: "Payment" | "Receipt" }
  | { type: "quick"; format: Exclude<Format, "Journal"> }
  | { type: "customer"; customer: Customer }
  | { type: "newCustomer" }
  | { type: "vendor"; vendor: Vendor }
  | {
      type: "assign";
      party: "Customer" | "Vendor";
      number: string;
      group: string;
    }
  | { type: "newVendor" | "customerGroup" | "vendorGroup" }
  | { type: "draft"; draft: Draft }
  | { type: "student"; student: Student }
  | { type: "account"; account: Account }
  | { type: "document"; number: string }
  | { type: "newStudent" | "newAccount" | "search" };

export function RoleCenter({
  company,
  userName,
  userId,
}: {
  company: Company;
  userName: string;
  userId: string;
}) {
  const [data, setData] = useState<Workspace>();
  const [revision, refresh] = useState(0);
  const [error, setError] = useState(""),
    [loading, setLoading] = useState(true);
  const startKey = "school:desk:" + company.id + ":" + userId;
  const [pinned, setPinned] = useState(() => {
    try {
      return localStorage.getItem(startKey) === "1";
    } catch {
      return false;
    }
  });
  function pin() {
    try {
      localStorage.setItem(startKey, pinned ? "0" : "1");
      setPinned(!pinned);
    } catch {
      setNotice("This browser cannot save a start page.");
    }
  }
  const [notice, setNotice] = useState(""),
    [page, setPage] = useState(pinned ? desk : home);
  const [panel, show] = useState<Panel | null>(null);
  const [inspection, inspect] = useState<Target | null>(null);
  function toggleInspection() {
    if (inspection) {
      inspect(null);
      return;
    }
    const selected = document.querySelector<HTMLElement>(
      ".erp main [aria-selected='true'][data-record],.erp main [data-source]",
    );
    const focus: Target = { page };
    if (selected?.dataset["record"]) focus.record = selected.dataset["record"];
    if (selected?.dataset["source"]) focus.table = selected.dataset["source"];
    if (panel?.type === "document")
      Object.assign(focus, {
        table: "documents",
        record: panel.number,
        page: "Posted Document",
      });
    if (panel?.type === "customer")
      Object.assign(focus, {
        table: "customers",
        record: panel.customer.number,
        page: "Customer Card",
      });
    if (panel?.type === "student")
      Object.assign(focus, {
        table: "student_profiles",
        record: panel.student.number,
        page: "Student Card",
      });
    if (panel?.type === "vendor")
      Object.assign(focus, {
        table: "vendors",
        record: panel.vendor.number,
        page: "Vendor Card",
      });
    if (panel?.type === "account")
      Object.assign(focus, {
        table: "accounts",
        record: panel.account.code,
        page: "G/L Account Card",
      });
    if (panel?.type === "draft" || panel?.type === "quick")
      Object.assign(focus, {
        table: "",
        record: "",
        page: "Unposted transaction",
      });
    inspect(focus);
  }
  useEffect(() => {
    function inspectKey(e: KeyboardEvent) {
      if (e.ctrlKey && e.altKey && e.key === "F1" && !e.repeat) {
        e.preventDefault();
        e.stopPropagation();
        toggleInspection();
      }
    }
    window.addEventListener("keydown", inspectKey, true);
    return () => window.removeEventListener("keydown", inspectKey, true);
  });

  useEffect(() => {
    let live = true;
    setLoading(true);
    setError("");
    call<Workspace>("workspace", company.id)
      .then((result) => {
        if (live) setData(result);
      })
      .catch((err) => {
        if (live) {
          setError(message(err));
          setData(undefined);
          show(null);
        }
      })
      .finally(() => {
        if (live) setLoading(false);
      });
    return () => {
      live = false;
    };
  }, [company.id, revision]);
  useEffect(() => {
    function key(e: KeyboardEvent) {
      if (
        e.altKey &&
        e.key.toLowerCase() === "q" &&
        !document.querySelector("dialog[open]")
      ) {
        e.preventDefault();
        show({ type: "search" });
      }
    }
    const search = () => show({ type: "search" });
    window.addEventListener("erp:search", search);
    window.addEventListener("keydown", key);
    return () => {
      window.removeEventListener("keydown", key);
      window.removeEventListener("erp:search", search);
    };
  }, []);
  const done = (note: string) => {
    show(null);
    setNotice(note);
    refresh((v) => v + 1);
  };
  function launch(action: Voucher) {
    if (!data || data.role === "Viewer" || loading) return;
    if (needsApproval(data)) {
      go(
        action === "Payment"
          ? "Payment Journals"
          : action === "Receipt"
            ? "Cash Receipt Journals"
            : "General Journals",
      );
      return;
    }
    if (action === "Payment" || action === "Receipt")
      show({ type: "settle", kind: action });
    else if (action === "Journal") go("General Journals");
    else if (action === "Transfer") show({ type: "quick", format: action });
    else go(action);
  }
  useEffect(() => {
    function shortcut(e: KeyboardEvent) {
      if (
        !data ||
        loading ||
        panel ||
        inspection ||
        e.defaultPrevented ||
        e.repeat ||
        e.isComposing ||
        e.metaKey ||
        e.ctrlKey ||
        e.shiftKey ||
        document.querySelector("dialog[open]")
      )
        return;
      if (e.altKey) {
        const k = e.key.toLowerCase();
        if (k !== "a" && k !== "l") return;
        e.preventDefault();
        go(k === "a" ? desk : "Find a ledger");
        return;
      }
      if (
        page !== desk ||
        data.role === "Viewer" ||
        (e.target instanceof HTMLElement &&
          e.target.closest("input,select,textarea,[contenteditable]"))
      )
        return;
      const voucher = vouchers.find((v) => v.key === e.key);
      if (voucher) {
        e.preventDefault();
        launch(voucher.action);
      }
    }
    window.addEventListener("keydown", shortcut);
    return () => window.removeEventListener("keydown", shortcut);
  });
  function go(target: string) {
    if (target === "Find a ledger") {
      show({ type: "lookup" });
      return;
    }

    if (commands.includes(target)) {
      if (!data || data.role === "Viewer") return;
      if (target === "Record expense" || target === "Record income") {
        show({
          type: "quick",
          format: target === "Record expense" ? "Expense" : "Income",
        });
        return;
      }
      const voucher = vouchers.find((v) => v.label + " voucher" === target);
      if (voucher) {
        launch(voucher.action);
        return;
      }
      if (target === "New G/L Account" && data.role === "Owner")
        show({ type: "newAccount" });
      if (target === "New Customer") show({ type: "newCustomer" });
      if (target === "New Customer Invoice") {
        if (!data.customers?.length) {
          setNotice("Create a customer first.");
          show({ type: "newCustomer" });
        } else
          show({ type: "draft", draft: { kind: "Invoice", customer: "" } });
      }
      if (target === "New Student") show({ type: "newStudent" });
      if (target === "New Vendor") show({ type: "newVendor" });
      if (target === quick) show({ type: "quick", format: "Expense" });
      if (target === "New Purchase Invoice") {
        if (!data.vendors.length) {
          setNotice("Create a vendor first.");
          show({ type: "newVendor" });
        } else show({ type: "draft", draft: { kind: "Purchase" } });
      }
      if (target === "New Fee Invoice") {
        if (!data.students.length) {
          setNotice("Create a student first.");
          show({ type: "newStudent" });
        } else show({ type: "draft", draft: { kind: "Invoice" } });
      }
      return;
    }
    if (
      target !== page &&
      document.querySelector('[data-unsaved="true"]') &&
      !window.confirm("Leave this page without saving your changes?")
    )
      return;
    setPage(target);
    setNotice("");
    show(null);
    window.scrollTo(0, 0);
  }
  if (!data && !error) return <Loading />;
  if (!data)
    return (
      <section className="first">
        {error ? (
          <>
            <p role="alert">{error}</p>
            <button onClick={() => refresh((v) => v + 1)}>Retry</button>
          </>
        ) : (
          "Loading workspace…"
        )}
      </section>
    );
  const menu = navigation(data.role);
  const pages = Array.from(
    new Set(menu.flatMap((g) => g.sections.flatMap((s) => s.pages))),
  ).filter((p) => !commands.includes(p));
  return (
    <>
      {loading && (
        <div
          className="refreshLine"
          aria-label="Refreshing workspace"
          role="progressbar"
        />
      )}
      <nav
        aria-label="Departments"
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            const menu =
              e.target instanceof HTMLElement
                ? e.target.closest("details")
                : null;
            if (menu) {
              menu.open = false;
              menu.querySelector("summary")?.focus();
            }
          }
        }}
      >
        <strong className="schoolName" title={company.name}>
          {company.name}
        </strong>
        <button
          className={page === home ? "roleHome active" : "roleHome"}
          aria-label={home}
          title={home}
          onClick={() => go(home)}
        >
          <LayoutDashboard />
          <span>{home}</span>
        </button>
        {menu.map((g) => (
          <details
            key={g.name}
            name="departments"
            onBlur={(e) => {
              if (!e.currentTarget.contains(e.relatedTarget))
                e.currentTarget.open = false;
            }}
          >
            <summary
              className={
                g.sections.some((s) => s.pages.includes(page)) &&
                (page !== bills || g.name === "Purchase")
                  ? "active"
                  : ""
              }
            >
              <DepartmentIcon name={g.name} />
              {g.name}
              <ChevronDown />
            </summary>
            <div
              className={
                g.name === "Accounting"
                  ? "moduleMenu accountingMenu"
                  : "moduleMenu"
              }
            >
              {g.sections.map((section) => (
                <section key={section.label}>
                  {g.sections.length > 1 && <strong>{section.label}</strong>}
                  {section.pages.map((p) => (
                    <button
                      key={p}
                      onClick={(e) => {
                        e.currentTarget.closest("details")!.open = false;
                        go(p);
                      }}
                    >
                      {titleFor(p, data)}
                      {p === desk ? (
                        <kbd>Alt A</kbd>
                      ) : p === "Find a ledger" ? (
                        <kbd>Alt L</kbd>
                      ) : null}
                    </button>
                  ))}
                </section>
              ))}
            </div>
          </details>
        ))}
        <button
          className="tell"
          title="Tell Me (Alt+Q)"
          onClick={() => show({ type: "search" })}
        >
          <Search />
          Tell Me <kbd>Alt Q</kbd>
        </button>
        <button
          onClick={toggleInspection}
          title="Page Inspection (Ctrl+Alt+F1)"
          aria-label="Page Inspection"
        >
          <PanelRight />
        </button>
        <button
          aria-label="Refresh workspace"
          title="Refresh"
          disabled={loading}
          onClick={() => done("")}
        >
          <RefreshCw className={loading ? "spin" : undefined} />
        </button>
      </nav>
      <main
        data-screen={page}
        className={
          "work" +
          (registers.includes(page) || page === accounts ? " ledgerWork" : "")
        }
      >
        {notice && (
          <div role="status">
            {notice}
            <button aria-label="Dismiss" onClick={() => setNotice("")}>
              <X />
            </button>
          </div>
        )}
        {page !== home && page !== accounts && !registers.includes(page) && (
          <div className="heading">
            {page !== home && (
              <button aria-label="Role Center" onClick={() => go(home)}>
                <ArrowLeft />
              </button>
            )}
            <h1>{titleFor(page, data)}</h1>
            <span>{data.role} · INR</span>
          </div>
        )}
        <Books
          {...{ company, data, page, go, panel, show, done, loading }}
          userName={userName}
          userId={userId}
          pages={pages}
          launch={launch}
          pinned={pinned}
          pin={pin}
        />
      </main>
      {inspection && (
        <Inspector
          data={data}
          target={inspection}
          close={() => inspect(null)}
        />
      )}
    </>
  );
}

function Books({
  launch,
  pin,
  pinned,
  userName,
  userId,
  company,
  data,
  page,
  go,
  panel,
  show,
  done,
  pages,
  loading,
}: {
  userName: string;
  userId: string;
  company: Company;
  data: Workspace;
  page: string;
  go: (p: string) => void;
  panel: Panel | null;
  show: (p: Panel | null) => void;
  done: (note: string) => void;
  pages: string[];
  launch: (v: Voucher) => void;
  pinned: boolean;
  pin: () => void;
  loading: boolean;
}) {
  const prefs = data.personal ?? personalDefaults;
  const [dates, setDates] = useState(() => period(prefs.period, data));
  const [copyJournal, setCopyJournal] = useState<Posted>();
  const [chosenBatch, pickBatch] = useState<Batch>();
  const [sheetKey, reset] = useState(0);
  function start(b: Batch) {
    setCopyJournal(undefined);
    pickBatch(b);
    reset((v) => v + 1);
    go(pageOf(b));
  }
  useEffect(() => {
    if (!journals.includes(page)) pickBatch(undefined);
    if (page !== "General Journals") setCopyJournal(undefined);
  }, [page]);
  const [scope, setScope] = useState<{
    view?: string;
    source?: string;
    account?: string;
    fields?: Record<string, string>;
    from?: string;
    through?: string;
  }>({});
  const [target, setTarget] = useState("");
  const [drillId, reopen] = useState(0);
  function drill(page: string, filters: typeof scope) {
    setScope(filters);
    reopen((n) => n + 1);
    setTarget(page);
    go(page);
  }
  useEffect(() => {
    if (page !== target) {
      setScope({});
      setTarget("");
    }
  }, [page, target]);
  const [query, setQuery] = useState("");
  useEffect(() => {
    setDates(period(prefs.period, data));
  }, [prefs.revision]);
  const [asOf, setAsOf] = useState(today);
  useEffect(() => {
    if (page === agingPage || page === reconciliation)
      setAsOf(page === target ? (scope.through ?? today()) : today());
  }, [page, target, scope.through]);
  const canPost = data.role !== "Viewer";
  const control = data.accounts.find((a) => a.purpose === "Receivable")!.code;
  const docs = data.documents,
    pupils = data.students;
  const open = docs.filter(
    (d) => d.kind === "Invoice" && (d.remaining ?? 0) > 0,
  );
  const openBills = docs.filter(
    (d) => d.kind === "Purchase" && (d.remaining ?? 0) > 0,
  );
  const checks =
    page === reconciliation ? reconcile(data.accounts, atDate(docs, asOf)) : [];
  const vendorById = new Map(data.vendors.map((v) => [v.number, v]));
  const vendorCard = (vendor: Vendor) => show({ type: "vendor", vendor });
  const groupName = (code: string) => {
    const group = data.groups.find((g) => g.code === code);
    return code + " · " + (group?.name ?? "") + " → " + (group?.account ?? "");
  };
  function groupField(party: string) {
    return {
      ...field(
        "group",
        party + " Posting Group",
        data.groups
          .filter((g) => g.party === party)
          .map((g) => [g.code, groupName(g.code)]),
      ),
      initial: party === "Customer" ? "TRADE-AR" : "TRADE-AP",
    };
  }
  const totals = useMemo(() => balances(docs, control), [docs, control]);
  const customers =
    data.customers ??
    data.students.map((s) => ({
      ...s,
      terms: 0,
      posting_group: s.posting_group ?? "TRADE-AR",
    }));
  const customerById = new Map(customers.map((s) => [s.number, s]));
  const customerCard = (customer: Customer) =>
    show({ type: "customer", customer });
  const cc = panel?.type === "customer" ? panel.customer : undefined;
  const newBill = (
    <button onClick={() => go("New Customer Invoice")}>
      <Plus />
      Customer Invoice
    </button>
  );
  const studentById = new Map(data.students.map((s) => [s.number, s]));
  const docById = new Map(data.documents.map((d) => [d.number, d]));
  const close = () => show(null);
  const draft = (d: Draft) => show({ type: "draft", draft: d });
  const view = (r: Cell[]) => show({ type: "document", number: String(r[0]) });
  const studentCard = (s: Student) => show({ type: "student", student: s });
  const accountCard = (a: Account) => show({ type: "account", account: a });
  const nameOf = (d: Posted) =>
    d.vendor
      ? (vendorById.get(d.vendor)?.name ?? "")
      : (customerById.get(d.student ?? "")?.name ?? "");
  function documentGrid(list: Posted[], compact = false) {
    return (
      <PostingGrid
        title={posted}
        compact={compact}
        columns={[
          "Posting date",
          "Type",
          "Description",
          "Source Name",
          "Amount (₹)",
          "Status",
        ]}
        rows={list.map((d) => [
          d,
          dateLabel(d.posting_date),
          d.kind,
          d.memo,
          nameOf(d),
          d.amount,
          isReversed(d)
            ? "Reversed"
            : d.remaining === 0
              ? "Paid"
              : d.remaining
                ? "Open"
                : "Posted",
        ])}
        open={(d) => view([d.number])}
        empty="Posted invoices, receipts and journals will appear here."
      />
    );
  }
  function partyStatistics(number: string, vendor: boolean) {
    const history = docs.filter(
      (d) => (vendor ? d.vendor : d.student) === number,
    );
    const unpaid = history.filter((d) => !!d.remaining);
    const late = unpaid.filter((d) => overdue(d, day));
    const posted = history.filter((d) => !d.reversed_by);
    const amount = (list: Posted[]) =>
      money(list.reduce((s, d) => s + (d.remaining ?? 0), 0));
    const invoiceTotal = posted
      .filter((d) => d.kind === (vendor ? "Purchase" : "Invoice"))
      .reduce((s, d) => s + d.amount, 0);
    const settled = posted
      .filter((d) => d.kind === (vendor ? "Payment" : "Receipt"))
      .reduce((s, d) => s + d.amount, 0);
    const openView = (view: string) =>
      drill(vendor ? apPage : ledger, { source: number, view });
    return (
      <section className="recordStats">
        <button onClick={() => openView("Invoices")}>
          Invoiced<strong>₹{money(invoiceTotal)}</strong>
        </button>
        <button onClick={() => openView("Payments")}>
          {vendor ? "Paid" : "Received"}
          <strong>₹{money(settled)}</strong>
        </button>
        <button onClick={() => openView("Open entries")}>
          Open invoices ({unpaid.length})<strong>₹{amount(unpaid)}</strong>
        </button>
        <button
          className={late.length ? "late" : ""}
          onClick={() => openView("Overdue")}
        >
          Overdue ({late.length})<strong>₹{amount(late)}</strong>
        </button>
      </section>
    );
  }
  function entries(account?: string) {
    return (
      <PostingGrid
        title={gl}
        compact={!!account}
        columns={[
          "Posting date",
          "Type",
          "Account",
          "Description",
          "Debit (₹)",
          "Credit (₹)",
        ]}
        rows={docs.flatMap((d) =>
          d.lines
            .filter((l) => !account || l.account === account)
            .map<PostingRow>((l) => [
              d,
              dateLabel(d.posting_date),
              d.kind,
              l.account,
              d.memo,
              Math.max(0, l.paise),
              Math.max(0, -l.paise),
            ]),
        )}
        open={(d) => view([d.number])}
      />
    );
  }
  function studentEntries(student?: string) {
    return (
      <PostingGrid
        title={ledger}
        compact={!!student}
        columns={[
          "Posting date",
          "Customer",
          "Name",
          "Type",
          "Applies to",
          "Amount (₹)",
        ]}
        rows={docs
          .filter((d) => d.student && (!student || student === d.student))
          .map((d) => [
            d,
            dateLabel(d.posting_date),
            d.student!,
            nameOf(d),
            d.kind,
            d.applies_to ?? docById.get(d.reverses ?? "")?.applies_to ?? "",
            d.movement ?? 0,
          ])}
        open={(d) => view([d.number])}
      />
    );
  }
  const due = open.reduce((n, d) => n + d.remaining!, 0);
  const day = today();
  const receipts = docs.filter(
    (d) => d.kind === "Receipt" && !d.reversed_by && d.posting_date === day,
  );
  const paidDocs = docs.filter(
    (d) => d.kind === "Payment" && !d.reversed_by && d.posting_date === day,
  );
  const payables = openBills.reduce((v, d) => v + d.remaining!, 0);
  const aged = ageInvoices(
    docs,
    asOf ||
      docs.reduce(
        (latest, d) => (d.posting_date > latest ? d.posting_date : latest),
        day,
      ),
  );
  const selected =
    panel?.type === "document" ? docById.get(panel.number) : undefined;
  const opposite = selected
    ? docById.get(selected.reverses ?? selected.reversed_by ?? "")
    : undefined;
  const applied = selected ? appliedDocuments(data.documents, selected) : [];
  const isBook = [
    desk,
    ...reports,
    ...journals,
    queue,
    registersPage,
    dayBook,
    bankPage,
    ...financePages,
    settingsPage,
    vendors,
    bills,
    payments,
    reconciliation,
    agingPage,
    tradeGroups,
    apPage,
    "Customers",
    "Posted Customer Invoices",
    "Posted Fee Invoices",
    "Posted Purchase Invoices",
    "Posted Receipts",
    "Posted Payments",
    "Received Today",
    home,
    accounts,
    students,
    posted,
    ledger,
    gl,
    trial,
    outstanding,
  ].includes(page);
  const newStudent = (
    <button onClick={() => show({ type: "newStudent" })}>
      <Plus />
      New Student
    </button>
  );
  const invoice = (
    <button
      disabled={!pupils.length}
      title={pupils.length ? "Bill a student" : "Add a student first"}
      onClick={() => draft({ kind: "Invoice" })}
    >
      <FileText />
      Fee Invoice
    </button>
  );
  const receipt = (
    <button
      disabled={!open.length}
      title="Apply a payment to an open invoice"
      onClick={() => go("Cash Receipt Journals")}
    >
      <Wallet />
      Receive Payment
    </button>
  );
  const journal = (
    <button onClick={() => go("General Journals")}>
      <BookOpen />
      General Journal
    </button>
  );
  const addVendor = (
    <button onClick={() => show({ type: "newVendor" })}>
      <Plus />
      New Vendor
    </button>
  );
  const purchase = (
    <button
      disabled={!data.vendors.length}
      title={data.vendors.length ? "Purchase Invoice" : "Add a vendor first"}
      onClick={() => draft({ kind: "Purchase" })}
    >
      <Plus />
      Purchase Invoice
    </button>
  );
  const payment = (
    <button disabled={!openBills.length} onClick={() => go("Payment Journals")}>
      <Wallet />
      Payment Journal
    </button>
  );
  const pc = panel?.type === "vendor" ? panel.vendor : undefined;
  const groupParty =
    panel?.type === "vendorGroup"
      ? "Vendor"
      : panel?.type === "customerGroup"
        ? "Customer"
        : null;
  const enter = (format: Format) =>
    format === "Journal"
      ? go("General Journals")
      : show({ type: "quick", format });
  const common = {
    data,
    docs,
    go,
    enter,
    drill,
    open: (d: Posted) => view([d.number]),
  };
  const range =
    page === target && scope.from !== undefined && scope.through !== undefined
      ? { from: scope.from, through: scope.through }
      : undefined;
  const props = {
    company: company.id,
    data,
    page,
    done,
    initialStatus: page === target ? (scope.view ?? "") : "",
    go: (p: string) => {
      if (p === page) {
        setCopyJournal(undefined);
        pickBatch(undefined);
        reset((v) => v + 1);
      }
      go(p);
    },
    view: (d: Posted) => view([d.number]),
    start,
    initial:
      chosenBatch && pageOf(chosenBatch) === page ? chosenBatch : undefined,
  };
  const matches =
    panel?.type === "search"
      ? findCommands(data.role, query, titleFor(pl, data))
      : [];
  return (
    <>
      {isBook &&
        page !== desk &&
        page !== home &&
        ![
          ...registers,
          ...reports,
          ...journals,
          queue,
          registersPage,
          dayBook,
          bankPage,
          ...financePages,
          settingsPage,
        ].includes(page) && (
          <div className="actions">
            {canPost && (
              <>
                {page === students && newStudent}
                {page === "Customers" && (
                  <button onClick={() => go("New Customer")}>
                    <Plus />
                    New Customer
                  </button>
                )}
                {[
                  "Customers",
                  "Posted Customer Invoices",
                  posted,
                  outstanding,
                ].includes(page) && newBill}
                {page === vendors && addVendor}
                {[vendors, bills, posted].includes(page) && purchase}
                {[vendors, bills, posted].includes(page) && payment}
                {page === tradeGroups && data.role === "Owner" && (
                  <>
                    <button onClick={() => show({ type: "customerGroup" })}>
                      <Plus />
                      Customer Posting Group
                    </button>
                    <button onClick={() => show({ type: "vendorGroup" })}>
                      <Plus />
                      Vendor Posting Group
                    </button>
                  </>
                )}
                {[students, "Posted Fee Invoices"].includes(page) && invoice}
                {[home, ledger, posted, outstanding].includes(page) && receipt}
                {[home, accounts, gl, posted].includes(page) && journal}
                {page === accounts && data.role === "Owner" && (
                  <button onClick={() => show({ type: "newAccount" })}>
                    <Plus />
                    New Account
                  </button>
                )}
              </>
            )}
            {(page === reconciliation || page === agingPage) && (
              <>
                <label>
                  Through
                  <input
                    type="date"
                    value={asOf}
                    onChange={(e) => setAsOf(e.target.value)}
                  />
                </label>
                <button onClick={() => window.print()}>
                  <Printer />
                  Print
                </button>
              </>
            )}
          </div>
        )}
      {page === desk && (
        <AccountingDesk {...{ data, go, drill, launch, pin, pinned }} />
      )}
      {panel?.type === "lookup" && (
        <Dialog title="Ledger search" close={close}>
          <LedgerLookup data={data} drill={drill} auto />
        </Dialog>
      )}
      {panel?.type === "settle" && canPost && !needsApproval(data) && (
        <SettlementPicker
          data={data}
          kind={panel.kind}
          close={close}
          go={go}
          enter={enter}
          choose={(d) => draft({ kind: panel.kind, reference: d.number })}
        />
      )}
      {page === home && (
        <FinanceHome
          userName={userName}
          {...common}
          dates={dates}
          setDates={setDates}
        />
      )}
      {page === reviewPage && (
        <AccountingReview
          key={page + "/" + drillId + JSON.stringify(scope)}
          {...common}
          done={done}
          company={company.id}
          initial={page === target ? scope.through || today() : today()}
        />
      )}
      {page === tablesPage && (
        <Inspector data={data} target={{ page }} full close={() => {}} />
      )}
      {page === packagePage && data.role === "Owner" && (
        <Packages company={company.id} data={data} done={done} />
      )}
      {[bankAccountsPage, bankLedgerPage, bankCheckPage].includes(page) && (
        <Banking
          key={page + "/" + drillId + JSON.stringify(scope)}
          {...common}
          company={company.id}
          done={done}
          page={page}
          initial={page === target ? scope : {}}
        />
      )}
      {[rulesPage, auditPage].includes(page) && data.role === "Owner" && (
        <Policies
          key={page + "-" + data.rules?.revision}
          data={data}
          company={company.id}
          page={page}
          done={done}
        />
      )}
      {page === settingsPage && (
        <Settings
          key={
            (data.personal?.revision ?? 0) + "-" + (data.finance?.revision ?? 0)
          }
          data={data}
          company={company.id}
          pages={pages}
          done={done}
        />
      )}
      {page === bankPage && (
        <Bank
          data={data}
          company={company.id}
          initial={scope.account ?? ""}
          done={done}
          open={common.open}
        />
      )}
      {(page === dayBook || page === cash) && (
        <Book
          key={page}
          {...common}
          page={page}
          company={company.name}
          initial={{
            ...(range ?? dates),
            ...(page === target && scope.account
              ? { account: scope.account }
              : {}),
          }}
        />
      )}
      {(panel?.type === "draft" || panel?.type === "quick") &&
        needsApproval(data) && (
          <Dialog title="Owner approval required" close={close}>
            <p>
              Prepare and send a journal batch for approval. Only the owner can
              post directly or reverse transactions while this rule is enabled.
            </p>
            <footer>
              <button
                className="primary"
                onClick={() =>
                  go(
                    panel.type === "draft"
                      ? ((
                          {
                            Payment: "Payment Journals",
                            Receipt: "Cash Receipt Journals",
                            Invoice:
                              panel.draft.customer === undefined
                                ? "Fee Generation Worksheet"
                                : "General Journals",
                          } as Record<string, string>
                        )[panel.draft.kind] ?? "General Journals")
                      : "General Journals",
                  )
                }
              >
                Open worksheet
              </button>
            </footer>
          </Dialog>
        )}
      {panel?.type === "quick" && canPost && !needsApproval(data) && (
        <QuickEntry
          data={data}
          company={company.id}
          initial={panel.format}
          close={close}
          go={go}
          done={(number) => {
            done("Posted " + number + ".");
            show({ type: "document", number });
          }}
        />
      )}
      {registers.includes(page) && (
        <Ledger
          key={page + "/" + drillId + JSON.stringify(scope)}
          page={page}
          data={data}
          scope={company.id + ":" + userId}
          initial={page === target ? scope : {}}
          company={company.id}
          done={done}
          open={(d) => view([d.number])}
          account={accountCard}
          related={(d, toGL) =>
            drill(toGL ? gl : d.vendor ? apPage : ledger, {
              fields: { "Document No.": "=" + documentNo(d) },
            })
          }
          settle={(d) =>
            draft({
              kind: d.vendor ? "Payment" : "Receipt",
              reference: d.number,
            })
          }
          party={(d) => {
            if (d.vendor) vendorCard(vendorById.get(d.vendor)!);
            else if (d.student) customerCard(customerById.get(d.student)!);
          }}
          actions={
            canPost &&
            (page === gl ? (
              <>
                <button onClick={() => enter("Expense")}>
                  <Plus />
                  New transaction
                </button>
                {journal}
              </>
            ) : page === ledger ? (
              <>
                {newBill}
                {receipt}
              </>
            ) : (
              <>
                {purchase}
                {payment}
              </>
            ))
          }
        />
      )}
      {page === vendors && (
        <Grid
          title={vendors}
          columns={[
            "No.",
            "Name",
            "Vendor Posting Group",
            "Terms (days)",
            "Balance (₹)",
          ]}
          rows={data.vendors.map((v) => [
            v.number,
            v.name,
            v.posting_group,
            String(v.terms),
            totals.vendors.get(v.number) ?? 0,
          ])}
          open={(r) => vendorCard(vendorById.get(String(r[0]))!)}
          empty="Choose New Vendor to enter your first supplier."
        />
      )}
      {page === bills && (
        <>
          <p>Trade payables · ₹{money(payables)}</p>
          <Grid
            title={bills}
            columns={[
              "Document No.",
              "Vendor Invoice No.",
              "Vendor",
              "Name",
              "Due date",
              "Original (₹)",
              "Remaining (₹)",
            ]}
            rows={openBills.map((d) => [
              d.number,
              d.external_no ?? "",
              d.vendor!,
              nameOf(d),
              dateLabel(d.due_date!),
              d.amount,
              d.remaining!,
            ])}
            open={view}
          />
        </>
      )}
      {page === payments && documentGrid(paidDocs)}
      {page === "Posted Fee Invoices" &&
        documentGrid(
          docs.filter(
            (d) => d.kind === "Invoice" && d.lines.some((l) => l.fee),
          ),
        )}
      {page === "Posted Customer Invoices" &&
        documentGrid(
          docs.filter(
            (d) => d.kind === "Invoice" && !d.lines.some((l) => l.fee),
          ),
        )}
      {page === "Posted Purchase Invoices" &&
        documentGrid(docs.filter((d) => d.kind === "Purchase"))}
      {page === "Posted Payments" &&
        documentGrid(docs.filter((d) => d.kind === "Payment"))}
      {page === "Posted Receipts" &&
        documentGrid(docs.filter((d) => d.kind === "Receipt"))}
      {page === tradeGroups && (
        <>
          <p>
            Each group posts to its control account. Receipts and payments
            always use the original invoice’s account.
          </p>
          <Grid
            title={page}
            columns={[
              "G/L Account No.",
              "Posting Group",
              "Description",
              "Source Type",
              "Account Name",
              "Direct Posting",
            ]}
            rows={[
              ...data.groups,
              ...[
                ...new Map(
                  (data.banks ?? []).map((b) => [
                    b.posting_group,
                    {
                      code: b.posting_group,
                      party: "Bank",
                      name: "Bank control " + b.account,
                      account: b.account,
                    },
                  ]),
                ).values(),
              ],
            ].map((g) => [
              g.account,
              g.code,
              g.name,
              g.party,
              data.accounts.find((a) => a.code === g.account)!.name,
              "No",
            ])}
            open={(r) =>
              accountCard(data.accounts.find((a) => a.code === r[0])!)
            }
          />
        </>
      )}
      {page === reconciliation && (
        <>
          <p>
            {asOf ? "As of " + dateLabel(asOf) : "All dates"} · Positive amounts
            show what is due. Select an account to see its posting lines.
          </p>
          <Grid
            title={page}
            columns={[
              "G/L Account No.",
              "Name",
              "G/L (₹)",
              "Subledger (₹)",
              "Open Invoices (₹)",
              "G/L Difference (₹)",
              "Open Difference (₹)",
              "Unlinked",
            ]}
            rows={checks.map((x) => [
              x.a.code,
              x.a.name,
              x.gl,
              x.subledger,
              x.outstanding,
              x.gl - x.subledger,
              x.subledger - x.outstanding,
              String(x.exceptions.length),
            ])}
            open={(r) => drill(gl, { account: String(r[0]), through: asOf })}
          />
          <h3>Entries without a matching subledger movement</h3>
          <PostingGrid
            compact
            title="Exceptions"
            columns={[
              "Posting date",
              "G/L Account",
              "Description",
              "Amount (₹)",
            ]}
            rows={checks.flatMap((x) =>
              x.exceptions.map<PostingRow>((d) => [
                d,
                dateLabel(d.posting_date),
                x.a.code,
                d.memo,
                d.lines.reduce(
                  (n, l) => n + (l.account === x.a.code ? l.paise : 0),
                  0,
                ),
              ]),
            )}
            open={(d) => view([d.number])}
            empty="No unresolved control entries at this date."
          />
          {checks.some((x) => x.cancelled.length > 0) && (
            <details className="cardTab">
              <summary>Reversed historical journals</summary>
              <p>
                Each reversal exactly offsets its linked journal. Both remain in
                the G/L and are excluded from the unlinked count from the
                reversal date.
              </p>
              <Grid
                compact
                title="Reversed historical journals"
                columns={[
                  "Document No.",
                  "Posting date",
                  "G/L Account",
                  "Reversal posting ID",
                  "Reversed",
                  "Reversal date",
                ]}
                rows={checks.flatMap((x) =>
                  x.cancelled
                    .filter((d) => d.kind === "Journal")
                    .map((d) => {
                      const rev = x.cancelled.find(
                        (r) => r.reverses === d.number,
                      )!;
                      return [
                        d.number,
                        dateLabel(d.posting_date),
                        x.a.code,
                        rev.number,
                        reversedText(rev),
                        dateLabel(rev.posting_date),
                      ];
                    }),
                )}
                open={view}
              />
            </details>
          )}
        </>
      )}
      {page === agingPage && (
        <>
          <p>
            Outstanding · {asOf ? dateLabel(asOf) : "All dates"} · Days past due
            · INR
          </p>
          {["Customer", "Vendor"].map((p) => {
            const lines = aged.filter((x) =>
              p === "Vendor" ? x.d.vendor : x.d.student,
            );
            return (
              <section key={p}>
                <h3>
                  {p === "Customer" ? "Trade Receivables" : "Trade Payables"} ·
                  ₹{money(lines.reduce((n, x) => n + x.amount, 0))}
                </h3>
                <Grid
                  title={p + " aging"}
                  columns={[
                    "Invoice No.",
                    p,
                    "Due date",
                    "Current",
                    "1–30",
                    "31–60",
                    "61–90",
                    "Over 90",
                    "Total (₹)",
                  ]}
                  rows={lines.map((x) => [
                    x.d.number,
                    nameOf(x.d),
                    dateLabel(x.d.due_date ?? x.d.posting_date),
                    ...[0, 1, 2, 3, 4].map((i) =>
                      x.bucket === i ? x.amount : 0,
                    ),
                    x.amount,
                  ])}
                  open={view}
                />
              </section>
            );
          })}
        </>
      )}
      {page === "Customers" && (
        <Grid
          title={page}
          columns={[
            "No.",
            "Customer Name",
            "Posting Group",
            "Receivables Account",
            "Terms (days)",
            "Balance (₹)",
          ]}
          rows={customers.map((c) => [
            c.number,
            c.name,
            c.posting_group,
            data.groups.find((g) => g.code === c.posting_group)?.account ?? "",
            String(c.terms),
            totals.students.get(c.number) ?? 0,
          ])}
          open={(r) => customerCard(customerById.get(String(r[0]))!)}
          empty="Choose New Customer to start."
        />
      )}
      {page === students && (
        <Grid
          title={page}
          columns={[
            "No.",
            "Name",
            "Posting Group",
            "Class / section",
            "Session",
            "Balance (₹)",
          ]}
          rows={pupils.map((s) => [
            s.number,
            s.name,
            s.posting_group ?? "TRADE-AR",
            s.grade,
            s.session,
            totals.students.get(s.number) ?? 0,
          ])}
          open={(r) => studentCard(studentById.get(String(r[0]))!)}
          empty="No students in this view."
        />
      )}
      {page === posted && documentGrid(docs)}

      {page === "Received Today" && documentGrid(receipts)}

      {page === outstanding && (
        <>
          <p>Outstanding · ₹{money(due)}</p>
          <Grid
            title={page}
            columns={[
              "Invoice No.",
              "Posting date",
              "Customer",
              "Name",
              "Original (₹)",
              "Remaining (₹)",
            ]}
            rows={open.map((d) => [
              d.number,
              dateLabel(d.posting_date),
              d.student!,
              nameOf(d),
              d.amount,
              d.remaining!,
            ])}
            open={view}
            empty="No invoices outstanding."
          />
        </>
      )}
      {page === accounts && (
        <Chart
          data={data}
          period={range ?? dates}
          card={accountCard}
          company={company.id}
          done={done}
          add={() => show({ type: "newAccount" })}
          open={(d) => view([d.number])}
          drill={(filters) => drill(gl, filters)}
          go={go}
        />
      )}
      {page !== accounts && page !== cash && reports.includes(page) && (
        <Report
          key={page}
          page={page}
          company={company.name}
          data={data}
          period={range ?? dates}
          card={accountCard}
          add={() => show({ type: "newAccount" })}
          drill={(account, from, through, side) =>
            drill(gl, {
              account,
              from,
              through,
              ...(side ? { fields: { [side + " Amount (₹)"]: ">0" } } : {}),
            })
          }
        />
      )}
      {journals.includes(page) && (
        <Worksheet key={page + sheetKey} {...props} copyJournal={copyJournal} />
      )}
      {(page === queue || page === registersPage) && (
        <BatchList key={page + props.initialStatus} {...props} />
      )}
      {!isBook && (
        <Setup
          review={(through) =>
            drill(reviewPage, { through: through || today() })
          }
          key={page}
          data={data}
          company={company.id}
          page={page}
          done={done}
        />
      )}

      {panel?.type === "newCustomer" && (
        <FormCard
          title="New Customer"
          close={close}
          fields={[
            { name: "name", label: "Customer Name" },
            groupField("Customer"),
            {
              name: "terms",
              label: "Payment terms in days (0–365)",
              initial: String(data.rules?.customer_terms ?? 0),
              pattern: "[0-9]{1,3}",
            },
          ]}
          save={async (v) => {
            const c = await call<{ number: string }>("customer", company.id, v);
            done("Customer " + c.number + " created.");
          }}
        />
      )}
      {cc && (
        <Dialog title={"Customer Card · " + cc.number} close={close}>
          <h2>{cc.name}</h2>
          <dl>
            <div>
              <dt>Posting Group</dt>
              <dd>{groupName(cc.posting_group)}</dd>
            </div>
            <div>
              <dt>Payment terms</dt>
              <dd>{cc.terms} days</dd>
            </div>
            <div>
              <dt>Balance</dt>
              <dd>₹{money(totals.students.get(cc.number) ?? 0)}</dd>
            </div>
          </dl>
          {partyStatistics(cc.number, false)}
          <div className="actions">
            {canPost && (
              <button
                onClick={() => draft({ kind: "Invoice", customer: cc.number })}
              >
                New Customer Invoice
              </button>
            )}
            <button onClick={() => drill(ledger, { source: cc.number })}>
              Ledger Entries
            </button>
            {data.role === "Owner" && (
              <button
                onClick={() =>
                  show({
                    type: "assign",
                    party: "Customer",
                    number: cc.number,
                    group: cc.posting_group,
                  })
                }
              >
                Change Posting Group
              </button>
            )}
          </div>
          <h3>{ledger}</h3>
          {studentEntries(cc.number)}
        </Dialog>
      )}
      {panel?.type === "newVendor" && (
        <FormCard
          title="New Vendor"
          close={close}
          fields={[
            { name: "name", label: "Vendor Name" },
            groupField("Vendor"),
            {
              name: "terms",
              label: "Payment Terms (days)",
              initial: String(data.rules?.vendor_terms ?? 30),
              pattern: "[0-9]{1,3}",
            },
          ]}
          save={async (v) => {
            const x = await call<{ number: string }>("vendor", company.id, v);
            done("Vendor " + x.number + " created.");
          }}
        />
      )}
      {groupParty && (
        <FormCard
          title={"New " + groupParty + " Posting Group"}
          close={close}
          description="Choose a matching control account or an unused general account. Creating this group prevents direct journal postings to the selected account."
          fields={[
            { name: "code", label: "Code", pattern: "[a-zA-Z0-9_]{1,20}" },
            { name: "name", label: "Description" },
            field(
              "account",
              groupParty === "Vendor"
                ? "Payables Account"
                : "Receivables Account",
              data.accounts
                .filter(
                  (a) =>
                    a.category ===
                      (groupParty === "Vendor" ? "Liability" : "Asset") &&
                    (isControl(a) ||
                      (a.purpose === "General" &&
                        !data.documents.some((d) =>
                          d.lines.some((l) => l.account === a.code),
                        ))),
                )
                .map((a) => [a.code, named(a)]),
            ),
          ]}
          save={async (v) => {
            await call("group", company.id, { ...v, party: groupParty });
            done("Posting group created.");
          }}
        />
      )}
      {panel?.type === "assign" && (
        <FormCard
          title={"Posting Group · " + panel.number}
          close={close}
          description="This change applies to future invoices. Existing entries keep their original posting group."
          fields={[{ ...groupField(panel.party), initial: panel.group }]}
          save={async (v) => {
            await call("assign", company.id, {
              ...v,
              number: panel.number,
              party: panel.party,
            });
            done("Posting group changed.");
          }}
        />
      )}
      {pc && (
        <Dialog title={"Vendor Card · " + pc.number} close={close}>
          <h2>{pc.name}</h2>
          <details open className="cardTab">
            <summary>General</summary>
            <dl>
              <div>
                <dt>Vendor No.</dt>
                <dd>{pc.number}</dd>
              </div>
              <div>
                <dt>Payment Terms</dt>
                <dd>{pc.terms} days</dd>
              </div>
              <div>
                <dt>Posting Group</dt>
                <dd>{groupName(pc.posting_group)}</dd>
              </div>
              <div>
                <dt>Balance (₹)</dt>
                <dd>{money(totals.vendors.get(pc.number) ?? 0)}</dd>
              </div>
            </dl>
          </details>
          {partyStatistics(pc.number, true)}
          <div className="actions">
            {canPost && (
              <button
                className="primary"
                onClick={() => draft({ kind: "Purchase", vendor: pc.number })}
              >
                New Purchase Invoice
              </button>
            )}
            <button onClick={() => drill(apPage, { source: pc.number })}>
              Ledger Entries
            </button>
            {data.role === "Owner" && (
              <button
                onClick={() =>
                  show({
                    type: "assign",
                    number: pc.number,
                    group: pc.posting_group,
                    party: "Vendor",
                  })
                }
              >
                Change Posting Group
              </button>
            )}
          </div>
          <h3>Vendor Ledger Entries</h3>
          <PostingGrid
            compact
            title={apPage}
            columns={[
              "Posting date",
              "Type",
              "Description",
              "Amount (₹)",
              "Remaining (₹)",
            ]}
            rows={docs
              .filter((d) => d.vendor === pc.number)
              .map((d) => [
                d,
                dateLabel(d.posting_date),
                d.kind,
                d.memo,
                d.movement!,
                d.remaining ? -d.remaining : 0,
              ])}
            open={(d) => view([d.number])}
          />
        </Dialog>
      )}
      {panel?.type === "newStudent" && (
        <FormCard
          title="New Student"
          fields={[
            { name: "name", label: "Student name" },
            groupField("Customer"),
            { name: "grade", label: "Class / section", pattern: ".{1,40}" },
            {
              name: "session",
              label: "Academic session",
              pattern: ".{1,30}",
              initial:
                yearStart().slice(0, 4) +
                "-" +
                String(Number(yearStart().slice(0, 4)) + 1).slice(-2),
            },
          ]}
          save={async (v) => {
            const s = await call<{ number: string }>("student", company.id, v);
            done("Student " + s.number + " created.");
          }}
          close={close}
        />
      )}
      {panel?.type === "newAccount" && (
        <FormCard
          title="New G/L Account"
          fields={[
            {
              name: "code",
              label: "Account No. (3–12 digits)",
              pattern: "[0-9]{3,12}",
            },
            { name: "name", label: "Account name", pattern: ".{1,100}" },
            field(
              "category",
              "Category",
              choices("Asset", "Liability", "Fund", "Income", "Expense"),
            ),
            {
              ...field(
                "purpose",
                "Posting purpose",
                choices("General", "Cash"),
              ),
              initial: "General",
              hint: "Cash requires Asset. For a bank, create a general asset and link it in Bank Accounts.",
            },
          ]}
          save={async (v) => {
            await call("account", company.id, v);
            done("G/L account created.");
          }}
          close={close}
        />
      )}
      {panel?.type === "student" && (
        <Dialog title={"Student Card · " + panel.student.number} close={close}>
          <h2>{panel.student.name}</h2>
          <details open className="cardTab">
            <summary>General</summary>
            <dl>
              <div>
                <dt>Class / Section</dt>
                <dd>{panel.student.grade}</dd>
              </div>
              <div>
                <dt>Academic Session</dt>
                <dd>{panel.student.session}</dd>
              </div>
              <div>
                <dt>Customer Posting Group</dt>
                <dd>{groupName(panel.student.posting_group ?? "TRADE-AR")}</dd>
              </div>
              <div>
                <dt>Balance (₹)</dt>
                <dd>{money(totals.students.get(panel.student.number) ?? 0)}</dd>
              </div>
            </dl>
          </details>
          {partyStatistics(panel.student.number, false)}
          {canPost && (
            <button
              className="primary"
              onClick={() =>
                draft({ kind: "Invoice", student: panel.student.number })
              }
            >
              New Fee Invoice
            </button>
          )}

          <div className="actions">
            <button
              onClick={() => drill(ledger, { source: panel.student.number })}
            >
              Ledger Entries
            </button>
            {data.role === "Owner" && (
              <button
                onClick={() =>
                  show({
                    type: "assign",
                    number: panel.student.number,
                    group: panel.student.posting_group ?? "TRADE-AR",
                    party: "Customer",
                  })
                }
              >
                Change Posting Group
              </button>
            )}
          </div>
          <h3>{ledger}</h3>
          {studentEntries(panel.student.number)}
        </Dialog>
      )}
      {panel?.type === "account" && (
        <Dialog
          title={"G/L Account Card · " + panel.account.code}
          close={close}
        >
          <h2>{panel.account.name}</h2>
          <details open className="cardTab">
            <summary>General</summary>
            <dl>
              <div>
                <dt>Category</dt>
                <dd>{panel.account.category}</dd>
              </div>
              <div>
                <dt>Posting Type</dt>
                <dd>{panel.account.purpose}</dd>
              </div>
              <div>
                <dt>Direct Posting</dt>
                <dd>{canDirect(panel.account) ? "Yes" : "No"}</dd>
              </div>
            </dl>
          </details>
          <div className="recordStats">
            {(["debit", "credit", "net"] as const).map((key) => {
              const { debit, credit } = totals.accounts.get(
                panel.account.code,
              ) ?? { debit: 0, credit: 0 };
              return (
                <button
                  key={key}
                  onClick={() =>
                    drill(gl, {
                      account: panel.account.code,
                      fields:
                        key === "net"
                          ? {}
                          : {
                              [key === "debit"
                                ? "Debit Amount (₹)"
                                : "Credit Amount (₹)"]: ">0",
                            },
                    })
                  }
                >
                  {key === "debit"
                    ? "Debit"
                    : key === "credit"
                      ? "Credit"
                      : "Balance"}
                  <strong>
                    ₹
                    {money(
                      key === "debit"
                        ? debit
                        : key === "credit"
                          ? credit
                          : debit - credit,
                    )}
                  </strong>
                </button>
              );
            })}
          </div>
          <div className="actions">
            <button onClick={() => drill(gl, { account: panel.account.code })}>
              General Ledger Entries
            </button>
            {panel.account.purpose === "Bank" && (
              <button
                onClick={() =>
                  drill(bankLedgerPage, { source: panel.account.code })
                }
              >
                Bank Ledger Entries
              </button>
            )}
            {isControl(panel.account) && (
              <button
                onClick={() =>
                  drill(panel.account.purpose === "Payable" ? apPage : ledger, {
                    account: panel.account.code,
                  })
                }
              >
                {panel.account.purpose === "Payable" ? apPage : ledger}
              </button>
            )}
          </div>
          <h3>G/L Entries</h3>
          {entries(panel.account.code)}
        </Dialog>
      )}
      {panel?.type === "draft" && canPost && !needsApproval(data) && (
        <Posting
          draft={panel.draft}
          data={data}
          company={company.id}
          close={close}
          done={(number) => {
            done(
              panel.draft.kind === "Reversal"
                ? "Posted reversal for " + panel.draft.reference + "."
                : "Posted " + number + ".",
            );
            show({ type: "document", number });
          }}
        />
      )}
      {panel?.type === "document" && !selected && (
        <Dialog title={panel.number} close={close}>
          <p>
            {loading
              ? "Loading posted document…"
              : "Refresh to view the posted document."}
          </p>
        </Dialog>
      )}
      {selected && (
        <Dialog
          title={
            (selected.kind === "Receipt"
              ? "Receipt"
              : selected.kind === "Invoice" &&
                  !selected.lines.some((l) => l.fee)
                ? "Customer Invoice"
                : selected.kind === "Reversal"
                  ? "Reversal"
                  : labels[selected.kind]) +
            " · " +
            documentNo(selected)
          }
          close={close}
        >
          <h2>{company.name}</h2>
          <p>
            {dateLabel(selected.posting_date)} · {selected.memo}
          </p>
          <p>
            Reversed · <strong>{reversedText(selected)}</strong>
            {isReversed(selected) && <> · Posting ID {selected.number}</>}
          </p>
          {selected.vendor && (
            <p>
              <button
                className="link"
                onClick={() => vendorCard(vendorById.get(selected.vendor!)!)}
              >
                {selected.vendor} · {nameOf(selected)}
              </button>{" "}
              {selected.external_no &&
                " · Vendor Invoice No. " + selected.external_no}
            </p>
          )}
          {selected.control && (
            <p>
              {selected.posting_group} → {selected.control}
              {selected.due_date && " · Due " + dateLabel(selected.due_date)}
            </p>
          )}
          {selected.applies_to && (
            <button
              className="link"
              onClick={() => view([selected.applies_to!])}
            >
              Applied to {selected.applies_to}
            </button>
          )}
          {selected.student && (
            <p>
              <button
                className="link"
                onClick={() =>
                  customerCard(customerById.get(selected.student!)!)
                }
              >
                {selected.student} · {nameOf(selected)}
              </button>
            </p>
          )}
          {opposite && (
            <p>
              <button className="link" onClick={() => view([opposite.number])}>
                {selected.reverses ? "Open original" : "Open reversal"} ·{" "}
                {dateLabel(opposite.posting_date)}
              </button>
            </p>
          )}
          <h3>
            Amount ₹{money(selected.amount)}
            {selected.remaining !== null &&
              " · Remaining ₹" + money(selected.remaining)}
          </h3>
          {selected.kind === "Receipt" && (
            <p>
              Received in{" "}
              {
                data.accounts.find((a) => a.code === selected.lines[0]?.account)
                  ?.name
              }
            </p>
          )}
          <div className="actions">
            <button
              onClick={() =>
                drill(gl, {
                  fields: { "Document No.": "=" + documentNo(selected) },
                })
              }
            >
              <BookOpen />
              G/L Entries (
              {selected.lines.length + (opposite?.lines.length ?? 0)})
            </button>
            {selected.control && (
              <button
                onClick={() =>
                  drill(selected.vendor ? apPage : ledger, {
                    fields: { "Document No.": "=" + documentNo(selected) },
                  })
                }
              >
                {selected.vendor ? apPage : ledger}
              </button>
            )}
          </div>
          {selected.batch && (
            <button
              className="link"
              onClick={() => drill(registersPage, { view: selected.batch! })}
            >
              G/L Register{" "}
              {data.batches?.find((b) => b.id === selected.batch)?.batch_no} ·{" "}
              {data.batches?.find((b) => b.id === selected.batch)?.title}
            </button>
          )}
          {canPost &&
            selected.kind === "Journal" &&
            selected.lines.length >= 2 &&
            selected.lines.every((l) =>
              postingAccounts(data).some(
                (a) => a.code === (l.bank_no ?? l.account) && canDirect(a),
              ),
            ) && (
              <button
                className="link"
                onClick={() => {
                  if (
                    page === "General Journals" &&
                    document.querySelector('[data-unsaved="true"]') &&
                    !window.confirm("Replace the unsaved journal with a copy?")
                  )
                    return;
                  setCopyJournal(selected);
                  pickBatch(undefined);
                  reset((v) => v + 1);
                  go("General Journals");
                }}
              >
                Copy as new journal
              </button>
            )}
          <details className="glBreakdown" open={selected.kind !== "Receipt"}>
            <summary>General Ledger Entries</summary>
            <Lines lines={selected.lines} accounts={data.accounts} />
          </details>
          <DocumentTrace
            data={data}
            selected={selected}
            drill={drill}
            open={common.open}
          />
          {canPost && applied.length > 0 && (
            <p>
              To reverse this invoice, reverse the following{" "}
              {selected.vendor ? "payments" : "receipts"} first.{" "}
              {applied.map((d) => (
                <button
                  className="link"
                  key={d.number}
                  onClick={() => view([d.number])}
                >
                  {d.number}
                </button>
              ))}
            </p>
          )}
          <footer>
            <button onClick={() => window.print()}>
              <Printer />
              Print
            </button>
            {canPost &&
              (data.role === "Owner" ||
                (!data.rules?.owner_reverse && !needsApproval(data))) &&
              selected.kind !== "Reversal" &&
              !selected.reversed_by && (
                <button
                  disabled={applied.length > 0}
                  onClick={() =>
                    draft({ kind: "Reversal", reference: selected.number })
                  }
                >
                  <Undo2 />
                  Reverse
                </button>
              )}
            {canPost && !!selected.remaining && (
              <button
                className="primary"
                onClick={() =>
                  draft({
                    kind: selected.vendor ? "Payment" : "Receipt",
                    reference: selected.number,
                  })
                }
              >
                {selected.vendor ? "Pay Vendor" : "Receive Payment"}
              </button>
            )}
          </footer>
        </Dialog>
      )}
      {panel?.type === "search" && (
        <Dialog
          title="Tell Me"
          close={() => {
            setQuery("");
            close();
          }}
        >
          <div className="commandSearch">
            <Search />
            <input
              data-entry-focus="true"
              type="search"
              aria-label="Tell Me"
              placeholder="Search lists, reports and actions"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "ArrowDown" || e.key === "ArrowUp") {
                  e.preventDefault();
                  const items = e.currentTarget
                    .closest("dialog")
                    ?.querySelectorAll<HTMLButtonElement>(".navResults button");
                  if (items?.length)
                    items[
                      e.key === "ArrowDown" ? 0 : items.length - 1
                    ]?.focus();
                }
                if (e.key === "Enter" && matches[0]) {
                  e.preventDefault();
                  setQuery("");
                  go(matches[0].page);
                }
              }}
            />
            <kbd>Esc</kbd>
          </div>
          <div
            className="results navResults"
            onKeyDown={(e) => {
              if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
              e.preventDefault();
              const buttons = Array.from(
                e.currentTarget.querySelectorAll("button"),
              );
              const i =
                buttons.indexOf(e.target as HTMLButtonElement) +
                (e.key === "ArrowDown" ? 1 : -1);
              const next =
                buttons[i] ??
                e.currentTarget.closest("dialog")?.querySelector("input");
              next?.focus();
            }}
          >
            {!matches.length && (
              <p role="status">No lists, reports or actions found.</p>
            )}
            {Array.from(new Set(matches.map((x) => x.type))).map((type) => (
              <section key={type}>
                <h3>{type}</h3>
                {matches
                  .filter((m) => m.type === type)
                  .map((m) => (
                    <button
                      key={m.page}
                      onClick={() => {
                        setQuery("");
                        go(m.page);
                      }}
                    >
                      {m.type === "Reports" ? (
                        <FileChartColumn />
                      ) : m.type === "Actions" ? (
                        <ArrowRight />
                      ) : (
                        <List />
                      )}
                      <span>{m.label}</span>
                      <small>{m.module}</small>
                      <CornerDownLeft />
                    </button>
                  ))}
              </section>
            ))}
          </div>
        </Dialog>
      )}
    </>
  );
}

function DepartmentIcon({ name }: { name: string }) {
  const Icon = departmentIcons[name] ?? List;
  return <Icon />;
}
