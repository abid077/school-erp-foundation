-- School finance core. Values are whole paise. Public API is a single invoker RPC.
create schema school;
revoke all on schema school from public, anon, authenticated;
grant usage on schema school to authenticated;

create table school.companies (
 id uuid primary key default gen_random_uuid(),
 name text not null check (length(btrim(name)) between 1 and 120),
 created_at timestamptz not null default now()
);
create table school.members (
 company uuid references school.companies not null,
 person uuid references auth.users not null,
 role text not null check (role in ('Owner','Accountant','Viewer')),
 primary key(company,person)
);
create index memberships_by_person on school.members(person);
create table school.periods (
 company uuid references school.companies not null,
 starts date not null, ends date not null, closed boolean not null default false,
 primary key(company,starts), check (ends>=starts)
);
create table school.branches (
 company uuid references school.companies not null,
 code text not null check(length(btrim(code)) between 1 and 20),
 name text not null check(length(btrim(name)) between 1 and 100),
 primary key(company,code)
);
create table school.series (
 company uuid references school.companies not null,
 kind text not null check(kind in ('Student','Invoice','Receipt','Journal','Reversal')),
 prefix text not null check(prefix ~ '^[A-Z]{2,8}$'),
 next_no integer not null default 1 check(next_no>0),
 primary key(company,kind), unique(company,prefix)
);
create table school.accounts (
 company uuid references school.companies not null,
 code text not null check(code ~ '^[0-9]{3,12}$'),
 name text not null check(length(btrim(name)) between 1 and 100),
 category text not null check(category in ('Asset','Liability','Fund','Income','Expense')),
 purpose text not null default 'General' check(purpose in ('General','Bank','Cash','Receivable')),
 primary key(company,code), check(purpose='General' or category='Asset')
);
create unique index one_control on school.accounts(company) where purpose='Receivable';
create table school.fees (
 company uuid not null, code text not null check(length(btrim(code)) between 1 and 20),
 name text not null check(length(btrim(name)) between 1 and 100),
 income text not null, primary key(company,code),
 foreign key(company,income) references school.accounts
);
create table school.students (
 company uuid not null, number text not null, branch text not null,
 name text not null check(length(btrim(name)) between 1 and 120),
 grade text not null check(length(btrim(grade)) between 1 and 40),
 session text not null check(length(btrim(session)) between 1 and 30),
 primary key(company,number), foreign key(company,branch) references school.branches
);
create table school.documents (
 company uuid not null, number text not null, kind text not null,
 posting_date date not null, branch text not null, student text,
 memo text not null check(length(btrim(memo)) between 1 and 180),
 amount bigint not null check(amount>0), applies_to text, reverses text,
 posted_by uuid not null, posted_at timestamptz not null default clock_timestamp(),
 request_id uuid not null, request_body jsonb not null,
 primary key(company,number), unique(company,request_id), unique(company,reverses),
 foreign key(company,kind) references school.series,
 foreign key(company,branch) references school.branches,
 foreign key(company,student) references school.students,
 foreign key(company,applies_to) references school.documents,
 foreign key(company,reverses) references school.documents
);
create index by_student on school.documents(company,student,posting_date);
create index applied_receipts on school.documents(company,applies_to);
create index by_date on school.documents(company,posting_date);
create table school.entries (
 company uuid not null, document text not null, line_no integer not null,
 account text not null, paise bigint not null check(paise<>0), fee text,
 primary key(company,document,line_no),
 foreign key(company,document) references school.documents,
 foreign key(company,account) references school.accounts,
 foreign key(company,fee) references school.fees
);
create index gl_by_account on school.entries(company,account);
create table school.changes (
 company uuid references school.companies not null, actor uuid not null,
 action text not null, details jsonb not null, changed_at timestamptz not null default clock_timestamp()
);
create index change_history on school.changes(company,changed_at);
do $secure$
declare t text;
begin
 foreach t in array array['companies','members','periods','branches','series','accounts','fees','students','documents','entries','changes'] loop
  execute format('alter table school.%I enable row level security',t);
 end loop;
end $secure$;
revoke all on all tables in schema school from public,anon,authenticated;

create function school.allocate(c uuid,k text) returns text
language sql set search_path='' as $$
 update school.series set next_no=next_no+1 where company=c and kind=k
 returning prefix||'-'||lpad((next_no-1)::text,greatest(6,length((next_no-1)::text)), '0')
$$;

-- Remaining balance uses applied, unreversed receipts only.
create view school.open_invoices with (security_invoker=true) as
select i.company,i.number,i.student,i.branch,i.posting_date,
 i.amount-coalesce(sum(r.amount) filter(where undo.number is null),0) as remaining
from school.documents i
left join school.documents r on r.company=i.company and r.applies_to=i.number
left join school.documents undo on undo.company=r.company and undo.reverses=r.number
where i.kind='Invoice' and not exists
 (select 1 from school.documents v where v.company=i.company and v.reverses=i.number)
group by i.company,i.number;

create function school.amount(v text) returns bigint language plpgsql immutable set search_path='' as $$
begin
 if v is null or v !~ '^[1-9][0-9]{0,11}$' then
  raise exception 'Enter a positive amount up to 12 digits in paise';
 end if;
 return v::bigint;
end $$;

