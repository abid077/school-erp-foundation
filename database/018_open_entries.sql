-- 018. Keep immutable receipt / payment references intact. Record subsequent
-- allocations separately. Amounts are positive on apply and negative on undo.
set local lock_timeout='3s';
create table school.application_events (
 company uuid not null, id uuid not null, source text not null, invoice text not null,
 amount bigint not null, posting_date date not null, undoes text,
 reason text not null check(length(btrim(reason)) between 1 and 180),
 actor uuid not null, recorded_at timestamptz not null default clock_timestamp(),
 request_body jsonb not null,
 primary key(company,id), unique(company,undoes),
 foreign key(company,source) references school.party_entries(company,document),
 foreign key(company,invoice) references school.party_entries(company,document),
 check(source<>invoice and ((undoes is null and amount>0) or (undoes is not null and amount<0)))
);
alter table school.application_events enable row level security;
revoke all on school.application_events from public,anon,authenticated;
create index applications_by_source on school.application_events(company,source,posting_date);
create index applications_by_invoice on school.application_events(company,invoice,posting_date);
create trigger immutable_application before update or delete on school.application_events
 for each row execute function school.keep_posted();

-- All historical settlements appear once. A reversed settlement cancels
-- its initial application only if it was not already unapplied manually.
create view school.allocations with (security_invoker=true) as
 select d.company,'posting/'||d.number id,d.number source,d.applies_to invoice,d.amount,d.posting_date,
  null::text undoes,d.memo reason,d.posted_by actor,d.posted_at recorded_at
 from school.documents d where d.applies_to is not null
 union all
 select d.company,'reversal/'||r.number,d.number,d.applies_to,-d.amount,r.posting_date,
  'posting/'||d.number,r.memo,r.posted_by,r.posted_at
 from school.documents d join school.documents r on r.company=d.company and r.reverses=d.number
 where d.applies_to is not null and not exists(select from school.application_events x
    where x.company=d.company and x.undoes='posting/'||d.number)
 union all
 select company,id::text,source,invoice,amount,posting_date,undoes,reason,actor,recorded_at
 from school.application_events;
revoke all on school.allocations from public,anon,authenticated;

create or replace view school.open_invoices with (security_invoker=true) as
 select i.company,i.number,i.customer_no,i.posting_date,i.amount-coalesce(a.used,0) remaining,
  i.kind,pe.vendor_no,pe.account,pe.posting_group
 from school.documents i join school.party_entries pe on pe.company=i.company and pe.document=i.number
 left join (select company,invoice,sum(amount) used from school.allocations group by company,invoice) a
  on a.company=i.company and a.invoice=i.number
 where i.kind in ('Invoice','Purchase')
 and not exists(select from school.documents v where v.company=i.company and v.reverses=i.number);

-- The capacity of either endpoint is the minimum unconsumed amount
-- at the requested date and every subsequent business-day close.
create or replace function school.settlement_capacity(c uuid, invoice_no text, on_date date, face bigint)
returns bigint language sql stable set search_path='' as $$
 with daily as (
  select greatest(posting_date,on_date) as day,sum(amount) as movement
  from school.allocations where company=c and (invoice=invoice_no or source=invoice_no)
  group by 1
 ), balances as (select sum(movement) over(order by day) used from daily)
 select (face-coalesce(max(used),0))::bigint from balances
$$;

create or replace function school.check_reversal_date(c uuid,ref text,d date) returns void
language plpgsql stable set search_path='' as $$
begin
 if exists(select from school.allocations a
    where a.company=c and (a.invoice=ref or a.source=ref)
    and (a.posting_date>d or (a.amount>0 and a.id<>'posting/'||ref
      and not exists(select from school.allocations u where u.company=c and u.undoes=a.id))))
 then raise exception 'Reverse applied receipts or payments first, or unapply the entries. Check the reversal date.'; end if;
end $$;

-- An advance or credit note is a typed, one-party journal. The regular
-- journal resolver supplies the control, bank movement and account policies.
create function school.trade_plan(c uuid,body jsonb) returns jsonb
language plpgsql stable set search_path='' as $$
declare
 result jsonb:=school.resolve_posting(c,body);
 typ text:=body->>'trade_type'; vendor boolean:=body->>'journal_party'='Vendor';
 a school.accounts;
