-- Bank statements record clearing decisions only. No statement updates a G/L line.
create table school.bank_statements (
 company uuid not null, account text not null, id uuid not null,
 through_date date not null, opening bigint not null, closing bigint not null,
 book_balance bigint not null, cleared bigint[] not null, outstanding bigint[] not null,
 finished_by uuid not null, finished_at timestamptz not null default clock_timestamp(),
 reopened_by uuid, reopened_at timestamptz,
 primary key(company,id),
 foreign key(company,account) references school.accounts
);
create unique index bank_statement_dates on school.bank_statements(company,account,through_date)
 where reopened_at is null;
alter table school.bank_statements enable row level security;
revoke all on school.bank_statements from public,anon,authenticated;

-- The dispatcher serializes writes per company and checks membership.
create function school.bank_action(c uuid,p jsonb,actor uuid,owner_access boolean,reopen boolean)
returns jsonb language plpgsql set search_path='' as $$
declare
 bank_code text:=p->>'account'; cutoff date:=(p->>'through')::date;
 last_statement school.bank_statements;
 identifier uuid:=(p->>'id')::uuid;
 final_balance bigint:=(p->>'closing')::bigint;
 ids bigint[]; used bigint[]; pending bigint[]; matched integer; change_amount numeric; book numeric;
begin
 if not exists(select from school.accounts a where a.company=c and a.code=bank_code and a.purpose='Bank')
 then raise exception 'Choose a bank account'; end if;
 select * into last_statement from school.bank_statements s
  where s.company=c and s.account=bank_code and s.reopened_at is null order by through_date desc limit 1;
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
  where s.company=c and s.account=bank_code and s.reopened_at is null;
 select count(*) filter(where r.entry_no=any(ids) and not(r.entry_no=any(used))),
  coalesce(sum(e.paise) filter(where r.entry_no=any(ids)),0),coalesce(sum(e.paise),0),
  coalesce(array_agg(r.entry_no order by r.entry_no) filter(where not (r.entry_no=any(ids) or r.entry_no=any(used))),'{}')
  into matched,change_amount,book,pending
  from school.entry_registry r join school.entries e using(company,document,line_no)
  join school.documents d on d.company=e.company and d.number=e.document
  where e.company=c and e.account=bank_code and d.posting_date<=cutoff;
 if matched<>cardinality(ids) then raise exception 'A selected entry is duplicated, unavailable or already cleared'; end if;
 if book is distinct from (p->>'book')::bigint then raise exception 'Bank book changed. Refresh before finishing'; end if;
 if coalesce(last_statement.closing,0)+change_amount<>final_balance
 then raise exception 'The difference must be zero before finishing'; end if;
 insert into school.bank_statements(company,account,id,through_date,opening,closing,book_balance,cleared,outstanding,finished_by)
 values(c,bank_code,identifier,cutoff,coalesce(last_statement.closing,0),final_balance,book,ids,pending,actor);
 return jsonb_build_object('id',identifier);
end $$;
revoke all on function school.bank_action(uuid,jsonb,uuid,boolean,boolean) from public,anon,authenticated;

-- The same account can have different personal settings in each company.
create table school.finance_settings (
 company uuid not null references school.companies,
 scope text not null,
 revision int not null default 1,
 config jsonb not null,
 primary key(company,scope)
);
alter table school.finance_settings enable row level security;
revoke all on school.finance_settings from public,anon,authenticated;

create function school.configure_finance(c uuid,who uuid,p jsonb,shared boolean) returns jsonb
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
    select from school.accounts a where a.company=c and a.code=val and not a.blocked and a.direct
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
    or (select count(*) from school.accounts a where a.company=c and a.code in (t->>'debit',t->>'credit')
        and not a.blocked and a.direct and a.purpose not in ('Payable','Receivable'))<>2
    then raise exception 'Give each template a name and two different direct posting accounts'; end if;
  end loop;
  if exists(select 1 from jsonb_array_elements(cfg->'templates') item group by lower(btrim(item->>'name')) having count(*)>1)
    then raise exception 'Template names must be unique'; end if;
  cfg:=jsonb_build_object('bank',coalesce(cfg->>'bank',''),'expense',coalesce(cfg->>'expense',''),'income',coalesce(cfg->>'income',''),
    'statement',coalesce(cfg->>'statement','Income & Expenditure'),'result',coalesce(cfg->>'result','Surplus / (deficit)'),
    'incomeLabel',coalesce(cfg->>'incomeLabel','Income'),'expenseLabel',coalesce(cfg->>'expenseLabel','Expenses'),
    'templates',coalesce(cfg->'templates','[]'::jsonb));
 else
  if coalesce(cfg->>'branch','')<>'' and not exists(select from school.branches where company=c and code=cfg->>'branch')
   then raise exception 'Choose an existing branch'; end if;
  foreach k in array array['shortcuts','sections','watch'] loop
   if jsonb_typeof(cfg->k) is distinct from 'array' or jsonb_array_length(cfg->k)>50 or
    exists(select from jsonb_array_elements(cfg->k) x where jsonb_typeof(x)<>'string') then raise exception 'Invalid preferences'; end if;
  end loop;
  cfg:=jsonb_build_object('branch',coalesce(cfg->>'branch',''),'period',coalesce(cfg->>'period','Financial year'),
    'shortcuts',cfg->'shortcuts','sections',cfg->'sections','watch',cfg->'watch');
 end if;
 insert into school.finance_settings(company,scope,config) values(c,key_in,cfg)
 on conflict(company,scope) do update set config=excluded.config,revision=school.finance_settings.revision+1
 returning revision into rev;
 return jsonb_build_object('revision',rev);
end $$;
revoke all on function school.configure_finance(uuid,uuid,jsonb,boolean) from public,anon,authenticated;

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
  if op='workspace' then
   return school.workspace(c,access_role)||jsonb_build_object(
    'finance',(select config||jsonb_build_object('revision',revision) from school.finance_settings where company=c and scope='company'),
    'personal',(select config||jsonb_build_object('revision',revision) from school.finance_settings where company=c and scope=who::text),
    'statements',
    coalesce((select jsonb_agg(to_jsonb(s)-'company' order by s.through_date desc,s.finished_at desc)
     from school.bank_statements s where s.company=c),'[]'::jsonb));
  end if;
  perform 1 from school.companies where id=c for update;
  select role into access_role from school.members where company=c and person=who;
  if access_role is null then raise exception 'No company access'; end if;
  if op in ('finance_setup','personalize') then
   if op='finance_setup' and access_role<>'Owner' then raise exception 'Only the owner can change shared finance settings'; end if;
   result:=school.configure_finance(c,who,p,op='finance_setup');
   insert into school.changes(company,actor,action,details) values(c,who,op,p||result);
   return result;
  end if;
  if access_role='Viewer' then raise exception 'Read-only access'; end if;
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
  elsif op='account_settings' then
   update school.accounts set name=label,subgroup=btrim(coalesce(p->>'subgroup','')),
    blocked=(p->>'blocked')::boolean,direct=case when purpose in ('Receivable','Payable') then false else (p->>'direct')::boolean end,
    review_mode=p->>'review_mode',revision=revision+1
   where company=c and code=code_in and revision=(p->>'revision')::int;
   if not found then raise exception 'Account changed. Refresh and try again.'; end if;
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
