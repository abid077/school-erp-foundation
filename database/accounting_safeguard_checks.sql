-- Run after 016 as a database owner. All data is synthetic and rolled back.
begin;
set local lock_timeout='2s';
set local statement_timeout='15s';
set local plpgsql.check_asserts=on;
do $proof$
declare
 u uuid:=gen_random_uuid(); c uuid; buyer text; supplier text; sale text; bill text;
 p jsonb; r jsonb; v jsonb; original jsonb; before_count int; period_end date:='2027-03-31';
begin
 insert into auth.users(id,email,email_confirmed_at) values(u,u::text||'@example.invalid',now());
 perform set_config('request.jwt.claim.sub',u::text,true);
 c:=(public.school_erp('create',null,'{"name":"Accounting safeguards test","starts":"2026-04-01"}')->>'id')::uuid;
 buyer:=public.school_erp('customer',c,'{"name":"Buyer A"}')->>'number';
 supplier:=public.school_erp('vendor',c,'{"name":"Vendor A"}')->>'number';
 assert not has_function_privilege('authenticated','school.document_line_error(text,text,text,bigint,boolean)','execute');

 -- The control side, cash / bank side and the invoice account classifications all matter.
 assert school.document_line_error('Invoice','Expense','General',-100,false) is not null;
 assert school.document_line_error('Purchase','Income','General',100,false) is not null;
 assert school.document_line_error('Receipt','Asset','Bank',-100,false) is not null;
 assert school.document_line_error('Payment','Asset','Cash',100,false) is not null;
 assert school.document_line_error('Purchase','Asset','General',100,false) is null;
 assert school.document_line_error('Payment','Liability','Payable',100,true) is not null;

 p:=jsonb_build_object('kind','Invoice','customer',buyer,'memo','Services','date','2026-06-01',
   'request',gen_random_uuid(),'lines','[{"account":"410100","amount":10005}]'::jsonb);
 begin
  perform public.school_erp('preview',c,p||'{"amount":10000}');
  raise exception 'Header mismatch accepted';
 exception when raise_exception then if sqlerrm not like 'Document amount differs%' then raise; end if; end;
 begin
  perform public.school_erp('preview',c,jsonb_set(p,'{lines,0,side}','"Debit"'));
  raise exception 'Wrong side accepted';
 exception when raise_exception then if sqlerrm not like 'Use income credits%' then raise; end if; end;
 sale:=public.school_erp('post',c,p)->>'number';
 bill:=public.school_erp('post',c,jsonb_build_object('kind','Purchase','vendor',supplier,'external','B1',
   'memo','Purchase','date','2026-06-01','request',gen_random_uuid(),
   'lines','[{"account":"510100","amount":4500}]'::jsonb))->>'number';
 p:=jsonb_build_object('kind','Receipt','account','110100','memo','Cash','reference',sale,'customer',buyer,
   'date','2026-06-02','request',gen_random_uuid(),'amount',2500);
 begin
  perform public.school_erp('post',c,p||jsonb_build_object('customer',public.school_erp('customer',c,'{"name":"Buyer B"}')->>'number'));
  raise exception 'Conflicting customer accepted';
 exception when raise_exception then if sqlerrm not like 'The selected party%' then raise; end if; end;
 r:=public.school_erp('post',c,p);
 assert r#>>'{application,after}'='7505' and r#>>'{lines,1,paise}'='-2500';
 p:=(p-'customer')||jsonb_build_object('kind','Payment','vendor',supplier,'reference',bill,'account','B-110200','request',gen_random_uuid());
 begin
  perform public.school_erp('preview',c,p||jsonb_build_object('vendor',public.school_erp('vendor',c,'{"name":"Vendor B"}')->>'number'));
  raise exception 'Conflicting vendor accepted';
 exception when raise_exception then if sqlerrm not like 'The selected party%' then raise; end if; end;
 r:=public.school_erp('post',c,p);
 assert r#>>'{application,after}'='2000' and r#>>'{lines,0,paise}'='-2500';
 assert (select count(*) from school.documents where company=c)=4;
 assert (school.book_review(c,period_end)->>'can_close')::boolean;

 -- Simulate a faulty internal invoice writer. A credit to an expense balances
 -- perfectly, including the customer ledger, but cannot be finalized.
 begin
  insert into school.documents(company,number,kind,posting_date,customer_no,memo,amount,posted_by,request_id,request_body)
   values(c,'BAD','Invoice','2026-06-03',buyer,'Misclassified sale',500,u,gen_random_uuid(),'{}');
  insert into school.entries(company,document,line_no,account,paise)
   values(c,'BAD',1,'110300',500),(c,'BAD',2,'510100',-500);
  insert into school.party_entries(company,document,party,customer_no,posting_group,account,paise,due_date)
   values(c,'BAD','Customer',buyer,'TRADE-AR','110300',500,'2026-06-03');
  r:=school.book_review(c,period_end);
  assert r->'debits'=r->'credits' and r->>'differences'='0' and r->>'can_close'='false';
  assert r->'issues' @> '[{"area":"Document lines","document":"BAD","account":"510100"}]';
  insert into school.posting_receipts(company,document,result) values(c,'BAD',jsonb_build_object(
   'number','BAD','amount',500,'lines',school.posted_lines(c,'BAD',1),'customer',buyer,
   'posting_group','TRADE-AR','control','110300'));
  raise exception 'Incorrect revenue classification accepted';
 exception when raise_exception then if sqlerrm not like 'Customer invoice must debit%' then raise; end if; end;
 assert not exists(select from school.documents where company=c and number='BAD');

 -- A leftover reference may not create a fresh invoice on a debit row.
 begin
  perform school.journal_voucher('{"date":"2026-06-02","memo":"Apply"}',
    jsonb_build_object('type','Customer','side','Debit','account',buyer,'bal','410100','amount',125,'reference',sale));
  raise exception 'Stale reference ignored';
 exception when raise_exception then if sqlerrm not like 'Use Receipt or Payment%' then raise; end if; end;

 -- Split lines may contain genuine bank transfers, but cannot silently lose party data.
 p:=jsonb_build_object('kind','Journal','date','2026-06-03','memo','Split','request',gen_random_uuid(),
  'lines','[{"account":"510300","amount":500,"side":"Debit"},{"account":"110100","amount":500,"side":"Credit"}]'::jsonb);
 begin
  perform public.school_erp('preview',c,jsonb_set(p,'{lines,0,type}','"Customer"'));
  raise exception 'Party converted to a G/L line';
 exception when raise_exception then if sqlerrm not like 'Use balancing accounts%' then raise; end if; end;
 begin
  perform public.school_erp('post',c,jsonb_set(p,'{lines}',(p->'lines')||
   '[{"account":"110100","amount":500,"side":"Debit"},{"account":"510300","amount":500,"side":"Credit"}]'::jsonb));
  raise exception 'Zero effect split posted';
 exception when raise_exception then if sqlerrm not like 'Select different posting accounts%' then raise; end if; end;
 perform public.school_erp('save_bank',c,'{"number":"RESERVE","name":"Reserve","account":"110200","revision":0}');
 r:=public.school_erp('post',c,p||'{"lines":[{"account":"B-110200","type":"Bank Account","side":"Debit","amount":500},{"account":"RESERVE","type":"Bank Account","side":"Credit","amount":500}]}');
 assert (select count(*)=2 and sum(paise)=0 from school.bank_entries where company=c and document=r->>'number');

 -- Identical G/L lines can carry opposite customer adjustments on one control.
 select to_jsonb(a) into strict v from school.accounts a where a.company=c and code='110300';
 perform public.school_erp('account_settings',c,v||'{"direct":true}');
 p:=jsonb_build_object('kind','Journal','date','2026-06-04','memo','Direct against customer',
   'request',gen_random_uuid(),'journal_party','Customer','party_no',buyer,'party_side','Debit',
   'amount',125,'account','110300');
 original:=public.school_erp('post',c,p);
 p:=p||jsonb_build_object('request',gen_random_uuid());
 assert public.school_erp('preview',c,p)->>'duplicate'=original->>'number';
 assert public.school_erp('preview',c,p||'{"party_side":"Credit"}')->>'duplicate' is null;
 assert school.book_review(c,period_end)->>'can_close'='false';
 perform public.school_erp('post',c,jsonb_build_object('kind','Reversal','date','2026-06-04',
   'request',gen_random_uuid(),'memo','Reverse test','reference',original->>'number'));
 assert school.book_review(c,period_end)->>'can_close'='true';

 -- Test forward-only close and reverse-order reopen without touching real periods.
 perform public.school_erp('period',c,'{"starts":"2027-04-01","ends":"2028-03-31"}');
 select count(*) into before_count from school.documents where company=c;
 begin
  perform public.school_erp('lock',c,'{"starts":"2027-04-01","closed":true}');
  raise exception 'Closed out of order';
 exception when raise_exception then if sqlerrm not like 'Close earlier periods%' then raise; end if; end;
 perform public.school_erp('lock',c,jsonb_build_object('starts','2026-04-01','closed',true,'review',school.book_review(c,period_end)));
 perform public.school_erp('lock',c,jsonb_build_object('starts','2027-04-01','closed',true,'review',school.book_review(c,'2028-03-31')));
 begin
  perform public.school_erp('lock',c,'{"starts":"2026-04-01","closed":false}');
  raise exception 'Reopened out of order';
 exception when raise_exception then if sqlerrm not like 'Reopen the most recent%' then raise; end if; end;
 begin
  perform public.school_erp('period',c,'{"starts":"2025-04-01","ends":"2026-03-31"}');
  raise exception 'Created a new unprotected prior year';
 exception when raise_exception then if sqlerrm not like 'Reopen later closed periods%' then raise; end if; end;
 perform public.school_erp('lock',c,'{"starts":"2027-04-01","closed":false}');
 perform public.school_erp('lock',c,'{"starts":"2026-04-01","closed":false}');
 assert (select count(*) from school.documents where company=c)=before_count;
 assert not exists(select from school.periods where company=c and closed);
end $proof$;
set constraints all immediate;
select 'Accounting safeguards passed' as result;
rollback;
