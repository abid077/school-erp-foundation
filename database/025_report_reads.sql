-- 025. Server-side reads, so reports no longer need the whole history in the
-- browser. Read-only: no company lock, any member may call them.
set local lock_timeout='3s';

create function school.trial_balance(c uuid,first_day date,last_day date) returns jsonb
language sql stable set search_path='' as $$
 with moved as (
  select e.account,
   coalesce(sum(e.paise) filter(where d.posting_date<first_day),0)::bigint opening,
   coalesce(sum(greatest(e.paise,0)) filter(where d.posting_date>=first_day),0)::bigint debit,
   coalesce(-sum(least(e.paise,0)) filter(where d.posting_date>=first_day),0)::bigint credit
  from school.entries e join school.documents d on d.company=e.company and d.number=e.document
  where e.company=c and d.posting_date<=last_day group by e.account
 ), rows as (
  select a.code,a.name,a.category,a.purpose,a.subgroup,coalesce(m.opening,0) opening,coalesce(m.debit,0) debit,
   coalesce(m.credit,0) credit,coalesce(m.opening+m.debit-m.credit,0) closing
  from school.accounts a left join moved m on m.account=a.code where a.company=c
 )
 select jsonb_build_object('from',first_day,'through',last_day,
  'rows',coalesce((select jsonb_agg(to_jsonb(r) order by r.code) from rows r),'[]'),
  'debit',(select coalesce(sum(debit),0) from rows),'credit',(select coalesce(sum(credit),0) from rows),
  'balanced',(select coalesce(sum(closing),0)=0 and coalesce(sum(opening),0)=0 and coalesce(sum(debit),0)=coalesce(sum(credit),0) from rows))
$$;

-- Keyset paging in ledger order. 'next' goes back unchanged as 'after'.
-- 'balance' is the running balance of the selected account, party or bank.
create function school.ledger_page(c uuid,p jsonb) returns jsonb
language plpgsql stable set search_path='' as $$
declare
 acct text:=nullif(p->>'account',''); cust text:=nullif(p->>'customer',''); vend text:=nullif(p->>'vendor',''); bank text:=nullif(p->>'bank','');
 d1 date:=coalesce(nullif(p->>'from','')::date,'0001-01-01'); d2 date:=coalesce(nullif(p->>'through','')::date,'9999-12-31');
 n int:=least(greatest(coalesce((p->>'limit')::int,100),1),500);
 ad date:=(p#>>'{after,date}')::date; ae bigint:=(p#>>'{after,entry}')::bigint; result jsonb;
begin
 if num_nonnulls(acct,cust,vend,bank)<>1 then raise exception 'Choose one account, customer, vendor or bank'; end if;
 with lines as (
  select d.posting_date,g.entry_no,d.number,d.document_no,d.kind,d.memo,e.account,e.paise,d.reverses
  from school.entries e
  join school.documents d on d.company=e.company and d.number=e.document
  join school.entry_registry g on g.company=e.company and g.document=e.document and g.line_no=e.line_no
  left join school.bank_entries b on b.company=e.company and b.document=e.document and b.line_no=e.line_no
  left join school.party_entries q on q.company=e.company and q.document=e.document and q.account=e.account and q.paise=e.paise
  where e.company=c and d.posting_date<=d2
   and (acct is null or e.account=acct) and (bank is null or b.bank_no=bank)
   and (cust is null or q.customer_no=cust) and (vend is null or q.vendor_no=vend)
 ), running as (
  select *,sum(paise) over(order by posting_date,entry_no) balance from lines
 ), page as (
  select * from running where posting_date>=d1 and (ad is null or (posting_date,entry_no)>(ad,ae))
  order by posting_date,entry_no limit n+1
 ), shown as (select * from page order by posting_date,entry_no limit n)
 select jsonb_build_object(
  'opening',(select coalesce(sum(paise),0) from lines where posting_date<d1),
  'closing',(select coalesce(sum(paise),0) from lines),
  'rows',coalesce((select jsonb_agg(to_jsonb(s) order by posting_date,entry_no) from shown s),'[]'),
  'next',case when (select count(*) from page)>n then
    (select jsonb_build_object('date',posting_date,'entry',entry_no) from shown order by posting_date desc,entry_no desc limit 1) end)
 into result;
 return result;
end $$;

alter function school.dispatch(text,uuid,jsonb) rename to dispatch_writes;
revoke all on function school.dispatch_writes(text,uuid,jsonb) from public,anon,authenticated;
create function school.dispatch(op text,c uuid,p jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare who uuid:=auth.uid(); d1 date; d2 date;
begin
 if op in ('trial_balance','ledger_page','check_closings') then
  if who is null or not exists(select from auth.users where id=who and not is_anonymous and email_confirmed_at is not null)
   then raise exception 'Sign in with a verified email'; end if;
  if not exists(select from school.members where company=c and person=who) then raise exception 'No company access'; end if;
  if op='ledger_page' then return school.ledger_page(c,p); end if;
  if op='check_closings' then return school.check_closings(c); end if;
  d1:=(p->>'from')::date; d2:=(p->>'through')::date;
  if d1 is null or d2 is null or d1>d2 then raise exception 'Choose a valid date range'; end if;
  return school.trial_balance(c,d1,d2);
 end if;
 return school.dispatch_writes(op,c,p);
end $$;
revoke all on function school.trial_balance(uuid,date,date),school.ledger_page(uuid,jsonb),school.dispatch(text,uuid,jsonb)
 from public,anon,authenticated;
grant execute on function school.dispatch(text,uuid,jsonb) to authenticated;
