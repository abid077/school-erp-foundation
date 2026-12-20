import { useEffect, useState } from "react";
import { Plus, RefreshCw } from "lucide-react";
import { call, dateLabel, message, money, paise, today } from "./model";
import { Dialog, FormCard, Grid } from "./controls";

export const schoolPages = ["Students", "Fee Heads", "Fee Generation Worksheet", "Student Charges"];
type Student = { number: string; name: string; grade: string; session: string };
type Charge = {
  id: string;
  student: string;
  head: string;
  period: string;
  due: string;
  amount: number;
  voided_at: string | null;
  reason: string | null;
};
type SchoolData = {
  students: Student[];
  heads: { code: string; name: string }[];
  charges: Charge[];
};

export function SchoolModule({ company, page, role, go, loading }: {
  company: string;
  page: string;
  role: string;
  go: (target: string) => void;
  loading: boolean;
}) {
  const [data, setData] = useState<SchoolData>();
  const [revision, refresh] = useState(0);
  const [notice, notify] = useState("");
  const [error, warn] = useState("");
  const [adding, add] = useState(false);
  const [student, view] = useState<Student>();
  const [cancel, select] = useState<Charge>();
  const owner = role === "Owner";
  const write = owner || role === "Accountant";
  useEffect(() => {
    if (loading) return;
    let active = true;
    warn("");
    call<SchoolData>("school_read", company)
      .then(result => { if (active) setData(result); })
      .catch(e => { if (active) warn(message(e)); });
    return () => { active = false; };
  }, [company, revision, loading]);

  function done(note: string) {
    add(false);
    select(undefined);
    notify(note);
    setData(undefined);
    refresh(n => n + 1);
  }
  if (error) return <p role="alert">{error} <button onClick={() => refresh(n => n + 1)}>Retry</button></p>;
  if (!data) return <p role="status">Loading school records…</p>;
  const names = new Map(data.students.map(s => [s.number, s.name]));
  const heads = new Map(data.heads.map(h => [h.code, h.name]));
  const charges = (number?: string) => {
    const rows = data.charges.filter(c => !number || c.student === number);
    return <>
      <p>Active charges · ₹{money(rows.reduce((sum, c) => sum + (c.voided_at ? 0 : c.amount), 0))}</p>
      {owner && !number && rows.length > 0 && <p>Select an active charge to cancel it with a reason.</p>}
      <Grid title="Student Charges"
        columns={["Student No.", "Student", "Fee head", "Period", "Due date", "Amount (₹)", "Status", "Reason"]}
        rows={rows.map(c => [c.student, names.get(c.student) ?? "", c.head + " · " + heads.get(c.head), c.period,
          dateLabel(c.due), c.amount, c.voided_at ? "Cancelled" : "Active", c.reason ?? ""])}
        open={owner && !number ? row => select(rows.find(c => c.student === row[0] &&
          c.head + " · " + heads.get(c.head) === row[2] && c.period === row[3] && !c.voided_at && row[6] === "Active")) : undefined}
        empty="No school charges recorded." />
    </>;
  };
  return <section>
    <div className="actions">
      {page === "Students" && write && <button onClick={() => add(true)}><Plus />New Student</button>}
      {page === "Fee Heads" && owner && <button onClick={() => add(true)}><Plus />New Fee Head</button>}
      {schoolPages.filter(x => x !== page).map(x => <button key={x} onClick={() => go(x)}>{x}</button>)}
      <button aria-label="Refresh school records" onClick={() => refresh(n => n + 1)}><RefreshCw /></button>
    </div>
    <p>School records are separate from accounting. Student charges create no customer, invoice or G/L entry.</p>
    {notice && <p role="status">{notice}</p>}
    {page === "Students" && <Grid title={page} columns={["Student No.", "Name", "Class / section", "Session"]}
      rows={data.students.map(s => [s.number, s.name, s.grade, s.session])}
      open={row => view(data.students.find(s => s.number === row[0]))} />}
    {student && <Dialog title={student.number + " · " + student.name} close={() => view(undefined)}>
      <p>{student.grade} · {student.session}</p>{charges(student.number)}
    </Dialog>}
    {adding && page === "Students" && write && <FormCard title="New Student" close={() => add(false)}
      fields={[{name: "name", label: "Student name"}, {name: "grade", label: "Class / section", pattern: ".{1,40}"},
        {name: "session", label: "Academic session", pattern: ".{1,30}"}]}
      save={async values => {
        const s = await call<{number: string}>("school_student", company, values);
        done("Student " + s.number + " created.");
      }} />}
    {page === "Fee Heads" && <Grid title={page} columns={["Code","Fee head"]} rows={data.heads.map(h => [h.code, h.name])} />}
    {adding && page === "Fee Heads" && owner && <FormCard title="New Fee Head" close={() => add(false)}
      fields={[{name: "code", label: "Code", pattern: ".{1,20}"}, {name: "name", label: "Fee head"}]}
      save={async values => {
        await call("school_head", company, values);
        done("Fee head created.");
      }} />}
    {page === "Fee Generation Worksheet" && (write
      ? <Worksheet company={company} data={data} done={done} />
      : <p>Read-only access. View Student Charges for the register.</p>)}
    {page === "Student Charges" && charges()}
    {cancel && owner && <FormCard title="Cancel student charge" close={() => select(undefined)}
      description={[names.get(cancel.student), cancel.head, cancel.period, "₹" + money(cancel.amount)].join(" · ")}
      fields={[{name: "reason", label: "Reason"}]}
      save={async values => {
        await call("school_void", company, {id: cancel.id, reason: values["reason"]});
        done("Charge cancelled.");
      }} />}
  </section>;
}

