import { useState } from "react";
import {
  ChevronUp,
  ChevronDown,
  Plus,
  Trash2,
  Save,
  RotateCcw,
} from "lucide-react";
import {
  personalDefaults,
  sharedDefaults,
  periods,
  sections,
  settingsPage,
  canDirect,
  liquid,
  titleFor,
  type Preferences,
  type FinanceSettings,
  type Template,
} from "./accounting";
import { named, call, message, type Workspace } from "./model";

export function Settings({
  data,
  company,
  pages,
  done,
}: {
  data: Workspace;
  company: string;
  pages: string[];
  done: (s: string) => void;
}) {
  const [personal, mine] = useState<Preferences>(
    data.personal ?? personalDefaults,
  );
  const [shared, set] = useState<FinanceSettings>(
    data.finance ?? sharedDefaults,
  );
  const [tab, choose] = useState("My workspace"),
    [busy, wait] = useState(false),
    [err, warn] = useState("");
  const prefs = tab === "My workspace";
  const dirty =
    JSON.stringify(prefs ? personal : shared) !==
    JSON.stringify(
      prefs
        ? (data.personal ?? personalDefaults)
        : (data.finance ?? sharedDefaults),
    );
  const direct = data.accounts.filter(canDirect);
  function toggle(key: "watch" | "shortcuts" | "sections", value: string) {
    const current = personal[key];
    mine({
      ...personal,
      [key]: current.includes(value)
        ? current.filter((x) => x !== value)
        : [...current, value],
    });
  }
  function move(i: number, step: number) {
    const list = personal.shortcuts.slice();
    const [item] = list.splice(i, 1);
    list.splice(i + step, 0, item!);
    mine({ ...personal, shortcuts: list });
  }
  function update(i: number, p: Partial<Template>) {
    set({
      ...shared,
      templates: shared.templates.map((t, n) => (i === n ? { ...t, ...p } : t)),
    });
  }
  async function save() {
    if (busy) return;
    wait(true);
    warn("");
    try {
      const { revision, ...config } = prefs ? personal : shared;
      const r = await call<{ revision: number }>(
        prefs ? "personalize" : "finance_setup",
        company,
        { revision, config },
      );
      if (prefs) mine({ ...personal, revision: r.revision });
      else set({ ...shared, revision: r.revision });
      done(
        prefs
          ? "Workspace preferences saved."
          : "Company accounting settings saved.",
      );
    } catch (e) {
      warn(message(e));
    } finally {
      wait(false);
    }
  }
  return (
    <section className="financeSettings" data-unsaved={dirty}>
      <div className="command">
        {(data.role === "Owner"
          ? ["My workspace", "Company defaults", "Journal templates"]
          : ["My workspace"]
        ).map((t) => (
          <button
            key={t}
            disabled={busy}
            aria-pressed={tab === t}
            onClick={() => {
              if (
                (t === "My workspace") !== prefs &&
                dirty &&
                !window.confirm("Discard unsaved settings on this tab?")
              )
                return;
              if ((t === "My workspace") !== prefs) {
                mine(data.personal ?? personalDefaults);
                set(data.finance ?? sharedDefaults);
              }
              choose(t);
              warn("");
            }}
          >
            {t}
          </button>
        ))}
        <span />
        {prefs && (
          <button
            disabled={busy}
            onClick={() =>
              mine({ ...personalDefaults, revision: personal.revision })
            }
          >
            <RotateCcw />
            Restore defaults
          </button>
        )}
        <button disabled={busy} className="primary" onClick={save}>
          <Save />
          {prefs ? "Save my workspace" : "Save company settings"}
        </button>
      </div>
      {err && <p role="alert">{err}</p>}
      <fieldset disabled={busy}>
        {prefs ? (
          <>
            <p>
              These choices follow your sign-in for this company. All pages
              remain available in the menus.
            </p>
            <div className="settingsLayout">
              <section>
                <h3>When I open Finance</h3>
                <label>
                  Reporting period
                  <select
                    value={personal.period}
                    onChange={(e) =>
                      mine({ ...personal, period: e.target.value })
                    }
                  >
                    {periods.map((p) => (
                      <option key={p}>{p}</option>
                    ))}
                  </select>
                </label>
                <label>
                  Branch
                  <select
                    value={personal.branch}
                    onChange={(e) =>
                      mine({ ...personal, branch: e.target.value })
                    }
                  >
                    <option value="">All branches</option>
                    {data.branches.map((b) => (
                      <option key={b.code} value={b.code}>
                        {named(b)}
                      </option>
                    ))}
                  </select>
                </label>
                <h3>Show on home page</h3>
                {sections.map((x) => (
                  <label key={x} className="inlineCheck">
                    <input
                      type="checkbox"
                      checked={personal.sections.includes(x)}
                      onChange={() => toggle("sections", x)}
                    />
                    {x}
                  </label>
                ))}
              </section>
              <section>
                <h3>Shortcuts</h3>
                <select
                  value=""
                  aria-label="Add shortcut"
                  onChange={(e) => toggle("shortcuts", e.target.value)}
                >
                  <option value="" disabled>
                    Add a page…
                  </option>
                  {pages
                    .filter(
                      (p) =>
                        !personal.shortcuts.includes(p) && p !== settingsPage,
                    )
                    .map((p) => (
                      <option value={p} key={p}>
                        {titleFor(p, data)}
                      </option>
                    ))}
                </select>
                {personal.shortcuts.map((p, i) => (
                  <div className="orderRow" key={p}>
                    <span>{titleFor(p, data)}</span>
                    <button
                      title={"Move up " + p}
                      disabled={!i}
                      onClick={() => move(i, -1)}
                    >
                      <ChevronUp />
                    </button>
                    <button
                      title={"Move down " + p}
                      disabled={i === personal.shortcuts.length - 1}
                      onClick={() => move(i, 1)}
                    >
                      <ChevronDown />
                    </button>
                    <button
                      title={"Remove " + p}
                      onClick={() => toggle("shortcuts", p)}
                    >
                      <Trash2 />
                    </button>
                  </div>
                ))}
              </section>
              <section>
                <h3>Accounts to watch</h3>
                <p>Pin balances with direct links to the G/L.</p>
                <div className="watchList">
                  {data.accounts.map((a) => (
                    <label key={a.code} className="inlineCheck">
                      <input
                        type="checkbox"
                        checked={personal.watch.includes(a.code)}
                        onChange={() => toggle("watch", a.code)}
                      />
                      {named(a)}
                    </label>
                  ))}
                </div>
              </section>
            </div>
          </>
        ) : tab === "Company defaults" ? (
          <>
            <p>
              These defaults apply to new transactions for everyone in this
              company. They can be changed before posting.
            </p>
            <div className="settingsLayout">
              <section>
                <h3>New transaction</h3>
                {(
                  [
                    ["bank", "Cash or bank"],
                    ["expense", "Expense account"],
                    ["income", "Income account"],
                  ] as const
                ).map(([k, label]) => (
                  <label key={k}>
                    {label}
                    <select
                      value={shared[k]}
                      onChange={(e) => set({ ...shared, [k]: e.target.value })}
                    >
                      <option value="">Choose each time</option>
                      {direct
                        .filter((a) =>
                          k === "bank"
                            ? liquid(a)
                            : a.category.toLowerCase() === k,
                        )
                        .map((a) => (
                          <option key={a.code} value={a.code}>
                            {named(a)}
                          </option>
                        ))}
                    </select>
                  </label>
                ))}
              </section>
              <section>
                <h3>Report wording</h3>
                {(
                  [
                    ["statement", "Income statement title"],
                    ["incomeLabel", "Income"],
                    ["expenseLabel", "Expenses"],
                    ["result", "Net result"],
                  ] as const
                ).map(([k, label]) => (
                  <label key={k}>
                    {label}
                    <input
                      maxLength={48}
                      value={shared[k]}
                      onChange={(e) => set({ ...shared, [k]: e.target.value })}
                    />
                  </label>
                ))}
                <button
                  className="link"
                  onClick={() =>
                    set({
                      ...shared,
                      statement: "Profit & Loss",
                      incomeLabel: "Revenue",
                      expenseLabel: "Expenses",
                      result: "Net profit / (loss)",
                    })
                  }
                >
                  Use profit and loss wording
                </button>
                <button
                  className="link"
                  onClick={() =>
                    set({
                      ...shared,
                      statement: sharedDefaults.statement,
                      incomeLabel: "Income",
                      expenseLabel: "Expenses",
                      result: sharedDefaults.result,
                    })
                  }
                >
                  Use income and expenditure wording
                </button>
              </section>
            </div>
          </>
        ) : (
          <>
            <p>
              Set up common debit and credit pairs for New Transaction. Each use
              requires an amount, preview and confirmation.
            </p>
            <div className="scroll">
              <table className="sheetGrid">
                <thead>
                  <tr>
                    <th>Template name</th>
                    <th>Debit account</th>
                    <th>Credit account</th>
                    <th>Default description</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {shared.templates.map((t, i) => (
                    <tr key={i}>
                      <td>
                        <input
                          aria-label={"Template " + (i + 1)}
                          maxLength={60}
                          value={t.name}
                          onChange={(e) => update(i, { name: e.target.value })}
                        />
                      </td>
                      {(["debit", "credit"] as const).map((k) => (
                        <td key={k}>
                          <select
                            aria-label={k + " " + (i + 1)}
                            value={t[k]}
                            onChange={(e) => update(i, { [k]: e.target.value })}
                          >
                            <option value="">Select…</option>
                            {direct.map((a) => (
                              <option key={a.code} value={a.code}>
                                {named(a)}
                              </option>
                            ))}
                          </select>
                        </td>
                      ))}
                      <td>
                        <input
                          aria-label={"Description " + (i + 1)}
                          value={t.memo}
                          maxLength={180}
                          onChange={(e) => update(i, { memo: e.target.value })}
                        />
                      </td>
                      <td>
                        <button
                          title="Remove template"
                          onClick={() =>
                            set({
                              ...shared,
                              templates: shared.templates.filter(
                                (_, n) => n !== i,
                              ),
                            })
                          }
                        >
                          <Trash2 />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <button
              className="link"
              disabled={shared.templates.length >= 30}
              onClick={() =>
                set({
                  ...shared,
                  templates: [
                    ...shared.templates,
                    { name: "", memo: "", debit: "", credit: "" },
                  ],
                })
              }
            >
              <Plus />
              Add template
            </button>
          </>
        )}
      </fieldset>
    </section>
  );
}
