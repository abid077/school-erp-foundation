import {Chart} from "./chart";
import {Report,reports,pl,bs,cash,FinanceInsights} from "./reports";
import {Worksheet,BatchList,type Batch,journals,registersPage,queue,pageOf} from "./batches";
import { useState, useEffect, useMemo } from "react";
import {
  RefreshCw,
  Search,
  Plus,
  Printer,
  ArrowRight,
  FileText,
  BookOpen,
  Wallet,
  ChevronDown,
  Undo2,
  ArrowLeft,
} from "lucide-react";
import {
  Grid,
  Dialog,
  Lines,
  FormCard,
  field,
  choices,
  type Cell,
} from "./controls";
import {
  balances,
  call,
  message,
  money,
  named,
  dateLabel,
  today,
  yearStart,
  type Workspace,
  type Company,
  type Posted,
  type Student,
  type Account,
} from "./model";
import { Posting, labels, type Draft } from "./posting";
import { Setup } from "./setup";
import { Ledger } from "./ledger";
import { ageInvoices, reconcile, isControl, glPage, arPage, apPage, tradeGroups, reconciliation, agingPage, overdue } from "./trade";
import type { Vendor } from "./model";
import { ChevronRight, Expand, LayoutList } from "lucide-react";

const home = "Role Center",
  students = "Students",
  accounts = "Chart of Accounts",
  posted = "Posted Documents",
  trial = "Trial Balance",
  gl = glPage,
  outstanding = "Open Invoices",
  ledger = arPage, vendors = "Vendors", bills="Open Purchase Invoices", payments="Payments Today";
const registers:string[]=[gl,ledger,apPage];
const groups = [
  {
    name: "Students & Fees",
    pages: [students, outstanding, ledger, "Fee Posting Setup"],
  },
  { name: "Purchasing", pages: [vendors, bills, apPage] },
  { name: "Journals", pages: [...journals,queue,registersPage] },
  { name: "Finance", pages: [accounts, gl, trial,reconciliation,agingPage] },
  { name: "Posted Documents", pages:[posted,"Posted Fee Invoices","Posted Purchase Invoices","Posted Receipts","Posted Payments"] },
  { name: "Reports",pages:[trial,bs,pl,cash,agingPage,reconciliation,"Received Today",payments] },
  {
    name: "Setup",
    pages: [tradeGroups,"Branches", "Accounting Periods", "Number Series", "User Setup"],
  },
];
type Panel =
  | { type:"vendor"; vendor:Vendor }
  | { type:"assign"; party:"Student"|"Vendor"; number:string; group:string }
  | { type:"newVendor"|"studentGroup"|"vendorGroup" }
  | { type: "draft"; draft: Draft }
  | { type: "student"; student: Student }
  | { type: "account"; account: Account }
  | { type: "document"; number: string }
  | { type: "newStudent" | "newAccount" | "search" };