function Worksheet({ company, data, done }: { company: string; data: SchoolData; done: (note: string) => void }) {
  const [session, setSession] = useState("");
  const [grade, setGrade] = useState("");
  const [ids, setIds] = useState<string[]>([]);
  const [price, setPrice] = useState("");
  const [error, warn] = useState("");
  const [busy, wait] = useState(false);
  const cohort = data.students.filter(s => !session || s.session === session);
  const students = cohort.filter(s => !grade || s.grade === grade);
  const selected = students.filter(s => ids.includes(s.number));
  let amount = 0;
  try { amount = paise(price); } catch { amount = 0; }
  if (!data.heads.length || !data.students.length) return <p>Add a student and a fee head before generating charges.</p>;
  return <form data-unsaved={!!ids.length || !!price} onSubmit={async e => {
    e.preventDefault();
    if (busy || !amount || !selected.length || selected.length > 500) return;
    const form = new FormData(e.currentTarget);
    wait(true);
    warn("");
    try {
      await call("school_charge", company, {
        students: selected.map(s => s.number), amount, code: form.get("code"), due: form.get("due"), period: form.get("period")
      });
      done("Saved " + selected.length + " charges. Open Student Charges to review.");
    } catch (err) { warn(message(err)); } finally { wait(false); }
  }}>
    <fieldset disabled={busy} className="fields">
      <label>Academic session<select value={session} onChange={e => { setSession(e.target.value); setGrade(""); setIds([]); }}>
        <option value="">All sessions</option>{[...new Set(data.students.map(s => s.session))].map(x => <option key={x}>{x}</option>)}
      </select></label>
      <label>Class / section<select value={grade} onChange={e => { setGrade(e.target.value); setIds([]); }}>
        <option value="">All classes</option>{[...new Set(cohort.map(s => s.grade))].map(x => <option key={x}>{x}</option>)}
      </select></label>
      <label>Fee head<select name="code" required defaultValue="">
        <option value="" disabled>Select fee head…</option>{data.heads.map(h => <option key={h.code} value={h.code}>{h.code} · {h.name}</option>)}
      </select></label>
      <label>Period<input name="period" required maxLength={60} placeholder="April 2027" /></label>
      <label>Due date<input name="due" type="date" required defaultValue={today()} /></label>
      <label>Amount per student (₹)<input inputMode="decimal" required value={price} onChange={e => setPrice(e.target.value)} /></label>
    </fieldset>
    <div className="actions">
      <button type="button" disabled={busy || students.length > 500} onClick={() => setIds(students.map(s => s.number))}>Select all ({students.length})</button>
      <button type="button" disabled={busy} onClick={() => setIds([])}>Clear selection</button>
      <strong>{selected.length} selected · ₹{money(amount * selected.length)}</strong>
      <button className="primary" disabled={!amount || !selected.length || selected.length > 500 || busy}>Save school charges</button>
    </div>
    {price && !amount && <p role="alert">Enter a positive amount with up to two decimal places.</p>}
    {students.length > 500 && <p>Choose up to 500 students at a time.</p>}
    {error && <p role="alert">{error}</p>}
    <div className="scroll"><table className="sheetGrid">
      <thead><tr>{["Select","Student No.","Student","Class","Session","Amount (₹)"].map(t => <th key={t}>{t}</th>)}</tr></thead>
      <tbody>{students.map(s => <tr key={s.number}>
        <td><input aria-label={s.number} disabled={busy} type="checkbox" checked={ids.includes(s.number)}
          onChange={e => setIds(e.target.checked ? [...ids,s.number] : ids.filter(n => n !== s.number))} /></td>
        <td>{s.number}</td><td>{s.name}</td><td>{s.grade}</td><td>{s.session}</td><td>{money(amount)}</td>
      </tr>)}</tbody>
    </table></div>
  </form>;
}
