-- Accounting uses customer numbers. Only pupils have an academic profile.
-- Existing IDs, applications, number series, review IDs and amounts are preserved.
alter table school.students rename to customers;
create table school.student_profiles(
 company uuid not null, customer_no text not null, grade text not null check(length(btrim(grade)) between 1 and 40),
 session text not null check(length(btrim(session)) between 1 and 30),
 primary key(company,customer_no),foreign key(company,customer_no) references school.customers
);
insert into school.student_profiles select company,number,grade,session from school.customers;
alter table school.customers drop column grade, drop column session,
 add column terms integer not null default 0 check(terms between 0 and 365);
alter table school.documents rename column student to customer_no;
alter table school.party_entries rename column student_no to customer_no;
alter view school.open_invoices rename column student to customer_no;
alter table school.party_entries drop constraint party_entries_check,
 drop constraint party_entries_company_party_posting_group_account_fkey;
alter table school.posting_groups drop constraint posting_groups_party_check;
update school.posting_groups set party='Customer' where party='Student';
update school.party_entries set party='Customer' where party='Student';
alter table school.posting_groups add constraint posting_groups_party_check check(party in ('Customer','Vendor'));
alter table school.party_entries add constraint party_entries_check
 check((party='Customer' and customer_no is not null and vendor_no is null) or
       (party='Vendor' and vendor_no is not null and customer_no is null)),
 add foreign key(company,party,posting_group,account) references school.posting_groups(company,party,code,account);
alter table school.series drop constraint series_kind_check, add constraint series_kind_check
 check(kind in ('Customer','Student','Vendor','Invoice','Receipt','Purchase','Payment','Journal','Reversal'));
insert into school.series(company,kind,prefix)
 select c.id,'Customer',(select p from unnest(array['CUS','CUST','CUSTOMER','AR','RCV','CST','ACR','CL','CUSTNO']) p
  where not exists(select from school.series s where s.company=c.id and s.prefix=p) limit 1) from school.companies c;

-- All monetary fields use integer paise. A single control may serve several bank accounts.
create table school.bank_posting_groups(
 company uuid not null, code text not null check(code~'^[A-Z0-9_-]{1,20}$'), account text not null,
 primary key(company,code),unique(company,account),unique(company,code,account),
 foreign key(company,account) references school.accounts
);
create table school.bank_accounts(
 company uuid not null, number text not null check(number~'^[A-Z][A-Z0-9_-]{0,19}$'),
 name text not null check(length(btrim(name)) between 1 and 90), posting_group text not null,
 blocked boolean not null default false, revision integer not null default 1,
 primary key(company,number),unique(company,number,posting_group),
 foreign key(company,posting_group) references school.bank_posting_groups
);
-- A bank entry cannot point at a G/L line of a different amount or account.
alter table school.entries add unique(company,document,line_no,account,paise);
create table school.bank_entries(
 company uuid not null,document text not null,line_no int not null,
 bank_no text not null,posting_group text not null,account text not null,paise bigint not null check(paise<>0),
 primary key(company,document,line_no),
 foreign key(company,document,line_no,account,paise) references school.entries(company,document,line_no,account,paise),
 foreign key(company,bank_no,posting_group) references school.bank_accounts(company,number,posting_group),
 foreign key(company,posting_group,account) references school.bank_posting_groups(company,code,account)
);
create index bank_movements on school.bank_entries(company,bank_no,document);
create index bank_by_control on school.bank_entries(company,account);
create table school.posting_rules(
 company uuid primary key references school.companies, revision int not null default 1,
 allow_from date,allow_to date,allow_future boolean not null default true,
 require_approval boolean not null default false,owner_reverse boolean not null default true,
 owner_reconcile boolean not null default false, customer_terms integer not null default 0 check(customer_terms between 0 and 365),
 vendor_terms integer not null default 30 check(vendor_terms between 0 and 365),
 check(allow_from is null or allow_to is null or allow_from<=allow_to)
);
insert into school.posting_rules(company) select id from school.companies;
alter table school.posting_rules enable row level security;
alter table school.bank_accounts enable row level security;
alter table school.bank_posting_groups enable row level security;
alter table school.bank_entries enable row level security;
alter table school.student_profiles enable row level security;
revoke all on school.bank_accounts,school.bank_posting_groups,school.bank_entries,school.posting_rules,school.student_profiles from public,anon,authenticated;
insert into school.bank_posting_groups select company,'BG-'||code,code from school.accounts where purpose='Bank';
insert into school.bank_accounts(company,number,name,posting_group)
 select company,'B-'||code,left(name,90),'BG-'||code from school.accounts where purpose='Bank';
insert into school.bank_entries
 select e.company,e.document,e.line_no,b.number,b.posting_group,e.account,e.paise from school.entries e
 join school.bank_posting_groups g using(company,account)
 join school.bank_accounts b on b.company=g.company and b.posting_group=g.code;
update school.accounts set direct=false where purpose in ('Bank','Receivable','Payable');
alter table school.accounts add constraint no_direct_controls check(purpose not in ('Bank','Receivable','Payable') or not direct);
alter table school.bank_statements add column bank_no text;
update school.bank_statements set bank_no='B-'||account;
alter table school.bank_statements alter column bank_no set not null,add foreign key(company,bank_no) references school.bank_accounts;
drop index school.bank_statement_dates;
create unique index bank_statement_dates on school.bank_statements(company,bank_no,through_date) where reopened_at is null;
-- Migrate only editable references. Posted batch results and request IDs remain unchanged.
create function pg_temp.map_bank(c uuid,v text) returns text language sql stable as $$
 select case when exists(select from school.bank_posting_groups where company=c and account=v) then 'B-'||v else v end
$$;
update school.finance_settings f set config=config||jsonb_build_object('bank',pg_temp.map_bank(company,config->>'bank'),
 'templates',coalesce((select jsonb_agg(t||jsonb_build_object('debit',pg_temp.map_bank(f.company,t->>'debit'),'credit',pg_temp.map_bank(f.company,t->>'credit')) order by ord)
 from jsonb_array_elements(config->'templates') with ordinality a(t,ord)),'[]')) where scope='company';
update school.finance_settings f set config=jsonb_set(config,'{shortcuts}',replace((config->'shortcuts')::text,'"Student Ledger Entries"','"Customer Ledger Entries"')::jsonb)
 where scope<>'company' and config?'shortcuts';
update school.batches b set payload=payload||
 jsonb_strip_nulls(jsonb_build_object('bank',pg_temp.map_bank(company,payload->>'bank'),'defaultBal',pg_temp.map_bank(company,payload->>'defaultBal')))||
 jsonb_build_object('rows',coalesce((select jsonb_agg(x||jsonb_strip_nulls(jsonb_build_object(
 'account',pg_temp.map_bank(b.company,x->>'account'),'bal',case when x->>'type'='Student' and x->>'side'='Debit' then x->>'bal' else pg_temp.map_bank(b.company,x->>'bal') end)) order by ord)
 from jsonb_array_elements(payload->'rows') with ordinality a(x,ord)),'[]')) where state<>'Posted';