export function RoleCenter({company,userName,userId}:{company:Company;userName:string;userId:string}) {
  const [data, setData] = useState<Workspace>();
  const [revision, refresh] = useState(0);
  const [error, setError] = useState(""),
    [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState(""),
    [page, setPage] = useState(home);
  const [panel, show] = useState<Panel | null>(null);
  useEffect(() => {
    let live = true;
    setLoading(true);
    setError("");
    call<Workspace>("workspace", company.id)
      .then((result) => {
        if (live) setData(result);
      })
      .catch((err) => {
        if (live) {
          setError(message(err));
          setData(undefined);
          show(null);
        }
      })
      .finally(() => {
        if (live) setLoading(false);
      });
    return () => {
      live = false;
    };
  }, [company.id, revision]);
  useEffect(() => {
    function key(e: KeyboardEvent) {
      if (
        e.altKey &&
        e.key.toLowerCase() === "q" &&
        !document.querySelector("dialog[open]")
      ) {
        e.preventDefault();
        show({ type: "search" });
      }
    }
    const search=()=>show({type:"search"});
    window.addEventListener("erp:search",search);
    window.addEventListener("keydown",key);
    return ()=>{window.removeEventListener("keydown",key);window.removeEventListener("erp:search",search)};
  }, []);
  const done = (note: string) => {
    show(null);
    setNotice(note);
    refresh((v) => v + 1);
  };
  function go(target: string) {
    if(target!==page&&document.querySelector('.worksheet[data-unsaved="true"]')&&!window.confirm("Leave without saving your journal changes?"))return;
    setPage(target);
    setNotice("");
    show(null);
    window.scrollTo(0, 0);
  }
  if (!data)
    return (
      <section className="first">
        {error ? (
          <>
            <p role="alert">{error}</p>
            <button onClick={() => refresh((v) => v + 1)}>Retry</button>
          </>
        ) : (
          "Loading workspace…"
        )}
      </section>
    );
  const menu = groups.map((g) => ({
    ...g,
    pages: g.pages.filter((p) => p !== "User Setup" || data.role === "Owner"),
  }));
  return (
    <>
      <nav aria-label="Departments">
        <button
          className={page === home ? "active" : ""}
          onClick={() => go(home)}
        >
          {home}
        </button>
        {menu.map((g) => (
          <details
            key={g.name}
            name="departments"
            onBlur={(e) => {
              if (!e.currentTarget.contains(e.relatedTarget))
                e.currentTarget.open = false;
            }}
          >
            <summary className={g.pages.includes(page) ? "active" : ""}>
              {g.name}
              <ChevronDown />
            </summary>
            <div>
              {g.pages.map((p) => (
                <button
                  key={p}
                  onClick={(e) => {
                    e.currentTarget.closest("details")!.open = false;
                    go(p);
                  }}
                >
                  {p}
                </button>
              ))}
            </div>
          </details>
        ))}
        <button
          className="tell"
          title="Tell Me (Alt+Q)"
          onClick={() => show({ type: "search" })}
        >
          <Search />
          Tell Me
        </button>
        <button
          aria-label="Refresh workspace"
          title="Refresh"
          disabled={loading}
          onClick={() => done("Refreshed.")}
        >
          <RefreshCw />
        </button>
      </nav>
      <main className={"work"+((registers.includes(page)||page===accounts)?" ledgerWork":"")}>
        {notice && (
          <div role="status">
            {notice}
            <button onClick={() => setNotice("")}>Dismiss</button>
          </div>
        )}
        {page!==home && page!==accounts && !registers.includes(page) && <div className="heading">
          {page !== home && (
            <button aria-label="Role Center" onClick={() => go(home)}>
              <ArrowLeft />
            </button>
          )}
          <h1>{page}</h1>
          <span>{data.role} · INR</span>
        </div>}
        <Books
          {...{ company, data, page, go, panel, show, done, loading }}
          userName={userName} userId={userId} pages={[...new Set(menu.flatMap(g=>g.pages))]}
        />
      </main>
    </>
  );
}

function Books({userName,userId,
  company,
  data,
  page,
  go,
  panel,
  show,
  done,
  pages,
  loading,
}: {
  userName:string; userId:string;
  company: Company;
  data: Workspace;
  page: string;
  go: (p: string) => void;
  panel: Panel | null;
  show: (p: Panel | null) => void;
  done: (note: string) => void;
  pages: string[];
  loading: boolean;
}) {
  const [head,setHead]=useState(0);
  const [chosenBatch,pickBatch]=useState<Batch>();
  const [sheetKey,reset]=useState(0);
  function start(b:Batch){pickBatch(b);reset(v=>v+1);go(pageOf(b))}
  useEffect(()=>{if(!journals.includes(page))pickBatch(undefined)},[page]);
  const [scope,setScope]=useState<{view?:string;source?:string;account?:string;fields?:Record<string,string>;from?:string;through?:string}>({});
  const [target,setTarget]=useState("");
  function drill(page:string,filters:typeof scope){setScope(filters);setTarget(page);go(page)}
  useEffect(()=>{if(page!==target){setScope({});setTarget("")}},[page,target]);
  const [query, setQuery] = useState("");
  const [branch, filterBranch] = useState("");
  const [asOf, setAsOf] = useState("");
  const canPost = data.role !== "Viewer";
  const control = data.accounts.find((a) => a.purpose === "Receivable")!.code;
  const docs = useMemo(
    () => data.documents.filter((d) => !branch || d.branch === branch),
    [data.documents, branch],
  );
  const pupils = data.students.filter((s) => !branch || s.branch === branch);
  const open = docs.filter(d=>d.kind==="Invoice" && (d.remaining??0)>0);
  const openBills = docs.filter(d=>d.kind==="Purchase" && (d.remaining??0)>0);
  const checks = reconcile(data.accounts,docs);
  const vendorById=new Map(data.vendors.map(v=>[v.number,v]));
  const vendorCard=(vendor:Vendor)=>show({type:"vendor",vendor});
  const groupName=(code:string)=>{const group=data.groups.find(g=>g.code===code);return code+" · "+(group?.name??"")+" → "+(group?.account??"")};
  function groupField(party:string){
   return {...field("group",party+" Posting Group",data.groups.filter(g=>g.party===party).map(g=>[g.code,groupName(g.code)])),initial:party==="Student"?"TRADE-AR":"TRADE-AP"};
  }
  const totals = useMemo(() => balances(docs, control), [docs, control]);
  const studentById = new Map(data.students.map((s) => [s.number, s]));
  const docById = new Map(data.documents.map((d) => [d.number, d]));
  const close = () => show(null);
  const draft = (d: Draft) => show({ type: "draft", draft: {...d,branch} });
  const view = (r: Cell[]) => show({ type: "document", number: String(r[0]) });
  const studentCard = (s: Student) => show({ type: "student", student: s });
  const accountCard = (a: Account) => show({ type: "account", account: a });
  const nameOf = (d: Posted) => d.vendor ? vendorById.get(d.vendor)?.name??"" : studentById.get(d.student ?? "")?.name ?? "";
  function documentGrid(list: Posted[], compact = false) {
    return (
      <Grid
        title={posted}
        compact={compact}
        columns={[
          "Document No.",
          "Posting date",
          "Type",
          "Description",
          "Source Name",
          "Branch",
          "Amount (₹)",
          "Status",
        ]}
        rows={list.map((d) => [
          d.number,
          dateLabel(d.posting_date),
          d.kind,
          d.memo,
          nameOf(d),
          d.branch,
          d.amount,
          d.reversed_by
            ? "Reversed"
            : d.remaining === 0
              ? "Paid"
              : d.remaining
                ? "Open"
                : "Posted",
        ])}
        open={view}
        empty="Posted invoices, receipts and journals will appear here."
      />
    );
  }
  function partyStatistics(number:string,vendor:boolean){
    const history=docs.filter(d=>(vendor?d.vendor:d.student)===number);
    const unpaid=history.filter(d=>!!d.remaining);
    const late=unpaid.filter(d=>overdue(d,day));
    const posted=history.filter(d=>!d.reversed_by);
    const amount=(list:Posted[])=>money(list.reduce((s,d)=>s+(d.remaining??0),0));
    const invoiceTotal=posted.filter(d=>d.kind===(vendor?"Purchase":"Invoice")).reduce((s,d)=>s+d.amount,0);
    const settled=posted.filter(d=>d.kind===(vendor?"Payment":"Receipt")).reduce((s,d)=>s+d.amount,0);
    const openView=(view:string)=>drill(vendor?apPage:ledger,{source:number,view});
    return <section className="recordStats">
      <button onClick={()=>openView("Invoices")}>Invoiced<strong>₹{money(invoiceTotal)}</strong></button>
      <button onClick={()=>openView("Payments")}>{vendor?"Paid":"Received"}<strong>₹{money(settled)}</strong></button>
      <button onClick={()=>openView("Open entries")}>Open invoices ({unpaid.length})<strong>₹{amount(unpaid)}</strong></button>
      <button className={late.length?"late":""} onClick={()=>openView("Overdue")}>Overdue ({late.length})<strong>₹{amount(late)}</strong></button>
    </section>
  }
  function entries(account?: string) {
    return (
      <Grid
        title={gl}
        compact={!!account}
        columns={[
          "Document No.",
          "Posting date",
          "Account",
          "Description",
          "Branch",
          "Debit (₹)",
          "Credit (₹)",
        ]}
        rows={docs.flatMap((d) =>
          d.lines
            .filter((l) => !account || l.account === account)
            .map((l) => [
              d.number,
              dateLabel(d.posting_date),
              l.account,
              d.memo,
              d.branch,
              Math.max(0, l.paise),
              Math.max(0, -l.paise),
            ]),
        )}
        open={view}
      />
    );
  }
  function studentEntries(student?: string) {
    return (
      <Grid
        title={ledger}
        compact={!!student}
        columns={[
          "Document No.",
          "Posting date",
          "Student",
          "Name",
          "Type",
          "Applies to",
          "Amount (₹)",
        ]}
        rows={docs
          .filter((d) => d.student && (!student || student === d.student))
          .map((d) => [
            d.number,
            dateLabel(d.posting_date),
            d.student!,
            nameOf(d),
            d.kind,
            d.applies_to ?? d.reverses ?? "",
            d.movement ?? 0,
          ])}
        open={view}
      />
    );
  }
  const due = open.reduce((n, d) => n + d.remaining!, 0);
  const day = today();
  const receipts = docs.filter(
    (d) => d.kind === "Receipt" && !d.reversed_by && d.posting_date === day,
  );
  const received = receipts.reduce((n, d) => n + d.amount, 0);
  const paidDocs=docs.filter(d=>d.kind==="Payment"&&!d.reversed_by&&d.posting_date===day);
  const paid=paidDocs.reduce((v,d)=>v+d.amount,0);
  const payables=openBills.reduce((v,d)=>v+d.remaining!,0);
  const aged=ageInvoices(docs,asOf||day);
  const hour=Number(new Intl.DateTimeFormat("en-GB",{timeZone:"Asia/Kolkata",hour:"2-digit",hourCycle:"h23"}).format(new Date()));
  const headlines=["Good "+(hour<12?"morning":hour<17?"afternoon":"evening")+", "+userName+"!","₹"+money(due)+" in open student fees","₹"+money(payables)+" due to vendors"];
  const selected =
    panel?.type === "document" ? docById.get(panel.number) : undefined;
  const isBook = [
    ...reports,...journals,queue,registersPage,
    vendors,bills,payments,reconciliation,agingPage,tradeGroups,apPage,
    "Posted Fee Invoices","Posted Purchase Invoices","Posted Receipts","Posted Payments",
    "Received Today",
    home,
    accounts,
    students,
    posted,
    ledger,
    gl,
    trial,
    outstanding,
  ].includes(page);
  const newStudent = (
    <button onClick={() => show({ type: "newStudent" })}>
      <Plus />
      New Student
    </button>
  );
  const invoice = (
    <button
      disabled={!pupils.length}
      title={pupils.length ? "Bill a student" : "Add a student first"}
      onClick={() => draft({ kind: "Invoice" })}
    >
      <FileText />
      Fee Invoice
    </button>
  );
  const receipt = (
    <button
      disabled={!open.length}
      title="Apply a payment to an open invoice"
      onClick={() => go("Cash Receipt Journals")}
    >
      <Wallet />
      Receive Payment
    </button>
  );
  const journal = (
    <button onClick={() => go("General Journals")}>
      <BookOpen />
      General Journal
    </button>
  );
  const addVendor=<button onClick={()=>show({type:"newVendor"})}><Plus/>New Vendor</button>;
  const purchase=<button disabled={!data.vendors.length} title={data.vendors.length?"Purchase Invoice":"Add a vendor first"} onClick={()=>draft({kind:"Purchase"})}><Plus/>Purchase Invoice</button>;
  const payment=<button disabled={!openBills.length} onClick={()=>go("Payment Journals")}><Wallet/>Payment Journal</button>;
  const pc=panel?.type==="vendor"?panel.vendor:undefined;
  const groupParty=panel?.type==="vendorGroup"?"Vendor":panel?.type==="studentGroup"?"Student":null;
  function tile(label:string,value:string|number,target:string,view=""){
    const red=(view==="Overdue"||view==="alert")&&Number(value)>0;
    return <button className={"activityTile"+(red?" warning":"")+(typeof value==="string"?" amountTile":"")} onClick={()=>{
      if(registers.includes(target)||target===queue)drill(target,view?{view}:{});
      else go(target);
    }}>
     <span>{label}</span><strong>{value}</strong><i><ChevronRight/></i>
    </button>
  }
  const props={company:company.id,data,page,done,branch,initialStatus:page===target?scope.view??"":"",
    go:(p:string)=>{pickBatch(undefined);reset(v=>v+1);go(p)},view:(d:Posted)=>view([d.number]),start,
    initial:chosenBatch&&pageOf(chosenBatch)===page?chosenBatch:undefined};
  const needle = query.toLowerCase().trim();
  return (
    <>
      {isBook && page!==home && ![...registers,...reports,...journals,queue,registersPage].includes(page) && (
        <div className="actions">
          {canPost && (
            <>
              {page===students && newStudent}
              {page===vendors && addVendor}
              {[vendors,bills,posted].includes(page) && purchase}
              {[vendors,bills,posted].includes(page) && payment}
              {page===tradeGroups && data.role==="Owner" && <>
                <button onClick={()=>show({type:"studentGroup"})}><Plus/>Student Posting Group</button>
                <button onClick={()=>show({type:"vendorGroup"})}><Plus/>Vendor Posting Group</button>
              </>}
              {[home, students, posted, outstanding].includes(page) && invoice}
              {[home, ledger, posted, outstanding].includes(page) && receipt}
              {[home, accounts, gl, posted].includes(page) && journal}
              {page === accounts && data.role === "Owner" && (
                <button onClick={() => show({ type: "newAccount" })}>
                  <Plus />
                  New Account
                </button>
              )}
            </>
          )}
          <label>
            Branch
            <select
              value={branch}
              onChange={(e) => filterBranch(e.target.value)}
            >
              <option value="">All branches</option>
              {data.branches.map((b) => (
                <option key={b.code} value={b.code}>
                  {b.name}
                </option>
              ))}
            </select>
          </label>
          {(page === trial || page===agingPage) && (
            <>
              <label>
                Through
                <input
                  type="date"
                  value={asOf}
                  onChange={(e) => setAsOf(e.target.value)}
                />
              </label>
              <button onClick={() => window.print()}>
                <Printer />
                Print
              </button>
            </>
          )}
        </div>
      )}
      {page===home && <>
        <div className="bcShortcuts">
         {[students,vendors,accounts,"General Journals","Cash Receipt Journals",ledger,apPage,gl,trial].map(title=>
          <button key={title} onClick={()=>go(title)}>{title}</button>)}
         <button title="Explore all pages" onClick={()=>show({type:"search"})}><Expand/></button>
        </div>
        <section className="bcIntro">
          <div><small>Headline</small><h1>{headlines[head]}</h1>
            <div className="headlineDots">{headlines.map((h,i)=><button aria-label={"Headline "+(i+1)} title={h} aria-pressed={i===head} key={i} onClick={()=>setHead(i)}/>)}</div>
          </div>
          <div><small>Actions</small>
            <div className="bcActions">
            {canPost&&<>{newStudent}{invoice}{receipt}{journal}{addVendor}{purchase}{payment}
            <button onClick={()=>go("Fee Generation Worksheet")}><Plus/>Generate Fees</button></>}
            <button onClick={()=>go(agingPage)}><ChevronRight/>Aged Balances</button>
            <button onClick={()=>go(reconciliation)}><LayoutList/>Reconciliation</button>
            <button onClick={()=>go(tradeGroups)}><ChevronRight/>Posting Groups</button>
            </div>
          </div>
        </section>
        <section className="activities">
         <div className="activityTitle"><h2>Activities</h2>
          <select aria-label="Activity branch" value={branch} onChange={e=>filterBranch(e.target.value)}>
          <option value="">All branches</option>
          {data.branches.map(b=><option key={b.code} value={b.code}>{b.name}</option>)}</select>
         </div>
         <div className="bcGroups">
          <div><h4>Students &amp; Fees</h4><div>
           {tile("Students",pupils.length,students)}
           {tile("Fee Invoices – Open",open.length,outstanding)}
           {tile("Overdue Invoices",open.filter(d=>overdue(d,day)).length,ledger,"Overdue")}
           {tile("Receipts Today",receipts.length,"Received Today")}
          </div></div>
          <div><h4>Purchasing</h4><div>
           {tile("Vendors",data.vendors.length,vendors)}
           {tile("Purchase Invoices – Open",openBills.length,bills)}
           {tile("Overdue Bills",openBills.filter(d=>overdue(d,day)).length,apPage,"Overdue")}
           {tile("Payments Today",paidDocs.length,payments)}
          </div></div>
          <div><h4>General Ledger</h4><div>
           {tile("G/L Entries",docs.reduce((n,d)=>n+d.lines.length,0),gl)}
           {tile("Journal Entries",docs.filter(d=>d.kind==="Journal").reduce((n,d)=>n+d.lines.length,0),gl,"General journals")}
           {tile("Reversal Entries",docs.filter(d=>d.kind==="Reversal"||d.reversed_by).reduce((n,d)=>n+d.lines.length,0),gl,"Reversals")}
          </div></div>
         </div>
        </section>
        <div className="bcGroups lowerGroups">
         <div><h2>Receivables</h2><h4>Student balances</h4><div>
          {tile("Outstanding","₹"+money(due),outstanding)}
          {tile("Received Today","₹"+money(received),"Received Today")}
         </div></div>
         <div><h2>Payables</h2><h4>Vendor balances</h4><div>
          {tile("Outstanding","₹"+money(payables),bills)}
          {tile("Paid Today","₹"+money(paid),payments)}
         </div></div>
         <div><h2>Reconciliation</h2><h4>Control accounts</h4><div>
          {tile("Accounts Checked",checks.length,reconciliation)}
          {tile("Out of Balance",checks.filter(x=>x.gl!==x.subledger||x.outstanding!==x.subledger).length,reconciliation,"alert")}
          {tile("Unlinked Entries",checks.reduce((n,x)=>n+x.exceptions.length,0),reconciliation,"alert")}
         </div></div>
         <div><h2>Journal Batches</h2><h4>All branches</h4><div>
          {tile("Open Batches",(data.batches??[]).filter(b=>b.state==="Open").length,queue,"Open")}
          {tile("Pending Approval",(data.batches??[]).filter(b=>b.state==="Pending Approval").length,queue,"Pending Approval")}
          {tile("Posted Batches",(data.batches??[]).filter(b=>b.state==="Posted").length,registersPage)}
         </div></div>
        </div>
        <FinanceInsights accounts={data.accounts} docs={docs} go={go} month={(from,through)=>drill(pl,{from,through})} ledger={account=>drill(gl,{account,through:day})}/>
        <div className="activityTitle"><h2>Recent Documents</h2><button className="link" onClick={()=>go(posted)}>View all <ArrowRight/></button></div>
        {documentGrid(docs.slice(0,8),true)}
      </>}
      {registers.includes(page)&&<Ledger key={page+JSON.stringify(scope)} page={page} data={data} scope={company.id+":"+userId} initial={{...(page===target?scope:{}),branch}} onBranch={filterBranch}
        company={company.id} done={done} open={d=>view([d.number])} account={accountCard}
        related={(d,toGL)=>drill(toGL?gl:d.vendor?apPage:ledger,{fields:{"Document No.":"="+d.number}})}
        settle={d=>draft({kind:d.vendor?"Payment":"Receipt",reference:d.number})}
        party={d=>{if(d.vendor)vendorCard(vendorById.get(d.vendor)!);else if(d.student)studentCard(studentById.get(d.student)!)}}
        actions={canPost&&(page===gl?journal:page===ledger?<>{invoice}{receipt}</>:<>{purchase}{payment}</>)}/>}
      {page===vendors&&<Grid title={vendors} columns={["No.","Name","Vendor Posting Group","Terms (days)","Balance (₹)"]}
       rows={data.vendors.map(v=>[v.number,v.name,v.posting_group,String(v.terms),totals.vendors.get(v.number)??0])}
       open={r=>vendorCard(vendorById.get(String(r[0]))!)} empty="Choose New Vendor to enter your first supplier."/>}
      {page===bills&&<>
       <p>Trade payables · ₹{money(payables)}</p>
       <Grid title={bills} columns={["Document No.","Vendor Invoice No.","Vendor","Name","Due date","Original (₹)","Remaining (₹)"]}
       rows={openBills.map(d=>[d.number,d.external_no??"",d.vendor!,nameOf(d),dateLabel(d.due_date!),d.amount,d.remaining!])} open={view}/>
      </>}
      {page===payments&&documentGrid(paidDocs)}
      {page==="Posted Fee Invoices"&&documentGrid(docs.filter(d=>d.kind==="Invoice"))}
      {page==="Posted Purchase Invoices"&&documentGrid(docs.filter(d=>d.kind==="Purchase"))}
      {page==="Posted Payments"&&documentGrid(docs.filter(d=>d.kind==="Payment"))}
      {page==="Posted Receipts"&&documentGrid(docs.filter(d=>d.kind==="Receipt"))}
      {page===tradeGroups&&<>
       <p>Each group posts to its control account. Receipts and payments always use the original invoice’s account.</p>
       <Grid title={page} columns={["G/L Account No.","Posting Group","Description","Source Type","Account Name","Direct Posting"]}
        rows={data.groups.map(g=>[g.account,g.code,g.name,g.party,data.accounts.find(a=>a.code===g.account)!.name,"No"])}
        open={r=>accountCard(data.accounts.find(a=>a.code===r[0])!)}/>
      </>}
      {page===reconciliation&&<>
       <p>Positive amounts show what students owe and what the school owes vendors. Select an account to review its G/L entries.</p>
       <Grid title={page} columns={["G/L Account No.","Name","G/L (₹)","Subledger (₹)","Open Invoices (₹)","G/L Difference (₹)","Open Difference (₹)","Unlinked"]}
        rows={checks.map(x=>[x.a.code,x.a.name,x.gl,x.subledger,x.outstanding,x.gl-x.subledger,x.subledger-x.outstanding,String(x.exceptions.length)])}
        open={r=>drill(gl,{account:String(r[0])})}/>
       <h3>Entries without a matching subledger movement</h3>
       <Grid compact title="Exceptions" columns={["Document No.","Posting date","G/L Account","Description","Amount (₹)"]}
        rows={checks.flatMap(x=>x.exceptions.map(d=>[d.number,dateLabel(d.posting_date),x.a.code,d.memo,d.lines.reduce((n,l)=>n+(l.account===x.a.code?l.paise:0),0)]))}
        open={view} empty="Every control entry has a matching subledger movement."/>
      </>}
      {page===agingPage&&<>
       <p>Outstanding as at {dateLabel(asOf||day)} · Days past due · INR</p>
       {["Student","Vendor"].map(p=>{
          const lines=aged.filter(x=>p==="Vendor"?x.d.vendor:x.d.student);
          return <section key={p}><h3>{p==="Student"?"Trade Receivables":"Trade Payables"} · ₹{money(lines.reduce((n,x)=>n+x.amount,0))}</h3>
          <Grid title={p+" aging"} columns={["Invoice No.",p,"Due date","Current","1–30","31–60","61–90","Over 90","Total (₹)"]}
           rows={lines.map(x=>[x.d.number,nameOf(x.d),dateLabel(x.d.due_date??x.d.posting_date),...[0,1,2,3,4].map(i=>x.bucket===i?x.amount:0),x.amount])} open={view}/></section>
       })}
      </>}
      {page === students && (
        <Grid
          title={page}
          columns={[
            "No.",
            "Name",
            "Posting Group",
            "Class / section",
            "Session",
            "Branch",
            "Balance (₹)",
          ]}
          rows={pupils.map((s) => [
            s.number,
            s.name,
            s.posting_group??"TRADE-AR",
            s.grade,
            s.session,
            s.branch,
            totals.students.get(s.number) ?? 0,
          ])}
          open={(r) => studentCard(studentById.get(String(r[0]))!)}
          empty="No students in this view."
        />
      )}
      {page === posted && documentGrid(docs)}

      {page === "Received Today" && documentGrid(receipts)}

      {page === outstanding && (
        <>
          <p>Outstanding · ₹{money(due)}</p>
          <Grid
            title={page}
            columns={[
              "Invoice No.",
              "Posting date",
              "Student",
              "Name",
              "Original (₹)",
              "Remaining (₹)",
            ]}
            rows={open.map((d) => [
              d.number,
              dateLabel(d.posting_date),
              d.student!,
              nameOf(d),
              d.amount,
              d.remaining!,
            ])}
            open={view}
            empty="No invoices outstanding."
          />
        </>
      )}
      {page===accounts&&<Chart data={data} branch={branch} setBranch={filterBranch} card={accountCard}
        company={company.id} done={done} add={()=>show({type:"newAccount"})} open={d=>view([d.number])}
        drill={filters=>drill(gl,filters)} go={go}/>}
      {page!==accounts&&reports.includes(page)&&<Report key={page} page={page} company={company.name} data={data}
        period={page===target&&scope.from&&scope.through?{from:scope.from,through:scope.through}:undefined}
        branch={branch} setBranch={filterBranch} card={accountCard} add={()=>show({type:"newAccount"})}
        drill={(account,from,through)=>drill(gl,{account,from,through})}/>}
      {journals.includes(page)&&<Worksheet key={page+sheetKey} {...props}/>}
      {(page===queue||page===registersPage)&&<BatchList key={page+props.initialStatus} {...props}/>}
      {!isBook && (
        <Setup
          key={page}
          data={data}
          company={company.id}
          page={page}
          done={done}
        />
      )}

      {panel?.type==="newVendor"&&<FormCard title="New Vendor" close={close}
       fields={[{name:"name",label:"Vendor Name"},groupField("Vendor"),{name:"terms",label:"Payment Terms (days)",initial:"30",pattern:"[0-9]{1,3}"}]}
       save={async v=>{const x=await call<{number:string}>("vendor",company.id,v);done("Vendor "+x.number+" created.")}}/>}
      {groupParty&&<FormCard title={"New "+groupParty+" Posting Group"} close={close}
        description="Choose a matching control account or an unused general account. Creating this group prevents direct journal postings to the selected account."
        fields={[{name:"code",label:"Code",pattern:"[a-zA-Z0-9_]{1,20}"},{name:"name",label:"Description"},
          field("account",groupParty==="Vendor"?"Payables Account":"Receivables Account",data.accounts.filter(a=>
           a.category===(groupParty==="Vendor"?"Liability":"Asset")&&(isControl(a)||(a.purpose==="General"&&!data.documents.some(d=>d.lines.some(l=>l.account===a.code))))).map(a=>[a.code,named(a)]))]}
        save={async v=>{await call("group",company.id,{...v,party:groupParty});done("Posting group created.")}}/>}
      {panel?.type==="assign"&&<FormCard title={"Posting Group · "+panel.number} close={close}
       description="This change applies to future invoices. Existing entries keep their original posting group."
       fields={[{...groupField(panel.party),initial:panel.group}]}
       save={async v=>{await call("assign",company.id,{...v,number:panel.number,party:panel.party});done("Posting group changed.")}}/>}
      {pc&&<Dialog title={"Vendor Card · "+pc.number} close={close}>
       <h2>{pc.name}</h2>
       <details open className="cardTab"><summary>General</summary><dl>
        <div><dt>Vendor No.</dt><dd>{pc.number}</dd></div>
        <div><dt>Payment Terms</dt><dd>{pc.terms} days</dd></div>
        <div><dt>Posting Group</dt><dd>{groupName(pc.posting_group)}</dd></div>
        <div><dt>Balance (₹)</dt><dd>{money(totals.vendors.get(pc.number)??0)}</dd></div>
       </dl></details>
       {partyStatistics(pc.number,true)}
       <div className="actions">
        {canPost&&<button className="primary" onClick={()=>draft({kind:"Purchase",vendor:pc.number})}>New Purchase Invoice</button>}
        <button onClick={()=>drill(apPage,{source:pc.number})}>Ledger Entries</button>
        {data.role==="Owner"&&<button onClick={()=>show({type:"assign",number:pc.number,group:pc.posting_group,party:"Vendor"})}>Change Posting Group</button>}
       </div>
       <h3>Vendor Ledger Entries</h3>
       <Grid compact title={apPage} columns={["Document No.","Posting date","Description","Amount (₹)","Remaining (₹)"]}
        rows={docs.filter(d=>d.vendor===pc.number).map(d=>[d.number,dateLabel(d.posting_date),d.memo,d.movement!,d.remaining? -d.remaining:0])} open={view}/>
      </Dialog>}
      {panel?.type === "newStudent" && (
        <FormCard
          title="New Student"
          fields={[
            { name: "name", label: "Student name" }, groupField("Student"),
            { name: "grade", label: "Class / section", pattern: ".{1,40}" },
            {
              name: "session",
              label: "Academic session",
              pattern: ".{1,30}",
              initial:
                yearStart().slice(0, 4) +
                "-" +
                String(Number(yearStart().slice(0, 4)) + 1).slice(-2),
            },
            {
              ...field(
                "branch",
                "Branch",
                data.branches.map((b) => [b.code, named(b)]),
              ),
              initial: branch || "MAIN",
            },
          ]}
          save={async (v) => {
            const s = await call<{ number: string }>("student", company.id, v);
            done("Student " + s.number + " created.");
          }}
          close={close}
        />
      )}
      {panel?.type === "newAccount" && (
        <FormCard
          title="New G/L Account"
          fields={[
            {
              name: "code",
              label: "Account No. (3–12 digits)",
              pattern: "[0-9]{3,12}",
            },
            { name: "name", label: "Account name", pattern: ".{1,100}" },
            field(
              "category",
              "Category",
              choices("Asset", "Liability", "Fund", "Income", "Expense"),
            ),
            {
              ...field(
                "purpose",
                "Posting purpose",
                choices("General", "Bank", "Cash"),
              ),
              initial: "General",
              hint: "Bank and Cash require the Asset category.",
            },
          ]}
          save={async (v) => {
            await call("account", company.id, v);
            done("G/L account created.");
          }}
          close={close}
        />
      )}
      {panel?.type === "student" && (
        <Dialog title={"Student Card · " + panel.student.number} close={close}>
          <h2>{panel.student.name}</h2>
          <details open className="cardTab"><summary>General</summary><dl>
           <div><dt>Class / Section</dt><dd>{panel.student.grade}</dd></div>
           <div><dt>Academic Session</dt><dd>{panel.student.session}</dd></div>
           <div><dt>Branch</dt><dd>{panel.student.branch}</dd></div>
           <div><dt>Student Posting Group</dt><dd>{groupName(panel.student.posting_group??"TRADE-AR")}</dd></div>
           <div><dt>Balance (₹)</dt><dd>{money(totals.students.get(panel.student.number)??0)}</dd></div>
          </dl></details>
          {partyStatistics(panel.student.number,false)}
          {canPost && (
            <button
              className="primary"
              onClick={() =>
                draft({ kind: "Invoice", student: panel.student.number })
              }
            >
              New Fee Invoice
            </button>
          )}

          <div className="actions"><button onClick={()=>drill(ledger,{source:panel.student.number})}>Ledger Entries</button>
          {data.role==="Owner"&&<button onClick={()=>show({type:"assign",number:panel.student.number,group:panel.student.posting_group??"TRADE-AR",party:"Student"})}>Change Posting Group</button>}</div>
          <h3>{ledger}</h3>
          {studentEntries(panel.student.number)}
        </Dialog>
      )}
      {panel?.type === "account" && (
        <Dialog
          title={"G/L Account Card · " + panel.account.code}
          close={close}
        >
          <h2>{panel.account.name}</h2>
          <details open className="cardTab"><summary>General</summary><dl>
            <div><dt>Category</dt><dd>{panel.account.category}</dd></div>
            <div><dt>Posting Type</dt><dd>{panel.account.purpose}</dd></div>
            <div><dt>Direct Posting</dt><dd>{isControl(panel.account)?"No":"Yes"}</dd></div>
            <div><dt>Branch</dt><dd>{branch||"All branches"}</dd></div>
          </dl></details>
          <div className="recordStats">{(["debit","credit","net"] as const).map(key=>{
            const {debit,credit}=totals.accounts.get(panel.account.code)??{debit:0,credit:0};
            return <button key={key} onClick={()=>drill(gl,{account:panel.account.code,fields:key==="net"?{}:{[key==="debit"?"Debit Amount (₹)":"Credit Amount (₹)"]:">0"}})}>
             {key==="debit"?"Debit":key==="credit"?"Credit":"Balance"}<strong>₹{money(key==="debit"?debit:key==="credit"?credit:debit-credit)}</strong></button>
          })}</div>
          <div className="actions"><button onClick={()=>drill(gl,{account:panel.account.code})}>General Ledger Entries</button>
          {isControl(panel.account)&&<button onClick={()=>drill(panel.account.purpose==="Payable"?apPage:ledger,{account:panel.account.code})}>
           {panel.account.purpose==="Payable"?apPage:ledger}</button>}</div>
          <h3>G/L Entries</h3>
          {entries(panel.account.code)}
        </Dialog>
      )}
      {panel?.type === "draft" && (
        <Posting
          draft={panel.draft}
          data={data}
          company={company.id}
          close={close}
          done={(number) => {
            done("Posted " + number + ".");
            show({ type: "document", number });
          }}
        />
      )}
      {panel?.type === "document" && !selected && (
        <Dialog title={panel.number} close={close}>
          <p>
            {loading
              ? "Loading posted document…"
              : "Refresh to view the posted document."}
          </p>
        </Dialog>
      )}
      {selected && (
        <Dialog
          title={
            (selected.kind === "Receipt"
              ? "Fee Receipt"
              : selected.kind === "Reversal"
                ? "Reversal"
                : labels[selected.kind]) +
            " · " +
            selected.number
          }
          close={close}
        >
          <h2>{company.name}</h2>
          <p>
            {dateLabel(selected.posting_date)} · {selected.branch} ·{" "}
            {selected.memo}
          </p>
          {selected.vendor&&<p><button className="link" onClick={()=>vendorCard(vendorById.get(selected.vendor!)!)}>{selected.vendor} · {nameOf(selected)}</button> {selected.external_no&&" · Vendor Invoice No. "+selected.external_no}</p>}
          {selected.control&&<p>{selected.posting_group} → {selected.control}{selected.due_date&&" · Due "+dateLabel(selected.due_date)}</p>}
          {selected.applies_to&&<button className="link" onClick={()=>view([selected.applies_to!])}>Applied to {selected.applies_to}</button>}
          {selected.student && (
            <p>
              <button className="link" onClick={()=>studentCard(studentById.get(selected.student!)!)}>{selected.student} · {nameOf(selected)}</button>

            </p>
          )}
          {selected.reverses && <button className="link" onClick={()=>view([selected.reverses!])}>Reverses {selected.reverses}</button>}
          {selected.reversed_by && (
            <p role="alert">Reversed by <button className="link" onClick={()=>view([selected.reversed_by!])}>{selected.reversed_by}</button></p>
          )}
          <h3>
            Amount ₹{money(selected.amount)}
            {selected.remaining !== null &&
              " · Remaining ₹" + money(selected.remaining)}
          </h3>
          {selected.kind === "Receipt" && (
            <p>
              Received in{" "}
              {
                data.accounts.find((a) => a.code === selected.lines[0]?.account)
                  ?.name
              }
            </p>
          )}
          <div className="actions">
           <button onClick={()=>drill(gl,{fields:{"Document No.":"="+selected.number}})}><BookOpen/>G/L Entries ({selected.lines.length})</button>
           {selected.control&&<button onClick={()=>drill(selected.vendor?apPage:ledger,{fields:{"Document No.":"="+selected.number}})}>{selected.vendor?apPage:ledger}</button>}
          </div>
          {selected.batch&&<button className="link" onClick={()=>go(registersPage)}>G/L Register {data.batches?.find(b=>b.id===selected.batch)?.batch_no} · {data.batches?.find(b=>b.id===selected.batch)?.title}</button>}
          <details className="glBreakdown" open={selected.kind!=="Receipt"}>
            <summary>General Ledger Entries</summary>
            <Lines lines={selected.lines} accounts={data.accounts} />
          </details>
          {["Purchase","Invoice"].includes(selected.kind)&&<><h3>Applied Entries</h3>
            {data.documents.filter(d=>d.applies_to===selected.number).map(d=><button key={d.number} className="link" onClick={()=>view([d.number])}>
              {d.number} · {dateLabel(d.posting_date)} · ₹{money(d.amount)} {d.reversed_by?" · Reversed":""}</button>)}
            {!data.documents.some(d=>d.applies_to===selected.number)&&<p>No applications.</p>}</>}
          <footer>
            <button onClick={() => window.print()}>
              <Printer />
              Print
            </button>
            {canPost &&
              selected.kind !== "Reversal" &&
              !selected.reversed_by && (
                <button
                  onClick={() =>
                    draft({ kind: "Reversal", reference: selected.number })
                  }
                >
                  <Undo2 />
                  Reverse
                </button>
              )}
            {canPost && !!selected.remaining && (
              <button
                className="primary"
                onClick={() =>
                  draft({ kind: selected.vendor?"Payment":"Receipt", reference: selected.number })
                }
              >
                {selected.vendor?"Pay Vendor":"Receive Payment"}
              </button>
            )}
          </footer>
        </Dialog>
      )}
      {panel?.type === "search" && (
        <Dialog
          title="Tell Me"
          close={() => {
            setQuery("");
            close();
          }}
        >
          <input
            autoFocus
            type="search"
            aria-label="Tell Me"
            placeholder="Find a page, student, account or document"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          <div className="results">
            {[home, ...pages]
              .filter((p) => p.toLowerCase().includes(needle))
              .map((p) => (
                <button
                  key={p}
                  onClick={() => {
                    setQuery("");
                    go(p);
                  }}
                >
                  {p}
                </button>
              ))}
            {needle &&
              pupils
                .filter((s) =>
                  (s.number + " " + s.name).toLowerCase().includes(needle),
                )
                .slice(0, 8)
                .map((s) => (
                  <button
                    key={s.number}
                    onClick={() => {
                      setQuery("");
                      studentCard(s);
                    }}
                  >
                    {s.number} · {s.name}
                  </button>
                ))}
            {needle&&data.vendors.filter(v=>(v.number+" "+v.name).toLowerCase().includes(needle)).slice(0,8).map(v=>
              <button key={v.number} onClick={()=>{setQuery("");vendorCard(v)}}>{v.number} · {v.name}</button>)}
            {needle &&
              data.accounts
                .filter((a) => named(a).toLowerCase().includes(needle))
                .slice(0, 8)
                .map((a) => (
                  <button
                    key={a.code}
                    onClick={() => {
                      setQuery("");
                      accountCard(a);
                    }}
                  >
                    {named(a)}
                  </button>
                ))}
            {needle &&
              docs
                .filter((d) =>
                  (d.number + " " + d.memo).toLowerCase().includes(needle),
                )
                .slice(0, 8)
                .map((d) => (
                  <button
                    key={d.number}
                    onClick={() => {
                      setQuery("");
                      view([d.number]);
                    }}
                  >
                    {d.number} · {d.memo}
                  </button>
                ))}
          </div>
        </Dialog>
      )}
    </>
  );
}
