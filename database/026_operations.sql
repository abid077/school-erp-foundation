-- Native non-stock operations. No changes to existing finance tables or dispatcher.
set local lock_timeout='3s';
create table school.work_items (
 company uuid references school.companies not null, id uuid not null, kind text not null,
 seq bigint generated always as identity, title text not null check(length(title) between 1 and 150),
 stage text not null, dated date not null, due date check(due>=dated),
 party text, amount bigint not null check(amount between 0 and 999999999999),
 details jsonb not null, parent uuid, invoice text, revision int not null default 1,
 updated timestamptz not null default now(), primary key(company,id),
 foreign key(company,parent) references school.work_items(company,id),
 foreign key(company,invoice) references school.documents(company,number),
 unique(company,invoice)
);
create index work_register on school.work_items(company,kind,updated desc);
create index work_links on school.work_items(company,parent);
create table school.work_changes(
 company uuid not null, item uuid not null, revision int not null, actor uuid not null,
 changed_at timestamptz not null default now(), snapshot jsonb not null,
 primary key(company,item,revision), foreign key(company,item) references school.work_items(company,id)
);
alter table school.work_items enable row level security;
alter table school.work_changes enable row level security;
revoke all on school.work_items,school.work_changes from public,anon,authenticated;
create function public.school_operations(op text,c uuid,p jsonb default '{}') returns jsonb
language plpgsql security definer set search_path='' as $fn$
declare
 flows constant jsonb:=$config${
 "Leads": {
  "noun": "Lead",
  "prefix": "LD",
  "stages": [
   "New",
   "Contacted",
   "Qualified"
  ],
  "next": [
   "Opportunities"
  ],
  "fields": [
   "contact"
  ]
 },
 "Opportunities": {
  "noun": "Opportunity",
  "prefix": "OP",
  "stages": [
   "Open",
   "Proposal",
   "Won"
  ],
  "next": [
   "Quotations"
  ],
  "fields": [
   "contact",
   "amount"
  ]
 },
 "Quotations": {
  "noun": "Quotation",
  "prefix": "QT",
  "stages": [
   "Draft",
   "Sent",
   "Accepted"
  ],
  "next": [
   "Sales Orders"
  ],
  "fields": [
   "customer",
   "lines"
  ]
 },
 "Sales Orders": {
  "noun": "Sales order",
  "prefix": "SO",
  "stages": [
   "Draft",
   "Confirmed",
   "Fulfilled"
  ],
  "next": [],
  "fields": [
   "customer",
   "lines",
   "order"
  ]
 },
 "Purchase Requests": {
  "noun": "Purchase request",
  "prefix": "PR",
  "stages": [
   "Draft",
   "Submitted",
   "Approved"
  ],
  "next": [
   "Requests for Quotation",
   "Purchase Orders"
  ],
  "fields": [
   "lines",
   "approve"
  ]
 },
 "Requests for Quotation": {
  "noun": "Request for quotation",
  "prefix": "RFQ",
  "stages": [
   "Draft",
   "Sent",
   "Received"
  ],
  "next": [
   "Supplier Quotations"
  ],
  "fields": [
   "vendor",
   "lines"
  ]
 },
 "Supplier Quotations": {
  "noun": "Supplier quotation",
  "prefix": "SQ",
  "stages": [
   "Draft",
   "Received",
   "Accepted"
  ],
  "next": [
   "Purchase Orders"
  ],
  "fields": [
   "vendor",
   "lines"
  ]
 },
 "Purchase Orders": {
  "noun": "Purchase order",
  "prefix": "PO",
  "stages": [
   "Draft",
   "Submitted",
   "Approved"
  ],
  "next": [],
  "fields": [
   "vendor",
   "lines",
   "order",
   "approve"
  ]
 },
 "Projects": {
  "noun": "Project",
  "prefix": "PJ",
  "stages": [
   "Planned",
   "Active",
   "Completed"
  ],
  "next": [
   "Tasks",
   "Timesheets"
  ],
  "fields": [
   "amount"
  ]
 },
 "Tasks": {
  "noun": "Task",
  "prefix": "TSK",
  "stages": [
   "Open",
   "In progress",
   "Done"
  ],
  "next": [
   "Timesheets"
  ],
  "fields": [
   "priority"
  ]
 },
 "Timesheets": {
  "noun": "Timesheet",
  "prefix": "TIME",
  "stages": [
   "Draft",
   "Submitted",
   "Approved"
  ],
  "next": [],
  "fields": [
   "minutes",
   "approve"
  ]
 },
 "Support Tickets": {
  "noun": "Support ticket",
  "prefix": "ISS",
  "stages": [
   "Open",
   "In progress",
   "Resolved"
  ],
  "next": [
   "Tasks"
  ],
  "fields": [
   "priority",
   "contact"
  ]
 },
 "Service Agreements": {
  "noun": "Service agreement",
  "prefix": "AGR",
  "stages": [
   "Draft",
   "Active",
   "Expired"
  ],
  "next": [
   "Support Tickets"
  ],
  "fields": [
   "customer",
   "amount"
  ]
 },
 "Fixed Assets": {
  "noun": "Fixed asset",
  "prefix": "FA",
  "stages": [
   "Draft",
   "In use",
   "Retired"
  ],
  "next": [
   "Maintenance"
  ],
  "fields": [
   "asset",
   "amount"
  ]
 },
 "Maintenance": {
  "noun": "Maintenance job",
  "prefix": "MT",
  "stages": [
   "Scheduled",
   "In progress",
   "Completed"
  ],
  "next": [],
  "fields": [
   "priority",
   "amount"
  ]
 },
 "Expense Claims": {
  "noun": "Expense claim",
  "prefix": "EC",
  "stages": [
   "Draft",
   "Submitted",
   "Approved"
  ],
  "next": [],
  "fields": [
   "amount",
   "approve"
  ]
 },
 "Budgets": {
  "noun": "Budget",
  "prefix": "BD",
  "stages": [
   "Draft",
   "Submitted",
   "Approved"
  ],
  "next": [],
  "fields": [
   "amount",
   "account",
   "approve"
  ]
 }
}$config$;
 who uuid:=auth.uid(); access_role text; k text:=p->>'kind'; cfg jsonb:=flows->k;
 rid uuid:=(p->>'id')::uuid; rec school.work_items; src school.work_items; result jsonb;
 fields jsonb; info jsonb; item jsonb; total numeric:=0; st text; step int; verb text;
 body jsonb; linked text; party_no text; next_stage text;