create function school.post(c uuid, body jsonb, preview boolean) returns jsonb
language plpgsql set search_path='' as $$
declare
 k text:=body->>'kind'; d date:=(body->>'date')::date;
 b text:=body->>'branch'; s text:=body->>'student'; note text:=btrim(body->>'memo');
 ref text:=body->>'reference'; target school.documents; prior school.documents;
 rid uuid:=(body->>'request')::uuid; doc text;
 control text; acct text; item jsonb; amt bigint; total bigint; net bigint;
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
 select code into strict control from school.accounts where company=c and purpose='Receivable';
 if k='Invoice' then
  select branch into b from school.students where company=c and number=s;
  if not found then raise exception 'Select a student'; end if;
  total:=0;
  for item in select value from jsonb_array_elements(body->'lines') loop
   select income into acct from school.fees where company=c and code=item->>'fee';
   if not found then raise exception 'Select a valid fee head'; end if;
   amt:=school.amount(item->>'amount'); total:=total+amt;
   rows_json:=rows_json||jsonb_build_object('account',acct,'paise',-amt,'fee',item->>'fee');
  end loop;
  rows_json:=jsonb_build_array(jsonb_build_object('account',control,'paise',total))||rows_json;
 elsif k='Receipt' then
  amt:=school.amount(body->>'amount'); acct:=body->>'account';
  select student,branch into s,b from school.open_invoices
   where company=c and number=ref and remaining>=amt and posting_date<=d;
  if not found then raise exception 'Invoice unavailable, receipt exceeds balance or date precedes invoice'; end if;
  if not exists(select from school.accounts where company=c and code=acct and purpose in ('Cash','Bank'))
  then raise exception 'Choose a cash or bank account'; end if;
  rows_json:=jsonb_build_array(jsonb_build_object('account',acct,'paise',amt),
                               jsonb_build_object('account',control,'paise',-amt));
 elsif k='Journal' then
  s:=null;
  for item in select value from jsonb_array_elements(body->'lines') loop
   acct:=item->>'account'; amt:=school.amount(item->>'amount');
   if not exists(select from school.accounts where company=c and code=acct and purpose<>'Receivable')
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
  then raise exception 'Reverse applied receipts first and check the reversal date'; end if;
  b:=target.branch; s:=target.student;
  select jsonb_agg(jsonb_build_object('account',account,'paise',-paise,'fee',fee) order by line_no)
   into rows_json from school.entries where company=c and document=ref;
 else raise exception 'Unknown document type'; end if;
 if not exists(select from school.branches where company=c and code=b) then raise exception 'Select a branch'; end if;
 select sum(paise),sum(greatest(paise,0)) into net,total from jsonb_to_recordset(rows_json) as x(paise bigint);
 if jsonb_array_length(rows_json) not between 2 and 100 or net<>0 or total<=0
 then raise exception 'Provide 2–100 balanced G/L lines with equal debits and credits'; end if;
 result:=jsonb_build_object('lines',rows_json,'amount',total,'branch',b,'student',s);
 if preview then return result; end if;
 doc:=school.allocate(c,k);
 insert into school.documents(company,number,kind,posting_date,branch,student,memo,amount,applies_to,reverses,posted_by,request_id,request_body)
 values(c,doc,k,d,b,s,note,total,case when k='Receipt' then ref end,case when k='Reversal' then ref end,auth.uid(),rid,body);
 insert into school.entries(company,document,line_no,account,paise,fee)
 select c,doc,ord,value->>'account',(value->>'paise')::bigint,value->>'fee'
 from jsonb_array_elements(rows_json) with ordinality as x(value,ord);
 return result||jsonb_build_object('number',doc);
end $$;

create function school.workspace(c uuid, access_role text) returns jsonb
language sql stable set search_path='' as $$
 select jsonb_build_object(
 'role',access_role,
 'branches',coalesce((select jsonb_agg(x order by code) from school.branches x where company=c),'[]'),
 'periods',coalesce((select jsonb_agg(x order by starts desc) from school.periods x where company=c),'[]'),
 'series',coalesce((select jsonb_agg(x order by kind) from school.series x where company=c),'[]'),
 'accounts',coalesce((select jsonb_agg(x order by code) from school.accounts x where company=c),'[]'),
 'fees',coalesce((select jsonb_agg(x order by code) from school.fees x where company=c),'[]'),
 'students',coalesce((select jsonb_agg(x order by number) from school.students x where company=c),'[]'),
 'documents',coalesce((select jsonb_agg((to_jsonb(x)-'request_body'-'request_id')||
   jsonb_build_object('remaining',i.remaining,'reversed_by',u.number,'lines',
    (select jsonb_agg(jsonb_build_object('account',account,'paise',paise,'fee',fee) order by line_no)
      from school.entries where company=c and document=x.number)) order by x.posted_at desc)
   from school.documents x left join school.open_invoices i on i.company=c and i.number=x.number
   left join school.documents u on u.company=c and u.reverses=x.number where x.company=c),'[]'),
 'members',case when access_role='Owner' then (select jsonb_agg(jsonb_build_object('email',u.email,'role',m.role) order by u.email)
  from school.members m join auth.users u on m.person=u.id where m.company=c) else '[]'::jsonb end)
$$;

-- All writes for one company serialize on that company's row, including period changes.
create function school.dispatch(op text,c uuid,p jsonb) returns jsonb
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
   insert into school.students values(c,student_no,p->>'branch',label,btrim(p->>'grade'),btrim(p->>'session'));
   result:=jsonb_build_object('number',student_no);
  elsif access_role<>'Owner' then raise exception 'Only the owner can change setup';
  elsif op='branch' then insert into school.branches values(c,code_in,label);
  elsif op='account' then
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

create function public.school_erp(op text,c uuid default null,p jsonb default '{}') returns jsonb
language sql security invoker set search_path='' as $$
 select school.dispatch(op,c,p)
$$;
revoke execute on all functions in schema school from public,anon,authenticated;
grant execute on function school.dispatch(text,uuid,jsonb) to authenticated;
revoke execute on function public.school_erp(text,uuid,jsonb) from public,anon;
grant execute on function public.school_erp(text,uuid,jsonb) to authenticated;
notify pgrst,'reload schema';
