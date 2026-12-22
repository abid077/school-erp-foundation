-- 023. Match any open debit with any open credit of the same party, and add
-- a Refund that is matched to the credit it repays when it is posted.
-- Accounting Review is rewritten without per-row scans. Same checks and output.
set local lock_timeout='3s';

create or replace function school.change_application(c uuid,p jsonb,who uuid) returns jsonb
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
    or i.kind not in ('Invoice','Purchase','Journal') or d<greatest(s.posting_date,i.posting_date)
    or (sp.party,sp.customer_no,sp.vendor_no,sp.account,sp.posting_group) is distinct from
       (ip.party,ip.customer_no,ip.vendor_no,ip.account,ip.posting_group)
    or sign(ip.paise)<>(case when ip.party='Vendor' then -1 else 1 end) or sign(sp.paise)=sign(ip.paise)
    or exists(select from school.documents where company=c and reverses in (src,inv))
 then raise exception 'Select opposite open entries for the same party, posting group and control on a valid date'; end if;
 -- A smaller concurrent allocation might leave enough capacity while
 -- changing the balance the operator confirmed. Reject stale previews too.
 if amt>0 and (
   (p?'expected_invoice' and (p->>'expected_invoice')::bigint is distinct from
      (select i.amount-coalesce(sum(amount),0) from school.allocations where company=c and invoice=inv))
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

create or replace function school.trade_plan(c uuid,body jsonb) returns jsonb
language plpgsql stable set search_path='' as $$
declare
 result jsonb:=school.resolve_posting(c,body);
 typ text:=body->>'trade_type'; vendor boolean:=body->>'journal_party'='Vendor';
 a school.accounts; src school.documents; sp school.party_entries; left_now bigint;
begin
 if not (body?'trade_type') then
  if body?'refunds' then raise exception 'Only a refund can name the credit it repays'; end if;
  return result;
 end if;
 -- A refund returns an open credit to the party. It names that credit and is
 -- matched in the same transaction, so refunded money cannot settle an invoice.
 if typ='Refund' then
  if body->>'kind' is distinct from 'Journal' or vendor is null
     or body->>'party_side' is distinct from (case when vendor then 'Credit' else 'Debit' end)
  then raise exception 'Use a customer debit or vendor credit for a refund'; end if;
  select * into strict a from school.accounts where company=c and code=result#>>'{lines,0,account}';
  if a.purpose not in ('Cash','Bank') or (a.purpose='Bank' and result#>>'{lines,0,bank_no}' is null)
  then raise exception 'Select cash or a bank card for a refund'; end if;
  select * into src from school.documents where company=c and number=body->>'refunds';
  select * into sp from school.party_entries where company=c and document=body->>'refunds';
  if src.number is null or sp.party is null or src.kind not in ('Journal','Receipt','Payment')
     or src.posting_date>(body->>'date')::date
     or exists(select from school.documents where company=c and reverses=src.number)
     or (sp.party,coalesce(sp.customer_no,sp.vendor_no),sp.account,sp.posting_group) is distinct from
        (body->>'journal_party',body->>'party_no',result->>'control',result->>'posting_group')
     or sign(sp.paise)<>(case when vendor then 1 else -1 end)
  then raise exception 'Choose an open credit of the same party to refund'; end if;
  left_now:=school.settlement_capacity(c,src.number,(body->>'date')::date,src.amount);
  if (result->>'amount')::bigint>left_now then
   raise exception 'Refund exceeds the open credit on %. Maximum is INR %.',src.number,round(left_now::numeric/100,2);
  end if;
  return result||jsonb_build_object('trade_type',typ,'refunds',src.number);
 end if;
 if body?'refunds' then raise exception 'Only a refund can name the credit it repays'; end if;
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
  if response->>'trade_type'='Refund' then
   perform school.change_application(c,jsonb_build_object(
     'request',md5('refund/'||c::text||'/'||(body->>'request'))::uuid,'source',response->>'refunds',
     'invoice',response->>'number','amount',response->>'amount','date',body->>'date','reason','Refund of '||(response->>'refunds')),auth.uid());
  end if;
 end if;
 return response;
end $$;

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
), used_by_source as (
 select source,sum(change) amount from applications group by source
), used_by_target as (
 select invoice,sum(change) amount from applications group by invoice
), control_lines as (
 select document,account,paise,count(*) n from lines group by document,account,paise
), reversed_docs as (
 select reverses number from docs where reverses is not null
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
    +coalesce(us.amount,0)-coalesce(ut.amount,0) movement
 from docs d join parties p on p.document=d.number
 left join used_by_source us on us.source=d.number
 left join used_by_target ut on ut.invoice=d.number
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
 left join control_lines cl on cl.document=d.number and cl.account=p.account and cl.paise=p.paise
 where (d.kind in ('Receipt','Payment','Invoice','Purchase') and p.document is null)
 or (p.document is not null and (abs(p.paise)<>d.amount or d.customer_no is distinct from p.customer_no
 or (d.kind in ('Invoice','Receipt') and p.party<>'Customer') or (d.kind in ('Purchase','Payment') and p.party<>'Vendor')
 or (d.kind in ('Invoice','Payment') and p.paise<0) or (d.kind in ('Purchase','Receipt') and p.paise>0)
 or coalesce(cl.n,0)<>1))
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
  or sign(p.paise)=sign(q.paise) or s.kind not in ('Receipt','Payment','Journal') or i.kind not in ('Invoice','Purchase','Journal')
  or sign(q.paise)<>(case when q.party='Vendor' then -1 else 1 end)
 union all
 select 'Application',a.source,null,'Reversed document still has an application'
 from applications a where a.source in (select number from reversed_docs) or a.invoice in (select number from reversed_docs)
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
$function$;

revoke all on function school.change_application(uuid,jsonb,uuid),school.trade_plan(uuid,jsonb),
 school.post(uuid,jsonb,boolean),school.book_review(uuid,date) from public,anon,authenticated;
