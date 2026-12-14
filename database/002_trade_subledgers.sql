-- Extend company books without changing any existing G/L amount or document.
alter table school.series drop constraint series_kind_check,
 add constraint series_kind_check check (kind in ('Student','Vendor','Invoice','Receipt','Purchase','Payment','Journal','Reversal'));
alter table school.accounts drop constraint accounts_check, drop constraint accounts_purpose_check,
 add constraint accounts_purpose_check check (
   purpose='General' or (category='Asset' and purpose in ('Receivable','Cash','Bank'))
   or (category='Liability' and purpose='Payable'));
drop index school.one_control;

create table school.posting_groups (
 company uuid not null, code text not null check(code ~ '^[A-Z0-9_-]{1,20}$'),
 party text not null check(party in ('Student','Vendor')), account text not null,
 name text not null check(length(btrim(name)) between 1 and 100),
 primary key(company,code), unique(company,party,code,account),
 foreign key(company,account) references school.accounts
);
create table school.vendors (
 company uuid not null, number text not null, name text not null check(length(btrim(name)) between 1 and 120),
 posting_group text not null default 'TRADE-AP', terms integer not null default 30 check(terms between 0 and 365),
 primary key(company,number), foreign key(company,posting_group) references school.posting_groups
);
alter table school.students add column posting_group text not null default 'TRADE-AR';

-- Find unused prefixes on existing companies with customised series.
create function school.seed_trade(c uuid) returns void language plpgsql set search_path='' as $$
declare row_in record; candidate text;
begin
 update school.accounts set purpose='Payable' where company=c and code='210100' and category='Liability';
 insert into school.posting_groups values
  (c,'TRADE-AR','Student','110300','Trade receivables'),
  (c,'TRADE-AP','Vendor','210100','Trade payables');
 for row_in in select * from (values ('Vendor','VEN'),('Purchase','PI'),('Payment','PAY')) t(kind,base) loop
  candidate:=row_in.base;
  while exists(select from school.series where company=c and prefix=candidate) loop
   candidate:=candidate||'X';
  end loop;
  insert into school.series(company,kind,prefix) values(c,row_in.kind,candidate);
 end loop;
end $$;
revoke execute on function school.seed_trade(uuid) from public,anon,authenticated;
do $$ declare co uuid; begin
 for co in select id from school.companies loop perform school.seed_trade(co); end loop;
end $$;
alter table school.students add foreign key(company,posting_group) references school.posting_groups;

-- One immutable subledger movement per source document. Positive = debit.
create table school.party_entries (
 company uuid not null, document text not null, party text not null,
 student_no text, vendor_no text, posting_group text not null, account text not null,
 paise bigint not null check(paise<>0), due_date date, external_no text,
 primary key(company,document),
 foreign key(company,document) references school.documents,
 foreign key(company,student_no) references school.students,
 foreign key(company,vendor_no) references school.vendors,
 foreign key(company,party,posting_group,account) references school.posting_groups(company,party,code,account),
 check((party='Student' and student_no is not null and vendor_no is null) or
       (party='Vendor' and vendor_no is not null and student_no is null))
);
create index student_history on school.party_entries(company,student_no);
create index vendor_history on school.party_entries(company,vendor_no);
create unique index vendor_invoice_once on school.party_entries(company,vendor_no,upper(external_no)) where external_no is not null;
create index subledger_account on school.party_entries(company,account);
create index student_group on school.students(company,posting_group);
create index vendor_group on school.vendors(company,posting_group);
create index group_account on school.posting_groups(company,account);
alter table school.posting_groups enable row level security;
alter table school.party_entries enable row level security;
alter table school.vendors enable row level security;
revoke all on school.posting_groups,school.party_entries,school.vendors from public,anon,authenticated;

insert into school.party_entries(company,document,party,student_no,posting_group,account,paise,due_date)
select d.company,d.number,'Student',d.student,'TRADE-AR',e.account,e.paise,
       case when d.kind='Invoice' then d.posting_date end
from school.documents d join school.entries e on e.company=d.company and e.document=d.number
where d.student is not null and e.account='110300';

create or replace view school.open_invoices with (security_invoker=true) as
select i.company,i.number,i.student,i.branch,i.posting_date,
 i.amount-coalesce(sum(r.amount) filter(where undo.number is null),0) as remaining,
 i.kind,pe.vendor_no,pe.account,pe.posting_group