drop function pg_temp.map_bank(uuid,text);

create view school.posting_options with (security_invoker=true) as
 select a.company,a.code,a.category,a.purpose,a.code account,null::text bank_no,null::text posting_group
 from school.accounts a where not a.blocked and a.direct and a.purpose in ('General','Cash')
 union all
 select b.company,b.number,a.category,a.purpose,a.code,b.number,b.posting_group
 from school.bank_accounts b join school.bank_posting_groups g on g.company=b.company and g.code=b.posting_group
 join school.accounts a on a.company=g.company and a.code=g.account
 where not b.blocked and not a.blocked and a.purpose='Bank';
revoke all on school.posting_options from public,anon,authenticated;

-- Control flags and ledger history are database invariants.
create function school.control_flags() returns trigger language plpgsql set search_path='' as $$
begin
 if new.purpose in ('Bank','Receivable','Payable') then new.direct:=false; end if;
 return new;
end $$;
create trigger control_flags before insert or update on school.accounts for each row execute function school.control_flags();
create function school.keep_posted() returns trigger language plpgsql set search_path='' as $$
begin
 raise exception 'Posted entries are immutable. Use a reversal.';
end $$;
create trigger keep_posted before delete or update on school.documents for each row execute function school.keep_posted();
create trigger keep_posted before delete or update on school.entries for each row execute function school.keep_posted();
create trigger keep_posted before delete or update on school.party_entries for each row execute function school.keep_posted();
create trigger keep_posted before delete or update on school.bank_entries for each row execute function school.keep_posted();
create trigger keep_posted before delete or update on school.changes for each row execute function school.keep_posted();

-- Check every document before the private posting function returns, under the same company lock.
create function school.validate_posted(c uuid, doc text) returns void language plpgsql set search_path='' as $$
declare v school.documents; net numeric; debits numeric;
begin
 select * into strict v from school.documents where company=c and number=doc;
 select sum(paise),sum(greatest(paise,0)) into net,debits from school.entries where company=v.company and document=v.number;
 if net is distinct from 0 or debits is distinct from v.amount or
 exists(select from school.entries e join school.accounts a on a.company=e.company and a.code=e.account
  left join school.bank_entries b on b.company=e.company and b.document=e.document and b.line_no=e.line_no
  left join school.party_entries p on p.company=e.company and p.document=e.document and p.account=e.account and p.paise=e.paise
  where e.company=v.company and e.document=v.number and
  ((a.purpose='Bank' and b.bank_no is null) or (a.purpose in ('Receivable','Payable') and p.party is null)))
 then raise exception 'G/L and subledger lines do not balance'; end if;
end $$;
revoke execute on function school.control_flags(),school.keep_posted(),school.validate_posted(uuid,text) from public,anon,authenticated;

create function school.save_bank(c uuid,p jsonb) returns jsonb language plpgsql set search_path='' as $$
declare n text:=upper(btrim(p->>'number')); acct text:=p->>'account'; group_id text; rev integer;
begin
 if (p->>'revision')::int=0 then
  if not exists(select from school.accounts a where a.company=c and a.code=acct and a.category='Asset' and not a.blocked
    and (a.purpose='Bank' or (a.purpose='General' and not exists(select from school.entries e where e.company=c and e.account=acct))))
    then raise exception 'Choose a bank control or unused asset G/L account'; end if;
  update school.accounts set purpose='Bank',revision=revision+1 where company=c and code=acct and purpose='General';
  insert into school.bank_posting_groups values(c,'BG-'||acct,acct) on conflict(company,account) do nothing;
  select code into strict group_id from school.bank_posting_groups where company=c and account=acct;
  insert into school.bank_accounts(company,number,name,posting_group) values(c,n,btrim(p->>'name'),group_id) returning revision into rev;
 else
  update school.bank_accounts b set name=btrim(p->>'name'),blocked=(p->>'blocked')::boolean,revision=revision+1
   where b.company=c and number=n and b.revision=(p->>'revision')::int and exists
   (select from school.bank_posting_groups g where g.company=b.company and g.code=b.posting_group and g.account=acct)
   returning revision into rev;
  if not found then raise exception 'Bank account changed or control mapping differs. Refresh before saving.'; end if;
 end if;
 return jsonb_build_object('number',n,'revision',rev);
end $$;
revoke all on function school.save_bank(uuid,jsonb) from public,anon,authenticated;

create or replace function school.seed_trade(c uuid) returns void language plpgsql set search_path='' as $$
declare row_in record; candidate text;
begin
 update school.accounts set purpose='Payable',direct=false where company=c and code='210100' and category='Liability';
 insert into school.posting_groups values
  (c,'TRADE-AR','Customer','110300','Trade receivables'),
  (c,'TRADE-AP','Vendor','210100','Trade payables');
 for row_in in select * from (values ('Customer','CUS'),('Vendor','VEN'),('Purchase','PI'),('Payment','PAY')) t(kind,base) loop
  candidate:=row_in.base;
  while exists(select from school.series where company=c and prefix=candidate) loop
   candidate:=candidate||'X';
  end loop;
  insert into school.series(company,kind,prefix) values(c,row_in.kind,candidate);
 end loop;
 insert into school.posting_rules(company) values(c);
 insert into school.bank_posting_groups values(c,'BG-110200','110200');
 insert into school.bank_accounts(company,number,name,posting_group) values(c,'B-110200','Bank account','BG-110200');
end $$;

create or replace function school.journal_voucher(data jsonb, r jsonb) returns jsonb
language plpgsql set search_path='' as $$
declare
 t text:=r->>'type'; debit boolean:=(r->>'side')='Debit';
 a text:=r->>'account'; bal text:=r->>'bal'; amt text:=r->>'amount';
 body jsonb:=jsonb_build_object('date',coalesce(nullif(r->>'date',''),data->>'date'),
   'memo',coalesce(nullif(btrim(r->>'memo'),''),data->>'memo'),
   'request',gen_random_uuid());
begin
 if debit is null or r->>'side' not in ('Debit','Credit') or coalesce(a,'')='' or coalesce(bal,'')=''
  then raise exception 'Enter both accounts and a debit or credit'; end if;
 if t='Customer' and debit then
  return body||jsonb_build_object('kind','Invoice','customer',a,'due',nullif(r->>'due',''),
   'lines',jsonb_build_array(jsonb_build_object('account',bal,'amount',amt)));
 elsif t='Student' and debit then
  return body||jsonb_build_object('kind','Invoice','student',a,'due',nullif(r->>'due',''),
   'lines',jsonb_build_array(jsonb_build_object('fee',bal,'amount',amt)));
 elsif t='Vendor' and not debit then
  return body||jsonb_build_object('kind','Purchase','vendor',a,'external',r->>'external','due',nullif(r->>'due',''),
   'lines',jsonb_build_array(jsonb_build_object('account',bal,'amount',amt)));
 elsif t in ('Customer','Student','Vendor') then
  return body||jsonb_build_object('kind',case when debit then 'Payment' else 'Receipt' end,
    'reference',r->>'reference','account',bal,'amount',amt);
 elsif t in ('G/L Account','Bank Account') then
  if a=bal then raise exception 'The balancing account must differ from the account'; end if;
  return body||jsonb_build_object('kind','Journal','lines',jsonb_build_array(
    jsonb_build_object('account',a,'amount',amt,'side',r->>'side'),
    jsonb_build_object('account',bal,'amount',amt,'side',case when debit then 'Credit' else 'Debit' end)));
 end if;
 raise exception 'Invalid account type';
