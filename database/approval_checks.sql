begin;
set local plpgsql.check_asserts=on;
do $$
declare u uuid:=gen_random_uuid(); staff uuid:=gen_random_uuid(); reviewer uuid:=gen_random_uuid();
 c uuid; p jsonb; b jsonb; cfg jsonb; result jsonb; entries jsonb; item text; first_no bigint;
begin
 insert into auth.users(id,email,email_confirmed_at) select i,i::text||'@example.invalid',now() from unnest(array[u,staff,reviewer]) i;
 perform set_config('request.jwt.claim.sub',u::text,true);
 c:=(public.school_erp('create',null,'{"name":"Approvals","starts":"2026-04-01"}')->>'id')::uuid;
 perform public.school_erp('member',c,jsonb_build_object('role','Accountant','email',staff::text||'@example.invalid'));
 perform public.school_erp('member',c,jsonb_build_object('role','Accountant','email',reviewer::text||'@example.invalid'));
 cfg:=public.school_erp('workspace',c)->'rules';
 perform public.school_erp('posting_rules',c,cfg||'{"require_approval":true,"independent_review":true}'::jsonb);
 perform set_config('request.jwt.claim.sub',staff::text,true);
 b:=jsonb_build_object('id',gen_random_uuid(),'revision',0,'payload',
  '{"kind":"Journal","title":"April","date":"2026-04-06","memo":"Rent","rows":[{"account":"510200","amount":900,"side":"Debit"},{"account":"110100","amount":900,"side":"Credit"}]}'::jsonb);
 perform public.school_erp('batch_save',c,b);
 b:=b||'{"revision":1}';
 p:=public.school_erp('batch_preview',c,b);
 perform set_config('request.jwt.claim.sub',u::text,true);
 begin
  perform public.school_erp('batch_post',c,b||jsonb_build_object('preview',p->'items'));
  raise exception 'Unsubmitted staff batch was authorized';
 exception when raise_exception then if sqlerrm not like 'The preparer must%' then raise; end if; end;
 perform set_config('request.jwt.claim.sub',reviewer::text,true);
 begin
  perform public.school_erp('batch_submit',c,b);
  raise exception 'Different employee submitted an unreviewed batch';
 exception when raise_exception then if sqlerrm not like 'Only the preparer%' then raise; end if; end;
 begin
  perform public.school_erp('dimension',c,'{}');
  raise exception 'Staff modified a dimension';
 exception when raise_exception then if sqlerrm not like 'Only owners%' then raise; end if; end;
 perform set_config('request.jwt.claim.sub',staff::text,true);
 perform public.school_erp('batch_submit',c,b);
 b:=b||'{"revision":2}';
 perform set_config('request.jwt.claim.sub',u::text,true);
 result:=public.school_erp('batch_post',c,b||jsonb_build_object('preview',p->'items'));
 assert result=public.school_erp('batch_post',c,b);
 begin
  perform public.school_erp('batch_post',c,b||'{"preview":[]}'::jsonb);
  raise exception 'Changed replay was accepted';
 exception when raise_exception then if sqlerrm not like 'Posted batch does not match%' then raise; end if; end;
 assert (select count(*) from school.changes where company=c and action='batch_approved'
  and details->>'prepared_by'=staff::text and actor=u)=1;
 item:=result#>>'{items,0,number}';
 select min(entry_no) into first_no from school.entry_registry where company=c and document=item;
 entries:=jsonb_build_object('entries',jsonb_build_array(first_no));
 begin
  perform public.school_erp('review',c,entries);
  raise exception 'Approver self-reviewed';
 exception when raise_exception then if sqlerrm not like 'Independent review required%' then raise; end if; end;
 perform set_config('request.jwt.claim.sub',staff::text,true);
 begin
  perform public.school_erp('review',c,entries);
  raise exception 'Preparer self-reviewed';
 exception when raise_exception then if sqlerrm not like 'Independent review required%' then raise; end if; end;
 perform set_config('request.jwt.claim.sub',reviewer::text,true);
 assert public.school_erp('review',c,entries)->>'count'='1';
 assert not has_function_privilege('authenticated','school.process_worksheet(text,uuid,jsonb,uuid,text)','execute');
end $$;
set constraints all immediate;
rollback;