begin
 select m.role into access_role from school.members m join auth.users u on u.id=m.person
 where m.company=c and m.person=who and not u.is_anonymous and u.email_confirmed_at is not null;
 if access_role is null then raise exception 'No company access'; end if;
 if op='list' then
  if cfg is null then raise exception 'Unknown register'; end if;
  return (select coalesce(jsonb_agg(to_jsonb(w) || jsonb_build_object(
   'reversal',(select number from school.documents d where d.company=c and d.reverses=w.invoice limit 1),
   'source',(select jsonb_build_object('kind',s.kind,'seq',s.seq,'title',s.title) from school.work_items s where s.company=c and s.id=w.parent),
   'children',(select coalesce(jsonb_agg(jsonb_build_object('id',s.id,'kind',s.kind,'seq',s.seq,'stage',s.stage,'title',s.title) order by s.seq),'[]') from school.work_items s where s.company=c and s.parent=w.id),
   'actual',case when k='Budgets' then (select coalesce(sum(e.paise),0) from school.entries e join school.documents d on d.company=c and d.number=e.document where e.company=c and e.account=w.details->>'account' and d.posting_date between w.dated and w.due) end
  ) order by w.updated desc,w.seq desc),'[]') from school.work_items w where w.company=c and w.kind=k);
 elsif op='history' then
  return (select coalesce(jsonb_agg(jsonb_build_object('revision',revision,'when',changed_at,'actor',u.email,'snapshot',snapshot) order by revision desc),'[]')
   from school.work_changes h left join auth.users u on h.actor=u.id where h.company=c and h.item=rid);
 end if;
 if access_role not in ('Owner','Accountant') then raise exception 'Read only access'; end if;
 if rid is null or op is null or op not in ('save','change','bill') then raise exception 'Invalid request'; end if;
 perform 1 from school.companies where id=c for update;
 if not exists(select 1 from school.members where company=c and person=who and role=access_role) then raise exception 'Access changed'; end if;
 select * into rec from school.work_items where company=c and id=rid for update;
 if rec.id is not null then
  k:=rec.kind; cfg:=flows->k;
  if op='bill' and rec.invoice is not null and exists(select from school.documents d where d.company=c and d.number=rec.invoice and d.request_id=(p#>>'{body,request}')::uuid)
   then return jsonb_build_object('number',rec.invoice); end if;
  if rec.revision is distinct from (p->>'revision')::int then raise exception 'Record changed. Refresh before continuing.'; end if;
 elsif op<>'save' or coalesce((p->>'revision')::int,0)<>0 then raise exception 'Record not found'; end if;
 if cfg is null then raise exception 'Unknown register'; end if;
 fields:=cfg->'fields';
 if op='save' then
  if rec.id is not null and rec.stage<>cfg#>>'{stages,0}' then raise exception 'Only first-stage records are editable'; end if;
  info:=p->'details';
  if jsonb_typeof(info) is distinct from 'object' or octet_length(info::text)>32000 then raise exception 'Invalid details'; end if;
  if exists(select from jsonb_each(info) a
     where (a.key not in ('notes','assignee') and not (fields?a.key) and not (a.key='months' and fields?'asset'))
       or a.key not in ('notes','assignee','priority','contact','account','minutes','months','lines')
       or (a.key in ('notes','assignee','priority','contact','account') and jsonb_typeof(a.value)<>'string')
       or (a.key in ('minutes','months') and jsonb_typeof(a.value)<>'number'))
     then raise exception 'Invalid record fields'; end if;
  if k in ('Expense Claims','Timesheets') and coalesce(btrim(info->>'assignee'),'')='' then raise exception 'Choose a person'; end if;
  party_no:=case when fields?'customer' or fields?'vendor' then nullif(p->>'party','') end;
  if fields?'customer' and not exists(select from school.customers where company=c and number=party_no and not blocked) then raise exception 'Choose an active customer'; end if;
  if fields?'vendor' and not exists(select from school.vendors where company=c and number=party_no and not blocked) then raise exception 'Choose an active vendor'; end if;
  if fields?'contact' and coalesce(btrim(info->>'contact'),'')='' then raise exception 'Provide a contact'; end if;
  if fields?'priority' and not coalesce(info->>'priority' in ('Low','Normal','High','Urgent'),false) then raise exception 'Choose priority'; end if;
  if fields?'minutes' and coalesce((info->>'minutes')::int,0) not between 1 and 1440 then raise exception 'Enter 1 to 1440 minutes'; end if;
  if fields?'asset' and coalesce((info->>'months')::int,0) not between 1 and 600 then raise exception 'Enter useful life in months'; end if;
  if fields?'account' and (nullif(p->>'due','') is null or not exists(select from school.accounts where company=c and code=info->>'account' and category='Expense' and not blocked)) then raise exception 'Select an expense account and end date'; end if;
  if fields?'lines' then
   if jsonb_typeof(info->'lines') is distinct from 'array' or jsonb_array_length(info->'lines') not between 1 and 50 then raise exception 'Provide 1 to 50 service lines'; end if;
   for item in select value from jsonb_array_elements(info->'lines') loop
    if jsonb_typeof(item->'description') is distinct from 'string'
       or jsonb_typeof(item->'qty') is distinct from 'number'
       or jsonb_typeof(item->'rate') is distinct from 'number'
       or coalesce(btrim(item->>'description'),'')='' or coalesce((item->>'qty')::int,0) not between 1 and 1000000 or coalesce((item->>'rate')::bigint,0) not between 1 and 999999999999 then raise exception 'Invalid service line'; end if;
    total:=total+(item->>'qty')::numeric*(item->>'rate')::numeric;
   end loop;
  elsif fields?'amount' then
   total:=coalesce((p->>'amount')::bigint,0);
   if total=0 and k in ('Budgets','Fixed Assets','Expense Claims') then raise exception 'Enter a positive amount'; end if;
  end if;
  if p->>'title' is null or btrim(p->>'title')='' or nullif(p->>'dated','') is null then raise exception 'Enter a subject and date'; end if;
  if nullif(p->>'due','')::date<(p->>'dated')::date then raise exception 'Due date cannot precede start date'; end if;
  if total>999999999999 then raise exception 'Total exceeds the document limit'; end if;
  if rec.id is null then
   if p->>'parent' is not null then
    select * into src from school.work_items where company=c and id=(p->>'parent')::uuid;
    if src.id is null or src.stage='Cancelled' or not ((flows->src.kind->'next')?k) then raise exception 'Invalid source'; end if;
    if src.kind not in ('Projects','Tasks','Support Tickets','Fixed Assets','Service Agreements') then
     if src.stage<>flows->src.kind->'stages'->>-1 then raise exception 'Complete the source first'; end if;
     if exists(select from school.work_items where company=c and parent=src.id and kind=k and stage<>'Cancelled') then raise exception 'Already converted'; end if;
    end if;
   end if;
   insert into school.work_items(company,id,kind,title,stage,dated,due,party,amount,details,parent)
    values(c,rid,k,btrim(p->>'title'),cfg#>>'{stages,0}',(p->>'dated')::date,nullif(p->>'due','')::date,party_no,total,info,src.id) returning * into rec;
  else
   update school.work_items set title=btrim(p->>'title'),dated=(p->>'dated')::date,due=nullif(p->>'due','')::date,party=party_no,amount=total,details=info,revision=revision+1,updated=now()
   where company=c and id=rid returning * into rec;
  end if;
 elsif op='change' then
  select ordinality::int into step from jsonb_array_elements_text(cfg->'stages') with ordinality where value=rec.stage;
  next_stage:=cfg->'stages'->>step;
  verb:=p->>'action';
  if rec.invoice is not null or step is null then raise exception 'Closed record'; end if;
  if verb='cancel' then
   if exists(select from school.work_items where company=c and parent=rid and stage<>'Cancelled') then raise exception 'Cancel linked records first'; end if;
   if step>1 and access_role<>'Owner' then raise exception 'Owner required'; end if;
   st:='Cancelled';
  elsif verb='return' and step=2 then
   if exists(select from school.work_items where company=c and parent=rid and stage<>'Cancelled') then raise exception 'Cannot reopen a linked record'; end if;
   st:=cfg#>>'{stages,0}';
  elsif verb='advance' and next_stage is not null then
   if next_stage='Approved' and access_role<>'Owner' then raise exception 'Owner approval required'; end if;
   if next_stage='Approved' and k='Budgets' and exists(select from school.work_items b where b.company=c and b.kind=k and b.stage='Approved' and b.details->>'account'=rec.details->>'account' and b.dated<=rec.due and b.due>=rec.dated) then raise exception 'Overlapping approved budget'; end if;
   st:=next_stage;
  else raise exception 'Invalid transition'; end if;
  update school.work_items set stage=st,revision=revision+1,updated=now() where company=c and id=rid returning * into rec;
 else
  body:=p->'body';
  if not (fields?'order') or rec.stage is distinct from cfg->'stages'->>-1 or rec.invoice is not null
    or body->>'kind' is distinct from (case when k='Sales Orders' then 'Invoice' else 'Purchase' end)
    or body->>(case when k='Sales Orders' then 'customer' else 'vendor' end) is distinct from rec.party
    or (select sum((value->>'amount')::bigint) from jsonb_array_elements(body->'lines')) is distinct from rec.amount
    or (body->>'date')::date<rec.dated then raise exception 'Order, party, date or total does not match'; end if;
  if exists(select from school.documents where company=c and request_id=(body->>'request')::uuid) then raise exception 'Invoice request already used'; end if;
  result:=public.school_erp('post',c,body);
  linked:=result->>'number';
  if linked is null then raise exception 'No invoice returned'; end if;
  update school.work_items set stage='Invoiced',invoice=linked,revision=revision+1,updated=now() where company=c and id=rid returning * into rec;
 end if;
 insert into school.work_changes values(c,rid,rec.revision,who,now(),to_jsonb(rec));
 return coalesce(result,to_jsonb(rec));
end $fn$;
revoke all on function public.school_operations(text,uuid,jsonb) from public,anon;
grant execute on function public.school_operations(text,uuid,jsonb) to authenticated;
notify pgrst, 'reload schema';