end $$;

create or replace function school.post(c uuid, body jsonb, preview boolean) returns jsonb
language plpgsql set search_path='' as $$
declare
 k text:=body->>'kind'; d date:=(body->>'date')::date;
 s text:=coalesce(body->>'customer',body->>'student'); note text:=btrim(body->>'memo');
 ref text:=body->>'reference'; target school.documents; prior school.documents;
 rid uuid:=(body->>'request')::uuid; doc text;
 control text; group_code text; v text; delta bigint; due date; ext text; days integer;
 rules school.posting_rules; dest school.posting_options; school_bill boolean:=body?'student';
 active_party text; acct text; item jsonb; amt bigint; total bigint; net bigint;
 rows_json jsonb:='[]'; result jsonb;
begin
 if rid is null then raise exception 'Missing posting request ID'; end if;
 select * into prior from school.documents where company=c and request_id=rid;
 if found then
  if prior.request_body<>body then raise exception 'Request already used for another document'; end if;
  return jsonb_build_object('number',prior.number,'amount',prior.amount);
 end if;
 select * into strict rules from school.posting_rules where company=c;
 if d<rules.allow_from or d>rules.allow_to or (not rules.allow_future and d>(now() at time zone 'Asia/Kolkata')::date)
 then raise exception 'Date is outside the allowed posting window'; end if;
 if not exists (select from school.periods where company=c and d between starts and ends and not closed)
 then raise exception 'Choose a date within an open accounting period'; end if;
 if coalesce(length(note),0) not between 1 and 180 then raise exception 'Enter a description (1–180 characters)'; end if;

 if k='Invoice' then
  active_party:='Customer';
  select x.posting_group,g.account,x.terms into group_code,control,days from school.customers x
   join school.posting_groups g on g.company=x.company and g.code=x.posting_group and g.party='Customer'
   where x.company=c and x.number=s;
  if not found then raise exception 'Choose a customer'; end if;
  if school_bill and (body?'customer' or not exists(select from school.student_profiles where company=c and customer_no=s))
   then raise exception 'Select a student'; end if;
  due:=coalesce((body->>'due')::date,d+days);
  total:=0;
  for item in select value from jsonb_array_elements(body->'lines') loop
   if school_bill then
    select income into acct from school.fees where company=c and code=item->>'fee';
    if not found then raise exception 'Select a valid fee head'; end if;
   else
    select code into acct from school.posting_options where company=c and code=item->>'account' and category='Income';
    if not found or item?'fee' then raise exception 'Select a posting income account'; end if;
   end if;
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
  select i.customer_no,i.vendor_no,i.account,i.posting_group into s,v,control,group_code
   from school.open_invoices i where i.company=c and i.number=ref and i.remaining>=amt and i.posting_date<=d
   and i.kind=case when k='Receipt' then 'Invoice' else 'Purchase' end;
  if not found then raise exception 'Invoice unavailable, amount exceeds balance or date precedes invoice'; end if;
  select * into dest from school.posting_options where company=c and code=acct and purpose in ('Cash','Bank');
  if not found then raise exception 'Choose a cash or bank account'; end if;
  active_party:=case when k='Receipt' then 'Customer' else 'Vendor' end;
  delta:=case when k='Receipt' then -amt else amt end;
  rows_json:=jsonb_build_array(jsonb_build_object('account',dest.account,'paise',-delta,'bank_no',dest.bank_no,'bank_group',dest.posting_group),
                               jsonb_build_object('account',control,'paise',delta));
 elsif k='Journal' then
  s:=null;
  for item in select value from jsonb_array_elements(body->'lines') loop
   acct:=item->>'account'; amt:=school.amount(item->>'amount');
   select * into dest from school.posting_options where company=c and code=acct;
   if not found then
    if exists(select from school.accounts where company=c and code=acct and purpose in ('Cash','General')) then raise exception 'Account is blocked or does not allow direct posting'; end if;
    raise exception 'Select a direct posting account or a bank account number'; end if;
   if item->>'side'='Credit' then amt:=-amt;
   elsif item->>'side' is distinct from 'Debit' then raise exception 'Invalid posting side'; end if;
   rows_json:=rows_json||jsonb_build_object('account',dest.account,'paise',amt,'bank_no',dest.bank_no,'bank_group',dest.posting_group);
  end loop;
  if (select count(distinct coalesce(x->>'bank_no',x->>'account')) from jsonb_array_elements(rows_json) x)=1 then raise exception 'Select different posting accounts'; end if;
 elsif k='Reversal' then
  select * into target from school.documents where company=c and number=ref and kind<>'Reversal' and posting_date<=d;
  if not found or exists(select from school.documents where company=c and reverses=ref)
  then raise exception 'Document unavailable, already reversed or reversal date too early'; end if;
  if exists(select from school.documents r where r.company=c and r.applies_to=ref and
     (r.posting_date>d or not exists(select from school.documents u where u.company=c and u.reverses=r.number and u.posting_date<=d)))
  then raise exception 'Reverse applied receipts or payments first and check the reversal date'; end if;
  s:=target.customer_no;
  select pe.party,pe.vendor_no,pe.posting_group,pe.account,-pe.paise into active_party,v,group_code,control,delta
   from school.party_entries pe where pe.company=c and pe.document=ref;
  if active_party is null and exists(select from school.entries e join school.accounts a
    on a.company=e.company and a.code=e.account where e.company=c and e.document=ref and a.purpose in ('Receivable','Payable'))
  then raise exception 'Historical control journal has no subledger. Review in reconciliation.'; end if;
  select jsonb_agg(jsonb_build_object('account',e.account,'paise',-e.paise,'fee',e.fee,'bank_no',be.bank_no,'bank_group',be.posting_group) order by e.line_no)
   into rows_json from school.entries e left join school.bank_entries be using(company,document,line_no) where e.company=c and e.document=ref;
 else raise exception 'Unknown document type'; end if;
 select sum(paise),sum(greatest(paise,0)) into net,total from jsonb_to_recordset(rows_json) as x(paise bigint);
 if jsonb_array_length(rows_json) not between 2 and 100 or net<>0 or total<=0
 then raise exception 'Provide 2–100 balanced G/L lines with equal debits and credits'; end if;
 if due<d then raise exception 'Due date cannot precede posting date'; end if;
 if active_party is not null and (select count(*) from jsonb_to_recordset(rows_json) x(account text,paise bigint)
     where x.account=control and x.paise=delta)<>1 then raise exception 'Control account mismatch'; end if;
 if body ? 'expectedControl' and body->>'expectedControl' is distinct from control
 then raise exception 'Posting group changed. Review the document again.'; end if;
 result:=jsonb_build_object('control',control,'vendor',v,'posting_group',group_code,'due_date',due,'lines',rows_json,'amount',total,'student',s);
 if k<>'Reversal' and exists (
  select from jsonb_array_elements(rows_json) l join school.accounts a on a.company=c and a.code=l->>'account'
   where a.blocked or (not a.direct and a.purpose not in ('Receivable','Payable','Bank'))
 ) then raise exception 'Account is blocked or does not allow direct posting'; end if;
 if exists(select from jsonb_array_elements(rows_json) l join school.bank_statements st on st.company=c and st.bank_no=l->>'bank_no'
    where st.reopened_at is null and st.through_date>=d) then raise exception 'Bank statement closed through this date. Use a later posting date or reopen the statement.'; end if;
 if preview then return result; end if;
 doc:=school.allocate(c,k);
 insert into school.documents(company,number,kind,posting_date,customer_no,memo,amount,applies_to,reverses,posted_by,request_id,request_body)
 values(c,doc,k,d,s,note,total,case when k in ('Receipt','Payment') then ref end,case when k='Reversal' then ref end,auth.uid(),rid,body);
 insert into school.entries(company,document,line_no,account,paise,fee)
 select c,doc,ord,value->>'account',(value->>'paise')::bigint,value->>'fee'
 from jsonb_array_elements(rows_json) with ordinality as x(value,ord);
 insert into school.bank_entries(company,document,line_no,bank_no,posting_group,account,paise)
 select c,doc,ord,value->>'bank_no',value->>'bank_group',value->>'account',(value->>'paise')::bigint
 from jsonb_array_elements(rows_json) with ordinality x(value,ord) where value->>'bank_no' is not null;
 if active_party is not null then
  insert into school.party_entries(company,document,party,customer_no,vendor_no,posting_group,account,paise,due_date,external_no)
    values(c,doc,active_party,s,v,group_code,control,delta,due,ext);
 end if;
 perform school.validate_posted(c,doc);
 return result||jsonb_build_object('number',doc);
