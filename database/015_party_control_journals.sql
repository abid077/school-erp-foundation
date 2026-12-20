-- Share the direct posting checks across ordinary and party journals.
set local lock_timeout='3s';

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
 if coalesce(length(note),0) not between 1 and 180 then raise exception 'Enter a description (1–180 characters)'; end if;

 if body ?| array['student','fee'] then raise exception 'Use a customer and an income account in accounting'; end if;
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
   journal_lines:=body->'lines';
  end if;
  for item in select value from jsonb_array_elements(journal_lines) loop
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
  if active_party is not null then
   rows_json:=rows_json||jsonb_build_object('account',control,'paise',delta);
  elsif (select count(distinct coalesce(x->>'bank_no',x->>'account')) from jsonb_array_elements(rows_json) x)=1 then raise exception 'Select different posting accounts'; end if;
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
    -- A linked journal has exactly one direct opposite line. Its other line
    -- must independently match the signed movement on the party's own account.
    and not exists(select from school.party_entries q where q.company=e.company and q.document=e.document
      and (e.line_no<>1 or e.paise<>-q.paise or not exists(
        select from school.entries linked where linked.company=q.company and linked.document=q.document
        and linked.line_no=2 and not linked.direct_control and linked.account=q.account and linked.paise=q.paise)))
    and ((v.kind='Journal' and a.direct and not a.blocked
         and a.direct_side in ('Both',case when e.paise>0 then 'Debit' else 'Credit' end)
         and (not a.direct_owner or exists(select from school.members m where m.company=e.company and m.person=v.posted_by and m.role='Owner')))
        or (v.kind='Reversal' and exists(
      select from school.entries src where src.company=e.company and src.document=v.reverses
      and src.line_no=e.line_no and src.direct_control and src.account=e.account and src.paise=-e.paise)))
  ) else ((a.purpose='Bank' and b.bank_no is null) or (a.purpose in ('Receivable','Payable') and p.party is null and not legacy)) end)
 then raise exception 'G/L and subledger lines do not balance'; end if;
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