from school.documents i
join school.party_entries pe on pe.company=i.company and pe.document=i.number
left join school.documents r on r.company=i.company and r.applies_to=i.number
left join school.documents undo on undo.company=r.company and undo.reverses=r.number
where i.kind in ('Invoice','Purchase') and not exists
 (select 1 from school.documents v where v.company=i.company and v.reverses=i.number)
group by i.company,i.number,pe.company,pe.document;

create or replace function school.post(c uuid, body jsonb, preview boolean) returns jsonb
language plpgsql set search_path='' as $$
declare
 k text:=body->>'kind'; d date:=(body->>'date')::date;
 b text:=body->>'branch'; s text:=body->>'student'; note text:=btrim(body->>'memo');
 ref text:=body->>'reference'; target school.documents; prior school.documents;
 rid uuid:=(body->>'request')::uuid; doc text;
 control text; group_code text; v text; delta bigint; due date; ext text; days integer;
 active_party text; acct text; item jsonb; amt bigint; total bigint; net bigint;
 rows_json jsonb:='[]'; result jsonb;
begin
 if rid is null then raise exception 'Missing posting request ID'; end if;
 select * into prior from school.documents where company=c and request_id=rid;
 if found then
  if prior.request_body<>body then raise exception 'Request already used for another document'; end if;
  return jsonb_build_object('number',prior.number,'amount',prior.amount);
 end if;
 if not exists (select from school.periods where company=c and d between starts and ends and not closed)
 then raise exception 'Choose a date within an open accounting period'; end if;
 if coalesce(length(note),0) not between 1 and 180 then raise exception 'Enter a description (1–180 characters)'; end if;

 if k='Invoice' then
  active_party:='Student';
  select x.branch,x.posting_group,g.account into b,group_code,control from school.students x
   join school.posting_groups g on g.company=x.company and g.code=x.posting_group and g.party='Student'
   where x.company=c and x.number=s;
  if not found then raise exception 'Select a student'; end if;
  due:=coalesce((body->>'due')::date,d);
  total:=0;
  for item in select value from jsonb_array_elements(body->'lines') loop
   select income into acct from school.fees where company=c and code=item->>'fee';
   if not found then raise exception 'Select a valid fee head'; end if;
   amt:=school.amount(item->>'amount'); total:=total+amt;
   rows_json:=rows_json||jsonb_build_object('account',acct,'paise',-amt,'fee',item->>'fee');
  end loop;
  rows_json:=jsonb_build_array(jsonb_build_object('account',control,'paise',total))||rows_json;
  delta:=total;
 elsif k='Purchase' then
  active_party:='Vendor'; s:=null; v:=body->>'vendor'; ext:=btrim(body->>'external');
  if coalesce(length(ext),0) not between 1 and 50 then raise exception 'Enter the vendor invoice number'; end if;
  select x.posting_group,g.account,x.terms into group_code,control,days from school.vendors x
   join school.posting_groups g on g.company=x.company and g.code=x.posting_group and g.party='Vendor'
   where x.company=c and x.number=v;
  if not found then raise exception 'Select a vendor'; end if;
  if exists(select from school.party_entries where company=c and vendor_no=v and upper(external_no)=upper(ext))
  then raise exception 'This vendor invoice number was already posted'; end if;
  due:=coalesce((body->>'due')::date,d+days);
  total:=0;
  for item in select value from jsonb_array_elements(body->'lines') loop
   acct:=item->>'account'; amt:=school.amount(item->>'amount');
   if not exists(select from school.accounts where company=c and code=acct and category in ('Expense','Asset') and purpose='General')
    then raise exception 'Choose an expense or asset account'; end if;
   total:=total+amt;
   rows_json:=rows_json||jsonb_build_object('account',acct,'paise',amt);
  end loop;
  delta:=-total;
  rows_json:=rows_json||jsonb_build_object('account',control,'paise',delta);
 elsif k in ('Receipt','Payment') then
  amt:=school.amount(body->>'amount'); acct:=body->>'account';
  select i.student,i.branch,i.vendor_no,i.account,i.posting_group into s,b,v,control,group_code
   from school.open_invoices i where i.company=c and i.number=ref and i.remaining>=amt and i.posting_date<=d
   and i.kind=case when k='Receipt' then 'Invoice' else 'Purchase' end;
  if not found then raise exception 'Invoice unavailable, amount exceeds balance or date precedes invoice'; end if;
  if not exists(select from school.accounts where company=c and code=acct and purpose in ('Cash','Bank'))
  then raise exception 'Choose a cash or bank account'; end if;
  active_party:=case when k='Receipt' then 'Student' else 'Vendor' end;
  delta:=case when k='Receipt' then -amt else amt end;
  rows_json:=jsonb_build_array(jsonb_build_object('account',acct,'paise',-delta),
                               jsonb_build_object('account',control,'paise',delta));
 elsif k='Journal' then
  s:=null;
  for item in select value from jsonb_array_elements(body->'lines') loop
   acct:=item->>'account'; amt:=school.amount(item->>'amount');
   if not exists(select from school.accounts where company=c and code=acct and purpose not in ('Receivable','Payable'))
   then raise exception 'Select a direct posting account'; end if;
   if item->>'side'='Credit' then amt:=-amt;
   elsif item->>'side' is distinct from 'Debit' then raise exception 'Invalid posting side'; end if;
   rows_json:=rows_json||jsonb_build_object('account',acct,'paise',amt);
  end loop;
 elsif k='Reversal' then
  select * into target from school.documents where company=c and number=ref and kind<>'Reversal' and posting_date<=d;
  if not found or exists(select from school.documents where company=c and reverses=ref)
  then raise exception 'Document unavailable, already reversed or reversal date too early'; end if;
  if exists(select from school.documents r where r.company=c and r.applies_to=ref and
     (r.posting_date>d or not exists(select from school.documents u where u.company=c and u.reverses=r.number and u.posting_date<=d)))
  then raise exception 'Reverse applied receipts or payments first and check the reversal date'; end if;
  b:=target.branch; s:=target.student;
  select pe.party,pe.vendor_no,pe.posting_group,pe.account,-pe.paise into active_party,v,group_code,control,delta
   from school.party_entries pe where pe.company=c and pe.document=ref;
  if active_party is null and exists(select from school.entries e join school.accounts a
    on a.company=e.company and a.code=e.account where e.company=c and e.document=ref and a.purpose in ('Receivable','Payable'))
  then raise exception 'Historical control journal has no subledger. Review in reconciliation.'; end if;
  select jsonb_agg(jsonb_build_object('account',account,'paise',-paise,'fee',fee) order by line_no)
   into rows_json from school.entries where company=c and document=ref;
 else raise exception 'Unknown document type'; end if;
 if not exists(select from school.branches where company=c and code=b) then raise exception 'Select a branch'; end if;
 select sum(paise),sum(greatest(paise,0)) into net,total from jsonb_to_recordset(rows_json) as x(paise bigint);
 if jsonb_array_length(rows_json) not between 2 and 100 or net<>0 or total<=0
 then raise exception 'Provide 2–100 balanced G/L lines with equal debits and credits'; end if;
 if due<d then raise exception 'Due date cannot precede posting date'; end if;
 if active_party is not null and (select count(*) from jsonb_to_recordset(rows_json) x(account text,paise bigint)
     where x.account=control and x.paise=delta)<>1 then raise exception 'Control account mismatch'; end if;
 if body ? 'expectedControl' and body->>'expectedControl' is distinct from control
 then raise exception 'Posting group changed. Review the document again.'; end if;
 result:=jsonb_build_object('control',control,'vendor',v,'posting_group',group_code,'due_date',due,'lines',rows_json,'amount',total,'branch',b,'student',s);
 if preview then return result; end if;
 doc:=school.allocate(c,k);
 insert into school.documents(company,number,kind,posting_date,branch,student,memo,amount,applies_to,reverses,posted_by,request_id,request_body)
 values(c,doc,k,d,b,s,note,total,case when k in ('Receipt','Payment') then ref end,case when k='Reversal' then ref end,auth.uid(),rid,body);
 insert into school.entries(company,document,line_no,account,paise,fee)
 select c,doc,ord,value->>'account',(value->>'paise')::bigint,value->>'fee'
 from jsonb_array_elements(rows_json) with ordinality as x(value,ord);
 if active_party is not null then
  insert into school.party_entries(company,document,party,student_no,vendor_no,posting_group,account,paise,due_date,external_no)
    values(c,doc,active_party,s,v,group_code,control,delta,due,ext);
 end if;
 return result||jsonb_build_object('number',doc);
