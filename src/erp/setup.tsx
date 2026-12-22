import { Plus } from "lucide-react";
import { useState } from "react";
import { FormCard, Grid, field, choices, type Field } from "./controls";
import { call, dateLabel, type Workspace, type Body } from "./model";

export function Setup({
  data,
  page,
  company,
  review,
  done,
}: {
  data: Workspace;
  page: string;
  company: string;
  review: (through: string) => void;
  done: (note: string) => void;
}) {
  const owner = data.role === "Owner";
  const [edit, setEdit] = useState<{
    op: string;
    title: string;
    fields: Field[];
    extra?: Body;
    description?: string;
    note?: string;
    confirm?: (values: Record<string, string>) => void;
  } | null>(null);
  const code = { name: "code", label: "Code", pattern: ".{1,20}" };
  const buttons: Record<string, typeof edit> = {
    "Accounting Periods": {
      op: "period",
      title: "New Accounting Period",
      fields: [
        { name: "starts", label: "From", type: "date" },
        { name: "ends", label: "Through", type: "date" },
      ],
    },
    "User Setup": {
      op: "member",
      title: "Manage Access",
      description:
        "Use a registered, verified email. Accountants prepare transactions under the company’s posting rules. Viewers have read-only access. This also replaces the access of another owner.",
      fields: [
        { name: "email", label: "Email", type: "email" },
        field("role", "Access", choices("Viewer", "Accountant", "Remove")),
      ],
    },
  };
  const add = buttons[page];
  const addOwner = () =>
    setEdit({
      op: "owner",
      title: "Add Owner",
      description: "The person must already have signed up and verified this email.",
      fields: [{ name: "email", label: "Email", type: "email" }],
      confirm: ({ email = "" }) => {
        const known = data.members.find((m) => m.email.toLowerCase() === email.trim().toLowerCase());
        if (known?.role === "Owner") throw Error("This person is already an owner.");
        setEdit({
          op: "owner",
          title: "Give " + email.trim() + " full control?",
          description:
            "An owner can post, reverse, close periods, change every setting, and change or remove your access.",
          fields: [],
          extra: { email: email.trim() },
          note: email.trim() + " is now an owner.",
        });
      },
    });
  return (
    <>
      {owner && add && (
        <div className="actions">
          <button onClick={() => setEdit(add)}>
            <Plus />
            {add.title}
          </button>
          {page === "User Setup" && <button onClick={addOwner}>Add Owner</button>}
        </div>
      )}
      {page === "Number Series" && (
        <>
          <p>Prefixes can be changed until the first number is issued.</p>
          <Grid
            title={page}
            columns={["Series", "Prefix", "Next number", "Status"]}
            rows={data.series.map((n) => [
              n.kind,
              n.prefix,
              n.prefix + "-" + String(n.next_no).padStart(6, "0"),
              n.next_no === 1 ? "Unused" : "In use",
            ])}
            open={
              owner
                ? (r) => {
                    const n = data.series.find((n) => n.kind === r[0])!;
                    setEdit(
                      n.next_no === 1
                        ? {
                            op: "series",
                            title: n.kind + " Number Series",
                            fields: [
                              {
                                ...code,
                                label: "Prefix (2–8 letters)",
                                pattern: "[A-Za-z]{2,8}",
                                initial: n.prefix,
                              },
                            ],
                            extra: { kind: n.kind },
                          }
                        : null,
                    );
                    if (n.next_no !== 1)
                      window.alert(
                        "This series has issued numbers. Its prefix is locked.",
                      );
                  }
                : undefined
            }
          />
        </>
      )}
      {page === "Accounting Periods" && (
        <>
          <div className="actions">
            <button onClick={() => review("")}>Accounting Review</button>
          </div>
          <p>
            {owner
              ? "Close periods from oldest to newest. Reopen the most recently closed period first. "
              : ""}
            Posting is allowed only within open periods.
          </p>
          <Grid
            title={page}
            columns={["Starting date", "Ending date", "Status"]}
            rows={data.periods.map((p) => [
              dateLabel(p.starts),
              dateLabel(p.ends),
              p.closed ? "Closed" : "Open",
            ])}
            open={
              owner
                ? (r) => {
                    const p = data.periods.find(
                      (x) => dateLabel(x.starts) === r[0],
                    )!;
                    if (!p.closed) {
                      review(p.ends);
                      return;
                    }
                    const latest = data.periods
                      .filter((x) => x.closed && x.ends > p.ends)
                      .sort((a, b) => b.ends.localeCompare(a.ends))[0];
                    if (latest) {
                      window.alert("Reopen the period ending " + dateLabel(latest.ends) + " first.");
                      return;
                    }
                    setEdit({
                      op: "lock",
                      title: "Reopen period starting " + r[0] + "?",
                      description: "Posting to this period will be allowed.",
                      fields: [],
                      extra: { starts: p.starts, closed: false },
                    });
                  }
                : undefined
            }
          />
        </>
      )}
      {owner && page === "User Setup" && (
        <Grid
          title={page}
          columns={["Email", "Role"]}
          rows={data.members.map((m) => [m.email, m.role])}
        />
      )}
      {edit && (
        <FormCard
          key={edit.title}
          title={edit.title}
          fields={edit.fields}
          description={edit.description ?? ""}
          close={() => setEdit(null)}
          save={async (v) => {
            if (edit.confirm) {
              edit.confirm(v);
              return;
            }
            await call(edit.op, company, { ...v, ...edit.extra });
            setEdit(null);
            done(edit.note ?? "Setup saved.");
          }}
        />
      )}
    </>
  );
}
