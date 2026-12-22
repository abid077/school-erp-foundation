import { useEffect, useRef, useState, type ReactNode } from "react";
import { Download, Search, X } from "lucide-react";
import {
  documentNo,
  reversedText,
  money,
  message,
  type Line,
  type Account,
  type Posted,
} from "./model";

export function Dialog({
  title,
  children,
  close,
  locked = false,
}: {
  title: string;
  children: ReactNode;
  close: () => void;
  locked?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const el = ref.current!;
    el.showModal();
    // Native dialog focus runs after React autoFocus and normally selects Close.
    el.querySelector<HTMLElement>('[data-entry-focus="true"]')?.focus();
    return () => el.close();
  }, []);
  return (
    <dialog
      className="sheet"
      aria-busy={locked}
      aria-label={title}
      ref={ref}
      onCancel={(e) => {
        e.preventDefault();
        if (!locked) close();
      }}
    >
      <header>
        <h2>{title}</h2>
        {locked && <span className="busyDot" aria-label="Working" role="img" />}
        <button
          type="button"
          aria-label="Close"
          disabled={locked}
          onClick={close}
        >
          <X />
        </button>
      </header>
      {children}
    </dialog>
  );
}

export type Field = {
  name: string;
  label: string;
  type?: string;
  initial?: string;
  pattern?: string;
  options?: [string, string][];
  hint?: string;
};
export const field = (
  name: string,
  label: string,
  options: [string, string][],
): Field => ({ name, label, options });
export const choices = (...values: string[]): [string, string][] =>
  values.map((v) => [v, v]);
