-- 021. Hardening only. No posted row, amount or permission changes.
-- Apply after 020, in one transaction.
set local lock_timeout='3s';

-- Row triggers do not fire on TRUNCATE. Refuse it on every sealed table.
do $guard$
declare t text;
begin
 foreach t in array array['documents','entries','party_entries','bank_entries','entry_registry',
   'posting_receipts','batch_documents','batches','application_events','changes','bank_statements'] loop
  execute format('create trigger no_truncate before truncate on school.%I for each statement execute function school.keep_posted()',t);
 end loop;
end $guard$;

-- The change log needs a stable order and a primary key.
alter table school.changes add column id bigint generated always as identity;
alter table school.changes add primary key (id);

-- An account's identity is part of history once a line points at it. Changing
-- Income to Expense would silently restate every earlier report.
create function school.keep_account_identity() returns trigger
language plpgsql set search_path='' as $$
begin
 if tg_op='DELETE' then
  if exists(select from school.entries where company=old.company and account=old.code)
  then raise exception 'Account % has postings and cannot be deleted. Block it instead.',old.code; end if;
  return old;
 end if;
 if (new.company,new.code,new.category,new.purpose) is distinct from (old.company,old.code,old.category,old.purpose)
    and exists(select from school.entries where company=old.company and account=old.code)
 then raise exception 'Account % has postings. Its number, category and purpose are fixed.',old.code; end if;
 return new;
end $$;
create trigger account_identity before update of company,code,category,purpose or delete on school.accounts
 for each row execute function school.keep_account_identity();
revoke all on function school.keep_account_identity() from public,anon,authenticated;

-- Evidence of what the books looked like when a period was closed. The
-- digest covers every G/L, party and bank line up to the period end.
create table school.period_closings(
 company uuid not null, id bigint generated always as identity, starts date not null, ends date not null,
 closed_by uuid, closed_at timestamptz not null default clock_timestamp(),
 documents bigint not null, debits bigint not null, digest text not null,
 primary key(company,id), foreign key(company,starts) references school.periods(company,starts)
);
create index closings_by_period on school.period_closings(company,starts,id desc);
alter table school.period_closings enable row level security;
revoke all on school.period_closings from public,anon,authenticated;
create trigger keep_posted before update or delete on school.period_closings
 for each row execute function school.keep_posted();
create trigger no_truncate before truncate on school.period_closings
 for each statement execute function school.keep_posted();

create function school.ledger_digest(c uuid,through date) returns jsonb
language sql stable set search_path='' as $$
 with docs as materialized (
  select number,kind,posting_date,amount,applies_to,reverses from school.documents where company=c and posting_date<=through
 ), lines as (
  select e.document k,e.line_no n,concat_ws('|','G',e.document,e.line_no,e.account,e.paise,b.bank_no) v,e.paise
   from school.entries e join docs d on d.number=e.document
   left join school.bank_entries b using(company,document,line_no) where e.company=c
  union all
  select p.document,0,concat_ws('|','P',p.document,p.party,coalesce(p.customer_no,p.vendor_no),p.account,p.paise,p.due_date,p.external_no),0
   from school.party_entries p join docs d on d.number=p.document where p.company=c
  union all
  select d.number,-1,concat_ws('|','D',d.number,d.kind,d.posting_date,d.amount,d.applies_to,d.reverses),0 from docs d
 )
 select jsonb_build_object('documents',(select count(*) from docs),
  'debits',coalesce(sum(greatest(paise,0)),0),
  'digest',encode(sha256(convert_to(coalesce(string_agg(v,E'\n' order by k collate "C",n),''),'UTF8')),'hex')) from lines
$$;

create function school.record_closing() returns trigger
language plpgsql set search_path='' as $$
declare s jsonb;
begin
 if new.closed and not old.closed then
  s:=school.ledger_digest(new.company,new.ends);
  insert into school.period_closings(company,starts,ends,closed_by,documents,debits,digest)
  values(new.company,new.starts,new.ends,auth.uid(),(s->>'documents')::bigint,(s->>'debits')::bigint,s->>'digest');
 end if;
 return new;
end $$;
create trigger record_closing after update of closed on school.periods
 for each row execute function school.record_closing();

-- For every period that is closed now, recompute the digest and compare.
create function school.check_closings(c uuid) returns jsonb
language sql stable set search_path='' as $$
 select coalesce(jsonb_agg(jsonb_build_object('starts',p.starts,'ends',p.ends,'closed_at',k.closed_at,
   'state',case when k.id is null then 'No evidence (closed before 021)'
                when k.digest=s.now->>'digest' and k.ends=p.ends then 'Unchanged' else 'Changed' end) order by p.starts),'[]')
 from school.periods p
 left join lateral (select * from school.period_closings x where x.company=p.company and x.starts=p.starts order by id desc limit 1) k on true
 cross join lateral (select school.ledger_digest(c,p.ends) as now) s
 where p.company=c and p.closed
$$;
revoke all on function school.ledger_digest(uuid,date),school.record_closing(),school.check_closings(uuid)
 from public,anon,authenticated;

-- Foreign keys reported without a covering index by the Supabase advisor.
create index entries_by_fee on school.entries(company,fee) where fee is not null;
create index documents_by_kind on school.documents(company,kind);
create index bank_entries_by_group on school.bank_entries(company,posting_group,account);
create index bank_entries_by_bank_group on school.bank_entries(company,bank_no,posting_group);
create index bank_accounts_by_group on school.bank_accounts(company,posting_group);
create index statements_by_account on school.bank_statements(company,account);
create index party_by_group on school.party_entries(company,party,posting_group,account);
create index fees_by_income on school.fees(company,income);
