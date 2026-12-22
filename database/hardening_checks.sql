-- Rollback checks for 021-025. Run as the database owner in a test database.
begin;
create function pg_temp.call(op text,p jsonb default '{}') returns jsonb language sql as
 $$ select public.school_erp(op,nullif(current_setting('t.c',true),'')::uuid,p) $$;
create function pg_temp.post(p jsonb) returns text language sql as
 $$ select pg_temp.call('post',jsonb_build_object('request',gen_random_uuid(),'date','2026-05-10','memo',gen_random_uuid()::text)||p)->>'number' $$;
create function pg_temp.fails(op text,p jsonb,pattern text) returns void language plpgsql as $$
begin
 begin perform pg_temp.call(op,p);
 exception when others then
  if sqlerrm !~ pattern then raise exception 'Expected "%", got "%"',pattern,sqlerrm; end if; return;
 end;
 raise exception 'Expected failure: %',pattern;
end $$;
create function pg_temp.sql_fails(q text,pattern text) returns void language plpgsql as $$
begin
 begin execute q;
 exception when others then
  if sqlerrm !~ pattern then raise exception 'Expected "%", got "%"',pattern,sqlerrm; end if; return;
 end;
 raise exception 'Expected failure: %',q;
end $$;
create function pg_temp.act(n int) returns void language sql as
 $$ select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-00000000000'||n,true) $$;
insert into auth.users(id,email,email_confirmed_at) select ('00000000-0000-4000-8000-00000000000'||n)::uuid,'hard'||n||'@example.invalid',now() from generate_series(1,4) n;
select pg_temp.act(1);
select set_config('t.c',pg_temp.call('create','{"name":"Hardening","starts":"2026-04-01"}')->>'id',true);

do $$
declare cust text; ven text; pay jsonb;
begin
 cust:=pg_temp.call('customer','{"name":"Parent"}')->>'number'; ven:=pg_temp.call('vendor','{"name":"Books"}')->>'number';
 perform pg_temp.post('{"kind":"Journal","lines":[{"account":"110100","amount":"50000","side":"Debit"},{"account":"310100","amount":"50000","side":"Credit"}]}');
 -- 022: reversed bills release the number, active ones do not.
 pay:=jsonb_build_object('kind','Purchase','vendor',ven,'external','INV-01','lines','[{"account":"510200","amount":"1000"}]'::jsonb);
 perform pg_temp.post(pay);
 perform pg_temp.fails('post',pay||jsonb_build_object('request',gen_random_uuid(),'date','2026-05-11','memo','x','external','inv-01 '),'already posted');
end $$;
do $$
declare cust text:='CUS-000001'; ven text:='VEN-000001'; adv text; ref text; inv text; aid text; c uuid:=current_setting('t.c')::uuid;
 r jsonb; pg jsonb; seen int:=0; af jsonb; deb text; bad jsonb; rev int;
