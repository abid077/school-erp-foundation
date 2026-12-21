import { useState, type FormEvent } from "react";
import { call, message, type Workspace } from "./model";
import { Dialog } from "./controls";

export type Dimension = {
  code: string;
  name: string;
  choices: string[];
  required: boolean;
  revision: number;
};
export type Values = Record<string, string>;
export function DimensionFields({
  data,
  values = {},
  change,
  disabled = false,
}: {
  data: Workspace;
  values?: Values | undefined;
  change: (v: Values) => void;
  disabled?: boolean;
}) {
  return (
    <>
      {data.dimensions?.map((d) => (
        <label key={d.code}>
          {d.name}
          {d.required ? " *" : ""}
          <select
            disabled={disabled}
            required={d.required}
            value={values[d.code] ?? ""}
            onChange={(e) => {
              const next = { ...values };
              if (e.target.value) next[d.code] = e.target.value;
              else delete next[d.code];
              change(next);
            }}
          >
            <option value="">{d.required ? "Choose a value" : "Unassigned"}</option>
            {values[d.code] && !d.choices.includes(values[d.code]!) && (
              <option disabled value={values[d.code]}>
                {values[d.code]} (retired)
              </option>
            )}
            {d.choices.map((value) => (
              <option key={value}>{value}</option>
            ))}
          </select>
        </label>
      ))}
    </>
  );
}
export function DimensionSummary({ values }: { values?: Values | undefined }) {
  if (!values || !Object.keys(values).length) return null;
  return (
    <p>
      Dimensions ·{" "}
      {Object.entries(values)
        .map(([k, v]) => k + " = " + v)
        .join(" · ")}
    </p>
  );
}
export function Dimensions({
  company,
  data,
  done,
}: {
  company: string;
  data: Workspace;
  done: (s: string) => void;
}) {
  const [edit, set] = useState<Partial<Dimension>>();
  const [error, fail] = useState("");
  const [busy, wait] = useState(false);
  if (data.role !== "Owner") return null;
  if (!data.dimensions)
    return <p role="status">Dimensions needs the accounting database update.</p>;
  function begin(d: Partial<Dimension>) {
    fail("");
    set(d);
  }
  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!edit || busy) return;
    const f = new FormData(e.currentTarget);
    wait(true);
    fail("");
    try {
      await call("dimension", company, {
        code: f.get("code"),
        name: f.get("name"),
        required: f.has("required"),
        revision: edit.revision ?? 0,
        choices: String(f.get("choices"))
          .split(",")
          .map((x) => x.trim()),
      });
      set(undefined);
      done("Dimension saved.");
    } catch (err) {
      fail(message(err));
    } finally {
      wait(false);
    }
  }
  return (
    <section>
      <div className="actions">
        <button onClick={() => begin({})}>New dimension</button>
      </div>
      <p>
        Set a department, project or other reporting code for each document. A journal batch shares
        its selection across all rows. Reversals retain the original values.
      </p>
      <div className="scroll">
        <table className="dayRows">
          <thead>
            <tr>
              <th>Code</th>
              <th>Name</th>
              <th>Posting requirement</th>
              <th>Allowed values</th>
              <th>Revision</th>
            </tr>
          </thead>
          <tbody>
            {data.dimensions.map((d) => (
              <tr key={d.code}>
                <td>
                  <button className="link" onClick={() => begin(d)}>
                    {d.code}
                  </button>
                </td>
                <td>{d.name}</td>
                <td>{d.required ? "Required" : "Optional"}</td>
                <td>{d.choices.join(", ")}</td>
                <td>{d.revision}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {!data.dimensions.length && (
        <p className="empty">
          No dimensions configured. Start with a code such as DEPT and values such as SALES, ADMIN.
        </p>
      )}
      {edit && (
        <Dialog
          title={edit.code ? "Edit dimension" : "New dimension"}
          close={() => set(undefined)}
          locked={busy}
        >
          <form onSubmit={save}>
            <fieldset disabled={busy}>
              <div className="fields">
                <label>
                  Code
                  <input
                    required
                    name="code"
                    maxLength={20}
                    readOnly={!!edit.code}
                    defaultValue={edit.code}
                    pattern="[a-zA-Z][a-zA-Z0-9_\-]*"
                    placeholder="DEPT"
                  />
                </label>
                <label>
                  Name
                  <input
                    required
                    name="name"
                    maxLength={60}
                    defaultValue={edit.name}
                    placeholder="Department"
                  />
                </label>
                <label>
                  Values separated by commas
                  <input
                    name="choices"
                    required
                    defaultValue={edit.choices?.join(", ")}
                    placeholder="ADMIN, SALES"
                  />
                </label>
                <label className="inlineCheck">
                  <input type="checkbox" name="required" defaultChecked={edit.required} />
                  Require on new documents
                </label>
              </div>
            </fieldset>
            <p>Removing a value retires it for future postings. Existing entries keep it.</p>
            {error && <p role="alert">{error}</p>}
            <footer>
              <button className="primary" disabled={busy}>
                Save dimension
              </button>
            </footer>
          </form>
        </Dialog>
      )}
    </section>
  );
}
