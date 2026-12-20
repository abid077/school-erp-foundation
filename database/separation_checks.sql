-- Single-session proof with isolated test tenants. No permanent data.
begin;
set local lock_timeout='3s';
set local statement_timeout='20s';
set local plpgsql.check_asserts=on;
do $separation$
declare
 u uuid:=gen_random_uuid(); other_user uuid:=gen_random_uuid(); c uuid; before_books jsonb; s jsonb; payload jsonb;
 buyer text; p jsonb; inv text; receipt text; id text; school_state jsonb;
begin
 insert into auth.users(id,email,email_confirmed_at) select n,n::text||'@example.invalid',now() from unnest(array[u,other_user]) n;
 perform set_config('request.jwt.claim.sub',u::text,true);
 c:=(public.school_erp('create',null,'{"name":"General company","starts":"2026-04-01"}')->>'id')::uuid;
 before_books:=public.school_erp('workspace',c);
 assert not (before_books ?| array['students','fees']);
 assert not exists(select from school.accounts where company=c and name ~* 'tuition|student|school|teaching|fees');
 assert not exists(select from school.series where company=c and kind='Student');
 assert not has_schema_privilege('authenticated','campus','usage');
 assert not has_function_privilege('authenticated','campus.operate(text,uuid,jsonb,uuid,text)','execute');
 assert public.school_erp('school_read',c)='{"students":[],"heads":[],"charges":[]}'::jsonb;
 s:=public.school_erp('school_student',c,'{"name":"Test pupil","grade":"X","session":"2026"}');
 assert s->>'number'='STU-000001';
 perform public.school_erp('school_head',c,'{"code":"LAB","name":"Lab"}');
 payload:='{"students":["STU-000001"],"code":"LAB","amount":35000,"due":"2026-04-30","period":"April 2026"}';
 perform public.school_erp('school_charge',c,payload);
 begin
  perform public.school_erp('school_charge',c,payload);
  raise exception 'Duplicate charge accepted';
 exception when raise_exception then if sqlerrm not like 'A selected student already%' then raise; end if; end;
 begin
  perform public.school_erp('school_charge',c,payload||'{"period":"May","students":["STU-000001","UNKNOWN"]}');
  raise exception 'Invalid cohort accepted';
 exception when raise_exception then if sqlerrm not like 'Check for unknown%' then raise; end if; end;
 assert (select count(*) from campus.charges where company=c)=1;
 id:=public.school_erp('school_read',c)#>>'{charges,0,id}';
 perform public.school_erp('school_void',c,jsonb_build_object('id',id,'reason','Duplicate period'));
 assert (public.school_erp('school_read',c)#>>'{charges,0,reason}')='Duplicate period';
 assert public.school_erp('workspace',c)=before_books, 'School changed accounting data';
 assert not exists(select from school.customers where company=c);
 assert not exists(select from school.entries where company=c);
 perform set_config('request.jwt.claim.sub',other_user::text,true);
 begin
  perform public.school_erp('school_read',c);
  raise exception 'Other company could read students';
 exception when raise_exception then if sqlerrm<>'No company access' then raise; end if; end;
 insert into school.members values(c,other_user,'Viewer');
 begin
  perform public.school_erp('school_charge',c,payload);
  raise exception 'Viewer edited charges';
 exception when raise_exception then if sqlerrm<>'Read-only access' then raise; end if; end;
 perform set_config('request.jwt.claim.sub',u::text,true);
 school_state:=public.school_erp('school_read',c);
 buyer:=public.school_erp('customer',c,'{"name":"Buyer"}')->>'number';
 assert buyer='CUS-000001';
 p:=jsonb_build_object('kind','Invoice','date','2026-04-03','customer',buyer,'memo','Services','request',gen_random_uuid(),
    'lines','[{"account":"410200","amount":32000}]'::jsonb);
 begin
  perform public.school_erp('preview',c,p||'{"student":"STU-000001"}');
  raise exception 'Student posting accepted';
 exception when raise_exception then if sqlerrm not like 'Use a customer%' then raise; end if; end;
 begin
  perform public.school_erp('preview',c,p||'{"lines":[{"fee":"LAB","amount":32000}]}');
  raise exception 'Mapped fee posting accepted';
 exception when raise_exception then if sqlerrm not like 'Select a posting income%' then raise; end if; end;
 begin
  perform public.school_erp('batch_save',c,jsonb_build_object('id',gen_random_uuid(),'revision',0,'payload',
   '{"kind":"Invoice","title":"Fee run","date":"2026-04-03","fee":"LAB","rows":[{"student":"STU-000001","amount":32000}]}'::jsonb));
  raise exception 'Legacy worksheet accepted';
 exception when raise_exception then if sqlerrm not like 'Use accounting journal fields%' then raise; end if; end;
 assert public.school_erp('preview',c,p)->>'customer'=buyer;
 inv:=public.school_erp('post',c,p)->>'number';
 receipt:=public.school_erp('post',c,jsonb_build_object('kind','Receipt','request',gen_random_uuid(),'reference',inv,
    'date','2026-04-04','account','B-110200','amount',10000,'memo','Settlement'))->>'number';
 assert (select remaining from school.open_invoices where company=c and number=inv)=22000;
 perform public.school_erp('post',c,jsonb_build_object('kind','Reversal','request',gen_random_uuid(),'reference',receipt,
    'date','2026-04-05','memo','Correct payment'));
 assert (select remaining from school.open_invoices where company=c and number=inv)=32000;
 assert (school.book_review(c,'2026-04-06')->>'can_close')::boolean;
 assert public.school_erp('school_read',c)=school_state,'Finance changed school records';
end $separation$;
set constraints all immediate;
select 'School and accounting isolation passed' as result;
rollback;
