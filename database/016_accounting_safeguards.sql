-- Accounting safeguards. Install together after 015. No changes to posted history.
set local lock_timeout='3s';

-- This rule is also run by Accounting Review on historical transactions.
-- The four document types have fixed accounting directions. Adjustments
-- belong in journals and reversals are verified against their exact source.
create or replace function school.document_line_error(
 k text, category text, purpose text, signed_amount bigint, is_direct boolean
) returns text language sql immutable strict set search_path='' as $rule$
 select case
  when k='Invoice' and (is_direct or not (
    (purpose='Receivable' and signed_amount>0) or
    (purpose='General' and category='Income' and signed_amount<0)
  )) then 'Customer invoice must debit receivables and credit income'
  when k='Purchase' and (is_direct or not (
    (purpose='Payable' and signed_amount<0) or
    (purpose='General' and category in ('Asset','Expense') and signed_amount>0)
  )) then 'Purchase invoice must debit an expense or asset and credit payables'
  when k='Receipt' and (is_direct or not (
    (purpose='Receivable' and signed_amount<0) or
    (purpose in ('Cash','Bank') and signed_amount>0)
  )) then 'Receipt must debit cash or bank and credit receivables'
  when k='Payment' and (is_direct or not (
    (purpose='Payable' and signed_amount>0) or
    (purpose in ('Cash','Bank') and signed_amount<0)
  )) then 'Payment must debit payables and credit cash or bank'
 end
$rule$;
revoke all on function school.document_line_error(text,text,text,bigint,boolean) from public, anon, authenticated;