end $$;

create or replace function school.worksheet(op text,c uuid,p jsonb,actor uuid,access_role text)
returns jsonb language plpgsql set search_path='' as $$
declare
 b school.batches; bid uuid:=(p->>'id')::uuid; data jsonb:=p->'payload';
 action_kind text; row_item jsonb; body jsonb; res jsonb; results jsonb:='[]';
 source_no text; titles text:=btrim(data->>'title'); doc_no text; gross bigint:=0; seen text[]:='{}';
 paired boolean; count_rows integer; preview boolean:=op in ('batch_preview','batch_submit');
begin
 if bid is null then raise exception 'Missing worksheet ID'; end if;
 select * into b from school.batches where company=c and id=bid for update;
 if b.state='Posted' and op='batch_post' then return b.result; end if;
 if (p->>'revision')::int is distinct from coalesce(b.revision,0) then
  raise exception 'Worksheet changed in another session. Reload the saved batch.'; end if;
 if b.state='Posted' then raise exception 'This batch is posted'; end if;
 if op='batch_save' then
  if b.state='Pending Approval' then raise exception 'Reopen before editing'; end if;
  if coalesce(length(titles),0) not between 1 and 80 or jsonb_typeof(data->'rows') is distinct from 'array'
     or coalesce(data->>'kind','') not in ('Journal','Payment','Receipt','Invoice')
     or jsonb_array_length(data->'rows')>100 or octet_length(data::text)>60000
  then raise exception 'Enter a batch name and up to 100 lines'; end if;
  if jsonb_typeof(data->'title') is distinct from 'string'
     or jsonb_typeof(data->'date') is distinct from 'string' or length(data->>'date')<>10
     or exists(select from jsonb_each(data) t where t.key in ('memo','party','fee','bank','due') and jsonb_typeof(t.value)<>'string')
     or exists(select from jsonb_array_elements(data->'rows') r where jsonb_typeof(r->'amount') is distinct from 'number'
            or (r->>'amount') !~ '^[0-9]{1,12}$')
     or (data?'total' and (jsonb_typeof(data->'total')<>'number' or data->>'total' !~ '^[0-9]{1,12}$'))
  then raise exception 'Invalid worksheet fields'; end if;
  if b.id is null then
   insert into school.batches(company,id,batch_no,title,payload,prepared_by)
   select c,bid,coalesce(max(batch_no),0)+1,titles,data,actor from school.batches where company=c returning * into b;
  else
   update school.batches set payload=data,revision=revision+1,title=titles,changed_at=now(),prepared_by=actor
    where company=c and id=bid returning * into b;
  end if;
 elsif op='batch_reopen' then
  if b.state is distinct from 'Pending Approval' or (actor<>b.submitted_by and access_role<>'Owner')
   then raise exception 'Only the submitter or owner can reopen a submitted batch'; end if;
  update school.batches set state='Open',submitted_by=null,revision=revision+1,changed_at=now()
   where company=c and id=bid returning * into b;
 elsif op in ('batch_preview','batch_submit','batch_post') then
  if b.id is null then raise exception 'Save this worksheet first'; end if;
  if op='batch_post' and b.state='Pending Approval' and (access_role<>'Owner' or actor=b.submitted_by)
    then raise exception 'A different owner must approve and post this batch'; end if;
  if op='batch_submit' and (b.state<>'Open' or access_role='Owner') then raise exception 'Only an accountant can submit an open batch'; end if;
  data:=b.payload;
  action_kind:=data->>'kind'; paired:=action_kind='Journal' and coalesce(data->>'style','')='Vouchers'; count_rows:=jsonb_array_length(data->'rows');
  if count_rows<1 then raise exception 'Add a line before preview'; end if;
  if action_kind in ('Receipt','Payment') and coalesce(data->>'party','')='' then raise exception 'Choose a customer or vendor'; end if;
  for row_item in select value from jsonb_array_elements(data->'rows') loop
   body:=jsonb_build_object('kind',action_kind,'date',data->>'date','memo',data->>'memo',
    'request',gen_random_uuid());
   if paired then
    body:=school.journal_voucher(data,row_item);
    source_no:=row_item->>'account';
    if row_item->>'type'='Bank Account' and not exists(select from school.posting_options where company=c and code=source_no and purpose='Bank')
      then raise exception 'Choose a bank account'; end if;
    if row_item->>'type'='G/L Account' and exists(select from school.posting_options where company=c and code=source_no and purpose='Bank')
      then raise exception 'Select Bank Account for bank movements'; end if;
    if body->>'kind' in ('Payment','Receipt') then
     if body->>'reference'=any(seen) then raise exception 'An invoice can be applied only once per batch'; end if;
     seen:=array_append(seen,body->>'reference');
    elsif body->>'kind'='Purchase' then
     if (source_no||':'||upper(btrim(body->>'external')))=any(seen) then raise exception 'Duplicate vendor invoice in journal'; end if;
     seen:=array_append(seen,source_no||':'||upper(btrim(body->>'external')));
    end if;
   elsif action_kind='Journal' then
    body:=body||jsonb_build_object('lines',data->'rows');
   elsif action_kind='Invoice' then
    source_no:=row_item->>'student';
    if source_no=any(seen) then raise exception 'Duplicate student in fee run'; end if;
    seen:=array_append(seen,source_no);
    body:=body||jsonb_build_object('student',source_no,'due',coalesce(nullif(data->>'due',''),data->>'date'),'lines',
     jsonb_build_array(jsonb_build_object('fee',data->>'fee','amount',row_item->>'amount')));
   else
    source_no:=row_item->>'reference';
    if source_no=any(seen) then raise exception 'An invoice can be applied only once per batch'; end if;
    seen:=array_append(seen,source_no);
    body:=body||jsonb_build_object('reference',source_no,'account',data->>'bank','amount',row_item->>'amount');
   end if;
   res:=school.post(c,body,preview);
   if action_kind in ('Receipt','Payment') and coalesce(res->>'student',res->>'vendor') is distinct from data->>'party'
    then raise exception 'Apply invoices belonging to the selected party only'; end if;
   if paired then
    if row_item->>'type' in ('Customer','Student','Vendor') and coalesce(res->>'student',res->>'vendor') is distinct from source_no
     then raise exception 'Application belongs to another party'; end if;
    res:=res||jsonb_build_object('kind',body->>'kind','posting_date',body->>'date','memo',body->>'memo');
   end if;
   gross:=gross+(res->>'amount')::bigint;
   if not preview then
    doc_no:=res->>'number';
    insert into school.batch_documents values(c,bid,doc_no);
   end if;
   results:=results||jsonb_build_array(res||jsonb_build_object('source',source_no));
   exit when action_kind='Journal' and not paired;
  end loop;
  if action_kind in ('Receipt','Payment') and gross is distinct from school.amount(data->>'total')
   then raise exception 'Applied amounts must equal the payment total'; end if;
  if op='batch_post' then
   if (select jsonb_agg(item-'number' order by ord) from jsonb_array_elements(results) with ordinality e(item,ord))
    is distinct from p->'preview' then raise exception 'Posting details changed. Preview again.'; end if;
   update school.batches set state='Posted',changed_at=now(),posted_by=actor,revision=revision+1,
     result=jsonb_build_object('items',results,'amount',gross) where company=c and id=bid;
  elsif op='batch_submit' then
   update school.batches set state='Pending Approval',submitted_by=actor,revision=revision+1,changed_at=now()
     where company=c and id=bid returning * into b;
  else return jsonb_build_object('items',results,'amount',gross); end if;
 else raise exception 'Invalid worksheet action'; end if;
 insert into school.changes(company,actor,action,details) values(c,actor,op,jsonb_build_object('id',bid,'revision',b.revision));
 if op='batch_post' then return jsonb_build_object('items',results,'amount',gross); end if;
 return to_jsonb(b);
