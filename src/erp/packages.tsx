import { useState, useRef, useEffect } from "react";
import { Plus, Download, Upload, Save, Trash2, Check } from "lucide-react";
import { call, message, type Workspace } from "./model";
import { Dialog, exportRows, Grid } from "./controls";
import {
  layouts,
  titles,
  tables,
  item,
  hints,
  decodeCsv,
  decodePackage,
  copySetup,
  type Item,
  type Table,
} from "./package-data";

type Result = { row: number; key?: string; error?: string };
type Review = {
  results: Result[];
  errors: number;
  stamp?: string;
  revision?: number;
};
type Package = {
  code: string;
  name: string;
  revision: number;
  rows: Item[];
  applied?: boolean;
  result?: Result[];
};
type Summary = Pick<Package, "code" | "name" | "revision"> & {
  count: number;
  applied_at: string | null;
  updated_at: string;
};
const empty: Package = { code: "", name: "", revision: 0, rows: [] };
export function Packages({
  company,
  data,
  done,
}: {
  company: string;
  data: Workspace;
  done: (s: string) => void;
}) {
  const [saved, list] = useState<Summary[]>([]),
    [pkg, set] = useState<Package>(empty),
    [table, pick] = useState<Table>("accounts");
  const [review, preview] = useState<Review>(),
    [dirty, touch] = useState(false),
    [busy, lock] = useState(false),
    [ask, confirm] = useState(false),
    [info, note] = useState(""),
    [error, warn] = useState("");
  const file = useRef<HTMLInputElement>(null),
    loadList = () =>
      call<Summary[]>("packages", company)
        .then(list)
        .catch((e) => warn(message(e)));
  useEffect(() => {
    if (data.role === "Owner") void loadList();
  }, [company, data.role]);
  if (data.role !== "Owner") return null;
  const rows = pkg.rows,
    cols = layouts[table],
    applied = !!pkg.applied;
  const visible = rows
    .map((r, i) => ({ r, i }))
    .filter((x) => x.r.table === table);
  const allowLeave = () =>
    !dirty || window.confirm("Discard unsaved package edits?");
  const report = new Map(
    (review?.results ?? pkg.result ?? []).map((x) => [x.row, x]),
  );
  function edit(p: Partial<Package>) {
    if (applied) return;
    preview(undefined);
    set({ ...pkg, ...p });
    touch(true);
    note("");
    warn("");
  }
  function open(p: Package) {
    set(p);
    pick(p.rows[0]?.table ?? "accounts");
    touch(false);
    warn("");
    note("");
    preview(undefined);
  }
  async function read(code: string) {
    if (!allowLeave()) return;
    lock(true);
    try {
      open(await call<Package>("package_read", company, { code }));
    } catch (e) {
      warn(message(e));
    } finally {
      lock(false);
    }
  }
  async function run(
    op: "package_validate" | "package_save" | "package_apply",
  ) {
    if (busy || applied) return;
    lock(true);
    note("");
    warn("");
    confirm(false);
    try {
      const r = await call<Review>(op, company, {
        code: pkg.code,
        name: pkg.name,
        rows,
        revision: pkg.revision,
        ...(op === "package_apply" ? { stamp: review?.stamp } : {}),
      });
      if (r.errors) {
        preview(r);
        pick(rows[r.results.find((x) => x.error)!.row - 1]!.table);
        warn(r.errors + " invalid row(s). No records were created.");
        return;
      }
      if (op === "package_validate") {
        preview(r);
        note(
          rows.length +
            " valid rows. Review the proposed numbers before applying.",
        );
        return;
      }
      const complete = op === "package_apply";
      set({
        ...pkg,
        revision: r.revision!,
        applied: complete,
        result: r.results,
      });
      touch(false);
      preview(undefined);
      if (complete)
        done(
          "Package " +
            pkg.code +
            " applied. " +
            rows.length +
            " records created.",
        );
      else note("Package draft saved.");
      await loadList();
    } catch (e) {
      preview(undefined);
      warn(message(e));
    } finally {
      lock(false);
    }
  }
  async function importFile(f: File) {
    lock(true);
    try {
      if (f.size > 500000) throw Error("Choose a file under 500 KB.");
      const json = /\.json$/i.test(f.name);
      const incoming = json
        ? decodePackage(await f.text())
        : decodeCsv(await f.text(), table);
      const next = json
        ? incoming
        : [...rows.filter((r) => r.table !== table), ...incoming];
      if (next.length > 500) throw Error("Use up to 500 rows per package.");
      if (
        (json ? rows.length : visible.length) &&
        !window.confirm(
          json
            ? "Replace all package rows?"
            : "Replace the rows for " + titles[table] + "?",
        )
      )
        return;
      edit({ rows: next });
      pick(incoming[0]!.table);
    } catch (e) {
      warn(message(e));
    } finally {
      lock(false);
    }
  }
  function download() {
    const url = URL.createObjectURL(
      new Blob([JSON.stringify(rows, null, 2)], { type: "application/json" }),
    );
    const a = document.createElement("a");
    a.href = url;
    a.download = (pkg.code || "package") + ".json";
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  function csv(source: Item[], suffix: string) {
    exportRows(table + "-" + suffix, [
      cols,
      ...source.map((r) => cols.map((k) => r[k] ?? "")),
    ]);
  }
  const ready = !!(pkg.code && pkg.name.trim() && rows.length);
  return (
    <section className="packageForm" data-unsaved={dirty}>
      <fieldset disabled={busy}>
        <div className="command">
          <button
            onClick={() => {
              if (allowLeave()) open(empty);
            }}
          >
            <Plus />
            New
          </button>
          {!applied && (
            <>
              <button
                disabled={!ready || !dirty}
                onClick={() => run("package_save")}
              >
                <Save />
                Save draft
              </button>
              <button disabled={!ready} onClick={() => run("package_validate")}>
                <Check />
                Validate package
              </button>
              <button
                className="primary"
                disabled={!review?.stamp || !!review.errors}
                onClick={() => confirm(true)}
              >
                Apply package
              </button>
            </>
          )}
          <button disabled={!rows.length} onClick={download}>
            <Download />
            Export package
          </button>
          <span>
            {rows.length} / 500 rows ·{" "}
            {applied ? "Applied" : dirty ? "Unsaved" : "Draft"}
          </span>
        </div>
        <div className="reportFilters">
          <label>
            Code
            <input
              placeholder="SETUP-01"
              maxLength={30}
              value={pkg.code}
              readOnly={!!pkg.revision}
              onChange={(e) => edit({ code: e.target.value.toUpperCase() })}
            />
          </label>
          <label>
            Package name
            <input
              placeholder="Opening setup"
              value={pkg.name}
              readOnly={applied}
              maxLength={80}
              onChange={(e) => edit({ name: e.target.value })}
            />
          </label>
          <label>
            Table
            <select
              value={table}
              onChange={(e) => pick(e.target.value as Table)}
            >
              {tables.map((t) => (
                <option key={t} value={t}>
                  {titles[t]} ({rows.filter((r) => r.table === t).length})
                  {rows.some(
                    (r, i) => r.table === t && report.get(i + 1)?.error,
                  )
                    ? " · Errors"
                    : ""}
                </option>
              ))}
            </select>
          </label>
        </div>
        <small>{hints[table]}</small>
        <div className="command">
          {!applied && (
            <>
              <button
                disabled={rows.length >= 500}
                onClick={() =>
                  edit({
                    rows: [
                      ...rows,
                      item(table, {
                        purpose: "General",
                        category: "Asset",
                        party: "Customer",
                        group: table === "vendors" ? "TRADE-AP" : "TRADE-AR",
                        terms:
                          table === "vendors"
                            ? (data.rules?.vendor_terms ?? 30)
                            : (data.rules?.customer_terms ?? 0),
                      }),
                    ],
                  })
                }
              >
                <Plus />
                Add row
              </button>
              <button onClick={() => file.current?.click()}>
                <Upload />
                Import CSV or JSON
              </button>
              <input
                type="file"
                hidden
                ref={file}
                aria-label="Import package"
                accept=".csv,.json"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  e.target.value = "";
                  if (f) void importFile(f);
                }}
              />
              <button onClick={() => csv([], "template")}>CSV template</button>
            </>
          )}
          <button
            disabled={!visible.length}
            onClick={() =>
              csv(
                visible.map((x) => x.r),
                "package",
              )
            }
          >
            Export rows
          </button>
          <button onClick={() => csv(copySetup(data, table), "setup")}>
            Export current setup
          </button>
        </div>
        {error && <p role="alert">{error}</p>}
        {info && <p role="status">{info}</p>}
        <div className="scroll">
          <table className="dayRows">
            <thead>
              <tr>
                {["Row", ...cols, applied ? "Created" : "Validation", ""].map(
                  (h) => (
                    <th key={h}>{h.replaceAll("_", " ")}</th>
                  ),
                )}
              </tr>
            </thead>
            <tbody>
              {visible.map(({ r, i }) => {
                const result = report.get(i + 1);
                return (
                  <tr key={i} className={result?.error ? "invalid" : ""}>
                    <td>{i + 1}</td>
                    {cols.map((k) => (
                      <td key={k}>
                        {applied ? (
                          r[k]
                        ) : (
                          <input
                            value={r[k] ?? ""}
                            aria-label={k + " " + (i + 1)}
                            onChange={(e) =>
                              edit({
                                rows: rows.map((a, n) =>
                                  n === i ? { ...a, [k]: e.target.value } : a,
                                ),
                              })
                            }
                          />
                        )}
                      </td>
                    ))}
                    <td className={result?.error ? "error" : ""}>
                      {result?.error ?? result?.key ?? "—"}
                    </td>
                    <td>
                      {!applied && (
                        <button
                          aria-label={"Delete row " + (i + 1)}
                          onClick={() =>
                            edit({ rows: rows.filter((_, n) => n !== i) })
                          }
                        >
                          <Trash2 />
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        {!visible.length && (
          <p>
            No rows for {titles[table]}. Select another table or add records.
          </p>
        )}
        <small>
          CSV replaces the selected table. JSON replaces all package rows.
          Imports create new masters only. Existing codes, party names and
          posted transactions cannot be overwritten.
        </small>
        <h3>Saved packages</h3>
        <Grid
          title="Saved packages"
          columns={["Code", "Name", "Rows", "Status", "Modified"]}
          rows={saved.map((s) => [
            s.code,
            s.name,
            String(s.count),
            s.applied_at ? "Applied" : "Draft",
            new Date(s.updated_at).toLocaleString("en-IN"),
          ])}
          open={(r) => read(String(r[0]))}
          empty="No packages saved yet."
        />
      </fieldset>
      {ask && (
        <Dialog title={"Apply " + pkg.code + "?"} close={() => confirm(false)}>
          <p>
            Create {rows.length} records in this company. The package will be
            locked after posting.
          </p>
          {tables
            .filter((t) => rows.some((r) => r.table === t))
            .map((t) => (
              <p key={t}>
                {titles[t]} · {rows.filter((r) => r.table === t).length}
              </p>
            ))}
          <footer>
            <button onClick={() => confirm(false)}>Cancel</button>
            <button className="primary" onClick={() => run("package_apply")}>
              Confirm and apply
            </button>
          </footer>
        </Dialog>
      )}
    </section>
  );
}