CREATE OR REPLACE FUNCTION school.build_posting(c uuid, body jsonb, preview boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
 k text:=body->>'kind'; d date:=(body->>'date')::date;
 s text:=body->>'customer'; note text:=btrim(body->>'memo');
 ref text:=body->>'reference'; target school.documents; prior school.documents;
 rid uuid:=(body->>'request')::uuid; doc text;
 control text; group_code text; v text; delta bigint; due date; ext text; days integer;
 rules school.posting_rules; dest school.posting_options;
 active_party text; acct text; item jsonb; amt bigint; total bigint; net bigint;
 journal_lines jsonb;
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
 -- A legacy gap before a closed period must not change its opening balances.
 if exists(select from school.periods where company=c and closed and ends>=d)
 then raise exception 'Reopen later closed periods before posting on %',d; end if;
 if coalesce(length(note),0) not between 1 and 180 then raise exception 'Enter a description (1–180 characters)'; end if;

 if body ?| array['student','fee'] then raise exception 'Use a customer and an income account in accounting'; end if;
 -- Reject contradictory instructions instead of silently ignoring an account,
 -- counterparty, amount or allocation from a different document type.
 if k in ('Invoice','Purchase') and
    (body ?| array['reference','journal_party','party_no','party_side','account']
     or (k='Invoice' and body?'vendor') or (k='Purchase' and body?'customer')) then
  raise exception 'Check the invoice party and remove unrelated settlement or journal fields';
 end if;
 if k in ('Invoice','Purchase') and exists(
    select from jsonb_array_elements(body->'lines') l
    where (l?'side' and l->>'side' is distinct from (case when k='Invoice' then 'Credit' else 'Debit' end))
      or l ?| array['customer','vendor','reference','bal','bank_no','direct_control']) then
  raise exception 'Use income credits for customer invoices and expense or asset debits for purchases';
 end if;
 if k='Invoice' then
  active_party:='Customer';
  select x.posting_group,g.account,x.terms into group_code,control,days from school.customers x
   join school.posting_groups g on g.company=x.company and g.code=x.posting_group and g.party='Customer'
   where x.company=c and x.number=s;
  if not found then raise exception 'Choose a customer'; end if;
  due:=coalesce((body->>'due')::date,d+days);
  total:=0;
  for item in select value from jsonb_array_elements(body->'lines') loop
    select code into acct from school.posting_options where company=c and code=item->>'account' and category='Income';
    if not found or item?'fee' then raise exception 'Select a posting income account'; end if;
   amt:=school.amount(item->>'amount'); total:=total+amt;
   rows_json:=rows_json||jsonb_build_object('account',acct,'paise',-amt);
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
  if (body?'customer' and body->>'customer' is distinct from s)
    or (body?'vendor' and body->>'vendor' is distinct from v)
    or (body?'party_no' and body->>'party_no' is distinct from coalesce(s,v))
    or (body?'party' and body->>'party' is distinct from coalesce(s,v))
    then raise exception 'The selected party does not match invoice %',ref; end if;
  if body ?| array['lines','journal_party','party_side'] then
   raise exception 'Use the invoice and a cash or bank account for a settlement'; end if;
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
 elsif k='Journal' then
  s:=null;
  if body?'journal_party' then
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
  -- Apply the card rules to the actual G/L side, never the linked party side.
  journal_lines:=jsonb_build_array(jsonb_build_object('account',body->>'account',
     'amount',amt,'side',case when delta>0 then 'Credit' else 'Debit' end));
  else
   if body ?| array['customer','vendor','party_no','party_side','reference','account'] then
    raise exception 'Use a party journal for customer or vendor movements'; end if;
   journal_lines:=body->'lines';
  end if;
  for item in select value from jsonb_array_elements(journal_lines) loop
   if coalesce(item->>'type','G/L Account') not in ('G/L Account','Bank Account')
     or coalesce(item->>'bal','')<>'' or coalesce(item->>'reference','')<>''
     or item ?| array['customer','vendor','party_no','journal_party']
     or item->'partyJournal'='true'::jsonb then
    raise exception 'Use balancing accounts mode to post a customer or vendor journal'; end if;
   acct:=item->>'account'; amt:=school.amount(item->>'amount');
   select * into dest from school.posting_options where company=c and code=acct
    union all select company,code,category,purpose,code,null::text,null::text from school.accounts
     where company=c and code=acct and purpose in ('Receivable','Payable','Bank') and direct and not blocked;
   if not found then
    if exists(select from school.accounts where company=c and code=acct and purpose in ('Cash','General')) then raise exception 'Account is blocked or does not allow direct posting'; end if;
    raise exception 'Select a direct posting account or a bank account number'; end if;
   if item?'type' and (item->>'type') is distinct from
       (case when dest.bank_no is null then 'G/L Account' else 'Bank Account' end) then
    raise exception 'Check the account type for %',acct;
   end if;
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
  if active_party is not null then
   rows_json:=rows_json||jsonb_build_object('account',control,'paise',delta);
  elsif not exists(
    select from jsonb_array_elements(rows_json) x
     group by coalesce(x->>'bank_no',x->>'account') having sum((x->>'paise')::bigint)<>0
  ) then raise exception 'Select different posting accounts. This journal has no net movement on any account.'; end if;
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
 if k in ('Invoice','Purchase','Journal') and body?'amount' and school.amount(body->>'amount') is distinct from total
 then raise exception 'Document amount differs from the posting lines'; end if;
 if due<d then raise exception 'Due date cannot precede posting date'; end if;
 if active_party is not null and (select count(*) from jsonb_to_recordset(rows_json) x(account text,paise bigint)
     where x.account=control and x.paise=delta)<>1 then raise exception 'Control account mismatch'; end if;
 if body ? 'expectedControl' and body->>'expectedControl' is distinct from control
 then raise exception 'Posting group changed. Review the document again.'; end if;
 result:=jsonb_build_object('control',control,'vendor',v,'posting_group',group_code,'due_date',due,'lines',rows_json,'amount',total,'customer',s);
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
end $function$
;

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
 first_day date; last_day date; result jsonb:='{}'; party_no text;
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
   (c,'Invoice','INV'),(c,'Receipt','REC'),(c,'Journal','GJ'),(c,'Reversal','REV');
  insert into school.accounts values
   (c,'110100','Cash in hand','Asset','Cash'),(c,'110200','Bank account','Asset','Bank'),
   (c,'110300','Trade receivables','Asset','Receivable'),(c,'110400','Staff advances','Asset','General'),
   (c,'210100','Vendor payables','Liability','General'),(c,'210200','Customer advances','Liability','General'),
   (c,'210300','Refundable deposits','Liability','General'),(c,'310100','Capital','Fund','General'),
   (c,'410100','Sales revenue','Income','General'),(c,'410200','Service revenue','Income','General'),
   (c,'410300','Other operating income','Income','General'),(c,'410400','Other income','Income','General'),
   (c,'510100','Salaries and wages','Expense','General'),(c,'510200','Administration','Expense','General'),
   (c,'510300','Electricity','Expense','General');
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
  if op in ('school_read','school_student','school_head','school_charge','school_void') then
   return campus.operate(op,c,p,who,access_role);
  end if;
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
  elsif op='customer' then
   party_no:=school.allocate(c,'Customer');
   if not exists(select from school.posting_groups where company=c and party='Customer' and code=coalesce(p->>'group','TRADE-AR'))
    then raise exception 'Choose a customer posting group'; end if;
   insert into school.customers(company,number,name,posting_group,terms)
    values(c,party_no,label,coalesce(p->>'group','TRADE-AR'),coalesce((p->>'terms')::int,rules.customer_terms));
   result:=jsonb_build_object('number',party_no);
  elsif op='vendor' then
   if not exists(select from school.posting_groups where company=c and party='Vendor' and code=coalesce(p->>'group','TRADE-AP'))
    then raise exception 'Choose a vendor posting group'; end if;
   party_no:=school.allocate(c,'Vendor');
   insert into school.vendors values(c,party_no,label,coalesce(p->>'group','TRADE-AP'),coalesce((p->>'terms')::integer,rules.vendor_terms));
   result:=jsonb_build_object('number',party_no);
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
  elsif op='series' then
   update school.series set prefix=code_in where company=c and kind=p->>'kind' and kind<>'Student' and next_no=1;
   if not found then raise exception 'Only unused number series can be changed'; end if;
  elsif op='period' then
   first_day:=(p->>'starts')::date; last_day:=(p->>'ends')::date;
   if exists(select from school.periods where company=c and closed and ends>=first_day)
    then raise exception 'Reopen later closed periods before adding an earlier period'; end if;
   if exists(select from school.periods where company=c and starts<=last_day and ends>=first_day)
   then raise exception 'Accounting periods cannot overlap'; end if;
   insert into school.periods(company,starts,ends) values(c,first_day,last_day);
  elsif op='lock' then
   select ends into last_day from school.periods where company=c and starts=(p->>'starts')::date;
   if not found then raise exception 'Unknown accounting period'; end if;
   if coalesce(jsonb_typeof(p->'closed'),'')<>'boolean' then raise exception 'Choose close or reopen'; end if;
   if exists(select from school.periods where company=c and ends=last_day and closed=(p->>'closed')::boolean)
    then raise exception 'Period status changed. Refresh Accounting Periods.'; end if;
   if (p->>'closed')::boolean then
    if exists(select from school.periods where company=c and not closed and ends<last_day)
     then raise exception 'Close earlier periods first to protect the opening balances'; end if;
    result:=school.book_review(c,last_day);
    if p?'review' and p->'review' is distinct from result then
     raise exception 'Entries changed since the last review. Refresh and check the totals before closing.';
    end if;
    if not (result->>'can_close')::boolean then
     raise exception 'Accounting Review found unresolved ledger differences through %. Resolve them before closing.',last_day;
    end if;
    result:=jsonb_build_object('documents',result->'documents','debits',result->'debits','credits',result->'credits');
   elsif exists(select from school.periods where company=c and closed and ends>last_day) then
    raise exception 'Reopen the most recent closed period first';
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
end $function$
;

CREATE OR REPLACE FUNCTION school.economic_lines(projection jsonb)
 RETURNS jsonb
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
 select jsonb_agg(x.val order by x.val) from (
    select jsonb_build_array(j->>'account',(j->>'paise')::bigint,j->>'fee',j->>'bank_no',coalesce((j->>'direct_control')::boolean,false)) val
    from jsonb_array_elements(projection->'lines') j
 )x
$function$
;

CREATE OR REPLACE FUNCTION school.similar_document(c uuid, p jsonb, projection jsonb)
 RETURNS text
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
 select d.number from school.documents d left join school.party_entries pe on pe.company=c and pe.document=d.number
 where d.company=c and d.number is distinct from (projection->>'number') and d.kind=p->>'kind' and d.kind in ('Journal','Invoice','Receipt','Payment')
  and d.posting_date=(p->>'date')::date and d.amount=(projection->>'amount')::bigint
  and lower(btrim(d.memo))=lower(btrim(p->>'memo'))
  and d.customer_no is not distinct from (projection->>'customer')
  and pe.vendor_no is not distinct from (projection->>'vendor')
  and d.applies_to is not distinct from (projection#>>'{application,number}')
  and not exists(select from school.documents r where r.company=c and r.reverses=d.number)
  and (select jsonb_agg(x.val order by x.val) from (
    select jsonb_build_array(e.account,e.paise,e.fee,b.bank_no,e.direct_control) val from school.entries e
    left join school.bank_entries b using(company,document,line_no) where e.company=c and e.document=d.number
   )x)=school.economic_lines(projection)
 order by d.posted_at desc,d.number desc limit 1
$function$
;

CREATE OR REPLACE FUNCTION school.check_posting_receipt()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
 c uuid:=new.company; doc text:=new.document; d school.documents; src school.documents;
 p school.party_entries; original school.party_entries; lines jsonb; line_error text;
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

 -- A balanced set of lines can still move the wrong type of account.
 select school.document_line_error(d.kind,a.category,a.purpose,e.paise,e.direct_control)
  into line_error from school.entries e join school.accounts a on a.company=e.company and a.code=e.account
  where e.company=c and e.document=doc
    and school.document_line_error(d.kind,a.category,a.purpose,e.paise,e.direct_control) is not null
  order by e.line_no limit 1;
 if line_error is not null then raise exception '%',line_error; end if;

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
    or (d.customer_no,new.result->>'customer',new.result->>'vendor',new.result->>'control',new.result->>'posting_group')
       is distinct from (p.customer_no,p.customer_no,p.vendor_no,p.account,p.posting_group)
    or (p.party is not null and 1<>(select count(*) from school.entries e
         join school.accounts a on a.company=e.company and a.code=e.account
         where e.company=c and e.document=doc and e.account=p.account and e.paise=p.paise
         and a.purpose=case p.party when 'Customer' then 'Receivable' else 'Payable' end))
 then raise exception 'Posting does not match its customer or vendor ledger'; end if;

 if d.kind in ('Invoice','Purchase') and (p.due_date is null or p.due_date<d.posting_date
    or (d.kind='Purchase' and coalesce(btrim(p.external_no),'')='')) then
  raise exception 'Check the invoice due date and vendor reference'; end if;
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
end $function$
;

CREATE OR REPLACE FUNCTION school.book_review(c uuid, cutoff date)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
with docs as materialized (
 select * from school.documents where company=c and posting_date<=cutoff
), lines as materialized (
 select e.document,e.line_no,e.account,e.paise,e.fee,e.direct_control,a.purpose,a.category,b.bank_no,b.posting_group,b.paise bank_amount,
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
 left join parties p on p.document=m.original left join parties q on q.document=m.number
 where src.kind='Journal' and (
   (p.document is null and q.document is null) or
   (exists(select from lines l where l.document=m.original and l.direct_control)
    and p.document is not null and q.document is not null
    and (p.customer_no,p.vendor_no,p.account,p.posting_group,p.paise)
       is not distinct from (q.customer_no,q.vendor_no,q.account,q.posting_group,-q.paise)))
), faults as (
 select 'Journal totals' area,number document,null::text account,'Debits, credits, header amount or entry count disagree' reason
 from totals where dr<>cr or dr<>amount or n<2 or registered<>n
 union all
 select 'Document lines',l.document,l.account,problem.reason
 from lines l join docs d on d.number=l.document
 cross join lateral (select school.document_line_error(d.kind,l.category,l.purpose,l.paise,l.direct_control) reason) problem
 where problem.reason is not null
 union all
 select 'Invoice details',d.number,p.account,'Check the invoice due date and vendor reference'
 from docs d join parties p on p.document=d.number
 where d.kind in ('Invoice','Purchase') and (p.due_date is null or p.due_date<d.posting_date
    or (d.kind='Purchase' and coalesce(btrim(p.external_no),'')=''))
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
$function$
;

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
 -- A sign change must not silently turn an intended application into a new invoice.
 if coalesce(r->>'reference','')<>'' and not (
   (t='Customer' and not debit) or (t='Vendor' and debit)
 ) then raise exception 'Use Receipt or Payment to apply an invoice'; end if;
 if coalesce(r->>'external','')<>'' and not (t='Vendor' and not debit)
  then raise exception 'Only a purchase invoice accepts a vendor invoice number'; end if;
 if coalesce(r->>'due','')<>'' and not ((t='Customer' and debit) or (t='Vendor' and not debit))
  then raise exception 'Only an invoice accepts a due date'; end if;
 if r->'partyJournal'='true'::jsonb then
  if t not in ('Customer','Vendor') or coalesce(r->>'reference','')<>'' or coalesce(r->>'due','')<>'' or coalesce(r->>'external','')<>''
   then raise exception 'Use a customer or vendor journal without invoice fields'; end if;
  return body||jsonb_build_object('kind','Journal','journal_party',t,'party_no',a,'party_side',r->>'side','account',bal,'amount',amt);
 elsif t='Customer' and debit then
  return body||jsonb_build_object('kind','Invoice','customer',a,'due',nullif(r->>'due',''),
   'lines',jsonb_build_array(jsonb_build_object('account',bal,'amount',amt)));
 elsif t='Vendor' and not debit then
  return body||jsonb_build_object('kind','Purchase','vendor',a,'external',r->>'external','due',nullif(r->>'due',''),
   'lines',jsonb_build_array(jsonb_build_object('account',bal,'amount',amt)));
 elsif t in ('Customer','Vendor') then
  return body||jsonb_build_object('kind',case when debit then 'Payment' else 'Receipt' end,
    'reference',r->>'reference','account',bal,'amount',amt);
 elsif t in ('G/L Account','Bank Account') then
  if a=bal then raise exception 'The balancing account must differ from the account'; end if;
  return body||jsonb_build_object('kind','Journal','lines',jsonb_build_array(
    jsonb_build_object('account',a,'amount',amt,'side',r->>'side'),
    jsonb_build_object('account',bal,'amount',amt,'side',case when debit then 'Credit' else 'Debit' end)));
 end if;
 raise exception 'Invalid account type';
end $function$
;