begin
 if not (body?'trade_type') then return result; end if;
 if typ is null or typ not in ('Advance','Credit Note') or body->>'kind' is distinct from 'Journal'
    or vendor is null or body->>'party_side' is distinct from (case when vendor then 'Debit' else 'Credit' end)
 then raise exception 'Use a customer credit or vendor debit for an advance or credit note'; end if;
 select * into strict a from school.accounts where company=c and code=result#>>'{lines,0,account}';
 if typ='Advance' and (a.purpose not in ('Cash','Bank') or (a.purpose='Bank' and result#>>'{lines,0,bank_no}' is null))
 then raise exception 'Select cash or a bank card for an advance'; end if;
 if typ='Credit Note' and (a.purpose<>'General' or
     (vendor and a.category not in ('Expense','Asset')) or (not vendor and a.category<>'Income'))
 then raise exception 'Choose a matching income, expense or asset account for the credit note'; end if;
 return result||jsonb_build_object('trade_type',typ);
end $$;
create or replace function school.plan_posting(c uuid,body jsonb) returns jsonb
language sql stable set search_path='' as $$ select school.trade_plan(c,body) $$;

-- Changes to application links never write cash, bank, party or G/L lines.
-- Called after membership, role and company lock checks in school.dispatch.
create function school.change_application(c uuid,p jsonb,who uuid) returns jsonb
language plpgsql set search_path='' as $$
declare
 rid uuid:=(p->>'request')::uuid; d date:=(p->>'date')::date; why text:=btrim(p->>'reason');
 prior school.application_events; original school.allocations; s school.documents; i school.documents;
 sp school.party_entries; ip school.party_entries; amt bigint;
 src text:=p->>'source'; inv text:=p->>'invoice'; undo text:=p->>'undoes';
begin
 if rid is null or who is distinct from auth.uid() or who is null then raise exception 'Missing application request or user'; end if;
 select * into prior from school.application_events where company=c and id=rid;
 if found then
  if prior.actor<>who or prior.request_body is distinct from p then raise exception 'Application request already used'; end if;
  return jsonb_build_object('id',rid,'amount',prior.amount,'invoice',prior.invoice,'source',prior.source);
 end if;
 perform school.check_posting_date(c,d);
 if coalesce(length(why),0) not between 1 and 180 then raise exception 'Enter an application reason'; end if;
 if undo is not null then
  if p ?| array['source','invoice','amount'] then raise exception 'Unapply using the original application only'; end if;
  select * into original from school.allocations a where a.company=c and a.id=undo and a.amount>0;
  if not found or d<original.posting_date or exists(select from school.allocations where company=c and undoes=undo)
  then raise exception 'Application unavailable, already undone or unapplication date too early'; end if;
  src:=original.source; inv:=original.invoice; amt:=-original.amount;
 else
  amt:=school.amount(p->>'amount');
 end if;
 select * into s from school.documents where company=c and number=src;
 select * into i from school.documents where company=c and number=inv;
 select * into sp from school.party_entries where company=c and document=src;
 select * into ip from school.party_entries where company=c and document=inv;
 if sp.party is null or ip.party is null or s.kind not in ('Journal','Receipt','Payment')
    or i.kind not in ('Invoice','Purchase') or d<greatest(s.posting_date,i.posting_date)
    or (sp.party,sp.customer_no,sp.vendor_no,sp.account,sp.posting_group) is distinct from
       (ip.party,ip.customer_no,ip.vendor_no,ip.account,ip.posting_group)
    or sign(sp.paise)=sign(ip.paise)
    or exists(select from school.documents where company=c and reverses in (src,inv))
 then raise exception 'Select opposite open entries for the same party, posting group and control on a valid date'; end if;
 -- A smaller concurrent allocation might leave enough capacity while
 -- changing the balance the operator confirmed. Reject stale previews too.
 if amt>0 and (
   (p?'expected_invoice' and (p->>'expected_invoice')::bigint is distinct from
      (select remaining from school.open_invoices where company=c and number=inv))
   or (p?'expected_source' and (p->>'expected_source')::bigint is distinct from
      (select s.amount-coalesce(sum(amount),0) from school.allocations where company=c and source=src))
 ) then raise exception 'Open balances changed. Refresh and preview the allocation again.'; end if;
 if amt>0 and (amt>school.settlement_capacity(c,src,d,s.amount) or amt>school.settlement_capacity(c,inv,d,i.amount))
 then raise exception 'Amount exceeds available balance on the source or invoice'; end if;
 insert into school.application_events(company,id,source,invoice,amount,posting_date,undoes,reason,actor,request_body)
 values(c,rid,src,inv,amt,d,undo,why,who,p);
 insert into school.changes(company,actor,action,details)
 values(c,who,case when amt>0 then 'apply' else 'unapply' end,
    jsonb_build_object('number',inv,'source',src,'id',rid,'date',d,'amount',amt,'reason',why,'undoes',undo));
 return jsonb_build_object('id',rid,'amount',amt,'invoice',inv,'source',src);
end $$;
revoke all on function school.trade_plan(uuid,jsonb),school.change_application(uuid,jsonb,uuid)
 from public,anon,authenticated;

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
  then raise exception 'Reversal must offset the original document and all related ledgers'; end if;
  perform school.check_reversal_date(c,d.reverses,d.posting_date);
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
 select source,invoice,posting_date,amount change from school.allocations
 where company=c and posting_date<=cutoff
), timeline as (
 select invoice,posting_date,sum(sum(change)) over(partition by invoice order by posting_date) paid
 from applications group by invoice,posting_date
), source_timeline as (
 select source,posting_date,sum(sum(change)) over(partition by source order by posting_date) used
 from applications group by source,posting_date
), open_items as (
 select d.number,p.account,d.amount-coalesce(x.paid,0) remaining
 from docs d join parties p on p.document=d.number
 left join (select invoice,sum(change) paid from applications group by invoice) x on x.invoice=d.number
 where d.kind in ('Purchase','Invoice') and not exists(select from docs r where r.reverses=d.number)
), adjustments as (
 select d.number,p.account,(case when p.party='Vendor' then -p.paise else p.paise end)
    +coalesce((select sum(change) from applications where source=d.number),0) movement
 from docs d join parties p on p.document=d.number
 where d.kind in ('Journal','Receipt','Payment') and not exists(select from docs r where r.reverses=d.number)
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
 or (exists(select from docs v where v.reverses=i.number) and
      (select coalesce(sum(change),0) from applications where source=d.number and invoice=i.number)<>0))
 union all
 select distinct 'Application',d.number,null,'Source used beyond its face amount or after reversal'
 from source_timeline x join docs d on d.number=x.source where x.used<0 or x.used>d.amount
 union all
 select 'Application',a.source,null,'Application endpoints do not reconcile'
 from applications a left join parties p on p.document=a.source left join parties q on q.document=a.invoice
 left join docs s on s.number=a.source left join docs i on i.number=a.invoice
 where s.number is null or i.number is null or p.party is null or q.party is null
  or (p.customer_no,p.vendor_no,p.account,p.posting_group) is distinct from (q.customer_no,q.vendor_no,q.account,q.posting_group)
  or sign(p.paise)=sign(q.paise) or s.kind not in ('Receipt','Payment','Journal') or i.kind not in ('Invoice','Purchase')
 union all
 select 'Application',a.source,null,'Reversed document still has an application'
 from applications a where exists(select from docs r where r.reverses in (a.source,a.invoice))
 group by a.source,a.invoice having sum(a.change)<>0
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
 'allocation_events',(select count(*) from applications),
 'receipts',(select count(*) from docs where kind in ('Receipt','Payment')),
 'reversals',(select count(*) from docs where kind='Reversal'),
 'statements',(select count(*) from statement_rows),
 'controls',coalesce((select jsonb_agg(b order by b.code) from balances b),'[]'),
 'issues',coalesce((select jsonb_agg(r order by r.area,r.document,r.account) from results r),'[]'),
 'differences',(select count(*) from differences),
 'can_close', not exists(select from results) and not exists(select from differences))
