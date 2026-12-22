begin;
set local plpgsql.check_asserts=on;
do $$
declare u uuid:=gen_random_uuid(); c uuid; b jsonb; p jsonb; dim jsonb; doc jsonb; r jsonb;
begin
 insert into auth.users(id,email,email_confirmed_at) values(u,u::text||'@example.invalid',now());
 perform set_config('request.jwt.claim.sub',u::text,true);
 c:=(public.school_erp('create',null,'{"name":"Dimension test","starts":"2026-04-01"}')->>'id')::uuid;
 dim:=public.school_erp('dimension',c,'{"code":"dept","name":"Department","revision":0,"choices":["sales","admin"],"required":true}');
 assert dim->>'code'='DEPT';
 p:=jsonb_build_object('kind','Journal','memo','Utilities','date','2026-04-03','request',gen_random_uuid(),
   'lines','[{"account":"510300","amount":12345,"side":"Debit"},{"account":"110100","amount":12345,"side":"Credit"}]'::jsonb);
 begin
  perform public.school_erp('post',c,p);
  raise exception 'Missing dimension accepted';
 exception when raise_exception then if sqlerrm not like 'Select a value for required dimension%' then raise; end if; end;
 begin
  perform public.school_erp('preview',c,p||'{"dimensions":{"DEPT":"UNKNOWN"}}'::jsonb);
  raise exception 'Invalid dimension accepted';
 exception when raise_exception then if sqlerrm not like 'Unknown or invalid dimension%' then raise; end if; end;
 doc:=public.school_erp('post',c,p||'{"dimensions":{"DEPT":"SALES"}}'::jsonb);
 assert doc#>>'{dimensions,DEPT}'='SALES';
 perform public.school_erp('dimension',c,dim||'{"choices":["ADMIN"]}'::jsonb);
 begin
  perform public.school_erp('dimension',c,dim);
  raise exception 'Stale dimension saved';
 exception when raise_exception then if sqlerrm not like 'Dimension changed%' then raise; end if; end;
 r:=public.school_erp('post',c,jsonb_build_object('kind','Reversal','reference',doc->>'number','request',gen_random_uuid(),'date','2026-04-04','memo','Undo'));
 assert r->'dimensions'=doc->'dimensions';
 b:=jsonb_build_object('id',gen_random_uuid(),'revision',0,'payload',jsonb_build_object('kind','Journal','date','2026-04-06','title','Dept batch','memo','Dept costs',
    'rows',p->'lines','dimensions','{"DEPT":"ADMIN"}'::jsonb));
 perform public.school_erp('batch_save',c,b);
 b:=b||'{"revision":1}';
 r:=public.school_erp('batch_preview',c,b);
 assert r#>>'{items,0,dimensions,DEPT}'='ADMIN';
 perform public.school_erp('batch_post',c,b||jsonb_build_object('preview',r->'items'));
 assert public.school_erp('workspace',c)#>>'{documents,0,dimensions,DEPT}'='ADMIN';
 assert public.school_erp('workspace',c)#>>'{documents,1,dimensions,DEPT}'='SALES';
 assert not has_table_privilege('authenticated','school.dimensions','select,insert,update,delete');
end $$;
set constraints all immediate;
rollback;