end $$;

create or replace function school.bank_action(c uuid,p jsonb,actor uuid,owner_access boolean,reopen boolean)
returns jsonb language plpgsql set search_path='' as $$
declare
 bank_code text:=p->>'account'; gl_code text; cutoff date:=(p->>'through')::date;
 last_statement school.bank_statements;
 identifier uuid:=(p->>'id')::uuid;
 final_balance bigint:=(p->>'closing')::bigint;
 ids bigint[]; used bigint[]; pending bigint[]; matched integer; change_amount numeric; book numeric;
begin
 select g.account into gl_code from school.bank_accounts b join school.bank_posting_groups g on b.company=g.company and b.posting_group=g.code
 where b.company=c and b.number=bank_code;
 if not found then raise exception 'Choose a bank account'; end if;
 select * into last_statement from school.bank_statements s
  where s.company=c and s.bank_no=bank_code and s.reopened_at is null order by through_date desc limit 1;
 if reopen then
  if not owner_access then raise exception 'Only an owner can reopen a statement'; end if;
  if identifier is null or identifier is distinct from last_statement.id
   then raise exception 'Only the latest active statement can be reopened'; end if;
  update school.bank_statements set reopened_by=actor,reopened_at=clock_timestamp()
    where company=c and id=identifier;
  return jsonb_build_object('id',identifier);
 end if;
 if identifier is null or cutoff is null or final_balance is null or jsonb_typeof(p->'entries') is distinct from 'array'
  then raise exception 'Enter the statement date, balance and cleared lines'; end if;
 if (p->>'previous')::uuid is distinct from last_statement.id or cutoff<=last_statement.through_date
  then raise exception 'Refresh and use a date later than the latest statement'; end if;
 select coalesce(array_agg(value::bigint),'{}') into ids from jsonb_array_elements_text(p->'entries');
 select coalesce(array_agg(t.entry_no),'{}') into used from school.bank_statements s
  cross join lateral unnest(s.cleared) t(entry_no)
  where s.company=c and s.bank_no=bank_code and s.reopened_at is null;
 select count(*) filter(where r.entry_no=any(ids) and not(r.entry_no=any(used))),
  coalesce(sum(e.paise) filter(where r.entry_no=any(ids)),0),coalesce(sum(e.paise),0),
  coalesce(array_agg(r.entry_no order by r.entry_no) filter(where not (r.entry_no=any(ids) or r.entry_no=any(used))),'{}')
  into matched,change_amount,book,pending
  from school.entry_registry r join school.bank_entries e using(company,document,line_no)
  join school.documents d on d.company=e.company and d.number=e.document
  where e.company=c and e.bank_no=bank_code and d.posting_date<=cutoff;
 if array_position(ids,null) is not null or matched<>cardinality(ids) then raise exception 'A selected entry is duplicated, unavailable or already cleared'; end if;
 if book is distinct from (p->>'book')::bigint then raise exception 'Bank book changed. Refresh before finishing'; end if;
 if coalesce(last_statement.closing,0)+change_amount<>final_balance
 then raise exception 'The difference must be zero before finishing'; end if;
 insert into school.bank_statements(company,account,bank_no,id,through_date,opening,closing,book_balance,cleared,outstanding,finished_by)
 values(c,gl_code,bank_code,identifier,cutoff,coalesce(last_statement.closing,0),final_balance,book,ids,pending,actor);
 return jsonb_build_object('id',identifier);
end $$;

create or replace function school.configure_finance(c uuid,who uuid,p jsonb,shared boolean) returns jsonb
language plpgsql set search_path='' as $$
declare
 key_in text:=case when shared then 'company' else who::text end;
 cfg jsonb:=p->'config'; rev integer; k text; val text; t jsonb;
