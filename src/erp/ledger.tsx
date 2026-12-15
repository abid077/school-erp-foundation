import {useMemo,useState,type ReactNode} from "react";
import {ArrowDown,ArrowUp,ChevronDown,Download,Filter,Info,Maximize2,Minimize2,PanelLeft,Search,X,FileSearch,BookmarkPlus,Trash2} from "lucide-react";
import {money,today,type Workspace,type Posted,type Account} from "./model";
import {matches} from "./filters";
import {Columns3,Pin} from "lucide-react";
import {Dialog,exportRows} from "./controls";
import {apPage,arPage,glPage,dateText,isOpen,kindText,partyOf,overdue} from "./trade";

type Row = {d:Posted; id:string; account:string; amount:number; name:string; accountName:string; line:string};
type Column = {title:string; get:(r:Row)=>string|number; cash?:boolean; date?:boolean; click?:(r:Row)=>void};
type Filters={fields?:Record<string,string>;view:string;query:string;from:string;through:string;account:string;source:string;branch:string};
const empty:Filters={view:"All",query:"",from:"",through:"",account:"",source:"",branch:""};

export function Ledger({page,data,scope,initial,onBranch,open,party,account,actions}:{
 page:string;data:Workspace;scope:string;initial:Partial<Filters>;onBranch:(branch:string)=>void;open:(d:Posted)=>void;
 party:(d:Posted)=>void;account:(a:Account)=>void;actions:ReactNode;
}){
 const gl=page===glPage,vendor=page===apPage;
 const key="school-ledger-views:"+scope+":"+page;
 const [saved,setSaved]=useState<Record<string,Filters>>(()=>{
  try{return JSON.parse(localStorage.getItem(key)??"{}")}catch{return {}}
 });
 function save(views:Record<string,Filters>){
  try{localStorage.setItem(key,JSON.stringify(views))}catch{window.alert("Browser storage is unavailable. This view will last until you leave the page.")}
  setSaved(views);
 }
 const [f,update]=useState<Filters>({...empty,...initial});
 function set(next:Filters){update(next);if(next.branch!==f.branch)onBranch(next.branch)}
 const [choose,customize]=useState(false);
 const [prefs,setPrefs]=useState<{hidden:string[];freeze:boolean}>(()=>{
  try{
   const x=JSON.parse(localStorage.getItem(key+":columns")??"null");
   if(Array.isArray(x?.hidden))return {hidden:x.hidden,freeze:!!x.freeze}
  }catch{}
  return {hidden:[],freeze:false}
 });
 function preferences(next:typeof prefs){
  setPrefs(next);
  try{localStorage.setItem(key+":columns",JSON.stringify(next))}catch{}
 }
 const [chosen,select]=useState("");
 const [sort,order]=useState({index:0,dir:-1});
 const [side,toggle]=useState(true),[detail,inspect]=useState(false),[full,expand]=useState(false);
 const [search,find]=useState(false);
 const todayDate=today();
 const byCode=new Map(data.accounts.map(a=>[a.code,a]));
 const rows=useMemo(()=>{
  const accounts=new Map(data.accounts.map(a=>[a.code,a.name]));
  const names=new Map([...data.students,...data.vendors].map(s=>[s.number,s.name]));
  return data.documents.flatMap(d=>{
   if(!gl && !(vendor?d.vendor:d.student))return [];
   const lines=gl?d.lines:[{account:d.control!,paise:d.movement!}];
   return lines.map((l,i)=>({
    d,id:d.number+"-"+i,line:String(i+1),account:l.account,amount:l.paise,
    name:names.get(d.vendor||d.student||"")??"",accountName:accounts.get(l.account)??""
   }));
  })
 },[data,gl,vendor]);
 const show=(r:Row)=>open(r.d);
 const showAccount=(r:Row)=>{const a=byCode.get(r.account);if(a)account(a)};
 const showParty=(r:Row)=>party(r.d);
 const cols:Column[]=[
  {title:"Posting Date",get:r=>r.d.posting_date,date:true,click:show},
  {title:"Document Type",get:r=>kindText(r.d)},
  {title:"Document No.",get:r=>r.d.number,click:show},
 ];
 if(gl)cols.push(
  {title:"G/L Account No.",get:r=>r.account,click:showAccount},
  {title:"G/L Account Name",get:r=>r.accountName,click:showAccount},
  {title:"Source Type",get:r=>partyOf(r.d)}
 );
 cols.push(
  {title:gl?"Source No.":vendor?"Vendor No.":"Student No.",get:r=>r.d.vendor||r.d.student||"",click:showParty},
  {title:gl?"Source Name":vendor?"Vendor Name":"Student Name",get:r=>r.name,click:showParty},
  {title:"Description",get:r=>r.d.memo},
  {title:"Amount (₹)",get:r=>r.amount,cash:true},
 );
 if(!gl)cols.push(
  {title:"Remaining Amount (₹)",get:r=>(vendor?-1:1)*(r.d.remaining||0),cash:true},
  {title:"Open",get:r=>isOpen(r.d)?"Yes":"No"},
  {title:"Due Date",get:r=>r.d.due_date??"",date:true},
  {title:"Control Account",get:r=>r.account,click:showAccount}
 );
 cols.push(
  {title:"Debit Amount (₹)",get:r=>Math.max(0,r.amount),cash:true},
  {title:"Credit Amount (₹)",get:r=>Math.max(0,-r.amount),cash:true},
  {title:"Posting Group",get:r=>r.d.posting_group||""},
  {title:"External Document No.",get:r=>r.d.external_no||""},
  {title:"Branch Code",get:r=>r.d.branch},
  {title:"Applies to Doc. No.",get:r=>r.d.applies_to??r.d.reverses??""},
  {title:"Reversed by",get:r=>r.d.reversed_by??""},
  {title:"Created",get:r=>new Date(r.d.posted_at).toLocaleString("en-IN",{timeZone:"Asia/Kolkata"})}
 );
 if(gl)cols.push({title:"Line No.",get:r=>r.line});
 const batches=new Map(data.batches?.map(b=>[b.id,b.batch_no]));
 cols.push({title:"Register No.",get:r=>String(batches.get(r.d.batch??"")??"")});
 const visible=cols.filter(c=>!prefs.hidden.includes(c.title));
 const fieldNames=cols.filter(c=>!c.date);
 const [field,changeField]=useState("Document No.");
 const constraints=Object.entries(f.fields??{}).filter(([,v])=>v.trim());
 const views:Record<string,(d:Posted)=>boolean>={
  All:()=>true,
  ...(gl?{"Student entries":(d:Posted)=>!!d.student,"Vendor entries":(d:Posted)=>!!d.vendor,"General journals":(d:Posted)=>d.kind==="Journal"}:
          {"Open entries":isOpen,"Overdue":(d:Posted)=>overdue(d,todayDate)}),
  Invoices:d=>d.kind==="Invoice"||d.kind==="Purchase",
  Payments:d=>d.kind==="Receipt"||d.kind==="Payment",
  Reversals:d=>!!d.reverses||!!d.reversed_by
 };
 const query=f.query.trim().toLowerCase();
 const shown=rows.filter(r=>
  (views[f.view]?.(r.d)??true)&&(!f.from||r.d.posting_date>=f.from)&&(!f.through||r.d.posting_date<=f.through)
  &&(!f.branch||f.branch===r.d.branch)&&(!f.account||r.account===f.account)
  &&(!f.source||r.d.vendor===f.source||r.d.student===f.source)
  &&constraints.every(([name,filter])=>{
   const c=fieldNames.find(x=>x.title===name);
   return !c||matches(c.get(r),filter,c.cash)
  })
  &&(!query||cols.some(c=>String(c.cash?money(Number(c.get(r))):c.get(r)).toLowerCase().includes(query)))
 );
 const column=cols[sort.index]!;
 shown.sort((a,b)=>{
  const x=column.get(a),y=column.get(b);
  return sort.dir*(typeof x==="number"&&typeof y==="number"?x-y:String(x).localeCompare(String(y),undefined,{numeric:true}));
 });
 const selected=shown.find(r=>r.id===chosen)??shown[0];
 const total=shown.reduce((sum,r)=>sum+r.amount,0);
 const debit=shown.reduce((n,r)=>n+Math.max(0,r.amount),0);
 const remaining=shown.reduce((sum,r)=>sum+(r.d.remaining??0),0);
 const sources=[...(page!==apPage?data.students:[]),...(page!==arPage?data.vendors:[])];
 return <section className={"register"+(full?" wide":"")}>
 <div className="ribbon">
  <strong>{page}</strong>
  <button onClick={()=>toggle(!side)}>{f.view}<ChevronDown/></button>
  <button title="Search entries" aria-label="Search entries" onClick={()=>find(!search)}><Search/></button>
  {(search||f.query)&&<input autoFocus value={f.query} type="search" placeholder="Search entries" onChange={e=>set({...f,query:e.target.value})}/>}
  <button disabled={!selected} onClick={()=>selected&&open(selected.d)}><FileSearch/>Find entries…</button>
  {actions}
  <div className="push"/>
  <button title="Personalize columns" onClick={()=>customize(true)}><Columns3/>Columns</button>
  <button title="Freeze first column" aria-pressed={prefs.freeze} onClick={()=>preferences({...prefs,freeze:!prefs.freeze})}><Pin/></button>
  <button title="Export filtered entries" onClick={()=>exportRows(page,[visible.map(c=>c.title),...shown.map(r=>visible.map(c=>c.cash?Number(c.get(r))/100:c.get(r)))])}><Download/></button>
  <button title="Filters and views" aria-pressed={side} onClick={()=>toggle(!side)}>{side?<Filter/>:<PanelLeft/>}</button>
  <button title="Entry details" aria-pressed={detail} onClick={()=>inspect(!detail)}><Info/></button>
  <button title="Focus mode" onClick={()=>expand(!full)}>{full?<Minimize2/>:<Maximize2/>}</button>
 </div>
 {choose&&<Dialog title="Personalize columns" close={()=>customize(false)}>
  <p>Choose the fields shown in this list and its CSV export. Your selection is saved on this device.</p>
  <div className="fields">{cols.map(c=>{
   const shown=!prefs.hidden.includes(c.title);
   return <label className="inlineCheck" key={c.title}><input type="checkbox" checked={shown} disabled={shown&&visible.length===1} onChange={()=>preferences({...prefs,hidden:shown?[...prefs.hidden,c.title]:prefs.hidden.filter(x=>x!==c.title)})}/>{c.title}</label>
  })}</div>
  <footer><button onClick={()=>preferences({hidden:[],freeze:false})}>Restore defaults</button><button className="primary" onClick={()=>customize(false)}>Done</button></footer>
 </Dialog>}
 <div className="ledgerBody">
 {side&&<section className="views">
  <div><b>Views</b><button title="Save this view on this device" onClick={()=>{
   const name=window.prompt("Save this view on this device as")?.trim();
   if(name)save({...saved,[name]:f});
  }}><BookmarkPlus/></button><button title="Hide views" onClick={()=>toggle(false)}><X/></button></div>
  {Object.keys(views).map(v=><button key={v} className={f.view===v?"picked":""} onClick={()=>set({...f,view:v})}>{v}</button>)}
  {Object.entries(saved).map(([name,filters])=><div key={name}><button onClick={()=>set(filters)}>{name}</button>
   <button title="Remove saved view" onClick={()=>{const next={...saved};delete next[name];save(next)}}><Trash2/></button></div>)}
  <details open><summary>Filter list by…</summary>
  <label>Branch<select value={f.branch} onChange={e=>set({...f,branch:e.target.value})}><option value="">All branches</option>{data.branches.map(b=><option key={b.code} value={b.code}>{b.name}</option>)}</select></label>
  <label>{gl?"G/L Account No.":"Control account"}<select value={f.account} onChange={e=>set({...f,account:e.target.value})}><option value="">All accounts</option>{data.accounts.filter(a=>gl||a.purpose===(vendor?"Payable":"Receivable")).map(a=><option key={a.code} value={a.code}>{a.code} · {a.name}</option>)}</select></label>
  <label>{gl?"Source":vendor?"Vendor":"Student"}<select value={f.source} onChange={e=>set({...f,source:e.target.value})}><option value="">All</option>{sources.map(s=><option key={s.number} value={s.number}>{s.number} · {s.name}</option>)}</select></label>
  <label>Field<select value={field} onChange={e=>changeField(e.target.value)}>{fieldNames.map(c=><option key={c.title}>{c.title}</option>)}</select></label>
  <label>{field}<input type="search" placeholder={fieldNames.find(c=>c.title===field)?.cash?"e.g. 100..500 or >0":"e.g. INV*|REC*"} value={f.fields?.[field]??""} onChange={e=>set({...f,fields:{...f.fields,[field]:e.target.value}})}/></label>
  {constraints.map(([name,value])=><button className="filterTag" key={name} title="Remove filter" onClick={()=>set({...f,fields:{...f.fields,[name]:""}})}>{name} · {value}<X/></button>)}
  </details>
  <details open={!!f.from||!!f.through}><summary>Filter totals by…</summary>
  <label>From<input type="date" value={f.from} onChange={e=>set({...f,from:e.target.value})}/></label>
  <label>Through<input type="date" value={f.through} onChange={e=>set({...f,through:e.target.value})}/></label></details>
  <button onClick={()=>set(empty)}>Clear filters</button>
 </section>}
 <section className="ledgerMain">
  <div className={prefs.freeze?"ledgerScroll frozen":"ledgerScroll"} tabIndex={0} onKeyDown={e=>{
   if(!selected)return;
   if(e.key==="Enter"&&e.target===e.currentTarget)open(selected.d);
   if(e.key==="ArrowDown"||e.key==="ArrowUp"){
    e.preventDefault();const next=shown[shown.indexOf(selected)+(e.key==="ArrowDown"?1:-1)];
    if(next){select(next.id);e.currentTarget.querySelectorAll("tbody tr")[shown.indexOf(next)]?.scrollIntoView({block:"nearest"})}
   }
  }}>
  <table aria-label={page}>
  <thead><tr>{visible.map(c=><th key={c.title}>
   <button onClick={()=>order({index:cols.indexOf(c),dir:cols.indexOf(c)===sort.index?-sort.dir:1})}>{c.title}
   {cols.indexOf(c)===sort.index&&(sort.dir<0?<ArrowDown/>:<ArrowUp/>)}</button>
  </th>)}</tr></thead>
  <tbody>{shown.map(r=><tr key={r.id} aria-selected={r.id===selected?.id} onClick={()=>select(r.id)} onDoubleClick={()=>open(r.d)}>
   {visible.map(c=>{
    const v=c.get(r);
    const label=c.cash?money(Number(v)||0):c.date?dateText(String(v)):String(v);
    return <td key={c.title} title={label} className={c.cash?"num":""}>
      {c.click&&label?<button onClick={()=>c.click?.(r)}>{label}</button>:label}
    </td>;
   })}
  </tr>)}</tbody>
  </table>
  {!shown.length&&<p className="empty">{rows.length?"No entries match these filters.":"No entries have been posted yet."}</p>}
  </div>
  <div className="sums">{shown.length} entries · Debit ₹{money(debit)} · Credit ₹{money(debit-total)} · Net ₹{money(total)}{!gl&&" · Remaining ₹"+money(remaining)}</div>
 </section>
 {detail&&selected&&<section className="views facts">
  <div><b>Entry details</b><button onClick={()=>inspect(false)}><X/></button></div>
  {cols.filter(c=>c.get(selected)!=="").map(c=><p key={c.title}>{c.title}<br/><b>{c.cash?money(Number(c.get(selected))):c.get(selected)}</b></p>)}
 </section>}
 </div>
 </section>;
}