$function$
;

CREATE OR REPLACE FUNCTION school.workspace(c uuid, access_role text)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
 with history as materialized (
  select x.number,jsonb_agg(to_jsonb(a)-'company' order by a.posting_date,a.recorded_at,a.id) events
  from school.allocations a cross join lateral (values(a.invoice),(a.source)) x(number)
  where a.company=c group by x.number
 )
 select jsonb_build_object(
 'open_entries',true,'role',access_role,
 'batches',coalesce((select jsonb_agg(
    (to_jsonb(b)-'result'-'approval_snapshot')||jsonb_build_object('payload',
     case when b.payload->>'kind'='Invoice' then jsonb_build_object('kind','Invoice','date',b.payload->>'date',
        'memo',b.payload->>'memo','title',b.title,'rows',coalesce((select jsonb_agg(jsonb_build_object('amount',r->'amount'))
        from jsonb_array_elements(b.payload->'rows') r),'[]'))
      else b.payload-array['fee','grade','session'] end)
    order by b.changed_at desc) from school.batches b where company=c and (state='Posted' or b.payload->>'kind'<>'Invoice')),'[]'),
 'groups',coalesce((select jsonb_agg(x order by party,code) from school.posting_groups x where company=c),'[]'),
 'vendors',coalesce((select jsonb_agg(x order by number) from school.vendors x where company=c),'[]'),
 'periods',coalesce((select jsonb_agg(x order by starts desc) from school.periods x where company=c),'[]'),
 'series',coalesce((select jsonb_agg(x order by kind) from school.series x where company=c and kind<>'Student'),'[]'),
 'accounts',coalesce((select jsonb_agg(x order by code) from school.accounts x where company=c),'[]'),
 'customers',coalesce((select jsonb_agg(x order by number) from school.customers x where company=c),'[]'),
 'banks',coalesce((select jsonb_agg(to_jsonb(b)||jsonb_build_object('account',g.account) order by number) from school.bank_accounts b
   join school.bank_posting_groups g on b.company=g.company and b.posting_group=g.code where b.company=c),'[]'),
 'rules',(select to_jsonb(r)-'company' from school.posting_rules r where r.company=c),
 'events',case when access_role='Owner' then coalesce((select jsonb_agg(z order by changed_at desc) from
   (select changed_at,action,actor,coalesce(details->>'number',details->>'code',details->>'id',details->>'starts') reference
    from school.changes where company=c order by changed_at desc limit 150) z),'[]') else '[]'::jsonb end,
 'documents',coalesce((select jsonb_agg((to_jsonb(x)-'request_body'-'request_id')||
   jsonb_build_object('customer',x.customer_no,'batch',(select batch from school.batch_documents bd where bd.company=c and bd.document=x.number),'vendor',pe.vendor_no,'control',pe.account,'movement',pe.paise,'posting_group',pe.posting_group,
    'trade_type',x.request_body->>'trade_type',
    'allocations',coalesce(h.events,'[]'::jsonb),'external_no',pe.external_no,'due_date',pe.due_date,'remaining',i.remaining,'reversed_by',u.number,
       'reversed',(x.reverses is not null or u.number is not null),'lines',
    (select jsonb_agg(jsonb_build_object('account',e.account,'paise',e.paise,'source_ref',e.fee,
      'bank_no',be.bank_no,'bank_group',be.posting_group,'direct_control',e.direct_control,'bank_amount',be.paise,'entry',r.entry_no,'review',r.review_id,'reviewer',r.reviewer,'reviewed_at',r.reviewed_at) order by e.line_no)
      from school.entries e join school.entry_registry r using(company,document,line_no) left join school.bank_entries be using(company,document,line_no) where e.company=c and e.document=x.number)) order by x.posted_at desc)
   from school.documents x left join school.party_entries pe on pe.company=c and pe.document=x.number
   left join history h on h.number=x.number
   left join school.open_invoices i on i.company=c and i.number=x.number
   left join school.documents u on u.company=c and u.reverses=x.number where x.company=c),'[]'),
 'members',case when access_role='Owner' then (select jsonb_agg(jsonb_build_object('email',u.email,'role',m.role) order by u.email)
  from school.members m join auth.users u on m.person=u.id where m.company=c) else '[]'::jsonb end)
