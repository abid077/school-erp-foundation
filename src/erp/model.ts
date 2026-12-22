export type Company = { id: string; name: string };
export type Named = { code: string; name: string };
export type Account = Named & {
  category: string;
  purpose: string;
  direct?: boolean;
  direct_side?: "Debit" | "Credit" | "Both";
  direct_owner?: boolean;
  blocked?: boolean;
  subgroup?: string;
  review_mode?: string;
  revision?: number;
};
export type Vendor = {
  number: string;
  name: string;
  posting_group: string;
  terms: number;
  blocked?: boolean;
  revision?: number;
};
export type Group = Named & { party: "Customer" | "Vendor"; account: string };
export type Kind =
  "Purchase" | "Payment" | "Invoice" | "Receipt" | "Journal" | "Reversal";
export type Customer = {
  number: string;
  name: string;
  posting_group: string;
  terms: number;
  blocked?: boolean;
  revision?: number;
};
// A blocked party can still settle and be refunded, but starts nothing new.
export const activeParties = <T extends { blocked?: boolean }>(parties: T[]) =>
  parties.filter((p) => !p.blocked);
export type BankAccount = {
  number: string;
  name: string;
  account: string;
  posting_group: string;
  blocked: boolean;
  revision: number;
};
export type PostingRules = {
  revision: number;
  allow_from: string | null;
  allow_to: string | null;
  allow_future: boolean;
  require_approval: boolean;
  independent_review?: boolean;
  block_negative_cash?: boolean;
  owner_reverse: boolean;
  owner_reconcile: boolean;
  customer_terms: number;
  vendor_terms: number;
};
export type FinanceEvent = {
  changed_at: string;
  actor: string;
  action: string;
  reference?: string | null;
};
export type Line = {
  direct_control?: boolean;
  bank_no?: string | null;
  bank_group?: string | null;
  bank_amount?: number | null;
  entry?: number;
  review?: string | null;
  reviewer?: string | null;
  reviewed_at?: string | null;
  account: string;
  paise: number;
  source_ref?: string | null;
};
export type Allocation = {
  id: string;
  source: string;
  invoice: string;
  amount: number;
  posting_date: string;
  recorded_at: string;
  actor: string;
  reason: string;
  undoes: string | null;
};
export type Application = {
  number: string;
  original: number;
  before: number;
  available: number;
  after: number;
};
export type Preview = {
  dimensions?: Record<string,string>;
  trade_type?: "Advance" | "Credit Note" | "Refund" | null;
  allocations?: Allocation[];
  document_no?: string;
  reversed?: boolean;
  application?: Application;
  review_key?: string;
  duplicate?: string | null;
  control_impact?: {
    account: string;
    purpose: string;
    before: number;
    after: number;
  }[];
  vendor?: string | null;
  control?: string | null;
  posting_group?: string | null;
  due_date?: string | null;
  lines: Line[];
  amount: number;
  customer: string | null;
};
export type Posted = Preview & {
  batch?: string | null;
  posted_by?: string;
  number: string;
  kind: Kind;
  movement?: number | null;
  external_no?: string | null;
  posting_date: string;
  memo: string;
  posted_at: string;
  applies_to: string | null;
  reverses: string | null;
  reversed_by: string | null;
  remaining: number | null;
};
// number identifies one immutable posting. A document and its exact opposite
// share a document number but must never be used interchangeably for navigation.
export const documentNo = (d: Posted) =>
  d.document_no ?? d.reverses ?? d.number;
export const isReversed = (d: Posted) =>
  d.reversed ?? !!(d.reverses || d.reversed_by);
export const reversedText = (d: Posted) => (isReversed(d) ? "Yes" : "No");

export type Workspace = {
  dimensions?: import("./dimensions").Dimension[];
  open_entries?: boolean;
  customers: Customer[];
  banks?: BankAccount[];
  rules?: PostingRules;
  events?: FinanceEvent[];
  personal?: import("./accounting").Preferences | null;
  finance?: import("./accounting").FinanceSettings | null;
  statements?: import("./accounting").Statement[];
  batches?: import("./batches").Batch[];
  role: "Owner" | "Accountant" | "Viewer";
  series: { kind: string; prefix: string; next_no: number }[];
  periods: { starts: string; ends: string; closed: boolean }[];
  accounts: Account[];
  groups: Group[];
  vendors: Vendor[];
  documents: Posted[];
  members: { email: string; role: string }[];
};
export type Body = Record<string, unknown>;
export async function call<T>(
  op: string,
  c: string | null = null,
  p: Body = {},
) {
  const { supabase } = await import("../integrations/supabase/client");
  // Isolate the custom RPC contract from the generated starter types.
  const rpc = supabase as unknown as {
    rpc: (
      name: "school_erp",
      args: { op: string; c: string | null; p: Body },
    ) => Promise<{ data: T; error: { message: string; code: string } | null }>;
  };
  const { data, error } = await rpc.rpc("school_erp", { op, c, p });
  if (error)
    throw new Error(
      error.code === "23505"
        ? "This number or code already exists."
        : error.message,
    );
  return data;
}
export const message = (e: unknown) =>
  e instanceof Error ? e.message : "Request failed. Try again.";
export function today() {
  return new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Kolkata" }).format(
    new Date(),
  );
}
export function yearStart() {
  const date = today();
  return (
    Number(date.slice(0, 4)) - (date.slice(5, 7) < "04" ? 1 : 0) + "-04-01"
  );
}
export function paise(value: string) {
  if (!/^\d{1,10}(\.\d{1,2})?$/.test(value))
    throw new Error("Enter rupees with up to two decimal places.");
  const [whole, fraction = ""] = value.split(".");
  const amount = Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
  if (amount < 1) throw new Error("Enter an amount greater than zero.");
  return amount;
}
const currency = new Intl.NumberFormat("en-IN", {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});
export const money = (p: number) => currency.format(p / 100);
export const dateLabel = (d: string) => d.split("-").reverse().join("/");
export const named = (a: Named) => a.code + " · " + a.name;
export function balances(docs: Posted[], control: string) {
  const accounts = new Map<string, { debit: number; credit: number }>();
  const customers = new Map<string, number>();
  const vendors = new Map<string, number>();
  for (const doc of docs)
    for (const line of doc.lines) {
      const row = accounts.get(line.account) ?? { debit: 0, credit: 0 };
      row.debit += Math.max(0, line.paise);
      row.credit += Math.max(0, -line.paise);
      accounts.set(line.account, row);
      // A separate G/L adjustment can use the same code as the party line.
      if (line.direct_control) continue;
      if (doc.customer && line.account === (doc.control ?? control))
        customers.set(
          doc.customer,
          (customers.get(doc.customer) ?? 0) + line.paise,
        );
      if (doc.vendor && line.account === doc.control)
        vendors.set(doc.vendor, (vendors.get(doc.vendor) ?? 0) - line.paise);
    }
  return { accounts, customers, vendors };
}