begin
 select revision into rev from school.finance_settings where company=c and scope=key_in;
 if (p->>'revision')::int is distinct from coalesce(rev,0) then raise exception 'Settings changed. Refresh before saving.'; end if;
 if jsonb_typeof(cfg) is distinct from 'object' or octet_length(cfg::text)>24000 then raise exception 'Invalid settings'; end if;
 if shared then
  foreach k in array array['bank','expense','income'] loop
   val:=cfg->>k;
   if coalesce(val,'')<>'' and not exists(
    select from school.posting_options a where a.company=c and a.code=val 
     and ((k='bank' and a.purpose in ('Cash','Bank')) or (a.purpose='General' and lower(a.category)=k))
   ) then raise exception 'Choose an available default % account',k; end if;
  end loop;
  foreach k in array array['statement','result','incomeLabel','expenseLabel'] loop
   if cfg?k and (jsonb_typeof(cfg->k)<>'string' or length(btrim(cfg->>k)) not between 1 and 48)
    then raise exception 'Report labels must be 1 to 48 characters'; end if;
  end loop;
  if cfg?'templates' and (jsonb_typeof(cfg->'templates')<>'array' or jsonb_array_length(cfg->'templates')>30) then raise exception 'Use up to 30 journal templates'; end if;
  for t in select value from jsonb_array_elements(cfg->'templates') loop
   if jsonb_typeof(t->'name') is distinct from 'string' or length(btrim(t->>'name')) not between 1 and 60
    or jsonb_typeof(t->'memo') is distinct from 'string' or length(t->>'memo')>180
    or jsonb_typeof(t->'debit') is distinct from 'string' or jsonb_typeof(t->'credit') is distinct from 'string'
    or (select count(*) from school.posting_options a where a.company=c and a.code in (t->>'debit',t->>'credit')
         and a.purpose not in ('Payable','Receivable'))<>2
    then raise exception 'Give each template a name and two different direct posting accounts'; end if;
  end loop;
  if exists(select 1 from jsonb_array_elements(cfg->'templates') item group by lower(btrim(item->>'name')) having count(*)>1)
    then raise exception 'Template names must be unique'; end if;
  cfg:=jsonb_build_object('bank',coalesce(cfg->>'bank',''),'expense',coalesce(cfg->>'expense',''),'income',coalesce(cfg->>'income',''),
    'statement',coalesce(cfg->>'statement','Income & Expenditure'),'result',coalesce(cfg->>'result','Surplus / (deficit)'),
    'incomeLabel',coalesce(cfg->>'incomeLabel','Income'),'expenseLabel',coalesce(cfg->>'expenseLabel','Expenses'),
    'templates',coalesce(cfg->'templates','[]'::jsonb));
 else
  foreach k in array array['shortcuts','sections','watch'] loop
   if jsonb_typeof(cfg->k) is distinct from 'array' or jsonb_array_length(cfg->k)>50 or
    exists(select from jsonb_array_elements(cfg->k) x where jsonb_typeof(x)<>'string') then raise exception 'Invalid preferences'; end if;
  end loop;
  if exists(select from jsonb_array_elements_text(cfg->'shortcuts') s where s='Branches') then raise exception 'Choose an available shortcut'; end if;
  cfg:=jsonb_build_object('period',coalesce(cfg->>'period','Financial year'),
    'shortcuts',cfg->'shortcuts','sections',cfg->'sections','watch',cfg->'watch');
 end if;
 insert into school.finance_settings(company,scope,config) values(c,key_in,cfg)
 on conflict(company,scope) do update set config=excluded.config,revision=school.finance_settings.revision+1
 returning revision into rev;
 return jsonb_build_object('revision',rev);
end $$;

create or replace function school.workspace(c uuid, access_role text) returns jsonb
language sql stable set search_path='' as $$
 select jsonb_build_object(
 'role',access_role,
 'batches',coalesce((select jsonb_agg(to_jsonb(b)-'result' order by b.changed_at desc) from school.batches b where company=c),'[]'),
 'groups',coalesce((select jsonb_agg(x order by party,code) from school.posting_groups x where company=c),'[]'),
 'vendors',coalesce((select jsonb_agg(x order by number) from school.vendors x where company=c),'[]'),
 'periods',coalesce((select jsonb_agg(x order by starts desc) from school.periods x where company=c),'[]'),
 'series',coalesce((select jsonb_agg(x order by kind) from school.series x where company=c),'[]'),
 'accounts',coalesce((select jsonb_agg(x order by code) from school.accounts x where company=c),'[]'),
 'fees',coalesce((select jsonb_agg(x order by code) from school.fees x where company=c),'[]'),
 'customers',coalesce((select jsonb_agg(x order by number) from school.customers x where company=c),'[]'),
 'students',coalesce((select jsonb_agg(to_jsonb(x)||jsonb_build_object('grade',p.grade,'session',p.session) order by x.number)
   from school.student_profiles p join school.customers x on x.company=p.company and x.number=p.customer_no where p.company=c),'[]'),
 'banks',coalesce((select jsonb_agg(to_jsonb(b)||jsonb_build_object('account',g.account) order by number) from school.bank_accounts b
   join school.bank_posting_groups g on b.company=g.company and b.posting_group=g.code where b.company=c),'[]'),
 'rules',(select to_jsonb(r)-'company' from school.posting_rules r where r.company=c),
 'events',case when access_role='Owner' then coalesce((select jsonb_agg(z order by changed_at desc) from
   (select changed_at,action,actor,coalesce(details->>'number',details->>'code',details->>'id',details->>'starts') reference
    from school.changes where company=c order by changed_at desc limit 150) z),'[]') else '[]'::jsonb end,
 'documents',coalesce((select jsonb_agg((to_jsonb(x)-'request_body'-'request_id')||
   jsonb_build_object('student',x.customer_no,'batch',(select batch from school.batch_documents bd where bd.company=c and bd.document=x.number),'vendor',pe.vendor_no,'control',pe.account,'movement',pe.paise,'posting_group',pe.posting_group,
    'external_no',pe.external_no,'due_date',pe.due_date,'remaining',i.remaining,'reversed_by',u.number,'lines',
    (select jsonb_agg(jsonb_build_object('account',e.account,'paise',e.paise,'fee',e.fee,
      'bank_no',be.bank_no,'bank_group',be.posting_group,'bank_amount',be.paise,'entry',r.entry_no,'review',r.review_id,'reviewer',r.reviewer,'reviewed_at',r.reviewed_at) order by e.line_no)
      from school.entries e join school.entry_registry r using(company,document,line_no) left join school.bank_entries be using(company,document,line_no) where e.company=c and e.document=x.number)) order by x.posted_at desc)
   from school.documents x left join school.party_entries pe on pe.company=c and pe.document=x.number
   left join school.open_invoices i on i.company=c and i.number=x.number
   left join school.documents u on u.company=c and u.reverses=x.number where x.company=c),'[]'),
 'members',case when access_role='Owner' then (select jsonb_agg(jsonb_build_object('email',u.email,'role',m.role) order by u.email)
  from school.members m join auth.users u on m.person=u.id where m.company=c) else '[]'::jsonb end)
$$;

-- Configuration packages are owner-only and use the same validated master operations as the UI.
create table school.config_packages(
 company uuid references school.companies,code text check(code ~ '^[A-Z0-9][A-Z0-9_-]{0,29}$'),
 name text not null check(length(btrim(name)) between 1 and 80), revision integer not null default 1,
 rows_json jsonb not null, updated_at timestamptz not null default now(), actor uuid not null,
 applied_at timestamptz, result jsonb, primary key(company,code)
);
alter table school.config_packages enable row level security;
revoke all on school.config_packages from public,anon,authenticated;
create function school.config_action(op text,c uuid,p jsonb,who uuid) returns jsonb
language plpgsql set search_path='' as $$
declare
 key_in text:=upper(btrim(p->>'code')); prior school.config_packages;
 items jsonb:=p->'rows'; item jsonb; pos int; action_in text; input jsonb; result jsonb;
 fields text[]; results jsonb:='[]'; errors int:=0; rev int; stamp text; name_in text:=btrim(p->>'name');
