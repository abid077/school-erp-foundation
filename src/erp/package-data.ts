import type { Workspace } from "./model";

export const layouts = {
  accounts: ["code", "name", "category", "purpose"],
  posting_groups: ["code", "name", "party", "account"],
  bank_accounts: ["number", "name", "account"],
  customers: ["name", "group", "terms"],
  vendors: ["name", "group", "terms"],
};
export type Table = keyof typeof layouts;
export type Item = { table: Table } & Record<string, string>;
export const tables = Object.keys(layouts) as Table[];
export const titles: Record<Table, string> = {
  accounts: "G/L Accounts",
  posting_groups: "Posting Groups",
  bank_accounts: "Bank Accounts",
  customers: "Customers",
  vendors: "Vendors",
};
export const hints: Record<Table, string> = {
  accounts:
    "Use a 3–12 digit code. Category can be Asset, Liability, Fund, Income or Expense. Use General or Cash for purpose. Set up controls through posting groups and bank accounts.",
  posting_groups:
    "Party is Customer or Vendor. Enter the matching asset or liability G/L code in account.",
  bank_accounts:
    "Enter a bank number starting with a letter and an existing bank control or unused asset code.",
  customers:
    "Enter an existing customer posting group and payment terms of 0–365 days. Customer numbers are assigned automatically.",
  vendors:
    "Enter a vendor posting group and payment terms of 0–365 days. Vendor numbers are assigned automatically.",
};
export function item(table: Table, record: Record<string, unknown> = {}): Item {
  return {
    table,
    ...Object.fromEntries(
      layouts[table].map((k) => [k, String(record[k] ?? "").trim()]),
    ),
  };
}
export function copySetup(data: Workspace, table: Table) {
  switch (table) {
    case "accounts":
      return data.accounts.map((a) =>
        item(table, {
          ...a,
          purpose: a.purpose === "Cash" ? "Cash" : "General",
        }),
      );
    case "posting_groups":
      return data.groups.map((g) => item(table, g));
    case "bank_accounts":
      return (data.banks ?? [])
        .filter((b) => !b.blocked)
        .map((b) => item(table, b));
    case "customers":
      return (data.customers ?? [])
        .filter((c) => !data.students.some((s) => s.number === c.number))
        .map((c) => item(table, { ...c, group: c.posting_group }));
    case "vendors":
      return data.vendors.map((v) =>
        item(table, { ...v, group: v.posting_group }),
      );
  }
}
export function decodePackage(text: string): Item[] {
  const parsed: unknown = JSON.parse(text);
  if (!Array.isArray(parsed) || !parsed.length || parsed.length > 500)
    throw Error("Choose a package of 1–500 rows.");
  return parsed.map((r, i) => {
    if (!r || !tables.includes(r.table))
      throw Error("Unsupported table on row " + (i + 1));
    const table = r.table as Table;
    if (
      Object.keys(r).length !== layouts[table].length + 1 ||
      layouts[table].some((k) => !["string", "number"].includes(typeof r[k]))
    )
      throw Error("Unexpected fields on row " + (i + 1));
    return item(table, r);
  });
}
export function decodeCsv(text: string, table: Table): Item[] {
  const csv = text.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
  let row: string[] = [],
    val = "",
    quoted = false,
    closed = false;
  const lines: string[][] = [];
  for (let i = 0; i <= csv.length; i++) {
    const c = csv[i] ?? "\n";
    if (quoted) {
      if (c === '"') {
        if (csv[i + 1] === '"') {
          val += '"';
          i++;
        } else {
          quoted = false;
          closed = true;
        }
      } else val += c;
    } else if (c === "," || c === "\n") {
      row.push(val.trim());
      val = "";
      closed = false;
      if (c === "\n") {
        if (row.some(Boolean)) lines.push(row);
        row = [];
      }
    } else if (c === '"' && !val && !closed) quoted = true;
    else if (closed || c === '"') throw Error("Unexpected quote in CSV.");
    else val += c;
  }
  if (quoted) throw Error("Unclosed CSV field.");
  const headers = lines.shift()?.map((s) => s.toLowerCase());
  const fields = layouts[table];
  if (
    !headers ||
    headers.length !== fields.length ||
    !fields.every((k) => headers.includes(k))
  )
    throw Error("Expected CSV headers " + fields.join(", ") + ".");
  if (!lines.length || lines.length > 500)
    throw Error("Include 1–500 data rows.");
  return lines.map((r, i) => {
    if (r.length !== headers.length)
      throw Error("Wrong column count on CSV row " + (i + 2));
    return item(table, Object.fromEntries(headers.map((h, j) => [h, r[j]])));
  });
}
