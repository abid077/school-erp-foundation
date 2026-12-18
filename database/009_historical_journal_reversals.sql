-- Direct journals from before a trade account became controlled can lack a party.
-- They may only be cancelled by their own mirror document. No party is inferred.
create function school.unlinked_control_journal(c uuid,source_no text)
returns boolean language sql stable set search_path='' as $$
 select exists(
  select from school.documents j
  where j.company=c and j.number=source_no and j.kind='Journal'
    and j.customer_no is null and j.applies_to is null and j.reverses is null
    and not exists(select from school.party_entries p where p.company=c and p.document=j.number)
    and exists(select from school.entries e join school.accounts a
     on e.company=a.company and e.account=a.code
     where e.company=c and e.document=j.number and a.purpose in ('Payable','Receivable'))
 )
$$;
revoke all on function school.unlinked_control_journal(uuid,text) from public,anon,authenticated;

create or replace function school.validate_posted(c uuid, doc text) returns void language plpgsql set search_path='' as $$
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
  ((a.purpose='Bank' and b.bank_no is null) or (a.purpose in ('Receivable','Payable') and p.party is null and not legacy)))
 then raise exception 'G/L and subledger lines do not balance'; end if;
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
 rows_json jsonb:='[]'; result jsonb; impact jsonb;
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
 if impact is not null then result:=result||jsonb_build_object('control_impact',impact); end if;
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
revoke all on function school.validate_posted(uuid,text),school.post(uuid,jsonb,boolean) from public,anon,authenticated;
