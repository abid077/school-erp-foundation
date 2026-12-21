begin;
set local plpgsql.check_asserts=on;
do $$
declare
 u uuid:=gen_random_uuid(); c uuid; cust text; vendor text; inv text; adv text; receipt text; n text;
 b jsonb; r jsonb; a jsonb; link jsonb; count_before int; credit text; purchase text;
begin
 insert into auth.users(id,email,email_confirmed_at) values(u,u::text||'@example.invalid',now());
 perform set_config('request.jwt.claim.sub',u::text,true);
 c:=(public.school_erp('create',null,'{"name":"Trade","starts":"2026-04-01"}')->>'id')::uuid;
 cust:=public.school_erp('customer',c,'{"name":"Customer"}')->>'number';
 vendor:=public.school_erp('vendor',c,'{"name":"Supplier"}')->>'number';
 b:=jsonb_build_object('kind','Journal','trade_type','Advance','journal_party','Customer','party_no',cust,'party_side','Credit',
    'date','2026-04-02','account','B-110200','memo','Deposit','amount',7000,'request',gen_random_uuid());
 adv:=public.school_erp('post',c,b)->>'number';
 assert (select paise from school.bank_entries where company=c and document=adv)=7000;
 begin
  perform public.school_erp('post',c,b||jsonb_build_object('request',gen_random_uuid(),'trade_type','Credit Note'));
  raise exception 'Cash credit note accepted';
 exception when raise_exception then if sqlerrm not like 'Choose a matching%' then raise; end if; end;
 inv:=public.school_erp('post',c,jsonb_build_object('request',gen_random_uuid(),'kind','Invoice','date','2026-04-04','customer',cust,
  'memo','Goods','lines','[{"account":"410100","amount":10000}]'::jsonb))->>'number';
 select count(*) into count_before from school.entries where company=c;
 a:=jsonb_build_object('source',adv,'invoice',inv,'amount',6000,'date','2026-04-06','reason','Match order','request',gen_random_uuid());
 a:=a||'{"expected_source":7000,"expected_invoice":10000}';
 link:=public.school_erp('application',c,a);
 assert link=public.school_erp('application',c,a);
 assert (select remaining from school.open_invoices where company=c and number=inv)=4000;
 assert (select count(*) from school.entries where company=c)=count_before;
 assert (public.school_erp('book_review',c,'{"through":"2026-04-06"}')->>'can_close')::boolean;
 begin
  perform public.school_erp('application',c,a||jsonb_build_object('request',gen_random_uuid(),'amount',500));
  raise exception 'Stale preview accepted';
 exception when raise_exception then if sqlerrm not like 'Open balances changed%' then raise; end if; end;
 begin
  perform public.school_erp('application',c,a||jsonb_build_object('request',gen_random_uuid(),'amount',1001,
       'expected_invoice',4000,'expected_source',1000));
  raise exception 'Overapplied source';
 exception when raise_exception then if sqlerrm not like 'Amount exceeds%' then raise; end if; end;
 begin
  perform public.school_erp('post',c,jsonb_build_object('kind','Reversal','reference',adv,'memo','Cancel','date','2026-04-07','request',gen_random_uuid()));
  raise exception 'Applied advance reversed';
 exception when raise_exception then if sqlerrm not like 'Reverse applied%' then raise; end if; end;
 perform public.school_erp('application',c,jsonb_build_object('undoes',link->>'id','reason','Wrong order','date','2026-04-10','request',gen_random_uuid()));
 assert (select remaining from school.open_invoices where company=c and number=inv)=10000;
 assert school.settlement_capacity(c,inv,'2026-04-07',10000)=4000;
 assert school.settlement_capacity(c,adv,'2026-04-07',7000)=1000;
 assert school.settlement_capacity(c,adv,'2026-04-10',7000)=7000;
 b:=jsonb_build_object('kind','Receipt','reference',inv,'date','2026-04-07','account','110100','memo','Apply cash','amount',4001,'request',gen_random_uuid());
 begin
  perform public.school_erp('post',c,b);
  raise exception 'Backdated overpayment';
 exception when raise_exception then if sqlerrm not like 'Applying this amount%' then raise; end if; end;
 receipt:=public.school_erp('post',c,b||'{"amount":4000}')->>'number';
 perform public.school_erp('application',c,jsonb_build_object('undoes','posting/'||receipt,'reason','Fix receipt','date','2026-04-12','request',gen_random_uuid()));
 assert school.settlement_capacity(c,receipt,'2026-04-12',4000)=4000;
 assert (select sum(paise) from school.entries where company=c and account='110100')=4000;
 r:=public.school_erp('workspace',c);
 assert r->>'open_entries'='true';
 assert jsonb_array_length(r#>'{documents,1,allocations}')=4;
 assert r#>>'{documents,1,remaining}'='10000';
 assert (public.school_erp('book_review',c,'{"through":"2026-04-08"}')->>'can_close')::boolean;
 assert (public.school_erp('book_review',c,'{"through":"2026-04-12"}')->>'can_close')::boolean;
 -- Invoice may now reverse. Reversal of the unapplied receipt must not undo it twice.
 foreach n in array array[inv,receipt,adv] loop
  perform public.school_erp('post',c,jsonb_build_object('kind','Reversal','reference',n,'memo','Cancel','date','2026-04-14','request',gen_random_uuid()));
 end loop;
 assert (select sum(amount) from school.allocations where company=c)=0;
 assert (select sum(paise) from school.bank_entries where company=c)=0;
 purchase:=public.school_erp('post',c,jsonb_build_object('kind','Purchase','date','2026-04-20','vendor',vendor,'external','V1',
  'memo','Expense','lines','[{"account":"510200","amount":5000}]'::jsonb,'request',gen_random_uuid()))->>'number';
 credit:=public.school_erp('post',c,jsonb_build_object('kind','Journal','trade_type','Credit Note','journal_party','Vendor','party_no',vendor,'party_side','Debit',
    'date','2026-04-20','account','510200','memo','Return','amount',2000,'request',gen_random_uuid()))->>'number';
 perform public.school_erp('application',c,jsonb_build_object('source',credit,'invoice',purchase,'amount',2000,'date','2026-04-21','reason','Returns','request',gen_random_uuid()));
 assert (select remaining from school.open_invoices where company=c and number=purchase)=3000;
 assert (select sum(paise) from school.party_entries where company=c and vendor_no=vendor)=-3000;
 assert (public.school_erp('book_review',c,'{"through":"2026-04-21"}')->>'can_close')::boolean;
 assert not has_function_privilege('authenticated','school.dispatch_books(text,uuid,jsonb)','execute');
 assert not has_table_privilege('authenticated','school.application_events','select,insert,update,delete');
 assert not has_function_privilege('authenticated','school.change_application(uuid,jsonb,uuid)','execute');
end $$;
set constraints all immediate;
rollback;
