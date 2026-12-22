-- 022. A reversed vendor bill releases its invoice number, so a corrected bill can
-- be entered under the supplier's real number. Active duplicates stay blocked.
-- Similar references (INV-01 / INV 01) ask for confirmation through the
-- existing duplicate prompt.
set local lock_timeout='3s';
create function school.vendor_bill_in_use(c uuid,v text,ext text) returns boolean
language sql stable set search_path='' as $$
 select exists(select from school.party_entries p where p.company=c and p.vendor_no=v
   and upper(btrim(p.external_no))=upper(btrim(ext))
   and not exists(select from school.documents r where r.company=c and r.reverses=p.document))
$$;
drop index school.vendor_invoice_once;
create index vendor_invoice_lookup on school.party_entries(company,vendor_no,upper(btrim(external_no))) where external_no is not null;

CREATE OR REPLACE FUNCTION school.similar_document(c uuid, p jsonb, projection jsonb)
 RETURNS text
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
 select z.number from (
 select d.number,d.posted_at from school.documents d left join school.party_entries pe on pe.company=c and pe.document=d.number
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
  union all
 -- A supplier reference that differs only by punctuation or spacing.
 select d.number,d.posted_at from school.party_entries q join school.documents d on d.company=q.company and d.number=q.document
 where p->>'kind'='Purchase' and q.company=c and q.vendor_no=projection->>'vendor' and q.external_no is not null
  and d.number is distinct from (projection->>'number')
  and ltrim(regexp_replace(upper(q.external_no),'[^A-Z0-9]','','g'),'0')=ltrim(regexp_replace(upper(p->>'external'),'[^A-Z0-9]','','g'),'0')
  and not exists(select from school.documents r where r.company=c and r.reverses=d.number)
 ) z order by z.posted_at desc,z.number desc limit 1
$function$;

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
  if school.vendor_bill_in_use(c,v,ext)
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
 -- The former unique index also counted reversed bills. Enforce the same rule
 -- on active bills only. The company row lock serializes postings.
 if d.kind='Purchase' and 1<>(select count(*) from school.party_entries q
    where q.company=c and q.vendor_no=p.vendor_no and upper(btrim(q.external_no))=upper(btrim(p.external_no))
      and not exists(select from school.documents v where v.company=c and v.reverses=q.document)) then
  raise exception 'This vendor invoice number was already posted'; end if;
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
  then raise exception 'Reversal must offset the original document and all related ledgers'; end if;
  perform school.check_reversal_date(c,d.reverses,d.posting_date);
 end if;
 return new;
end $function$;

revoke all on function school.vendor_bill_in_use(uuid,text,text),school.similar_document(uuid,jsonb,jsonb),
 school.resolve_posting(uuid,jsonb),school.check_posting_receipt() from public,anon,authenticated;