begin
 if op='packages' then
  return coalesce((select jsonb_agg(jsonb_build_object('code',code,'name',name,'revision',revision,'count',jsonb_array_length(rows_json),
   'updated_at',updated_at,'applied_at',applied_at) order by updated_at desc) from school.config_packages where company=c),'[]');
 end if;
 select * into prior from school.config_packages where company=c and code=key_in;
 if op='package_read' then
  if prior.code is null then raise exception 'Package not found'; end if;
  return jsonb_build_object('code',prior.code,'name',prior.name,'revision',prior.revision,'rows',prior.rows_json,'applied',prior.applied_at is not null,'result',prior.result);
 end if;
 if prior.applied_at is not null then raise exception 'Package already applied. Create a new package.'; end if;
 if coalesce(prior.revision,0) is distinct from (p->>'revision')::int then raise exception 'Package changed. Reload before continuing.'; end if;
 if coalesce(key_in,'')!~'^[A-Z0-9][A-Z0-9_-]{0,29}$' or coalesce(length(name_in),0) not between 1 and 80 then raise exception 'Enter a package code and name'; end if;
 if jsonb_typeof(items) is distinct from 'array' or jsonb_array_length(items) not between 1 and 500 or octet_length(items::text)>500000
 then raise exception 'Use 1–500 rows up to 500 KB per package'; end if;
 -- Never accept user-provided table identifiers, SQL, row IDs or operation names.
 for item,pos in select value,ordinality from jsonb_array_elements(items) with ordinality loop
  fields:=case item->>'table'
    when 'accounts' then array['code','name','category','purpose']
    when 'posting_groups' then array['code','name','party','account']
    when 'bank_accounts' then array['number','name','account']
    when 'customers' then array['name','group','terms']
    when 'vendors' then array['name','group','terms']
    else null end;
  if fields is null or jsonb_typeof(item)<>'object' or item-'table'-fields<>'{}'::jsonb or not item ?& fields
   then raise exception 'Row % has an unsupported table or unexpected fields',pos; end if;
  if exists(select from jsonb_each(item) a where jsonb_typeof(a.value) not in ('string','number'))
   then raise exception 'Invalid field type on row %',pos; end if;
 end loop;
 if op in ('package_validate','package_apply') then
  -- The subtransaction makes dependent rows visible during validation without saving any of them.
  begin
   for item,pos in select value,ordinality from jsonb_array_elements(items) with ordinality
    order by array_position(array['accounts','posting_groups','bank_accounts','customers','vendors'],value->>'table'),ordinality loop
    begin
     input:=item-'table';
     action_in:=case item->>'table' when 'accounts' then 'account' when 'posting_groups' then 'group'
      when 'bank_accounts' then 'save_bank' when 'customers' then 'customer' when 'vendors' then 'vendor' end;
     if coalesce(btrim(input->>'name'),'')='' then raise exception 'Name is required'; end if;
     if action_in='save_bank' then input:=input||'{"revision":0,"blocked":false}'::jsonb; end if;
     if action_in in ('customer','vendor') then
      if input->>'terms' !~ '^[0-9]{1,3}$' or (input->>'terms')::int>365 then raise exception 'Terms must be 0–365 days'; end if;
      if (action_in='customer' and exists(select from school.customers where company=c and lower(name)=lower(btrim(input->>'name')))) or
         (action_in='vendor' and exists(select from school.vendors where company=c and lower(name)=lower(btrim(input->>'name'))))
       then raise exception 'A party with this name already exists. Review it in the master list.'; end if;
     end if;
     result:=school.dispatch(action_in,c,input);
     results:=results||jsonb_build_object('row',pos,'key',coalesce(result->>'number',input->>'code'));
    exception when others then
     errors:=errors+1;
     results:=results||jsonb_build_object('row',pos,'error',case sqlstate when '23505' then 'Number or code already exists'
      when '23514' then 'Check the field format, length or category' else sqlerrm end);
    end;
   end loop;
   if op='package_validate' or errors>0 then raise sqlstate 'P0099'; end if;
  exception when sqlstate 'P0099' then null; end;
  stamp:=md5(jsonb_build_array(c,key_in,name_in,prior.revision,items,results)::text);
  if op='package_validate' or errors>0 then return jsonb_build_object('results',results,'errors',errors,'stamp',stamp); end if;
  if stamp is distinct from p->>'stamp' then raise exception 'Preview changed. Validate this package again.'; end if;
 elsif op<>'package_save' then raise exception 'Unknown package operation'; end if;
 insert into school.config_packages(company,code,name,rows_json,actor,applied_at,result)
 values(c,key_in,name_in,items,who,case when op='package_apply' then now() end,results)
 on conflict(company,code) do update set name=excluded.name,rows_json=excluded.rows_json,actor=who,
 updated_at=now(),applied_at=excluded.applied_at,result=excluded.result,revision=school.config_packages.revision+1 returning revision into rev;
 insert into school.changes(company,actor,action,details) values(c,who,op,jsonb_build_object('code',key_in,'rows',jsonb_array_length(items),'revision',rev));
 return jsonb_build_object('results',results,'errors',0,'revision',rev);
end $$;
revoke all on function school.config_action(text,uuid,jsonb,uuid) from public,anon,authenticated;

