-- Control accounts start locked. Only an explicit owner edit permits G/L-only journals.
set local lock_timeout='3s';
alter table school.accounts drop constraint no_direct_controls,
 add column direct_side text not null default 'Both' check (direct_side in ('Both','Debit','Credit')),
 add column direct_owner boolean not null default true;
alter table school.entries add column direct_control boolean not null default false;

CREATE OR REPLACE FUNCTION school.control_flags()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
begin
 if new.purpose in ('Bank','Receivable','Payable') and (tg_op='INSERT' or old.purpose is distinct from new.purpose) then new.direct:=false; end if;
 return new;
end $function$;

CREATE OR REPLACE FUNCTION school.dispatch(op text, c uuid, p jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
 who uuid:=auth.uid(); access_role text; member_id uuid;
 label text:=btrim(p->>'name'); code_in text:=upper(btrim(p->>'code'));
 rules school.posting_rules; duplicate_no text; review_key text;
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
  if op='book_review' then
   if (p->>'through')::date is null then raise exception 'A review date is required'; end if;
   return school.book_review(c,(p->>'through')::date);
  end if;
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
  if op in ('preview','post') then
   -- Return an earlier successful request unchanged, even when it settled
   -- the invoice or closed the last balance.
   if exists(select from school.documents where company=c and request_id=(p->>'request')::uuid)
    then return school.post(c,p,op='preview'); end if;
   result:=school.post(c,p,true);
   duplicate_no:=school.similar_document(c,p,result);
   -- A comparison token, not an authorisation credential. The posting rules
   -- and all line validations are independently re-run under the company lock.
   review_key:=md5(jsonb_build_array(c,p-array['expectedControl','expectedImpact','review_key','confirm_duplicate'],result,duplicate_no)::text);
   if op='preview' then
    return result||jsonb_build_object('review_key',review_key,'duplicate',duplicate_no);
   end if;
   if p?'review_key' and (p->>'review_key') is distinct from review_key then
     raise exception 'Posting details changed after preview. Edit and preview this document again.';
   end if;
   if duplicate_no is not null and (p->>'confirm_duplicate') is distinct from duplicate_no then
     raise exception 'This looks like %. Preview and confirm the duplicate before posting.',duplicate_no;
   end if;
   return school.post(c,p,false);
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
    blocked=(p->>'blocked')::boolean,direct=(p->>'direct')::boolean,
    direct_side=coalesce(p->>'direct_side',direct_side),
    direct_owner=coalesce((p->>'direct_owner')::boolean,direct_owner),
    review_mode=p->>'review_mode',revision=revision+1
   where company=c and code=code_in and revision=(p->>'revision')::int;
   if not found then raise exception 'Account changed. Refresh and try again.'; end if;
  elsif op='group' then
   if p->>'party' not in ('Customer','Vendor') or p->>'party' is null then raise exception 'Choose a party type'; end if;
   update school.accounts a set revision=revision+1,purpose=case when p->>'party'='Customer' then 'Receivable' else 'Payable' end
    where a.company=c and not a.blocked and a.code=p->>'account'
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
   select ends into last_day from school.periods where company=c and starts=(p->>'starts')::date;
   if not found then raise exception 'Unknown accounting period'; end if;
   if (p->>'closed')::boolean then
    result:=school.book_review(c,last_day);
    if p?'review' and p->'review' is distinct from result then
     raise exception 'Entries changed since the last review. Refresh and check the totals before closing.';
    end if;
    if not (result->>'can_close')::boolean then
     raise exception 'Accounting Review found unresolved ledger differences through %. Resolve them before closing.',last_day;
    end if;
    result:=jsonb_build_object('documents',result->'documents','debits',result->'debits','credits',result->'credits');
   end if;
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
end $function$;

CREATE OR REPLACE FUNCTION school.workspace(c uuid, access_role text)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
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
    'external_no',pe.external_no,'due_date',pe.due_date,'remaining',i.remaining,'reversed_by',u.number,
       'reversed',(x.reverses is not null or u.number is not null),'lines',
    (select jsonb_agg(jsonb_build_object('account',e.account,'paise',e.paise,'fee',e.fee,
      'bank_no',be.bank_no,'bank_group',be.posting_group,'direct_control',e.direct_control,'bank_amount',be.paise,'entry',r.entry_no,'review',r.review_id,'reviewer',r.reviewer,'reviewed_at',r.reviewed_at) order by e.line_no)
      from school.entries e join school.entry_registry r using(company,document,line_no) left join school.bank_entries be using(company,document,line_no) where e.company=c and e.document=x.number)) order by x.posted_at desc)
   from school.documents x left join school.party_entries pe on pe.company=c and pe.document=x.number
   left join school.open_invoices i on i.company=c and i.number=x.number
   left join school.documents u on u.company=c and u.reverses=x.number where x.company=c),'[]'),
 'members',case when access_role='Owner' then (select jsonb_agg(jsonb_build_object('email',u.email,'role',m.role) order by u.email)
  from school.members m join auth.users u on m.person=u.id where m.company=c) else '[]'::jsonb end)
