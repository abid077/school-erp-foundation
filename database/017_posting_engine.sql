-- 017. The private planner has no write path. Every economic transaction
-- (direct or from a worksheet) reaches the same journal writer and receipt.
set local lock_timeout='3s';

create function school.check_posting_date(c uuid,d date) returns void
language plpgsql stable set search_path='' as $$
declare rules school.posting_rules;
begin
 select * into strict rules from school.posting_rules where company=c;
 if d<rules.allow_from or d>rules.allow_to or (not rules.allow_future and d>(now() at time zone 'Asia/Kolkata')::date)
 then raise exception 'Date is outside the allowed posting window'; end if;
 if not exists (select from school.periods where company=c and d between starts and ends and not closed)
 then raise exception 'Choose a date within an open accounting period'; end if;
 -- A legacy gap before a closed period must not change its opening balances.
 if exists(select from school.periods where company=c and closed and ends>=d)
 then raise exception 'Reopen later closed periods before posting on %',d; end if;
end $$;

create function school.check_reversal_date(c uuid,ref text,d date) returns void
language plpgsql stable set search_path='' as $$
begin
  if exists(select from school.documents r where r.company=c and r.applies_to=ref and
     (r.posting_date>d or not exists(select from school.documents u where u.company=c and u.reverses=r.number and u.posting_date<=d)))
  then raise exception 'Reverse applied receipts or payments first and check the reversal date'; end if;
end $$;

CREATE OR REPLACE FUNCTION school.resolve_posting(c uuid, body jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql STABLE
 SET search_path TO ''
AS $function$
declare
 k text:=body->>'kind'; d date:=(body->>'date')::date;
 s text:=body->>'customer'; note text:=btrim(body->>'memo');
 ref text:=body->>'reference'; target school.documents;
 rid uuid:=(body->>'request')::uuid;
 control text; group_code text; v text; delta bigint; due date; ext text; days integer;
 dest school.posting_options;
 active_party text; acct text; item jsonb; amt bigint; total bigint; net bigint;
 journal_lines jsonb;
 rows_json jsonb:='[]'; result jsonb; impact jsonb;
 face bigint; available bigint; remaining_now bigint;
begin
 if rid is null then raise exception 'Missing posting request ID'; end if;
 perform school.check_posting_date(c,d);
 if jsonb_typeof(body) is distinct from 'object' or jsonb_typeof(body->'memo') is distinct from 'string'
 then raise exception 'Enter a description (1–180 characters)'; end if;
 if body?'lines' and (jsonb_typeof(body->'lines') is distinct from 'array'
    or case when jsonb_typeof(body->'lines')='array' then jsonb_array_length(body->'lines')>100 else false end)
 then raise exception 'Provide 2–100 balanced G/L lines with equal debits and credits'; end if;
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
  perform school.check_reversal_date(c,ref,d);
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
 -- Enforce the same account direction rules during preview as at finalization.
 for item in select value from jsonb_array_elements(rows_json) loop
  select school.document_line_error(k,a.category,a.purpose,(item->>'paise')::bigint,
      coalesce((item->>'direct_control')::boolean,false)) into note
   from school.accounts a where a.company=c and a.code=item->>'account';
  if not found then raise exception 'Unknown posting account'; end if;
  if note is not null then raise exception '%',note; end if;
 end loop;
 return result;
end $function$;

create function school.plan_posting(c uuid,body jsonb) returns jsonb
language sql stable set search_path='' as $$
 select school.resolve_posting(c,body)
$$;

-- The writer only takes an original request. Client-supplied lines, party amounts
-- and control accounts can never substitute for the server projection.
create or replace function school.build_posting(c uuid,body jsonb,preview boolean)
returns jsonb language plpgsql set search_path='' as $$
declare
 k text:=body->>'kind'; d date:=(body->>'date')::date; ref text:=body->>'reference';
 doc text; result jsonb; rows_json jsonb; s text; v text; control text; delta bigint;
begin
 if preview is null then raise exception 'Choose preview or post'; end if;
 result:=school.plan_posting(c,body);
 if preview then return result; end if;
 rows_json:=result->'lines'; s:=result->>'customer'; v:=result->>'vendor'; control:=result->>'control';
 doc:=school.allocate(c,k);
 if doc is null then raise exception 'Missing number series for %',k; end if;
 insert into school.documents(company,number,kind,posting_date,customer_no,memo,amount,applies_to,reverses,posted_by,request_id,request_body)
 values(c,doc,k,d,s,btrim(body->>'memo'),(result->>'amount')::bigint,case when k in ('Receipt','Payment') then ref end,
        case when k='Reversal' then ref end,auth.uid(),(body->>'request')::uuid,body);
 insert into school.entries(company,document,line_no,account,paise,fee,direct_control)
 select c,doc,ord,value->>'account',(value->>'paise')::bigint,value->>'fee',coalesce((value->>'direct_control')::boolean,false)
 from jsonb_array_elements(rows_json) with ordinality as x(value,ord);
 insert into school.bank_entries(company,document,line_no,bank_no,posting_group,account,paise)
 select c,doc,ord,value->>'bank_no',value->>'bank_group',value->>'account',(value->>'paise')::bigint
 from jsonb_array_elements(rows_json) with ordinality x(value,ord) where value->>'bank_no' is not null;
 if control is not null then
  select (l->>'paise')::bigint into strict delta from jsonb_array_elements(rows_json) l
   where l->>'account'=control and not coalesce((l->>'direct_control')::boolean,false);
  insert into school.party_entries(company,document,party,customer_no,vendor_no,posting_group,account,paise,due_date,external_no)
  values(c,doc,case when v is null then 'Customer' else 'Vendor' end,s,v,result->>'posting_group',control,delta,
   (result->>'due_date')::date,case when k='Purchase' then btrim(body->>'external') end);
 end if;
 return result||jsonb_build_object('number',doc);
end $$;

-- This is the only path used by both the dispatcher and worksheets.
-- The receipt trigger runs validate_posted and verifies every persisted line.
create or replace function school.post(c uuid,body jsonb,preview boolean) returns jsonb
language plpgsql set search_path='' as $$
declare prior school.documents; response jsonb;
begin
 if auth.uid() is null then raise exception 'Sign in to post'; end if;
 perform 1 from school.companies where id=c for update;
 select * into prior from school.documents where company=c and request_id=(body->>'request')::uuid;
 if found then
  if prior.posted_by is distinct from auth.uid() or prior.request_body is distinct from body
  then raise exception 'Request already used for another document'; end if;
  select r.result into strict response from school.posting_receipts r where r.company=c and r.document=prior.number;
  return coalesce(response,jsonb_build_object('number',prior.number,'amount',prior.amount));
 end if;
 response:=school.build_posting(c,body,preview);
 if not preview then
  insert into school.posting_receipts(company,document,result) values(c,response->>'number',response);
  insert into school.changes(company,actor,action,details)
   values(c,auth.uid(),'post',jsonb_build_object('number',response->>'number','kind',body->>'kind',
         'amount',response->'amount','date',body->>'date','request',body->>'request'));
 end if;
 return response;
end $$;
revoke all on function school.check_posting_date(uuid,date), school.check_reversal_date(uuid,text,date),
 school.resolve_posting(uuid,jsonb),school.plan_posting(uuid,jsonb),
 school.build_posting(uuid,jsonb,boolean),school.post(uuid,jsonb,boolean) from public,anon,authenticated;
