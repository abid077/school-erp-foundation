-- 024. Cash control, party maintenance and a second owner.
set local lock_timeout='3s';
alter table school.posting_rules add column block_negative_cash boolean not null default false;
alter table school.customers add column blocked boolean not null default false, add column revision integer not null default 1;
alter table school.vendors add column blocked boolean not null default false, add column revision integer not null default 1;

-- Lowest closing balance of a cash account on a date and every later day.
create function school.lowest_cash(c uuid,acct text,d date) returns bigint
language sql stable set search_path='' as $$
 with days as (
  select greatest(h.posting_date,d) as day,sum(e.paise) as moved from school.entries e
  join school.documents h on h.company=e.company and h.number=e.document
  where e.company=c and e.account=acct group by 1
 ), running as (select day,sum(moved) over(order by day) as balance from days)
 select coalesce(least(min(balance),(select coalesce(sum(moved),0) from days where day=d)),0)::bigint from running
$$;

alter function school.plan_posting(uuid,jsonb) rename to plan_with_dimensions;
create function school.plan_posting(c uuid,body jsonb) returns jsonb
language plpgsql stable set search_path='' as $$
declare plan jsonb:=school.plan_with_dimensions(c,body); r record; low bigint;
begin
 if body->>'kind' in ('Invoice','Purchase') or (body->>'kind'='Journal' and body?'journal_party'
     and body->>'trade_type' is distinct from 'Refund') then
  -- A blocked party can still settle, be refunded and be corrected.
  if exists(select from school.customers where company=c and number=plan->>'customer' and blocked)
     or exists(select from school.vendors where company=c and number=plan->>'vendor' and blocked)
  then raise exception '% is blocked for new transactions',coalesce(plan->>'customer',plan->>'vendor'); end if;
 end if;
 if body->>'kind'<>'Reversal' and (select block_negative_cash from school.posting_rules where company=c) then
  for r in select a.code,a.name,sum((l->>'paise')::bigint) as net from jsonb_array_elements(plan->'lines') l
     join school.accounts a on a.company=c and a.code=l->>'account' and a.purpose='Cash'
     group by a.code,a.name having sum((l->>'paise')::bigint)<0 loop
   low:=school.lowest_cash(c,r.code,(body->>'date')::date);
   if low+r.net<0 then
    raise exception '% would be overdrawn. Available from this date is INR %.',r.name,round(greatest(low,0)::numeric/100,2);
   end if;
  end loop;
 end if;
 return plan;
end $$;

-- Owner-only setup. Called with the company row locked.
create function school.manage_controls(op text,c uuid,p jsonb,who uuid) returns jsonb
language plpgsql set search_path='' as $$
declare before jsonb; after jsonb; person_id uuid; label text:=btrim(p->>'name');
begin
 if op='cash_control' then
  if jsonb_typeof(p->'block_negative_cash') is distinct from 'boolean' then raise exception 'Choose the cash rule'; end if;
  update school.posting_rules set block_negative_cash=(p->>'block_negative_cash')::boolean,revision=revision+1
   where company=c and revision=(p->>'revision')::int returning to_jsonb(posting_rules)-'company' into after;
  if after is null then raise exception 'Posting rules changed. Refresh before saving.'; end if;
 elsif op='party_edit' then
  if p->>'party' is null or p->>'party' not in ('Customer','Vendor') or jsonb_typeof(p->'blocked') is distinct from 'boolean'
     or coalesce(length(label),0) not between 1 and 120
  then raise exception 'Check the party name and status'; end if;
  if p->>'party'='Customer' then
   select to_jsonb(x)-'company' into before from school.customers x where company=c and number=p->>'number';
   update school.customers set name=label,blocked=(p->>'blocked')::boolean,terms=coalesce((p->>'terms')::int,terms),revision=revision+1
    where company=c and number=p->>'number' and revision=(p->>'revision')::int returning to_jsonb(customers)-'company' into after;
  else
   select to_jsonb(x)-'company' into before from school.vendors x where company=c and number=p->>'number';
   update school.vendors set name=label,blocked=(p->>'blocked')::boolean,terms=coalesce((p->>'terms')::int,terms),revision=revision+1
    where company=c and number=p->>'number' and revision=(p->>'revision')::int returning to_jsonb(vendors)-'company' into after;
  end if;
  if after is null then raise exception 'This account changed or does not exist. Refresh before saving.'; end if;
 elsif op='owner' then
  -- The caller stays an owner, so a company always has at least one.
  select id into person_id from auth.users where lower(email)=lower(btrim(p->>'email')) and email_confirmed_at is not null and not is_anonymous;
  if person_id is null or person_id=who then raise exception 'Choose another registered, verified user'; end if;
  select jsonb_build_object('role',role) into before from school.members where company=c and person=person_id;
  insert into school.members values(c,person_id,'Owner') on conflict(company,person) do update set role='Owner';
  after:=jsonb_build_object('person',person_id,'role','Owner');
 else raise exception 'Unknown operation'; end if;
 insert into school.changes(company,actor,action,details)
  values(c,who,op,jsonb_strip_nulls(jsonb_build_object('number',p->>'number','before',before,'after',after)));
 return after;
end $$;

create or replace function school.dispatch(op text,c uuid,p jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare who uuid:=auth.uid(); access_role text; rules school.posting_rules;
begin
 if op in ('application','dimension','cash_control','party_edit','owner') then
  if who is null or not exists(select from auth.users where id=who and not is_anonymous and email_confirmed_at is not null)
   then raise exception 'Sign in with a verified email'; end if;
  perform 1 from school.companies x join school.members m on m.company=x.id
    where x.id=c and m.person=who for update of x;
  select role into access_role from school.members where company=c and person=who;
  if access_role is null or access_role='Viewer' then raise exception 'Read-only access or missing company membership'; end if;
  select * into strict rules from school.posting_rules where company=c;
  if op in ('cash_control','party_edit','owner') then
   if access_role<>'Owner' then raise exception 'Only the owner can change setup'; end if;
   return school.manage_controls(op,c,p,who);
  end if;
  if op='dimension' then
   if access_role<>'Owner' then raise exception 'Only owners can change dimensions'; end if;
   return school.save_dimension(c,p);
  end if;
  if access_role<>'Owner' and (rules.require_approval or (rules.owner_reverse and p->>'undoes' is not null))
  then raise exception 'Owner required for this application action'; end if;
  return school.change_application(c,p,who);
 end if;
 return school.dispatch_books(op,c,p);
end $$;
revoke all on function school.lowest_cash(uuid,text,date),school.plan_with_dimensions(uuid,jsonb),
 school.plan_posting(uuid,jsonb),school.manage_controls(text,uuid,jsonb,uuid),school.dispatch(text,uuid,jsonb)
 from public,anon,authenticated;
grant execute on function school.dispatch(text,uuid,jsonb) to authenticated;
