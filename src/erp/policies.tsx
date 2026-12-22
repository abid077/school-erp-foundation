import { useState, type FormEvent } from "react";
import { Save } from "lucide-react";
import { Grid } from "./controls";
import { call, message, type PostingRules, type Workspace } from "./model";
import { auditPage } from "./accounting";
type Props = {
  company: string;
  data: Workspace;
  page: string;
  done: (s: string) => void;
};
export function Policies({ company, data, page, done }: Props) {
  const [busy, lock] = useState(false),
    [error, fail] = useState(""),
    [dirty, touch] = useState(false);
  // The cash rule has its own operation. Keep its result so that a retry after
  // a failed second save uses the new revision.
  const [saved, keep] = useState<PostingRules>();
  const r = data.rules;
  if (data.role !== "Owner") return null;
  if (page === auditPage)
    return (
      <section>
        <p>
          Latest 150 events, including postings, approvals, applications, reviews and setup changes.
        </p>
        <Grid
          title={page}
          columns={["Date and time (local)", "Action", "Reference", "User ID"]}
          rows={(data.events ?? []).map((e) => [
            new Date(e.changed_at).toLocaleString("en-IN"),
            e.action.replaceAll("_", " "),
            e.reference ?? "—",
            e.actor,
          ])}
          empty="No changes recorded."
        />
      </section>
    );
  if (!r) return <p>Refresh to load posting rules.</p>;
  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!r || busy) return;
    const f = new FormData(e.currentTarget);
    let rules = saved ?? r;
    let cashSaved = false;
    const cash = f.has("block_negative_cash");
    const body = {
      allow_from: f.get("allow_from"),
      allow_to: f.get("allow_to"),
      allow_future: f.has("allow_future"),
      require_approval: f.has("require_approval"),
      ...(r.independent_review!==undefined ? {independent_review:f.has("independent_review")}:{}),
      owner_reverse: f.has("owner_reverse"),
      owner_reconcile: f.has("owner_reconcile"),
      customer_terms: Number(f.get("customer_terms")),
      vendor_terms: Number(f.get("vendor_terms")),
    };
    if (body.allow_from && body.allow_to && body.allow_from > body.allow_to) {
      fail("The first posting date must be on or before the last date.");
      return;
    }
    lock(true);
    fail("");
    try {
      if (r.block_negative_cash !== undefined && cash !== rules.block_negative_cash) {
        rules = await call<PostingRules>("cash_control", company, {
          revision: rules.revision,
          block_negative_cash: cash,
        });
        keep(rules);
        cashSaved = true;
      }
      await call("posting_rules", company, { ...body, revision: rules.revision });
      touch(false);
      done("Posting rules saved.");
    } catch (err) {
      fail((cashSaved ? "The cash rule was saved. Other changes were not: " : "") + message(err));
    } finally {
      lock(false);
    }
  }
  const check = (
    k:
      | "allow_future"
      | "block_negative_cash"
      | "independent_review"
      | "require_approval"
      | "owner_reverse"
      | "owner_reconcile",
    label: string,
  ) => (
    <label className="inlineCheck">
      <input type="checkbox" name={k} defaultChecked={r[k]} />
      {label}
    </label>
  );
  return (
    <form
      className="financeSettings policyForm"
      onSubmit={save}
      onChange={() => touch(true)}
      data-unsaved={dirty}
    >
      <div className="command">
        <button className="primary" disabled={busy || !dirty}>
          <Save />
          {busy ? "Saving…" : "Save changes"}
        </button>
        <button
          type="reset"
          onClick={() => {
            touch(false);
            fail("");
          }}
          disabled={busy || !dirty}
        >
          Discard
        </button>
        <span>Company settings · Revision {r.revision}</span>
      </div>
      {error && <p role="alert">{error}</p>}
      <fieldset disabled={busy}>
        <div className="policyColumns">
          <section>
            <h3>Posting window</h3>
            <div className="reportFilters">
              <label>
                Allow posting from
                <input
                  type="date"
                  name="allow_from"
                  defaultValue={r.allow_from ?? ""}
                />
              </label>
              <label>
                Allow posting through
                <input
                  type="date"
                  name="allow_to"
                  defaultValue={r.allow_to ?? ""}
                />
              </label>
            </div>
            {check("allow_future", "Allow future posting dates")}
            <small>
              Leave dates blank for no additional limits. Closed periods and
              completed bank statements still apply.
            </small>
          </section>
          <section>
            <h3>Approval and permissions</h3>
            {check(
              "require_approval",
              "Require owner approval for accountant postings",
            )}
            {r.independent_review!==undefined && check("independent_review", "Require a separate G/L reviewer")}
            {r.independent_review && <small>The preparer and poster cannot review these entries. Another owner or accountant must complete the review.</small>}
            {check("owner_reverse", "Only owners can reverse documents")}
            {check(
              "owner_reconcile",
              "Only owners can finish bank reconciliation",
            )}
            <small>
              When approval is required, accountants submit journal batches.
              Owners can post directly. Only owners can reopen statements.
            </small>
          </section>
          {r.block_negative_cash !== undefined && (
            <section>
              <h3>Cash control</h3>
              {check("block_negative_cash", "Do not allow cash to go negative")}
              <small>
                Post your opening cash first. A cash payment is refused if it would take cash below
                zero on its date or any later date. Bank accounts and reversals are not affected.
              </small>
            </section>
          )}
          <section>
            <h3>Default payment terms</h3>
            <div className="reportFilters">
              <label>
                Customers (days)
                <input
                  name="customer_terms"
                  type="number"
                  min={0}
                  max={365}
                  required
                  defaultValue={r.customer_terms}
                />
              </label>
              <label>
                Vendors (days)
                <input
                  name="vendor_terms"
                  type="number"
                  min={0}
                  max={365}
                  required
                  defaultValue={r.vendor_terms}
                />
              </label>
            </div>
            <small>
              Applies to new accounts. Zero means due on the posting date.
            </small>
          </section>
        </div>
      </fieldset>
    </form>
  );
}