export function FormCard({
  title,
  fields,
  save,
  close,
  description,
}: {
  title: string;
  fields: Field[];
  save: (v: Record<string, string>) => Promise<void>;
  close: () => void;
  description?: string;
}) {
  const [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  return (
    <Dialog title={title} close={close} locked={busy}>
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          const form = Object.fromEntries(
            new FormData(e.currentTarget),
          ) as Record<string, string>;
          setBusy(true);
          setError("");
          try {
            await save(form);
          } catch (err) {
            setError(message(err));
          } finally {
            setBusy(false);
          }
        }}
      >
        {description && <p>{description}</p>}
        <fieldset disabled={busy} className="fields">
          {fields.map((f) => (
            <label key={f.name}>
              {f.label}
              {f.options ? (
                <select name={f.name} required defaultValue={f.initial ?? ""}>
                  <option disabled value="">
                    Select…
                  </option>
                  {f.options.map(([key, value]) => (
                    <option key={key} value={key}>
                      {value}
                    </option>
                  ))}
                </select>
              ) : (
                <input
                  name={f.name}
                  required
                  defaultValue={f.initial}
                  pattern={f.pattern}
                  type={f.type ?? "text"}
                  maxLength={120}
                />
              )}
              {f.hint && <small>{f.hint}</small>}
            </label>
          ))}
        </fieldset>
        {error && <p role="alert">{error}</p>}
        <footer>
          <button disabled={busy} type="button" onClick={close}>
            Cancel
          </button>
          <button className="primary" disabled={busy}>
            {busy ? "Saving…" : "Save"}
          </button>
        </footer>
      </form>
    </Dialog>
  );
}
export type Cell = string | number;
export type PostingRow = [Posted, ...Cell[]];
export function exportRows(title: string, rows: Cell[][]) {
  const csv = rows
    .map((row) =>
      row
        .map((value) => {
          const str = String(value);
          const safe =
            typeof value === "string" && /^[\s]*[=+@-]/.test(str)
              ? "'" + str
              : str;
          return '"' + safe.replaceAll('"', '""') + '"';
        })
        .join(","),
    )
    .join("\r\n");
  const url = URL.createObjectURL(
    new Blob(["\uFEFF", csv], { type: "text/csv;charset=utf-8;" }),
  );
  const link = document.createElement("a");
  link.href = url;
  link.download = title + ".csv";
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
// Sorting and filtering must open the selected posting even when two rows
// carry the same document number, posting date and amount.
export function PostingGrid({
  columns,
  rows,
  open,
  ...options
}: {
  title: string;
  compact?: boolean;
  empty?: string;
  columns: string[];
  rows: PostingRow[];
  open: (posting: Posted) => void;
}) {
  const documents = new Map<Cell[], Posted>();
  const values = rows.map(([d, ...fields]) => {
    const cells = [documentNo(d), reversedText(d), ...fields];
    documents.set(cells, d);
    return cells;
  });
  return (
    <Grid
      {...options}
      columns={["Document No.", "Reversed", ...columns]}
      rows={values}
      open={(r) => open(documents.get(r)!)}
    />
  );
}
export function Grid({
  title,
  columns,
  rows,
  open,
  compact = false,
  empty = "No entries yet.",
}: {
  title: string;
  columns: string[];
  rows: Cell[][];
  open?: ((row: Cell[]) => void) | undefined;
  compact?: boolean;
  empty?: string;
}) {
  const [filter, setFilter] = useState("");
  const [order, setOrder] = useState({ col: -1, direction: 1 });
  const shown = rows.filter((r) =>
    r.join(" ").toLowerCase().includes(filter.trim().toLowerCase()),
  );
  if (order.col >= 0)
    shown.sort((a, b) => {
      if (title === "Trial Balance" && (a[0] === "Total" || b[0] === "Total"))
        return a[0] === "Total" ? 1 : -1;
      const x = a[order.col]!,
        y = b[order.col]!;
      if (columns[order.col]?.endsWith("date")) {
        const iso = (v: Cell) => String(v).split("/").reverse().join("");
        return order.direction * iso(x).localeCompare(iso(y));
      }
      return (
        order.direction *
        (typeof x === "number" && typeof y === "number"
          ? x - y
          : String(x).localeCompare(String(y), undefined, { numeric: true }))
      );
    });
  return (
    <section className="gridbox">
      {!compact && (
        <div className="tools">
          <label className="find">
            <Search />
            <input
              type="search"
              placeholder={"Search " + title.toLowerCase()}
              aria-label={"Search " + title}
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
            />
          </label>
          <span>
            {shown.length} of {rows.length}
          </span>
          <button
            type="button"
            onClick={() =>
              exportRows(title, [
                columns,
                ...shown.map((r) =>
                  r.map((v) => (typeof v === "number" ? v / 100 : v)),
                ),
              ])
            }
          >
            <Download />
            Export CSV
          </button>
        </div>
      )}
      <div className="scroll">
        <table aria-label={title}>
          <thead>
            <tr>
              {columns.map((h, i) => (
                <th
                  key={h}
                  className={typeof rows[0]?.[i] === "number" ? "num" : ""}
                >
                  <button
                    type="button"
                    onClick={() =>
                      setOrder({
                        col: i,
                        direction: order.col === i ? -order.direction : 1,
                      })
                    }
                  >
                    {h}
                    {order.col === i
                      ? order.direction === 1
                        ? " ↑"
                        : " ↓"
                      : ""}
                  </button>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {shown.map((r, i) => (
              <tr
                key={i}
                onDoubleClick={open ? () => open(r) : undefined}
              >
                {r.map((v, j) => (
                  <td key={j} className={typeof v === "number" ? "num" : ""}>
                    {j === 0 && open ? (
                      <button
                        type="button"
                        className="link"
                        onClick={() => open(r)}
                      >
                        {v}
                      </button>
                    ) : typeof v === "number" ? (
                      money(v)
                    ) : columns[j] === "Status" ? (
                      <span className="chip" data-state={v}>
                        {v}
                      </span>
                    ) : columns[j] === "Type" ? (
                      <span className="docType" data-kind={v}>
                        {v}
                      </span>
                    ) : (
                      v
                    )}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {!shown.length && (
        <p className="empty">{filter ? "No matching entries." : empty}</p>
      )}
    </section>
  );
}
export function Lines({
  lines,
  accounts,
}: {
  lines: Line[];
  accounts: Account[];
}) {
  return (
    <Grid
      compact
      title="Posting lines"
      columns={[
        "G/L account",
        "Name",
        ...(lines.some((l) => l.bank_no) ? ["Bank No."] : []),
        ...(lines.some((l) => l.source_ref) ? ["Source reference"] : []),
        "Debit (₹)",
        "Credit (₹)",
      ]}
      rows={lines.map((l) => [
        l.account,
        accounts.find((a) => a.code === l.account)?.name ?? "",
        ...(lines.some((x) => x.bank_no) ? [l.bank_no ?? ""] : []),
        ...(lines.some((x) => x.source_ref) ? [l.source_ref ?? ""] : []),
        Math.max(0, l.paise),
        Math.max(0, -l.paise),
      ])}
    />
  );
}