end $$;

create or replace function school.workspace(c uuid, access_role text) returns jsonb
language sql stable set search_path='' as $$
 select jsonb_build_object(
 'role',access_role,
 'groups',coalesce((select jsonb_agg(x order by party,code) from school.posting_groups x where company=c),'[]'),
 'vendors',coalesce((select jsonb_agg(x order by number) from school.vendors x where company=c),'[]'),
 'branches',coalesce((select jsonb_agg(x order by code) from school.branches x where company=c),'[]'),
 'periods',coalesce((select jsonb_agg(x order by starts desc) from school.periods x where company=c),'[]'),
 'series',coalesce((select jsonb_agg(x order by kind) from school.series x where company=c),'[]'),
 'accounts',coalesce((select jsonb_agg(x order by code) from school.accounts x where company=c),'[]'),
 'fees',coalesce((select jsonb_agg(x order by code) from school.fees x where company=c),'[]'),
 'students',coalesce((select jsonb_agg(x order by number) from school.students x where company=c),'[]'),
 'documents',coalesce((select jsonb_agg((to_jsonb(x)-'request_body'-'request_id')||
   jsonb_build_object('vendor',pe.vendor_no,'control',pe.account,'movement',pe.paise,'posting_group',pe.posting_group,
    'external_no',pe.external_no,'due_date',pe.due_date,'remaining',i.remaining,'reversed_by',u.number,'lines',
    (select jsonb_agg(jsonb_build_object('account',account,'paise',paise,'fee',fee) order by line_no)
      from school.entries where company=c and document=x.number)) order by x.posted_at desc)
   from school.documents x left join school.party_entries pe on pe.company=c and pe.document=x.number
   left join school.open_invoices i on i.company=c and i.number=x.number
   left join school.documents u on u.company=c and u.reverses=x.number where x.company=c),'[]'),
 'members',case when access_role='Owner' then (select jsonb_agg(jsonb_build_object('email',u.email,'role',m.role) order by u.email)
  from school.members m join auth.users u on m.person=u.id where m.company=c) else '[]'::jsonb end)
