-- Run on an isolated database as owner.
begin;
set local plpgsql.check_asserts=on;
do $$
declare u uuid:=gen_random_uuid(); c uuid; body jsonb; view_plan jsonb; posted jsonb; seq int;
begin
 insert into auth.users(id,email,email_confirmed_at) values(u,u::text||'@example.invalid',now());
 perform set_config('request.jwt.claim.sub',u::text,true);
 c:=(public.school_erp('create',null,'{"name":"Engine","starts":"2026-04-01"}')->>'id')::uuid;
 body:=jsonb_build_object('kind','Invoice','customer',public.school_erp('customer',c,'{"name":"Buyer"}')->>'number',
   'request',gen_random_uuid(),'date','2026-04-03','memo','Delivery',
   'lines','[{"account":"410100","amount":10001},{"account":"410200","amount":1}]'::jsonb);
 select next_no into seq from school.series where company=c and kind='Invoice';
 view_plan:=public.school_erp('preview',c,body);
 assert view_plan->>'amount'='10002';
 assert not exists(select from school.entries where company=c);
 assert (select next_no from school.series where company=c and kind='Invoice')=seq;
 assert not exists(select from school.changes where company=c and action='post');
 body:=body||jsonb_build_object('review_key',view_plan->>'review_key');
 posted:=public.school_erp('post',c,body);
 assert posted-array['number','document_no']=view_plan-array['review_key','duplicate'];
 assert posted=public.school_erp('post',c,body);
 assert (select count(*) from school.changes where company=c and action='post' and details->>'number'=posted->>'number')=1;
 assert (select count(*) from school.entries where company=c)=3;
 assert (select sum(paise) from school.entries where company=c)=0;
 assert (select sum(paise) from school.party_entries where company=c)=10002;
 assert (select next_no from school.series where company=c and kind='Invoice')=seq+1;
 assert not has_function_privilege('authenticated','school.plan_posting(uuid,jsonb)','execute');
 assert not has_function_privilege('anon','school.resolve_posting(uuid,jsonb)','execute');
end $$;
set constraints all immediate;
rollback;