create or replace function school.dispatch(op text,c uuid,p jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
 who uuid:=auth.uid(); access_role text; member_id uuid;
 label text:=btrim(p->>'name'); code_in text:=upper(btrim(p->>'code'));
 rules school.posting_rules;
 first_day date; last_day date; result jsonb:='{}'; student_no text;
begin
 if who is null or not exists(select from auth.users where id=who and not is_anonymous and email_confirmed_at is not null)
 then raise exception 'Sign in with a verified email'; end if;
 -- Discard obsolete fields from clients still open during rollout.
 p:=p-'branch';
 if jsonb_typeof(p->'payload')='object' then p:=jsonb_set(p,'{payload}',(p->'payload')-'branch'); end if;
 if op='companies' then
  return coalesce((select jsonb_agg(jsonb_build_object('id',x.id,'name',x.name) order by x.name)
   from school.companies x join school.members m on m.company=x.id where m.person=who),'[]');
 end if;
 if op='create' then
  perform pg_advisory_xact_lock(hashtextextended(who::text,0));
  if exists(select from school.members where person=who) then raise exception 'A workspace is already set up for your account'; end if;
  insert into school.companies(name) values(label) returning id into c;
  insert into school.members values(c,who,'Owner');
  first_day:=(p->>'starts')::date;
  insert into school.periods(company,starts,ends) values(c,first_day,(first_day+interval '1 year - 1 day')::date);
  insert into school.series(company,kind,prefix) values
   (c,'Student','STU'),(c,'Invoice','INV'),(c,'Receipt','REC'),(c,'Journal','GJ'),(c,'Reversal','REV');
  insert into school.accounts values
   (c,'110100','Cash in hand','Asset','Cash'),(c,'110200','Bank account','Asset','Bank'),
   (c,'110300','Trade receivables','Asset','Receivable'),(c,'110400','Staff advances','Asset','General'),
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
  if op='workspace' then
   return school.workspace(c,access_role)||jsonb_build_object(
    'finance',(select config||jsonb_build_object('revision',revision) from school.finance_settings where company=c and scope='company'),
    'personal',(select config||jsonb_build_object('revision',revision) from school.finance_settings where company=c and scope=who::text),
    'statements',
    coalesce((select jsonb_agg((to_jsonb(s)-'company')||jsonb_build_object('account',s.bank_no,'control',s.account) order by s.through_date desc,s.finished_at desc)
     from school.bank_statements s where s.company=c),'[]'::jsonb));
  end if;
  perform 1 from school.companies where id=c for update;
  select role into access_role from school.members where company=c and person=who;
  if access_role is null then raise exception 'No company access'; end if;
  select * into strict rules from school.posting_rules where company=c;
  if op in ('packages','package_read','package_save','package_validate','package_apply') then
   if access_role<>'Owner' then raise exception 'Only the owner can access configuration packages'; end if;
   return school.config_action(op,c,p,who);
  end if;
  if op in ('posting_rules','save_bank') then
   if access_role<>'Owner' then raise exception 'Only the owner can change accounting setup'; end if;
   if op='posting_rules' then
    update school.posting_rules set revision=revision+1,
     allow_from=nullif(p->>'allow_from','')::date,allow_to=nullif(p->>'allow_to','')::date,
     allow_future=(p->>'allow_future')::boolean,require_approval=(p->>'require_approval')::boolean,
     owner_reverse=(p->>'owner_reverse')::boolean,owner_reconcile=(p->>'owner_reconcile')::boolean,
     customer_terms=(p->>'customer_terms')::int,vendor_terms=(p->>'vendor_terms')::int
     where company=c and revision=(p->>'revision')::int returning to_jsonb(posting_rules) into result;
    if not found then raise exception 'Posting rules changed. Refresh before saving.'; end if;
   else result:=school.save_bank(c,p);
   end if;
   insert into school.changes(company,actor,action,details) values(c,who,op,p||result);return result;
  end if;
  if op in ('finance_setup','personalize') then
   if op='finance_setup' and access_role<>'Owner' then raise exception 'Only the owner can change shared finance settings'; end if;
   result:=school.configure_finance(c,who,p,op='finance_setup');
   insert into school.changes(company,actor,action,details) values(c,who,op,p||result);
   return result;
  end if;
  if access_role='Viewer' then raise exception 'Read-only access'; end if;
  if access_role='Accountant' then
   if op in ('post','batch_post') and rules.require_approval then raise exception 'Send the journal batch for owner approval'; end if;
   if op='post' and p->>'kind'='Reversal' and rules.owner_reverse then raise exception 'Only the owner can reverse entries'; end if;
   if op='bank_finish' and rules.owner_reconcile then raise exception 'Only the owner can finish reconciliation'; end if;
  end if;
  if op in ('bank_finish','bank_reopen') then
   result:=school.bank_action(c,p,who,access_role='Owner',op='bank_reopen');
   insert into school.changes(company,actor,action,details) values(c,who,op,result);
   return result;
  end if;
  if op in ('review','unreview') then
   result:=school.review_lines(c,who,p,op='unreview');
   insert into school.changes(company,actor,action,details) values(c,who,op,p||result);
   return result;
  end if;
  if op like 'batch_%' then return school.worksheet(op,c,p,who,access_role); end if;
  if op in ('preview','post') then return school.post(c,p,op='preview');
  elsif op in ('student','customer') then
   student_no:=school.allocate(c,case when op='student' then 'Student' else 'Customer' end);
   if not exists(select from school.posting_groups where company=c and party='Customer' and code=coalesce(p->>'group','TRADE-AR'))
    then raise exception 'Choose a customer posting group'; end if;
   insert into school.customers(company,number,name,posting_group,terms)
    values(c,student_no,label,coalesce(p->>'group','TRADE-AR'),coalesce((p->>'terms')::int,rules.customer_terms));
   if op='student' then
    insert into school.student_profiles values(c,student_no,btrim(p->>'grade'),btrim(p->>'session'));
   end if;
   result:=jsonb_build_object('number',student_no);
  elsif op='vendor' then
   if not exists(select from school.posting_groups where company=c and party='Vendor' and code=coalesce(p->>'group','TRADE-AP'))
    then raise exception 'Choose a vendor posting group'; end if;
   student_no:=school.allocate(c,'Vendor');
   insert into school.vendors values(c,student_no,label,coalesce(p->>'group','TRADE-AP'),coalesce((p->>'terms')::integer,rules.vendor_terms));
   result:=jsonb_build_object('number',student_no);
  elsif access_role<>'Owner' then raise exception 'Only the owner can change setup';
  elsif op='account_settings' then
   update school.accounts set name=label,subgroup=btrim(coalesce(p->>'subgroup','')),
    blocked=(p->>'blocked')::boolean,direct=case when purpose in ('Receivable','Payable','Bank') then false else (p->>'direct')::boolean end,
    review_mode=p->>'review_mode',revision=revision+1
   where company=c and code=code_in and revision=(p->>'revision')::int;
   if not found then raise exception 'Account changed. Refresh and try again.'; end if;
  elsif op='group' then
   if p->>'party' not in ('Customer','Vendor') or p->>'party' is null then raise exception 'Choose a party type'; end if;
   update school.accounts a set purpose=case when p->>'party'='Customer' then 'Receivable' else 'Payable' end
    where a.company=c and a.code=p->>'account'
    and a.category=case when p->>'party'='Customer' then 'Asset' else 'Liability' end
    and (a.purpose in ('Receivable','Payable') or (a.purpose='General' and not exists
      (select from school.entries e where e.company=c and e.account=a.code)));
   if not found then raise exception 'Use a matching control account or an unused general account'; end if;
   insert into school.posting_groups values(c,code_in,p->>'party',p->>'account',label);
  elsif op='assign' then
   if not exists(select from school.posting_groups where company=c and party=p->>'party' and code=p->>'group')
   then raise exception 'Invalid posting group'; end if;
   if p->>'party'='Vendor' then update school.vendors set posting_group=p->>'group' where company=c and number=p->>'number';
   else update school.customers set posting_group=p->>'group' where company=c and number=p->>'number'; end if;
   if not found then raise exception 'Unknown account'; end if;
  elsif op='account' then
   if p->>'purpose' in ('Receivable','Payable','Bank') then raise exception 'Use posting groups to designate a control account'; end if;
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
 insert into school.changes(company,actor,action,details) values(c,who,op,p||result);
 return result;
end $$;

notify pgrst,'reload schema';