$function$;

-- Keep one invoker RPC and one authenticated gateway. The former dispatcher
-- remains private. Standard posting still takes the original company lock.
alter function school.dispatch(text,uuid,jsonb) rename to dispatch_books;
revoke all on function school.dispatch_books(text,uuid,jsonb) from public,anon,authenticated;
create or replace function school.dispatch(op text,c uuid,p jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare who uuid:=auth.uid(); access_role text; rules school.posting_rules;
begin
 if op in ('application') then
  if who is null or not exists(select from auth.users where id=who and not is_anonymous and email_confirmed_at is not null)
   then raise exception 'Sign in with a verified email'; end if;
  perform 1 from school.companies x join school.members m on m.company=x.id
    where x.id=c and m.person=who for update of x;
  select role into access_role from school.members where company=c and person=who;
  if access_role is null or access_role='Viewer' then raise exception 'Read-only access or missing company membership'; end if;
  select * into strict rules from school.posting_rules where company=c;
  if access_role<>'Owner' and (rules.require_approval or (rules.owner_reverse and p->>'undoes' is not null))
  then raise exception 'Owner required for this application action'; end if;
  return school.change_application(c,p,who);
 end if;
 return school.dispatch_books(op,c,p);
end $$;
revoke all on function school.dispatch(text,uuid,jsonb) from public,anon,authenticated;
grant execute on function school.dispatch(text,uuid,jsonb) to authenticated;
