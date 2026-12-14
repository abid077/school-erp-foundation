import { Plus } from "lucide-react";
import { useState } from "react";
import { FormCard, Grid, field, choices, type Field } from "./controls";
import { call, named, dateLabel, type Workspace, type Body } from "./model";

export function Setup({
  data,
  page,
  company,
  done,
}: {
  data: Workspace;
  page: string;
  company: string;
  done: (note: string) => void;
}) {
  const owner = data.role === "Owner";
  const [edit, setEdit] = useState<{
    op: string;
    title: string;
    fields: Field[];
    extra?: Body;
    description?: string;
  } | null>(null);
  const code = { name: "code", label: "Code", pattern: ".{1,20}" };
  const name = { name: "name", label: "Name" };
  const buttons: Record<string, typeof edit> = {
    Branches: { op: "branch", title: "New Branch", fields: [code, name] },
    "Fee Posting Setup": {
      op: "fee",
      title: "New Fee Head",
      fields: [
        code,
        name,
        field(
          "income",
          "Income account",
          data.accounts
            .filter((a) => a.category === "Income")
            .map((a) => [a.code, named(a)]),
        ),
      ],
    },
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
        "Use a registered, verified email. Accountants can record students and post documents. Viewers have read-only access.",
      fields: [
        { name: "email", label: "Email", type: "email" },
        field("role", "Access", choices("Viewer", "Accountant", "Remove")),
      ],
    },
  };
  const add = buttons[page];
  return (
    <>
      {owner && add && (
        <div className="actions">
          <button onClick={() => setEdit(add)}>
            <Plus />
            {add.title}
          </button>
        </div>
      )}
      {page === "Branches" && (
        <Grid
          title={page}
          columns={["Code", "Name"]}
          rows={data.branches.map((b) => [b.code, b.name])}
        />
      )}
      {page === "Fee Posting Setup" && (
        <>
          <p>
            Student receivables post to{" "}
            {data.accounts.find((a) => a.purpose === "Receivable")?.code}. Each
            fee head credits its mapped income account.
          </p>
          <Grid
            title={page}
            columns={["Code", "Fee head", "G/L account", "Income account"]}
            rows={data.fees.map((f) => [
              f.code,
              f.name,
              f.income,
              data.accounts.find((a) => a.code === f.income)?.name ?? "",
            ])}
          />
        </>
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
          <p>
            {owner
              ? "Select a starting date to close or reopen its period. "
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
                    setEdit({
                      op: "lock",
                      title:
                        (p.closed ? "Reopen" : "Close") +
                        " period starting " +
                        r[0] +
                        "?",
                      description: p.closed
                        ? "Posting to this period will be allowed."
                        : "New transactions and reversals in this period will be blocked.",
                      fields: [],
                      extra: { starts: p.starts, closed: !p.closed },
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
          title={edit.title}
          fields={edit.fields}
          description={edit.description ?? ""}
          close={() => setEdit(null)}
          save={async (v) => {
            await call(edit.op, company, { ...v, ...edit.extra });
            setEdit(null);
            done("Setup saved.");
          }}
        />
      )}
    </>
  );
}