$$;

-- All writes for one company serialize on that company's row, including period changes.
create or replace function school.dispatch(op text,c uuid,p jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
 who uuid:=auth.uid(); access_role text; member_id uuid;
 label text:=btrim(p->>'name'); code_in text:=upper(btrim(p->>'code'));
 first_day date; last_day date; result jsonb:='{}'; student_no text;
begin
 if who is null or not exists(select from auth.users where id=who and not is_anonymous and email_confirmed_at is not null)
 then raise exception 'Sign in with a verified email'; end if;
 if op='companies' then
  return coalesce((select jsonb_agg(jsonb_build_object('id',x.id,'name',x.name) order by x.name)
   from school.companies x join school.members m on m.company=x.id where m.person=who),'[]');
 end if;
 if op='create' then
  insert into school.companies(name) values(label) returning id into c;
  insert into school.members values(c,who,'Owner');
  insert into school.branches values(c,'MAIN','Main campus');
  first_day:=(p->>'starts')::date;
  insert into school.periods(company,starts,ends) values(c,first_day,(first_day+interval '1 year - 1 day')::date);
  insert into school.series(company,kind,prefix) values
   (c,'Student','STU'),(c,'Invoice','INV'),(c,'Receipt','REC'),(c,'Journal','GJ'),(c,'Reversal','REV');
  insert into school.accounts values
   (c,'110100','Cash in hand','Asset','Cash'),(c,'110200','Bank account','Asset','Bank'),
   (c,'110300','Student receivables','Asset','Receivable'),(c,'110400','Staff advances','Asset','General'),
   (c,'210100','Vendor payables','Liability','General'),(c,'210200','Advance fees','Liability','General'),
   (c,'210300','Refundable deposits','Liability','General'),(c,'310100','General fund','Fund','General'),
   (c,'410100','Tuition fees','Income','General'),(c,'410200','Admission fees','Income','General'),
   (c,'410300','Transport fees','Income','General'),(c,'410400','Examination fees','Income','General'),
   (c,'510100','Teaching salaries','Expense','General'),(c,'510200','Administration','Expense','General'),
   (c,'510300','Electricity','Expense','General');
  insert into school.fees values(c,'TUITION','Tuition','410100'),(c,'ADM','Admission','410200'),
   (c,'TRANS','Transport','410300'),(c,'EXAM','Examination','410400');
  perform school.seed_trade(c);
  result:=jsonb_build_object('id',c);
 else
  select role into access_role from school.members where company=c and person=who;
  if not found then raise exception 'No company access'; end if;
  if op='workspace' then return school.workspace(c,access_role); end if;
  perform 1 from school.companies where id=c for update;
  select role into access_role from school.members where company=c and person=who;
  if access_role is null or access_role='Viewer' then raise exception 'Read-only access'; end if;
  if op in ('preview','post') then return school.post(c,p,op='preview');
  elsif op='student' then
   student_no:=school.allocate(c,'Student');
   if not exists(select from school.posting_groups where company=c and party='Student' and code=coalesce(p->>'group','TRADE-AR'))
    then raise exception 'Choose a student posting group'; end if;
   insert into school.students values(c,student_no,p->>'branch',label,btrim(p->>'grade'),btrim(p->>'session'),coalesce(p->>'group','TRADE-AR'));
   result:=jsonb_build_object('number',student_no);
  elsif op='vendor' then
   if not exists(select from school.posting_groups where company=c and party='Vendor' and code=coalesce(p->>'group','TRADE-AP'))
    then raise exception 'Choose a vendor posting group'; end if;
   student_no:=school.allocate(c,'Vendor');
   insert into school.vendors values(c,student_no,label,coalesce(p->>'group','TRADE-AP'),coalesce((p->>'terms')::integer,30));
   result:=jsonb_build_object('number',student_no);
  elsif access_role<>'Owner' then raise exception 'Only the owner can change setup';
  elsif op='group' then
   if p->>'party' not in ('Student','Vendor') or p->>'party' is null then raise exception 'Choose a party type'; end if;
   update school.accounts a set purpose=case when p->>'party'='Student' then 'Receivable' else 'Payable' end
    where a.company=c and a.code=p->>'account'
    and a.category=case when p->>'party'='Student' then 'Asset' else 'Liability' end
    and (a.purpose in ('Receivable','Payable') or (a.purpose='General' and not exists
      (select from school.entries e where e.company=c and e.account=a.code)));
   if not found then raise exception 'Use a matching control account or an unused general account'; end if;
   insert into school.posting_groups values(c,code_in,p->>'party',p->>'account',label);
  elsif op='assign' then
   if not exists(select from school.posting_groups where company=c and party=p->>'party' and code=p->>'group')
   then raise exception 'Invalid posting group'; end if;
   if p->>'party'='Vendor' then update school.vendors set posting_group=p->>'group' where company=c and number=p->>'number';
   else update school.students set posting_group=p->>'group' where company=c and number=p->>'number'; end if;
   if not found then raise exception 'Unknown account'; end if;
  elsif op='branch' then insert into school.branches values(c,code_in,label);
  elsif op='account' then
   if p->>'purpose' in ('Receivable','Payable') then raise exception 'Use posting groups to designate a control account'; end if;
   insert into school.accounts values(c,code_in,label,p->>'category',p->>'purpose');
  elsif op='fee' then
   if not exists(select from school.accounts where company=c and code=p->>'income' and category='Income')
    then raise exception 'Map the fee to an income account'; end if;
   insert into school.fees values(c,code_in,label,p->>'income');
  elsif op='series' then
   update school.series set prefix=code_in where company=c and kind=p->>'kind' and next_no=1;
   if not found then raise exception 'Only unused number series can be changed'; end if;
  elsif op='period' then
   first_day:=(p->>'starts')::date; last_day:=(p->>'ends')::date;
   if exists(select from school.periods where company=c and starts<=last_day and ends>=first_day)
   then raise exception 'Accounting periods cannot overlap'; end if;
   insert into school.periods(company,starts,ends) values(c,first_day,last_day);
  elsif op='lock' then
   update school.periods set closed=(p->>'closed')::boolean where company=c and starts=(p->>'starts')::date;
   if not found then raise exception 'Unknown accounting period'; end if;
  elsif op='member' then
   select id into member_id from auth.users where lower(email)=lower(btrim(p->>'email')) and email_confirmed_at is not null;
   if member_id is null or member_id=who then raise exception 'Choose another registered, verified user'; end if;
   if p->>'role'='Remove' then
    delete from school.members where company=c and person=member_id;
   elsif p->>'role' in ('Accountant','Viewer') then
    insert into school.members values(c,member_id,p->>'role')
     on conflict(company,person) do update set role=excluded.role;
   else raise exception 'Invalid role'; end if;
  else raise exception 'Unknown operation'; end if;
 end if;
 insert into school.changes(company,actor,action,details) values(c,who,op,p);
 return result;
end $$;

notify pgrst,'reload schema';
