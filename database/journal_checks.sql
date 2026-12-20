-- Synthetic company, always rolled back. Run with migrations through 015.
begin;
set local lock_timeout='2s';
set local statement_timeout='15s';
set local plpgsql.check_asserts=on;
do $journal$
declare
 u uuid:=gen_random_uuid(); staff uuid:=gen_random_uuid(); c uuid; customer text; vendor text; acct text;
 j jsonb; b jsonb; p jsonb; r jsonb; cfg jsonb; doc text; payload jsonb;
begin
 insert into auth.users(id,email,email_confirmed_at) values(u,u::text||'@example.invalid',now());
 perform set_config('request.jwt.claim.sub',u::text,true);
 c:=(public.school_erp('create',null,'{"name":"Journal proof","starts":"2026-04-01"}')->>'id')::uuid;
 insert into auth.users(id,email,email_confirmed_at) values(staff,staff::text||'@example.invalid',now());
 insert into school.members values(c,staff,'Accountant');
 customer:=public.school_erp('customer',c,'{"name":"Buyer","terms":15}')->>'number';
 vendor:=public.school_erp('vendor',c,'{"name":"Supplier","terms":15}')->>'number';
 payload:='{"title":"Adjustments","kind":"Journal","style":"Vouchers","date":"2026-04-05","memo":"Party journal","rows":[
  {"type":"G/L Account","account":"510300","balType":"Customer","side":"Debit","amount":5000,"partyJournal":true},
  {"type":"Bank Account","account":"B-110200","balType":"Vendor","side":"Credit","amount":3000,"partyJournal":true},
  {"type":"G/L Account","account":"410200","balType":"Customer","side":"Credit","amount":8000}
 ]}';
 payload:=jsonb_set(jsonb_set(jsonb_set(payload,'{rows,0,bal}',to_jsonb(customer)),'{rows,1,bal}',to_jsonb(vendor)),'{rows,2,bal}',to_jsonb(customer));
 b:=jsonb_build_object('id',gen_random_uuid(),'revision',0,'payload',payload);
 perform public.school_erp('batch_save',c,b);
 b:=b||'{"revision":1}';
 p:=public.school_erp('batch_preview',c,b);
 assert p#>>'{items,0,customer}'=customer and p#>>'{items,1,vendor}'=vendor and p#>>'{items,2,kind}'='Invoice',p::text;
 r:=public.school_erp('batch_post',c,b||jsonb_build_object('preview',p->'items'));
 assert exists(select from school.party_entries where company=c and customer_no=customer and account='110300' and paise=-5000);
 assert exists(select from school.party_entries where company=c and vendor_no=vendor and account='210100' and paise=3000);
 assert exists(select from school.bank_entries where company=c and bank_no='B-110200' and paise=-3000);
 assert (select sum(remaining) from school.open_invoices where company=c)=8000;
 select number into strict doc from school.open_invoices where company=c;
 payload:='{"title":"Applied","kind":"Journal","style":"Vouchers","date":"2026-04-06","memo":"Receipt","rows":[
  {"type":"Bank Account","account":"B-110200","balType":"Customer","side":"Debit","amount":2000}
 ]}';
 payload:=jsonb_set(jsonb_set(payload,'{rows,0,bal}',to_jsonb(customer)),'{rows,0,reference}',to_jsonb(doc));
 b:=jsonb_build_object('id',gen_random_uuid(),'revision',0,'payload',payload);
 perform public.school_erp('batch_save',c,b);
 b:=b||'{"revision":1}';
 p:=public.school_erp('batch_preview',c,b);
 assert p#>>'{items,0,kind}'='Receipt';
 perform public.school_erp('batch_post',c,b||jsonb_build_object('preview',p->'items'));
 assert (select sum(remaining) from school.open_invoices where company=c)=6000;
 select document into strict doc from school.party_entries where company=c and paise=-5000;
 perform public.school_erp('post',c,jsonb_build_object('kind','Reversal','date','2026-04-07','request',gen_random_uuid(),'memo','Reverse adjustment','reference',doc));
 assert exists(select from school.party_entries where company=c and customer_no=customer and paise=5000);
 r:=school.book_review(c,'2026-04-07');
 assert (r->>'can_close')::boolean,r::text;
 foreach acct in array array['110300','210100','110200'] loop
  j:=jsonb_build_object('kind','Journal','date','2026-04-08','request',gen_random_uuid(),'memo','Direct test','lines',
    jsonb_build_array(jsonb_build_object('account',acct,'side','Debit','amount',7500),
     jsonb_build_object('account','110100','side','Credit','amount',7500)));
  select to_jsonb(a) into strict cfg from school.accounts a where company=c and code=acct;
  assert cfg->>'direct'='false';
  begin
   perform public.school_erp('preview',c,j);
   raise exception 'Unapproved control accepted';
  exception when raise_exception then if sqlerrm not like 'Select a direct posting account%' then raise; end if; end;
  perform public.school_erp('account_settings',c,cfg||'{"direct":true,"blocked":true}');
  begin
   perform public.school_erp('preview',c,j);
   raise exception 'Blocked control accepted';
  exception when raise_exception then if sqlerrm not like 'Select a direct posting account%' then raise; end if; end;
  select to_jsonb(a) into strict cfg from school.accounts a where company=c and code=acct;
  perform public.school_erp('account_settings',c,cfg||'{"direct":true,"blocked":false,"direct_side":"Credit"}');
  begin
   perform public.school_erp('preview',c,j);
   raise exception 'Debit accepted on credit-only control';
  exception when raise_exception then if sqlerrm not like 'Direct Debit posting is disabled%' then raise; end if; end;
  select to_jsonb(a) into strict cfg from school.accounts a where company=c and code=acct;
  perform public.school_erp('account_settings',c,cfg||'{"direct_side":"Debit"}');
  perform set_config('request.jwt.claim.sub',staff::text,true);
  begin
   perform public.school_erp('preview',c,j);
   raise exception 'Accountant used owner-only control';
  exception when raise_exception then if sqlerrm not like 'Only an owner may post directly%' then raise; end if; end;
  begin
   perform public.school_erp('account_settings',c,cfg||'{"direct_owner":false}');
   raise exception 'Accountant changed control permission';
  exception when raise_exception then if sqlerrm not like 'Only the owner can change setup%' then raise; end if; end;
  perform set_config('request.jwt.claim.sub',u::text,true);
  select to_jsonb(a) into strict cfg from school.accounts a where company=c and code=acct;
  perform public.school_erp('account_settings',c,cfg||'{"direct_owner":false}');
  perform set_config('request.jwt.claim.sub',staff::text,true);
  p:=public.school_erp('preview',c,j);
  assert p#>>'{lines,0,direct_control}'='true';
  doc:=public.school_erp('post',c,j||jsonb_build_object('review_key',p->>'review_key'))->>'number';
  perform set_config('request.jwt.claim.sub',u::text,true);
  assert not exists(select from school.party_entries where company=c and document=doc);
  assert not exists(select from school.bank_entries where company=c and document=doc);
  r:=school.book_review(c,'2026-04-09');
  assert not (r->>'can_close')::boolean and r->>'differences'='1',r::text;
  select to_jsonb(a) into strict cfg from school.accounts a where company=c and code=acct;
  perform public.school_erp('account_settings',c,cfg||'{"direct":false}');
  j:=jsonb_build_object('kind','Reversal','date','2026-04-09','request',gen_random_uuid(),'memo','Correct direct test','reference',doc);
  p:=public.school_erp('preview',c,j);
  if p?'control_impact' then j:=j||jsonb_build_object('expectedImpact',p->'control_impact'); end if;
  perform public.school_erp('post',c,j);
  r:=school.book_review(c,'2026-04-09');
  assert (r->>'can_close')::boolean,r::text;
 end loop;
 -- Party as main or balancing account. The opposite line may be a direct
 -- control, including the same G/L code as the party's automatic posting.
 foreach acct in array array['110300','210100','110200'] loop
  select to_jsonb(a) into strict cfg from school.accounts a where company=c and code=acct;
  perform public.school_erp('account_settings',c,cfg||'{"direct":true,"direct_side":"Debit","direct_owner":true}');
  payload:='{"title":"Party controls","kind":"Journal","style":"Vouchers","date":"2026-04-10","memo":"Adjustment","rows":[
   {"type":"Customer","balType":"G/L Account","side":"Debit","amount":3300,"partyJournal":true},
   {"type":"G/L Account","balType":"Vendor","side":"Credit","amount":4400,"partyJournal":true}
  ]}';
  payload:=jsonb_set(jsonb_set(payload,'{rows,0,account}',to_jsonb(customer)),'{rows,0,bal}',to_jsonb(acct));
  payload:=jsonb_set(jsonb_set(payload,'{rows,1,account}',to_jsonb(acct)),'{rows,1,bal}',to_jsonb(vendor));
  b:=jsonb_build_object('id',gen_random_uuid(),'revision',0,'payload',payload);
  perform public.school_erp('batch_save',c,b);
  b:=b||'{"revision":1}';
  begin
   perform public.school_erp('batch_preview',c,b);
   raise exception 'Wrong control side accepted';
  exception when raise_exception then if sqlerrm not like 'Direct Credit posting is disabled%' then raise; end if; end;
  select to_jsonb(a) into strict cfg from school.accounts a where company=c and code=acct;
  perform public.school_erp('account_settings',c,cfg||'{"direct_side":"Credit"}');
  perform set_config('request.jwt.claim.sub',staff::text,true);
  begin
   perform public.school_erp('batch_preview',c,b);
   raise exception 'Owner-only mixed control accepted';
  exception when raise_exception then if sqlerrm not like 'Only an owner may post directly%' then raise; end if; end;
  perform set_config('request.jwt.claim.sub',u::text,true);
  p:=public.school_erp('batch_preview',c,b);
  assert p#>'{items,0,lines}' @> jsonb_build_array(jsonb_build_object('account',acct,'paise',-3300,'direct_control',true));
  assert p#>>'{items,0,lines,1,account}'='110300' and p#>>'{items,0,lines,1,paise}'='3300';
  assert p#>>'{items,1,lines,1,account}'='210100' and p#>>'{items,1,lines,1,paise}'='4400';
  select to_jsonb(a) into strict cfg from school.accounts a where company=c and code=acct;
  perform public.school_erp('account_settings',c,cfg||'{"direct":false}');
  begin
   perform public.school_erp('batch_post',c,b||jsonb_build_object('preview',p->'items'));
   raise exception 'Posted with stale permission';
  exception when raise_exception then if sqlerrm not like 'Select a direct posting account%' then raise; end if; end;
  select to_jsonb(a) into strict cfg from school.accounts a where company=c and code=acct;
  perform public.school_erp('account_settings',c,cfg||'{"direct":true}');
  r:=public.school_erp('batch_post',c,b||jsonb_build_object('preview',p->'items'));
  assert (select count(*) from school.party_entries q join school.batch_documents bd using(company,document)
    where q.company=c and bd.batch=(b->>'id')::uuid
     and ((q.customer_no=customer and q.paise=3300) or (q.vendor_no=vendor and q.paise=4400)))=2;
  assert not exists(select from school.bank_entries q join school.batch_documents bd using(company,document)
    where q.company=c and bd.batch=(b->>'id')::uuid);
  r:=school.book_review(c,'2026-04-10');
  assert not (r->>'can_close')::boolean and r->>'differences'='1', r::text;
  select to_jsonb(a) into strict cfg from school.accounts a where company=c and code=acct;
  perform public.school_erp('account_settings',c,cfg||'{"direct":false}');
  for doc in select document from school.batch_documents where company=c and batch=(b->>'id')::uuid loop
   perform public.school_erp('post',c,jsonb_build_object('kind','Reversal','date','2026-04-10','request',gen_random_uuid(),
    'memo','Cancel adjustment','reference',doc));
  end loop;
  r:=school.book_review(c,'2026-04-10');
  assert (r->>'can_close')::boolean,r::text;
 end loop;
end $journal$;
set constraints all immediate;
select 'Journal controls passed' as result;
rollback;
