-- One set of books per school. Retain company membership and all journal audit history.
do $$
begin
 if exists(select 1 from school.branches group by company having count(*)>1) then
  raise exception 'Consolidate existing locations before upgrading';
 end if;
end $$;

drop view school.open_invoices;
alter table school.students drop column branch;
alter table school.documents drop column branch;
drop table school.branches;

create view school.open_invoices with (security_invoker=true) as
select i.company,i.number,i.student,i.posting_date,
 i.amount-coalesce(sum(r.amount) filter(where undo.number is null),0) as remaining,
 i.kind,pe.vendor_no,pe.account,pe.posting_group
from school.documents i
join school.party_entries pe on pe.company=i.company and pe.document=i.number
left join school.documents r on r.company=i.company and r.applies_to=i.number
left join school.documents undo on undo.company=r.company and undo.reverses=r.number
where i.kind in ('Invoice','Purchase') and not exists
 (select 1 from school.documents v where v.company=i.company and v.reverses=i.number)
group by i.company,i.number,pe.company,pe.document;
revoke all on school.open_invoices from public,anon,authenticated;

-- Clean up active worksheet data and settings. Leave historical audit event details intact.
update school.documents set request_body=request_body-'branch' where request_body?'branch';
update school.batches b set payload=payload-'branch',
 result=case when jsonb_typeof(result->'items')='array' then
  jsonb_set(result,'{items}',coalesce((select jsonb_agg(item-'branch' order by ord)
    from jsonb_array_elements(b.result->'items') with ordinality a(item,ord)),'[]'))
  else result end;
update school.finance_settings set config=jsonb_set(config-'branch','{shortcuts}',(config->'shortcuts')-'Branches')
 where scope<>'company';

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
 if t='Student' and debit then
  return body||jsonb_build_object('kind','Invoice','student',a,'due',nullif(r->>'due',''),
   'lines',jsonb_build_array(jsonb_build_object('fee',bal,'amount',amt)));
 elsif t='Vendor' and not debit then
  return body||jsonb_build_object('kind','Purchase','vendor',a,'external',r->>'external','due',nullif(r->>'due',''),
   'lines',jsonb_build_array(jsonb_build_object('account',bal,'amount',amt)));
 elsif t in ('Student','Vendor') then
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
 s text:=body->>'student'; note text:=btrim(body->>'memo');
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
  select x.posting_group,g.account into group_code,control from school.students x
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
  select i.student,i.vendor_no,i.account,i.posting_group into s,v,control,group_code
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
  s:=target.student;
  select pe.party,pe.vendor_no,pe.posting_group,pe.account,-pe.paise into active_party,v,group_code,control,delta
   from school.party_entries pe where pe.company=c and pe.document=ref;
  if active_party is null and exists(select from school.entries e join school.accounts a
    on a.company=e.company and a.code=e.account where e.company=c and e.document=ref and a.purpose in ('Receivable','Payable'))
  then raise exception 'Historical control journal has no subledger. Review in reconciliation.'; end if;
  select jsonb_agg(jsonb_build_object('account',account,'paise',-paise,'fee',fee) order by line_no)
   into rows_json from school.entries where company=c and document=ref;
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
   where a.blocked or (not a.direct and k in ('Journal','Purchase') and a.purpose not in ('Receivable','Payable'))
 ) then raise exception 'Account is blocked or does not allow direct posting'; end if;
 if preview then return result; end if;
 doc:=school.allocate(c,k);
 insert into school.documents(company,number,kind,posting_date,student,memo,amount,applies_to,reverses,posted_by,request_id,request_body)
 values(c,doc,k,d,s,note,total,case when k in ('Receipt','Payment') then ref end,case when k='Reversal' then ref end,auth.uid(),rid,body);
 insert into school.entries(company,document,line_no,account,paise,fee)
 select c,doc,ord,value->>'account',(value->>'paise')::bigint,value->>'fee'
 from jsonb_array_elements(rows_json) with ordinality as x(value,ord);
 if active_party is not null then
  insert into school.party_entries(company,document,party,student_no,vendor_no,posting_group,account,paise,due_date,external_no)
    values(c,doc,active_party,s,v,group_code,control,delta,due,ext);
 end if;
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
  if action_kind in ('Receipt','Payment') and coalesce(data->>'party','')='' then raise exception 'Choose a student or vendor'; end if;
  for row_item in select value from jsonb_array_elements(data->'rows') loop
   body:=jsonb_build_object('kind',action_kind,'date',data->>'date','memo',data->>'memo',
    'request',gen_random_uuid());
   if paired then
    body:=school.journal_voucher(data,row_item);
    source_no:=row_item->>'account';
    if row_item->>'type'='Bank Account' and not exists(select from school.accounts where company=c and code=source_no and purpose='Bank')
      then raise exception 'Choose a bank account'; end if;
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
    if row_item->>'type' in ('Student','Vendor') and coalesce(res->>'student',res->>'vendor') is distinct from source_no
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
 'students',coalesce((select jsonb_agg(x order by number) from school.students x where company=c),'[]'),
 'documents',coalesce((select jsonb_agg((to_jsonb(x)-'request_body'-'request_id')||
   jsonb_build_object('batch',(select batch from school.batch_documents bd where bd.company=c and bd.document=x.number),'vendor',pe.vendor_no,'control',pe.account,'movement',pe.paise,'posting_group',pe.posting_group,
    'external_no',pe.external_no,'due_date',pe.due_date,'remaining',i.remaining,'reversed_by',u.number,'lines',
    (select jsonb_agg(jsonb_build_object('account',e.account,'paise',e.paise,'fee',e.fee,
      'entry',r.entry_no,'review',r.review_id,'reviewer',r.reviewer,'reviewed_at',r.reviewed_at) order by e.line_no)
      from school.entries e join school.entry_registry r using(company,document,line_no) where e.company=c and e.document=x.number)) order by x.posted_at desc)
   from school.documents x left join school.party_entries pe on pe.company=c and pe.document=x.number
   left join school.open_invoices i on i.company=c and i.number=x.number
   left join school.documents u on u.company=c and u.reverses=x.number where x.company=c),'[]'),
 'members',case when access_role='Owner' then (select jsonb_agg(jsonb_build_object('email',u.email,'role',m.role) order by u.email)
  from school.members m join auth.users u on m.person=u.id where m.company=c) else '[]'::jsonb end)
$$;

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

create or replace function school.dispatch(op text,c uuid,p jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
 who uuid:=auth.uid(); access_role text; member_id uuid;
 label text:=btrim(p->>'name'); code_in text:=upper(btrim(p->>'code'));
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
   insert into school.students values(c,student_no,label,btrim(p->>'grade'),btrim(p->>'session'),coalesce(p->>'group','TRADE-AR'));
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