begin
 perform pg_temp.fails('post',jsonb_build_object('kind','Purchase','vendor',ven,'external','INV 01','request',gen_random_uuid(),'date','2026-05-11','memo','x','lines','[{"account":"510200","amount":"1000"}]'::jsonb),'^This looks like PI-000001');
 perform pg_temp.post('{"kind":"Reversal","reference":"PI-000001"}');
 if pg_temp.post(jsonb_build_object('kind','Purchase','vendor',ven,'external','INV-01','lines','[{"account":"510200","amount":"900"}]'::jsonb))<>'PI-000002' then raise exception 'Corrected bill'; end if;

 -- 023: refund is matched to its advance; the refunded part cannot be applied again.
 adv:=pg_temp.post(jsonb_build_object('kind','Journal','trade_type','Advance','journal_party','Customer','party_no',cust,'party_side','Credit','account','110100','amount','8000'));
 bad:=jsonb_build_object('kind','Journal','trade_type','Refund','refunds',adv,'journal_party','Customer','party_no',cust,'party_side','Debit','account','110100','date','2026-05-12','memo','refund');
 perform pg_temp.fails('preview',bad||jsonb_build_object('amount','8001','request',gen_random_uuid()),'Refund exceeds');
 perform pg_temp.fails('preview',bad||jsonb_build_object('amount','80','request',gen_random_uuid(),'account','410100'),'Select cash or a bank card');
 perform pg_temp.fails('preview',(bad-'trade_type')||jsonb_build_object('amount','80','request',gen_random_uuid()),'Only a refund');
 perform pg_temp.fails('preview',bad||jsonb_build_object('amount','80','request',gen_random_uuid(),'date','2026-05-09'),'open credit of the same party');
 ref:=pg_temp.post(bad||'{"amount":"5000"}');
 inv:=pg_temp.post(jsonb_build_object('kind','Invoice','customer',cust,'lines','[{"account":"410100","amount":"8000"}]'::jsonb));
 perform pg_temp.fails('application',jsonb_build_object('request',gen_random_uuid(),'date','2026-05-12','source',adv,'invoice',inv,'amount','3001','reason','x'),'exceeds available');
 perform pg_temp.call('application',jsonb_build_object('request',gen_random_uuid(),'date','2026-05-12','source',adv,'invoice',inv,'amount','3000','reason','x'));
 if (select remaining from school.open_invoices where company=c and number=inv)<>5000
    or (select sum(paise) from school.party_entries where company=c and customer_no=cust)<>5000 then raise exception 'Refund left the invoice and party balance apart'; end if;
 perform pg_temp.fails('post',jsonb_build_object('kind','Reversal','reference',ref,'request',gen_random_uuid(),'date','2026-05-12','memo','r'),'unapply');
 -- An opening debit can be settled by a later credit. Direction still matters.
 deb:=pg_temp.post(jsonb_build_object('kind','Journal','journal_party','Customer','party_no',cust,'party_side','Debit','account','310100','amount','700'));
 adv:=pg_temp.post(jsonb_build_object('kind','Journal','trade_type','Advance','journal_party','Customer','party_no',cust,'party_side','Credit','account','110100','amount','700'));
 perform pg_temp.fails('application',jsonb_build_object('request',gen_random_uuid(),'date','2026-05-12','source',deb,'invoice',adv,'amount','700','reason','x'),'opposite open entries');
 aid:=pg_temp.call('application',jsonb_build_object('request',gen_random_uuid(),'date','2026-05-12','source',adv,'invoice',deb,'amount','700','reason','opening'))->>'id';
 r:=pg_temp.call('book_review','{"through":"2027-03-31"}');
 if not (r->>'can_close')::boolean then raise exception 'Review: %',r->'issues'; end if;
 perform pg_temp.call('application',jsonb_build_object('request',gen_random_uuid(),'date','2026-05-13','undoes',aid,'reason','undo'));
 if not (pg_temp.call('book_review','{"through":"2027-03-31"}')->>'can_close')::boolean then raise exception 'Unapply broke the review'; end if;

 -- 024: cash cannot go below zero on the date or on any later date.
 select revision into rev from school.posting_rules where company=c;
 perform pg_temp.call('cash_control',jsonb_build_object('revision',rev,'block_negative_cash',true));
 perform pg_temp.fails('post','{"kind":"Journal","request":"00000000-0000-4000-8000-0000000000c1","memo":"n","date":"2026-05-12","lines":[{"account":"510200","amount":"9999999","side":"Debit"},{"account":"110100","amount":"9999999","side":"Credit"}]}','overdrawn');
 perform pg_temp.fails('post','{"kind":"Journal","request":"00000000-0000-4000-8000-0000000000c2","memo":"early","date":"2026-05-01","lines":[{"account":"510200","amount":"1","side":"Debit"},{"account":"110100","amount":"1","side":"Credit"}]}','overdrawn');
 perform pg_temp.post('{"kind":"Journal","date":"2026-05-12","lines":[{"account":"510200","amount":"100","side":"Debit"},{"account":"110100","amount":"100","side":"Credit"}]}');
 -- Blocked party: no new invoice, settlement still allowed.
 perform pg_temp.call('party_edit',jsonb_build_object('party','Customer','number',cust,'name','Parent Two','blocked',true,'revision',1));
 perform pg_temp.fails('party_edit',jsonb_build_object('party','Customer','number',cust,'name','Old','blocked',false,'revision',1),'changed');
 perform pg_temp.fails('preview',jsonb_build_object('kind','Invoice','customer',cust,'request',gen_random_uuid(),'date','2026-05-12','memo','b','lines','[{"account":"410100","amount":"5"}]'::jsonb),'is blocked');
 perform pg_temp.post(jsonb_build_object('kind','Receipt','reference',inv,'account','110100','amount','5000','date','2026-05-12'));

 -- 025: reads agree with the ledger; pages join without a gap or repeat.
 r:=pg_temp.call('trial_balance','{"from":"2026-05-11","through":"2027-03-31"}');
 if not (r->>'balanced')::boolean or exists(select from jsonb_array_elements(r->'rows') x where (x->>'closing')::bigint<>
   (select coalesce(sum(paise),0) from school.entries where company=c and account=x->>'code')) then raise exception 'Trial balance %',r; end if;
 loop
  pg:=pg_temp.call('ledger_page',jsonb_build_object('account','110100','limit',2,'after',af));
  seen:=seen+jsonb_array_length(pg->'rows'); af:=pg->'next'; exit when af='null'::jsonb;
 end loop;
 if seen<>(select count(*) from school.entries where company=c and account='110100')
  or (pg#>>'{rows,-1,balance}') is distinct from (pg->>'closing') then raise exception 'Paging lost lines'; end if;

 -- 021: closing leaves evidence that recomputes to the same digest.
 perform pg_temp.call('lock','{"starts":"2026-04-01","closed":true}');
 if pg_temp.call('check_closings')#>>'{0,state}'<>'Unchanged' then raise exception 'Closing evidence'; end if;
end $$;
set constraints all immediate;
select pg_temp.sql_fails('truncate school.'||t||' cascade','immutable') from unnest(array['documents','entries','changes','application_events','period_closings','posting_receipts']) t;
select pg_temp.sql_fails('update school.accounts set category=''Expense'' where code=''410100'' and company='''||current_setting('t.c')||'''','are fixed');
select pg_temp.sql_fails('update school.period_closings set debits=0','immutable');
-- Tampering below the triggers is still visible in the closing check.
alter table school.entries disable trigger user;
update school.entries set account='410200' where company=current_setting('t.c')::uuid and account='410100';
alter table school.entries enable trigger user;
do $$ begin if pg_temp.call('check_closings')#>>'{0,state}'<>'Changed' then raise exception 'Tampering missed'; end if; end $$;

-- Roles.
select pg_temp.call('member','{"email":"hard2@example.invalid","role":"Accountant"}');
select pg_temp.call('member','{"email":"hard3@example.invalid","role":"Viewer"}');
select pg_temp.act(2);
select pg_temp.fails(op,'{"revision":1,"party":"Vendor","number":"VEN-000001","name":"x","blocked":true,"block_negative_cash":false,"email":"hard2@example.invalid"}','Only the owner') from unnest(array['cash_control','party_edit','owner']) op;
select pg_temp.act(3);
select pg_temp.call('trial_balance','{"from":"2026-04-01","through":"2026-04-30"}') is not null;
select pg_temp.fails('party_edit','{}','Read-only');
select pg_temp.act(4);
select pg_temp.fails(op,'{"from":"2026-04-01","through":"2026-04-30","account":"110100"}','No company access') from unnest(array['trial_balance','ledger_page','check_closings']) op;
select pg_temp.act(1);
select pg_temp.fails('owner','{"email":"hard1@example.invalid"}','another registered');
select pg_temp.call('owner','{"email":"hard2@example.invalid"}');
do $$ begin
 if (select count(*) from school.members where company=current_setting('t.c')::uuid and role='Owner')<>2 then raise exception 'Second owner'; end if;
 if exists(select from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname in ('school','campus')
   and has_function_privilege('authenticated',p.oid,'execute') and p.proname<>'dispatch') then raise exception 'Private function exposed'; end if;
 if exists(select from pg_class k join pg_namespace n on n.oid=k.relnamespace where n.nspname in ('school','campus') and k.relkind in ('r','v')
   and has_table_privilege('authenticated',k.oid,'select,insert,update,delete')) then raise exception 'Private table exposed'; end if;
end $$;
rollback;