$function$;

CREATE OR REPLACE FUNCTION school.worksheet(op text, c uuid, p jsonb, actor uuid, access_role text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
 b school.batches; bid uuid:=(p->>'id')::uuid; data jsonb:=p->'payload';
 action_kind text; row_item jsonb; body jsonb; res jsonb; results jsonb:='[]';
 source_no text; titles text:=btrim(data->>'title'); doc_no text; gross bigint:=0; seen text[]:='{}';
 signatures jsonb[]:='{}'; signature jsonb; duplicate_no text; earlier integer;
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
  update school.batches set state='Open',submitted_by=null,approval_snapshot=null,revision=revision+1,changed_at=now()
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
    -- Keep the saved row in the user's orientation. Resolve a balancing party
    -- on its own side before applying the standard posting and application checks.
    if row_item->>'balType' in ('Customer','Vendor') then
     if coalesce(row_item->>'type','') not in ('G/L Account','Bank Account')
       then raise exception 'Use one customer or vendor per journal line'; end if;
     row_item:=row_item||jsonb_build_object('type',row_item->>'balType','account',row_item->>'bal',
        'balType',row_item->>'type','bal',row_item->>'account',
        'side',case row_item->>'side' when 'Credit' then 'Debit' when 'Debit' then 'Credit' end);
    end if;
    if row_item?'balType' and row_item->>'type'<>'Student' and (
      coalesce(row_item->>'balType','') not in ('G/L Account','Bank Account') or
      (row_item->>'balType'='Bank Account') <> exists(select from school.posting_options
          where company=c and code=row_item->>'bal' and bank_no is not null))
    then raise exception 'Check the balancing account type and number'; end if;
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
   -- Compare the whole voucher and prefer the earlier row for an intra-batch match.
   -- During final posting exclude the number just created in this transaction.
   if body->>'kind' in ('Journal','Invoice','Receipt','Payment') then
    signature:=jsonb_build_array(body->>'kind',(body->>'date')::date,lower(btrim(body->>'memo')),
      res->'amount',res->>'student',res->>'vendor',res#>>'{application,number}',school.economic_lines(res));
    earlier:=array_position(signatures,signature);
    duplicate_no:=case when earlier is not null then 'Row '||earlier else school.similar_document(c,body,res) end;
    if duplicate_no is not null then
     res:=res||jsonb_build_object('duplicate',duplicate_no);
     if op='batch_post' and p->'confirm_duplicates' is distinct from 'true'::jsonb then
      raise exception 'Possible duplicate of %. Review and confirm the matching rows before posting.',duplicate_no;
     end if;
    end if;
   else signature:=null;
   end if;
   signatures:=array_append(signatures,signature);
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
  -- A change after submission must go back to the preparer for review.
  if b.state='Pending Approval' and b.approval_snapshot is distinct from
    (select jsonb_agg(item-'number' order by ord) from jsonb_array_elements(results) with ordinality e(item,ord)) then
   raise exception 'Submitted posting details have changed. Reopen this batch and submit it again.';
  end if;
  if op='batch_post' then
   if (select jsonb_agg(item-'number' order by ord) from jsonb_array_elements(results) with ordinality e(item,ord))
    is distinct from p->'preview' then raise exception 'Posting details changed. Preview again.'; end if;
   update school.batches set state='Posted',changed_at=now(),posted_by=actor,revision=revision+1,
     result=jsonb_build_object('items',results,'amount',gross) where company=c and id=bid returning * into b;
  elsif op='batch_submit' then
   update school.batches set state='Pending Approval',submitted_by=actor,approval_snapshot=results,revision=revision+1,changed_at=now()
     where company=c and id=bid returning * into b;
  else return jsonb_build_object('items',results,'amount',gross); end if;
 else raise exception 'Invalid worksheet action'; end if;
 insert into school.changes(company,actor,action,details) values(c,actor,op,jsonb_build_object('id',bid,'revision',b.revision));
 if op='batch_post' then return jsonb_build_object('items',results,'amount',gross); end if;
 return to_jsonb(b);
end $function$;

CREATE OR REPLACE FUNCTION school.journal_voucher(data jsonb, r jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
 t text:=r->>'type'; debit boolean:=(r->>'side')='Debit';
 a text:=r->>'account'; bal text:=r->>'bal'; amt text:=r->>'amount';
 body jsonb:=jsonb_build_object('date',coalesce(nullif(r->>'date',''),data->>'date'),
   'memo',coalesce(nullif(btrim(r->>'memo'),''),data->>'memo'),
   'request',gen_random_uuid());
begin
 if debit is null or r->>'side' not in ('Debit','Credit') or coalesce(a,'')='' or coalesce(bal,'')=''
  then raise exception 'Enter both accounts and a debit or credit'; end if;
 if r->'partyJournal'='true'::jsonb then
  if t not in ('Customer','Vendor') or coalesce(r->>'reference','')<>'' or coalesce(r->>'due','')<>'' or coalesce(r->>'external','')<>''
   then raise exception 'Use a customer or vendor journal without invoice fields'; end if;
  return body||jsonb_build_object('kind','Journal','journal_party',t,'party_no',a,'party_side',r->>'side','account',bal,'amount',amt);
 elsif t='Customer' and debit then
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
end $function$;

CREATE OR REPLACE FUNCTION school.build_posting(c uuid, body jsonb, preview boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
 k text:=body->>'kind'; d date:=(body->>'date')::date;
 s text:=coalesce(body->>'customer',body->>'student'); note text:=btrim(body->>'memo');
 ref text:=body->>'reference'; target school.documents; prior school.documents;
 rid uuid:=(body->>'request')::uuid; doc text;
 control text; group_code text; v text; delta bigint; due date; ext text; days integer;
 rules school.posting_rules; dest school.posting_options; school_bill boolean:=body?'student';
 active_party text; acct text; item jsonb; amt bigint; total bigint; net bigint;
 rows_json jsonb:='[]'; result jsonb; impact jsonb;
 face bigint; available bigint; remaining_now bigint;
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
  select i.customer_no,i.vendor_no,i.account,i.posting_group,h.amount,i.remaining
    into s,v,control,group_code,face,remaining_now
   from school.open_invoices i join school.documents h on h.company=i.company and h.number=i.number where i.company=c and i.number=ref and i.remaining>=amt and i.posting_date<=d
   and i.kind=case when k='Receipt' then 'Invoice' else 'Purchase' end;
  if not found then raise exception 'Invoice unavailable, amount exceeds balance or date precedes invoice'; end if;
  available:=school.settlement_capacity(c,ref,d,face);
  if amt>available then
   raise exception 'Applying this amount on % would overpay % before a later reversal. Maximum available on this date is INR %.',d,ref,round(available::numeric/100,2);
  end if;
  select * into dest from school.posting_options where company=c and code=acct and purpose in ('Cash','Bank');
  if not found then raise exception 'Choose a cash or bank account'; end if;
  active_party:=case when k='Receipt' then 'Customer' else 'Vendor' end;
  delta:=case when k='Receipt' then -amt else amt end;
  rows_json:=jsonb_build_array(jsonb_build_object('account',dest.account,'paise',-delta,'bank_no',dest.bank_no,'bank_group',dest.posting_group),
                               jsonb_build_object('account',control,'paise',delta));
 elsif k='Journal' and body?'journal_party' then
  -- Standalone party adjustment. Never allocate an invoice implicitly.
  active_party:=body->>'journal_party'; s:=null;
  amt:=school.amount(body->>'amount');
  delta:=case body->>'party_side' when 'Debit' then amt when 'Credit' then -amt end;
  if delta is null or body ?| array['lines','reference','student','customer','vendor'] then
   raise exception 'Invalid party journal'; end if;
  if active_party='Customer' then
   s:=body->>'party_no';
   select x.posting_group,g.account into group_code,control from school.customers x
    join school.posting_groups g on g.company=x.company and g.code=x.posting_group and g.party='Customer'
    where x.company=c and x.number=s;
  elsif active_party='Vendor' then
   v:=body->>'party_no';
   select x.posting_group,g.account into group_code,control from school.vendors x
    join school.posting_groups g on g.company=x.company and g.code=x.posting_group and g.party='Vendor'
    where x.company=c and x.number=v;
  end if;
  if control is null then raise exception 'Choose a customer or vendor with a posting group'; end if;
  select * into dest from school.posting_options where company=c and code=body->>'account';
  if not found then raise exception 'Select a non-control G/L account or bank account'; end if;
  rows_json:=jsonb_build_array(jsonb_build_object('account',dest.account,'paise',-delta,'bank_no',dest.bank_no,'bank_group',dest.posting_group),
                               jsonb_build_object('account',control,'paise',delta));
 elsif k='Journal' then
  s:=null;
  for item in select value from jsonb_array_elements(body->'lines') loop
   acct:=item->>'account'; amt:=school.amount(item->>'amount');
   select * into dest from school.posting_options where company=c and code=acct
    union all select company,code,category,purpose,code,null::text,null::text from school.accounts
     where company=c and code=acct and purpose in ('Receivable','Payable','Bank') and direct and not blocked;
   if not found then
    if exists(select from school.accounts where company=c and code=acct and purpose in ('Cash','General')) then raise exception 'Account is blocked or does not allow direct posting'; end if;
    raise exception 'Select a direct posting account or a bank account number'; end if;
   if item->>'side'='Credit' then amt:=-amt;
   elsif item->>'side' is distinct from 'Debit' then raise exception 'Invalid posting side'; end if;
   if dest.bank_no is null and dest.purpose in ('Receivable','Payable','Bank') then
    if exists(select from school.accounts a where a.company=c and a.code=acct and a.direct_owner)
       and not exists(select from school.members m where m.company=c and m.person=auth.uid() and m.role='Owner')
     then raise exception 'Only an owner may post directly to control account %',acct; end if;
    if exists(select from school.accounts a where a.company=c and a.code=acct and a.direct_side not in ('Both',item->>'side'))
     then raise exception 'Direct % posting is disabled for control account %',item->>'side',acct; end if;
   end if;
   rows_json:=rows_json||(jsonb_build_object('account',dest.account,'paise',amt,'bank_no',dest.bank_no,'bank_group',dest.posting_group)
    ||case when dest.bank_no is null and dest.purpose in ('Receivable','Payable','Bank') then '{"direct_control":true}'::jsonb else '{}'::jsonb end);
  end loop;
  if (select count(distinct coalesce(x->>'bank_no',x->>'account')) from jsonb_array_elements(rows_json) x)=1 then raise exception 'Select different posting accounts'; end if;
 elsif k='Reversal' then
  if body ?| array['lines','amount','account','customer','student','vendor'] then
   raise exception 'Reversal lines must come from the original document';
  end if;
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
  then
   if not school.unlinked_control_journal(c,ref) then
    raise exception 'Missing party entry on %. Restore the customer or vendor link before reversing.',ref;
   end if;
   -- Use the same sign convention as Control Account Reconciliation at this date.
   with controls as (
    select e.account,a.purpose,case when a.purpose='Payable' then -1 else 1 end factor,
     sum(e.paise) original
    from school.entries e join school.accounts a on e.company=a.company and e.account=a.code
    where e.company=c and e.document=ref and a.purpose in ('Payable','Receivable')
    group by e.account,a.purpose
   ), balances as (
    select t.*,
     (select coalesce(sum(l.paise),0) from school.entries l join school.documents h
       on h.company=l.company and h.number=l.document
       where l.company=c and l.account=t.account and h.posting_date<=d)
     - (select coalesce(sum(p.paise),0) from school.party_entries p join school.documents h
       on h.company=p.company and h.number=p.document
       where p.company=c and p.account=t.account and h.posting_date<=d) gap
    from controls t
   )
   select jsonb_agg(jsonb_build_object('account',account,'purpose',purpose,
     'before',factor*gap,'after',factor*(gap-original)) order by account)
    into impact from balances;
   if body?'expectedImpact' and body->'expectedImpact' is distinct from impact then
    raise exception 'Reconciliation changed. Choose Edit and preview the reversal again.';
   end if;
  end if;
  select jsonb_agg(jsonb_build_object('account',e.account,'paise',-e.paise,'fee',e.fee,'bank_no',be.bank_no,'bank_group',be.posting_group)
    ||case when e.direct_control then '{"direct_control":true}'::jsonb else '{}'::jsonb end order by e.line_no)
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
 if impact is not null then result:=result||jsonb_build_object('control_impact',impact); end if;
 if k in ('Receipt','Payment') then
  result:=result||jsonb_build_object('application',jsonb_build_object('number',ref,'original',face,
   'before',remaining_now,'available',available,'after',remaining_now-amt));
 end if;
 if preview then return result; end if;
 doc:=school.allocate(c,k);
 insert into school.documents(company,number,kind,posting_date,customer_no,memo,amount,applies_to,reverses,posted_by,request_id,request_body)
 values(c,doc,k,d,s,note,total,case when k in ('Receipt','Payment') then ref end,case when k='Reversal' then ref end,auth.uid(),rid,body);
 insert into school.entries(company,document,line_no,account,paise,fee,direct_control)
 select c,doc,ord,value->>'account',(value->>'paise')::bigint,value->>'fee',coalesce((value->>'direct_control')::boolean,false)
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
end $function$;

CREATE OR REPLACE FUNCTION school.validate_posted(c uuid, doc text)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare v school.documents; net numeric; debits numeric; legacy boolean:=false;
begin
 select * into strict v from school.documents where company=c and number=doc;
 -- For historical trade controls, prove the entire new document is an exact inverse.
 if v.kind='Reversal' and school.unlinked_control_journal(c,v.reverses) then
  if v.customer_no is not null or v.applies_to is not null
   or exists(select from school.party_entries where company=c and document=doc)
   or not exists(select from school.documents d where d.company=c and d.number=v.reverses
      and d.amount=v.amount and d.posting_date<=v.posting_date)
   or exists (
    with lines as (
     select e.document,e.line_no,e.account,e.paise,e.fee,b.bank_no,b.posting_group
     from school.entries e left join school.bank_entries b using(company,document,line_no)
     where e.company=c and e.document in (doc,v.reverses)
    )
    select from (select * from lines where document=v.reverses) src
     full join (select * from lines where document=doc) rev using(line_no)
    where src.document is null or rev.document is null or
     (src.account,src.paise,src.fee,src.bank_no,src.posting_group) is distinct from
     (rev.account,-rev.paise,rev.fee,rev.bank_no,rev.posting_group)
   ) then raise exception 'Historical reversal must exactly offset the original journal'; end if;
  legacy:=true;
 end if;
 select sum(paise),sum(greatest(paise,0)) into net,debits from school.entries where company=v.company and document=v.number;
 if net is distinct from 0 or debits is distinct from v.amount or
 exists(select from school.entries e join school.accounts a on a.company=e.company and a.code=e.account
  left join school.bank_entries b on b.company=e.company and b.document=e.document and b.line_no=e.line_no
  left join school.party_entries p on p.company=e.company and p.document=e.document and p.account=e.account and p.paise=e.paise
  where e.company=v.company and e.document=v.number and
  case when e.direct_control then not (
    a.purpose in ('Receivable','Payable','Bank') and b.bank_no is null
    and not exists(select from school.party_entries q where q.company=e.company and q.document=e.document)
    and ((v.kind='Journal' and a.direct and not a.blocked
         and a.direct_side in ('Both',case when e.paise>0 then 'Debit' else 'Credit' end)
         and (not a.direct_owner or exists(select from school.members m where m.company=e.company and m.person=v.posted_by and m.role='Owner')))
        or (v.kind='Reversal' and exists(
      select from school.entries src where src.company=e.company and src.document=v.reverses
      and src.line_no=e.line_no and src.direct_control and src.account=e.account and src.paise=-e.paise)))
  ) else ((a.purpose='Bank' and b.bank_no is null) or (a.purpose in ('Receivable','Payable') and p.party is null and not legacy)) end)
 then raise exception 'G/L and subledger lines do not balance'; end if;
end $function$;

create or replace function school.posted_lines(c uuid, doc text, direction integer) returns jsonb
language sql stable set search_path='' as $$
 select jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
   'account',e.account,'paise',direction*e.paise,'fee',e.fee,'direct_control',nullif(e.direct_control,false),
   'bank_no',b.bank_no,'bank_group',b.posting_group)) order by e.line_no)
 from school.entries e left join school.bank_entries b using(company,document,line_no)
 where e.company=c and e.document=doc
$$;

CREATE OR REPLACE FUNCTION school.check_posting_receipt()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
 c uuid:=new.company; doc text:=new.document; d school.documents; src school.documents;
 p school.party_entries; original school.party_entries; lines jsonb;
begin
 select * into strict d from school.documents where company=c and number=doc;
 perform school.validate_posted(c,doc);
 lines:=school.posted_lines(c,doc,1);
 if new.result->>'number' is distinct from doc
    or new.result->'amount' is distinct from to_jsonb(d.amount)
    or jsonb_strip_nulls(new.result->'lines') is distinct from lines
    or jsonb_array_length(lines) not between 2 and 100
    or (select count(*) from school.entry_registry where company=c and document=doc)<>jsonb_array_length(lines)
    or exists(select from school.entries where company=c and document=doc
              and line_no not between 1 and jsonb_array_length(lines))
 then raise exception 'Posting result does not match the registered G/L lines'; end if;

 select * into p from school.party_entries where company=c and document=doc;
 if (d.kind in ('Receipt','Payment'))<>(d.applies_to is not null)
    or (d.kind in ('Invoice','Purchase','Payment','Receipt') and p.party is null)
    or (d.kind='Journal' and (d.request_body?'journal_party') is distinct from (p.party is not null))
    or (d.kind='Journal' and p.party is not null and
        (d.request_body->>'journal_party',d.request_body->>'party_no',case d.request_body->>'party_side' when 'Debit' then d.amount when 'Credit' then -d.amount end)
        is distinct from (p.party,coalesce(p.customer_no,p.vendor_no),p.paise))
    or (d.kind in ('Invoice','Receipt') and p.party<>'Customer')
    or (d.kind in ('Purchase','Payment') and p.party<>'Vendor')
    or (d.kind in ('Invoice','Payment') and p.paise<>d.amount)
    or (d.kind in ('Purchase','Receipt') and p.paise<>-d.amount)
    or (d.customer_no,new.result->>'student',new.result->>'vendor',new.result->>'control',new.result->>'posting_group')
       is distinct from (p.customer_no,p.customer_no,p.vendor_no,p.account,p.posting_group)
    or (p.party is not null and 1<>(select count(*) from school.entries e
         join school.accounts a on a.company=e.company and a.code=e.account
         where e.company=c and e.document=doc and e.account=p.account and e.paise=p.paise
         and a.purpose=case p.party when 'Customer' then 'Receivable' else 'Payable' end))
 then raise exception 'Posting does not match its customer or vendor ledger'; end if;

 if d.applies_to is not null then
  select * into strict src from school.documents where company=c and number=d.applies_to;
  select * into strict original from school.party_entries where company=c and document=d.applies_to;
  -- The new application is already included in the dated capacity calculation.
  if src.kind<>(case when d.kind='Receipt' then 'Invoice' else 'Purchase' end)
     or src.posting_date>d.posting_date
     or exists(select from school.documents where company=c and reverses=d.applies_to)
     or (p.customer_no,p.vendor_no,p.account,p.posting_group) is distinct from
        (original.customer_no,original.vendor_no,original.account,original.posting_group)
     or new.result#>>'{application,number}' is distinct from d.applies_to
     or school.settlement_capacity(c,d.applies_to,d.posting_date,src.amount)<0
  then raise exception 'Invalid settlement or insufficient invoice balance'; end if;
 elsif d.kind='Reversal' then
  select * into strict src from school.documents where company=c and number=d.reverses;
  select * into original from school.party_entries where company=c and document=d.reverses;
  if src.kind='Reversal' or src.posting_date>d.posting_date or src.document_no<>d.document_no
     or lines is distinct from school.posted_lines(c,d.reverses,-1)
     or (p.party,p.customer_no,p.vendor_no,p.account,p.posting_group,p.paise) is distinct from
        (original.party,original.customer_no,original.vendor_no,original.account,original.posting_group,-original.paise)
     or exists(select from school.documents a where a.company=c and a.applies_to=d.reverses
               and not exists(select from school.documents r where r.company=c and r.reverses=a.number
                              and r.posting_date<=d.posting_date))
  then raise exception 'Reversal must offset the original document and all related ledgers'; end if;
 end if;
 return new;
end $function$;

CREATE OR REPLACE FUNCTION school.book_review(c uuid, cutoff date)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
with docs as materialized (
 select * from school.documents where company=c and posting_date<=cutoff
), lines as materialized (
 select e.document,e.line_no,e.account,e.paise,e.fee,e.direct_control,a.purpose,b.bank_no,b.posting_group,b.paise bank_amount,
  g.entry_no from school.entries e join docs d on d.number=e.document
  join school.accounts a on a.company=e.company and a.code=e.account
  left join school.bank_entries b on b.company=e.company and b.document=e.document and b.line_no=e.line_no
  left join school.entry_registry g on g.company=e.company and g.document=e.document and g.line_no=e.line_no where e.company=c
), parties as materialized (
 select p.* from school.party_entries p join docs d on d.number=p.document where p.company=c
), totals as (
 select d.number,d.amount,coalesce(sum(greatest(l.paise,0)),0) dr,coalesce(-sum(least(l.paise,0)),0) cr,
  count(l.line_no) n,count(l.entry_no) registered
 from docs d left join lines l on l.document=d.number group by d.number,d.amount
), applications as (
 select a.applies_to invoice,a.posting_date,a.amount change from docs a where a.applies_to is not null
 union all
 select a.applies_to,r.posting_date,-a.amount from docs a join docs r on r.reverses=a.number where a.applies_to is not null
), timeline as (
 select invoice,posting_date,sum(sum(change)) over(partition by invoice order by posting_date) paid
 from applications group by invoice,posting_date
), open_items as (
 select d.number,p.account,d.amount-coalesce(x.paid,0) remaining
 from docs d join parties p on p.document=d.number
 left join (select invoice,sum(change) paid from applications group by invoice) x on x.invoice=d.number
 where d.kind in ('Purchase','Invoice') and not exists(select from docs r where r.reverses=d.number)
), adjustments as (
 select d.number,p.account,case when p.party='Vendor' then -p.paise else p.paise end movement
 from docs d join parties p on p.document=d.number
 where d.kind='Journal' and not exists(select from docs r where r.reverses=d.number)
), balances as (
 select a.code,a.name,a.purpose,
 coalesce((select sum(l.paise) from lines l where l.account=a.code),0)*f.sign gl,
 (case when a.purpose='Bank' then coalesce((select sum(l.bank_amount) from lines l where l.account=a.code),0)
 else coalesce((select sum(p.paise) from parties p where p.account=a.code),0) end)*f.sign ledger,
 case when a.purpose<>'Bank' then coalesce((select sum(i.remaining) from open_items i where i.account=a.code),0) end outstanding,
 case when a.purpose<>'Bank' then coalesce((select sum(j.movement) from adjustments j where j.account=a.code),0) end adjustments
 from school.accounts a cross join lateral (select case when a.purpose='Payable' then -1 else 1 end sign) f
 where a.company=c and a.purpose in ('Payable','Receivable','Bank')
), statement_rows as (
 select s.*,lag(s.closing,1,0::bigint) over(partition by s.bank_no order by s.through_date) previous
 from school.bank_statements s where s.company=c and s.through_date<=cutoff and s.reopened_at is null
), cleared as (
 select s.bank_no,s.id,s.through_date,n.no,l.document,l.paise,d.posting_date,
 count(*) over(partition by n.no) uses
 from statement_rows s cross join lateral unnest(s.cleared) n(no)
 left join lines l on l.entry_no=n.no and l.bank_no=s.bank_no left join docs d on d.number=l.document
), mirrors as (
 select r.number,src.number original
 from docs r join docs src on src.number=r.reverses
 where r.kind='Reversal' and src.kind<>'Reversal' and r.posting_date>=src.posting_date and r.amount=src.amount
 and not exists(
  select from (select * from lines where document=src.number) a full join
  (select * from lines where document=r.number) b using(line_no)
  where a.document is null or b.document is null or
  (a.account,a.paise,a.fee,a.bank_no,a.posting_group,a.direct_control) is distinct from (b.account,-b.paise,b.fee,b.bank_no,b.posting_group,b.direct_control)
 )
), cancelled as (
 select m.* from mirrors m join docs src on src.number=m.original
 where src.kind='Journal' and not exists(select from parties p where p.document in(m.original,m.number))
), faults as (
 select 'Journal totals' area,number document,null::text account,'Debits, credits, header amount or entry count disagree' reason
 from totals where dr<>cr or dr<>amount or n<2 or registered<>n
 union all
 select 'Control entry',l.document,l.account,case when l.direct_control then 'Direct G/L journal without a party movement' else 'No matching customer or vendor movement' end from lines l
 where l.purpose in ('Receivable','Payable')
 and not exists(select from parties p where p.document=l.document and p.account=l.account and p.paise=l.paise)
 and not exists(select from cancelled x where l.document in(x.original,x.number))
 union all
 select 'Party ledger',d.number,p.account,'Party, amount or control line differs from its document' from docs d
 left join parties p on p.document=d.number
 where (d.kind in ('Receipt','Payment','Invoice','Purchase') and p.document is null)
 or (p.document is not null and (abs(p.paise)<>d.amount or d.customer_no is distinct from p.customer_no
 or (d.kind in ('Invoice','Receipt') and p.party<>'Customer') or (d.kind in ('Purchase','Payment') and p.party<>'Vendor')
 or (d.kind in ('Invoice','Payment') and p.paise<0) or (d.kind in ('Purchase','Receipt') and p.paise>0)
 or (select count(*) from lines l where l.document=d.number and l.account=p.account and l.paise=p.paise)<>1))
 union all
 select 'Application',d.number,p.account,'Payment or receipt does not match the invoice, party, date or posting group'
 from docs d left join docs i on i.number=d.applies_to left join parties p on p.document=d.number
 left join parties q on q.document=i.number
 where d.kind in ('Receipt','Payment') and (i.number is null or d.posting_date<i.posting_date
 or i.kind<>case when d.kind='Receipt' then 'Invoice' else 'Purchase' end
 or (p.customer_no,p.vendor_no,p.account,p.posting_group) is distinct from (q.customer_no,q.vendor_no,q.account,q.posting_group)
 or (exists(select from docs v where v.reverses=i.number) and not exists(select from docs u where u.reverses=d.number)))
 union all
 select distinct 'Application',i.number,null,'Applications exceeded invoice amount at a posting date'
 from timeline x join docs i on i.number=x.invoice where x.paid>i.amount or x.paid<0
 union all
 select 'Reversal',d.number,null,'Reversal does not mirror the original document and subledgers' from docs d
 left join mirrors m on m.number=d.number left join parties p on p.document=m.original left join parties q on q.document=m.number
 where d.kind='Reversal' and (m.number is null or (p.customer_no,p.vendor_no,p.account,p.posting_group,p.paise)
 is distinct from (q.customer_no,q.vendor_no,q.account,q.posting_group,-q.paise))
 union all
 select 'Bank movement',l.document,l.account,case when l.direct_control then 'Direct G/L journal without a bank movement' else 'Missing or inconsistent bank ledger line' end from lines l
 where ((l.purpose='Bank' and (l.bank_no is null or l.bank_amount is distinct from l.paise)) or (l.bank_no is not null and l.purpose<>'Bank'))
 and not (l.direct_control and exists(select from cancelled x where l.document in(x.original,x.number)))
 union all
 select 'Bank statement',null,s.bank_no,'Check closing, opening, cleared entries and book balance at '||s.through_date
 from statement_rows s where s.opening<>s.previous or s.closing<>s.opening+coalesce((select sum(k.paise) from cleared k where k.id=s.id),0)
 or exists(select from cleared k where k.id=s.id and (k.document is null or k.posting_date>k.through_date or k.uses<>1))
 or s.book_balance<>coalesce((select sum(l.paise) from lines l join docs d on d.number=l.document
  where l.bank_no=s.bank_no and d.posting_date<=s.through_date),0)
), results as (
 select distinct * from faults
), differences as (
 select * from balances where gl<>ledger or outstanding+adjustments<>ledger
)
select jsonb_build_object('date',cutoff,'documents',(select count(*) from docs),'lines',(select count(*) from lines),
 'debits',coalesce((select sum(dr) from totals),0),'credits',coalesce((select sum(cr) from totals),0),
 'receipts',(select count(*) from docs where kind in ('Receipt','Payment')),
 'reversals',(select count(*) from docs where kind='Reversal'),
 'statements',(select count(*) from statement_rows),
 'controls',coalesce((select jsonb_agg(b order by b.code) from balances b),'[]'),
 'issues',coalesce((select jsonb_agg(r order by r.area,r.document,r.account) from results r),'[]'),
 'differences',(select count(*) from differences),
 'can_close', not exists(select from results) and not exists(select from differences))
$function$;
