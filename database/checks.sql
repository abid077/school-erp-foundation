-- Run in a test SQL session as database owner. All fixtures are rolled back.
begin;
select set_config('test.owner',gen_random_uuid()::text,true),
       set_config('test.other',gen_random_uuid()::text,true);
insert into auth.users(id,email,email_confirmed_at)
select id::uuid,id||'@example.invalid',now() from
 (values(current_setting('test.owner')),(current_setting('test.other'))) t(id);
set local role authenticated;
do $test$
declare
 owner_id text:=current_setting('test.owner'); other_id text:=current_setting('test.other');
 c uuid; s text; inv jsonb; rec jsonb; journal jsonb; state jsonb; undo jsonb;
begin
 perform set_config('request.jwt.claim.sub',owner_id,true);
 c:=(public.school_erp('create',null,'{"name":"Test school","starts":"2026-04-01"}')->>'id')::uuid;

 perform public.school_erp('series',c,'{"kind":"Customer","code":"BUY"}');
 s:=public.school_erp('customer',c,'{"name":"Test buyer"}')->>'number';
 assert s='BUY-000001';
 inv:=jsonb_build_object('kind','Invoice','customer',s,'date','2026-04-01','memo','April','request',gen_random_uuid(),
  'lines','[{"account":"410100","amount":300000},{"account":"410300","amount":100000}]'::jsonb);
 assert public.school_erp('preview',c,inv)->>'amount'='400000';
 assert public.school_erp('workspace',c)->'documents'='[]'::jsonb;
 perform public.school_erp('post',c,inv);
 assert public.school_erp('post',c,inv)->>'number'='INV-000001';
 rec:=jsonb_build_object('kind','Receipt','reference','INV-000001','amount',250000,'account','B-110200',
   'date','2026-04-02','memo','Bank transfer','request',gen_random_uuid());
 perform public.school_erp('post',c,rec);
 state:=public.school_erp('workspace',c);
 assert jsonb_array_length(state->'documents')=2;
 assert state#>>'{documents,1,remaining}'='150000';
 assert not (state?'branches') and not (state#>'{documents,0}'?'branch');
 assert to_regclass('school.branches') is null;
 assert not exists(select from information_schema.columns where table_schema='school' and column_name='branch');
 begin
  perform public.school_erp('post',c,rec||jsonb_build_object('request',gen_random_uuid()));
  raise exception 'Overpayment accepted';
 exception when raise_exception then if sqlerrm not like 'Invoice unavailable%' then raise; end if; end;
 journal:=jsonb_build_object('kind','Journal','request',gen_random_uuid(),'date','2026-04-03','memo','Expense',
  'lines','[{"account":"510300","side":"Debit","amount":12345},{"account":"110100","side":"Credit","amount":12344}]'::jsonb);
 begin
  perform public.school_erp('post',c,journal);
  raise exception 'Unbalanced journal accepted';
 exception when raise_exception then if sqlerrm not like 'Provide 2%' then raise; end if; end;
 journal:=jsonb_set(journal,'{lines,1,amount}','12345');
 begin
  perform public.school_erp('post',c,jsonb_set(journal,'{lines,1,account}','"110300"'));
  raise exception 'Control posting accepted';
 exception when raise_exception then if sqlerrm not like 'Select a direct%' then raise; end if; end;
 perform public.school_erp('lock',c,'{"starts":"2026-04-01","closed":true}');
 begin
  perform public.school_erp('post',c,journal);
  raise exception 'Locked period accepted';
 exception when raise_exception then if sqlerrm not like 'Choose a date%' then raise; end if; end;
 perform public.school_erp('lock',c,'{"starts":"2026-04-01","closed":false}');
 assert public.school_erp('post',c,journal)->>'number'='GJ-000001';
 undo:=jsonb_build_object('kind','Reversal','date','2026-04-04','memo','Correction','reference','INV-000001','request',gen_random_uuid());
 begin
  perform public.school_erp('post',c,undo);
  raise exception 'Applied invoice reversed';
 exception when raise_exception then if sqlerrm not like 'Reverse applied%' then raise; end if; end;
 perform public.school_erp('post',c,undo||'{"reference":"REC-000001"}'::jsonb);
 assert public.school_erp('workspace',c)#>>'{documents,3,remaining}'='400000';
 perform public.school_erp('post',c,undo||jsonb_build_object('request',gen_random_uuid()));
 state:=public.school_erp('workspace',c);
 assert state#>>'{documents,4,remaining}' is null;
 assert (select count(*)=4 from jsonb_array_elements(state->'documents') d
   where d->>'document_no' in ('INV-000001','REC-000001') and d->'reversed'='true'::jsonb);
 assert exists(select from jsonb_array_elements(state->'documents') d
   where d->>'document_no'='GJ-000001' and d->'reversed'='false'::jsonb);
 perform set_config('request.jwt.claim.sub',other_id,true);
 assert public.school_erp('companies')='[]'::jsonb;
 begin
  perform public.school_erp('workspace',c);
  raise exception 'Other user can read';
 exception when raise_exception then if sqlerrm<>'No company access' then raise; end if; end;
 perform set_config('request.jwt.claim.sub',owner_id,true);
 perform public.school_erp('member',c,jsonb_build_object('email',other_id||'@example.invalid','role','Viewer'));
 perform set_config('request.jwt.claim.sub',other_id,true);
 assert public.school_erp('workspace',c)->>'role'='Viewer';
 begin
  perform public.school_erp('post',c,inv);
  raise exception 'Viewer can post';
 exception when raise_exception then if sqlerrm<>'Read-only access' then raise; end if; end;
end $test$;
do $trade$
declare
 c uuid; vendor_id text; bill jsonb; payment jsonb; reversal jsonb; books jsonb; inv jsonb; receipt jsonb; j jsonb;
begin
 perform set_config('request.jwt.claim.sub',current_setting('test.owner'),true);
 c:=(public.school_erp('companies')#>>'{0,id}')::uuid;
 vendor_id:=public.school_erp('vendor',c,'{"name":"Supply Co","terms":15}')->>'number';
 bill:=jsonb_build_object('kind','Purchase','vendor',vendor_id,'external','B-123','memo','Electricity',
 'date','2026-05-01','request',gen_random_uuid(),'lines','[{"account":"510300","amount":100000},{"account":"510200","amount":20000}]'::jsonb);
 assert public.school_erp('preview',c,bill)#>>'{lines,2,account}'='210100';
 assert public.school_erp('post',c,bill)->>'number'='PI-000001';
 assert public.school_erp('post',c,bill)->>'number'='PI-000001';
 begin
  perform public.school_erp('post',c,bill||jsonb_build_object('request',gen_random_uuid()));
  raise exception 'Duplicate accepted';
 exception when raise_exception then if sqlerrm not like 'This vendor invoice%' then raise; end if; end;
 perform public.school_erp('account',c,'{"code":"210900","name":"Contractors","purpose":"General","category":"Liability"}');
 perform public.school_erp('group',c,'{"code":"CONTRACT","party":"Vendor","account":"210900","name":"Contractors"}');
 perform public.school_erp('assign',c,jsonb_build_object('party','Vendor','group','CONTRACT','number',vendor_id));
 assert public.school_erp('preview',c,bill||jsonb_build_object('external','B-124','request',gen_random_uuid()))->>'control'='210900';
 payment:=jsonb_build_object('kind','Payment','account','B-110200','amount',70000,'reference','PI-000001','memo','Partial payment',
 'date','2026-05-04','request',gen_random_uuid());
 assert public.school_erp('post',c,payment)->>'control'='210100';
 books:=public.school_erp('workspace',c);
 assert books#>>'{documents,0,movement}'='70000';
 assert books#>>'{documents,1,movement}'='-120000';
 assert books#>>'{documents,1,due_date}'='2026-05-16';
 assert books#>>'{documents,1,remaining}'='50000';
 begin
  perform public.school_erp('post',c,payment||jsonb_build_object('request',gen_random_uuid()));
  raise exception 'Vendor overpayment accepted';
 exception when raise_exception then if sqlerrm not like 'Invoice unavailable%' then raise; end if; end;
 begin
  perform public.school_erp('post',c,payment||jsonb_build_object('kind','Receipt','amount',100,'request',gen_random_uuid()));
  raise exception 'Receipt applied to purchase';
 exception when raise_exception then if sqlerrm not like 'Invoice unavailable%' then raise; end if; end;
 j:=jsonb_build_object('kind','Journal','request',gen_random_uuid(),'date','2026-04-03','memo','Expense',
 'lines','[{"account":"210100","side":"Debit","amount":1000},{"account":"110100","side":"Credit","amount":1000}]'::jsonb);
 begin
  perform public.school_erp('post',c,j);
  raise exception 'Direct AP journal accepted';
 exception when raise_exception then if sqlerrm not like 'Select a direct%' then raise; end if; end;
 reversal:=jsonb_build_object('kind','Reversal','date','2026-05-06','memo','Correction','reference','PI-000001','request',gen_random_uuid());
 begin
  perform public.school_erp('post',c,reversal);
  raise exception 'Applied purchase reversed';
 exception when raise_exception then if sqlerrm not like 'Reverse applied%' then raise; end if; end;
 perform public.school_erp('post',c,reversal||'{"reference":"PAY-000001"}'::jsonb);
 assert public.school_erp('workspace',c)#>>'{documents,2,remaining}'='120000';
 perform public.school_erp('post',c,reversal||jsonb_build_object('request',gen_random_uuid()));
 books:=public.school_erp('workspace',c);
 assert books#>>'{documents,3,remaining}' is null;
 assert (select count(*)=4 and count(distinct d->>'number')=4 and count(distinct d->>'document_no')=2
  from jsonb_array_elements(books->'documents') d where d->>'document_no' in ('PI-000001','PAY-000001')
   and d->'reversed'='true'::jsonb);
 perform public.school_erp('account',c,'{"code":"110900","name":"Boarders","purpose":"General","category":"Asset"}');
 perform public.school_erp('group',c,'{"code":"BOARD","party":"Customer","account":"110900","name":"Boarders"}');
 perform public.school_erp('assign',c,'{"party":"Customer","number":"BUY-000001","group":"BOARD"}');
 inv:=jsonb_build_object('kind','Invoice','customer','BUY-000001','date','2026-05-07','memo','May','request',gen_random_uuid(),
 'lines','[{"account":"410100","amount":50000}]'::jsonb);
 assert public.school_erp('post',c,inv)->>'control'='110900';
 receipt:=payment||jsonb_build_object('kind','Receipt','reference','INV-000002','request',gen_random_uuid(),'amount',50000,'date','2026-05-08');
 assert public.school_erp('post',c,receipt)->>'control'='110900';
 assert public.school_erp('workspace',c)#>>'{documents,1,remaining}'='0';
end $trade$;
do $batch$
declare c uuid; x jsonb; a jsonb; v jsonb; r jsonb; id uuid:=gen_random_uuid(); n int;
begin
 perform set_config('request.jwt.claim.sub',current_setting('test.owner'),true);
 c:=(public.school_erp('companies')#>>'{0,id}')::uuid;
 x:='{"title":"June","date":"2026-06-01","kind":"Journal","style":"Vouchers","memo":"June charges","rows":[{"type":"Customer","account":"BUY-000001","side":"Debit","bal":"410100","amount":10000}]}'::jsonb;
 for i in 1..2 loop
  a:=jsonb_build_object('id',gen_random_uuid(),'revision',0,'payload',x);
  perform public.school_erp('batch_save',c,a);
  a:=a||'{"revision":1}'::jsonb;
  v:=public.school_erp('batch_preview',c,a);
  if i=2 then
   assert v#>>'{items,0,duplicate}'='INV-000003';
   a:=a||'{"confirm_duplicates":true}'::jsonb;
  end if;
  r:=public.school_erp('batch_post',c,a||jsonb_build_object('preview',v->'items'));
  assert r=public.school_erp('batch_post',c,a);
 end loop;
 n:=jsonb_array_length(public.school_erp('workspace',c)->'documents');
 x:='{"title":"Accounts settled","date":"2026-06-05","kind":"Receipt","memo":"June receipt","bank":"B-110200","party":"BUY-000001","total":15000,"rows":[{"reference":"INV-000003","amount":10000},{"reference":"INV-000004","amount":5000}]}'::jsonb;
 a:=jsonb_build_object('id',id,'revision',0,'payload',x);
 perform public.school_erp('batch_save',c,a);
 begin
  perform public.school_erp('batch_save',c,a);
  raise exception 'stale revision accepted';
 exception when raise_exception then if sqlerrm not like 'Worksheet changed%' then raise; end if; end;
 a:=a||'{"revision":1}'::jsonb;
 v:=public.school_erp('batch_preview',c,a);
 assert v->>'amount'='15000';
 begin
  perform public.school_erp('batch_post',c,a||'{"preview":[]}'::jsonb);
  raise exception 'stale preview accepted';
 exception when raise_exception then if sqlerrm not like 'Posting details changed%' then raise; end if; end;
 assert jsonb_array_length(public.school_erp('workspace',c)->'documents')=n;
 r:=public.school_erp('batch_post',c,a||jsonb_build_object('preview',v->'items'));
 assert jsonb_array_length(r->'items')=2;
 assert public.school_erp('workspace',c)#>>'{documents,2,remaining}'='5000';
 assert public.school_erp('workspace',c)#>>'{documents,3,remaining}'='0';
 perform public.school_erp('member',c,jsonb_build_object('email',current_setting('test.other')||'@example.invalid','role','Accountant'));
 perform set_config('request.jwt.claim.sub',current_setting('test.other'),true);
 a:=jsonb_build_object('id',gen_random_uuid(),'revision',0,'payload','{"title":"Office","kind":"Journal","date":"2026-06-06","memo":"Utilities","rows":[{"account":"510300","side":"Debit","amount":2000},{"account":"110100","side":"Credit","amount":2000}]}'::jsonb);
 perform public.school_erp('batch_save',c,a);
 perform public.school_erp('batch_submit',c,a||'{"revision":1}'::jsonb);
 a:=a||'{"revision":2}'::jsonb;
 v:=public.school_erp('batch_preview',c,a);
 a:=a||jsonb_build_object('preview',v->'items');
 begin
  perform public.school_erp('batch_post',c,a);
  raise exception 'self approval';
 exception when raise_exception then if sqlerrm not like 'A different owner%' then raise; end if; end;
 perform set_config('request.jwt.claim.sub',current_setting('test.owner'),true);
 assert public.school_erp('batch_post',c,a)->>'amount'='2000';
 -- Verify a vendor payment across two bills and rollback after a bad second line.
 x:=jsonb_build_object('kind','Purchase','vendor',public.school_erp('workspace',c)#>>'{vendors,0,number}',
      'memo','School utilities','date','2026-06-01','lines','[{"account":"510300","amount":12000}]'::jsonb);
 for i in 2..3 loop
  perform public.school_erp('post',c,x||jsonb_build_object('request',gen_random_uuid(),'external','JUNE-'||i));
 end loop;
 n:=jsonb_array_length(public.school_erp('workspace',c)->'documents');
 x:='{"title":"June bills","date":"2026-06-06","kind":"Payment","memo":"Bill settlement","bank":"B-110200","total":25000,
     "rows":[{"reference":"PI-000002","amount":12000},{"reference":"PI-000003","amount":13000}]}'::jsonb||jsonb_build_object('party',x->>'vendor');
 a:=jsonb_build_object('id',gen_random_uuid(),'revision',0,'payload',x);
 perform public.school_erp('batch_save',c,a);
 a:=a||'{"revision":1}'::jsonb;
 begin
  perform public.school_erp('batch_post',c,a);
  raise exception 'Overpayment in second line accepted';
 exception when raise_exception then if sqlerrm not like 'Invoice unavailable%' then raise; end if; end;
 assert jsonb_array_length(public.school_erp('workspace',c)->'documents')=n;
 x:=jsonb_set(x,'{rows,1,amount}','10000')||'{"total":22000}'::jsonb;
 perform public.school_erp('batch_save',c,a||jsonb_build_object('payload',x));
 a:=a||'{"revision":2}'::jsonb;
 v:=public.school_erp('batch_preview',c,a);
 assert v#>>'{items,0,control}'='210900';
 r:=public.school_erp('batch_post',c,a||jsonb_build_object('preview',v->'items'));
 assert r->>'amount'='22000';
 assert public.school_erp('workspace',c)#>>'{documents,2,remaining}'='2000';
 assert public.school_erp('workspace',c)#>>'{documents,3,remaining}'='0';
end $batch$;
do $ledger$
declare
 c uuid; a jsonb; x jsonb; b jsonb; v jsonb; docs jsonb; flags jsonb; vendor text; n bigint; m bigint; review jsonb;
begin
 perform set_config('request.jwt.claim.sub',current_setting('test.owner'),true);
 c:=(public.school_erp('companies')#>>'{0,id}')::uuid;
 vendor:=public.school_erp('workspace',c)#>>'{vendors,0,number}';
 x:='{"style":"Vouchers","title":"July","kind":"Journal","date":"2026-07-01","memo":"July batch","rows":[
  {"type":"Customer","account":"BUY-000001","bal":"410100","amount":85000,"side":"Debit"},
  {"type":"Vendor","external":"VENDOR-42","bal":"510300","amount":23000,"side":"Credit"},
  {"type":"Bank Account","account":"B-110200","bal":"110100","amount":5000,"side":"Credit"},
  {"type":"G/L Account","account":"110100","bal":"B-110200","amount":5000,"side":"Credit"}
 ]}';
 x:=jsonb_set(x,'{rows,1,account}',to_jsonb(vendor));
 a:=jsonb_build_object('id',gen_random_uuid(),'revision',0,'payload',x);
 perform public.school_erp('batch_save',c,a);
 a:=a||'{"revision":1}';
 v:=public.school_erp('batch_preview',c,a);
 assert v#>>'{items,0,control}'='110900' and v#>>'{items,1,control}'='210900';
 b:=public.school_erp('batch_post',c,a||jsonb_build_object('preview',v->'items'));
 assert b->>'amount'='118000';
 docs:=public.school_erp('workspace',c)->'documents';
 n:=(docs#>>'{0,lines,0,entry}')::bigint;
 m:=(docs#>>'{1,lines,1,entry}')::bigint;
 assert n is not null and m is not null and n<>m;
 flags:='{"code":"110100","name":"Office cash","subgroup":"Cash and bank","revision":1,"review_mode":"Match","direct":true,"blocked":false}';
 perform public.school_erp('account_settings',c,flags);
 begin
  perform public.school_erp('review',c,jsonb_build_object('entries',array[n]));
  raise exception 'unbalanced review accepted';
 exception when raise_exception then if sqlerrm not like 'Selected debits%' then raise; end if; end;
 review:=public.school_erp('review',c,jsonb_build_object('entries',array[n,m]));
 assert review->>'count'='2';
 assert public.school_erp('workspace',c)#>>'{documents,0,lines,0,review}'=review->>'review';
 assert public.school_erp('unreview',c,review)->>'count'='2';
 perform public.school_erp('account_settings',c,flags||'{"revision":2,"blocked":true}'::jsonb);
 begin
  perform public.school_erp('preview',c,jsonb_build_object('request',gen_random_uuid(),'date','2026-07-03','memo','Blocked',
    'kind','Journal','lines','[{"account":"110100","side":"Debit","amount":500},{"account":"B-110200","side":"Credit","amount":500}]'::jsonb));
  raise exception 'blocked cash allowed';
 exception when raise_exception then if sqlerrm not like 'Account is blocked%' then raise; end if; end;
 x:=jsonb_set(x,'{rows}',jsonb_build_array(
  jsonb_build_object('type','Customer','account','BUY-000001','bal','B-110200','amount',30000,'side','Credit','reference',b#>>'{items,0,number}'),
  jsonb_build_object('type','Vendor','account',vendor,'bal','B-110200','amount',23000,'side','Debit','reference',b#>>'{items,1,number}')));
 a:=jsonb_build_object('id',gen_random_uuid(),'revision',0,'payload',x);
 perform public.school_erp('batch_save',c,a);
 a:=a||'{"revision":1}';
 v:=public.school_erp('batch_preview',c,a);
 b:=public.school_erp('batch_post',c,a||jsonb_build_object('preview',v->'items'));
 docs:=public.school_erp('workspace',c)->'documents';
 assert docs#>>'{5,remaining}'='55000' and docs#>>'{4,remaining}'='0';
 assert docs#>>'{1,movement}'='-30000' and docs#>>'{0,movement}'='23000';
end $ledger$;
do $bank$
declare c uuid; x jsonb; book bigint; n bigint; movement bigint; statement uuid:=gen_random_uuid(); first_no int;
begin
 perform set_config('request.jwt.claim.sub',current_setting('test.owner'),true);
 c:=(public.school_erp('companies')#>>'{0,id}')::uuid;
 x:=public.school_erp('workspace',c);
 first_no:=jsonb_array_length(x->'documents');
 select sum((l->>'paise')::bigint),min((l->>'entry')::bigint) into book,n from
   jsonb_array_elements(x->'documents') d cross join lateral jsonb_array_elements(d->'lines') l
    where l->>'account'='110200';
 select (l->>'paise')::bigint into movement from
   jsonb_array_elements(x->'documents') d cross join lateral jsonb_array_elements(d->'lines') l
    where (l->>'entry')::bigint=n;
 assert n is not null;
 x:=jsonb_build_object('id',statement,'account','B-110200','through','2027-03-31','closing',movement,'entries',array[n],'book',book);
 begin
  perform public.school_erp('bank_finish',c,x||jsonb_build_object('closing',movement+1));
  raise exception 'Nonzero difference accepted';
 exception when raise_exception then if sqlerrm not like 'The difference%' then raise; end if; end;
 begin
  perform public.school_erp('bank_finish',c,x||jsonb_build_object('entries',array[n,n]));
  raise exception 'Duplicate bank line accepted';
 exception when raise_exception then if sqlerrm not like 'A selected entry%' then raise; end if; end;
 perform public.school_erp('bank_finish',c,x);
 assert (public.school_erp('workspace',c)#>>'{statements,0,closing}')::bigint=movement;
 begin
  perform public.school_erp('bank_finish',c,x||jsonb_build_object('previous',statement,'id',gen_random_uuid(),'through','2027-04-30'));
  raise exception 'Reused cleared payment';
 exception when raise_exception then if sqlerrm not like 'A selected entry%' then raise; end if; end;
 perform set_config('request.jwt.claim.sub',current_setting('test.other'),true);
 begin
  perform public.school_erp('bank_reopen',c,x);
  raise exception 'Accountant reopened statement';
 exception when raise_exception then if sqlerrm not like 'Only an owner%' then raise; end if; end;
 perform set_config('request.jwt.claim.sub',current_setting('test.owner'),true);
 perform public.school_erp('bank_reopen',c,x);
 assert public.school_erp('workspace',c)#>>'{statements,0,reopened_at}' is not null;
 assert jsonb_array_length(public.school_erp('workspace',c)->'documents')=first_no;
end $bank$;
do $settings$
declare c uuid; x jsonb;
begin
 perform set_config('request.jwt.claim.sub',current_setting('test.owner'),true);
 c:=(public.school_erp('companies')#>>'{0,id}')::uuid;
 x:='{"revision":0,"config":{"period":"Last month","sections":["Totals"],"shortcuts":["Day Book"],"watch":["110200"]}}';
 perform public.school_erp('personalize',c,x);
 assert public.school_erp('workspace',c)#>>'{personal,period}'='Last month';
 x:='{"revision":0,"config":{"bank":"B-110200","income":"410100","expense":"510300","statement":"Profit and Loss","templates":[{"name":"Utilities","debit":"510300","credit":"B-110200","memo":"Monthly bill"}]}}';
 begin
  perform public.school_erp('finance_setup',c,jsonb_set(x,'{config,templates,0,debit}','"110300"'));
  raise exception 'Direct control template accepted';
 exception when raise_exception then if sqlerrm not like 'Give each template%' then raise; end if; end;
 perform public.school_erp('finance_setup',c,x);
 begin
  perform public.school_erp('finance_setup',c,x);
  raise exception 'Stale settings accepted';
 exception when raise_exception then if sqlerrm not like 'Settings changed%' then raise; end if; end;
 perform set_config('request.jwt.claim.sub',current_setting('test.other'),true);
 assert public.school_erp('workspace',c)->>'personal' is null;
 assert public.school_erp('workspace',c)#>>'{finance,statement}'='Profit and Loss';
 begin
  perform public.school_erp('finance_setup',c,x);
  raise exception 'Non-owner changed company';
 exception when raise_exception then if sqlerrm not like 'Only the owner%' then raise; end if; end;
end $settings$;
do $controls$
declare c uuid; j jsonb; r jsonb; x jsonb; n text; b jsonb; amount_in bigint; id_in bigint; cust text;
begin
 perform set_config('request.jwt.claim.sub',current_setting('test.owner'),true);
 c:=(public.school_erp('companies')#>>'{0,id}')::uuid;
 assert not (public.school_erp('workspace',c) ?| array['students','fees']);
 cust:=public.school_erp('customer',c,'{"name":"Trade buyer","terms":15}')->>'number';
 assert jsonb_array_length(public.school_erp('workspace',c)->'customers')=2;
 assert public.school_erp('school_read',c)->'students'='[]'::jsonb;
 j:=jsonb_build_object('kind','Invoice','memo','Consulting','request',gen_random_uuid(),'customer',cust,'date','2026-08-01',
    'lines','[{"account":"410200","amount":30200}]'::jsonb);
 r:=public.school_erp('post',c,j);
 assert r->>'due_date'='2026-08-16' and r->>'control'='110300';
 begin
  perform public.school_erp('preview',c,(j-'customer')||jsonb_build_object('request',gen_random_uuid(),'student',cust));
  raise exception 'Non-student accepted for fees';
 exception when raise_exception then if sqlerrm not like 'Use a customer%' then raise; end if; end;
 perform public.school_erp('save_bank',c,'{"number":"SAVINGS","name":"Savings","account":"110200","revision":0}');
 j:=jsonb_build_object('kind','Receipt','date','2026-08-04','memo','Part payment','request',gen_random_uuid(),
   'reference',r->>'number','account','SAVINGS','amount',10500);
 x:=public.school_erp('post',c,j);
 assert x#>>'{lines,0,bank_no}'='SAVINGS' and x#>>'{lines,0,account}'='110200';
 assert x->>'number'=public.school_erp('post',c,j)->>'number';
 j:=jsonb_build_object('kind','Journal','date','2026-08-05','memo','Transfer','request',gen_random_uuid(),
   'lines','[{"account":"B-110200","side":"Debit","amount":2000},{"account":"SAVINGS","side":"Credit","amount":2000}]'::jsonb);
 begin
  perform public.school_erp('post',c,jsonb_set(j,'{lines,0,account}','"110200"'));
  raise exception 'Raw bank control accepted';
 exception when raise_exception then if sqlerrm not like 'Select a direct%' then raise; end if; end;
 n:=public.school_erp('post',c,j)->>'number';
 r:=public.school_erp('post',c,jsonb_build_object('kind','Reversal','date','2026-08-06','memo','Reverse transfer','reference',n,'request',gen_random_uuid()));
 assert r#>>'{lines,0,bank_no}'='B-110200' and r#>>'{lines,1,bank_no}'='SAVINGS';
 select (l->>'entry')::bigint into id_in from jsonb_array_elements(public.school_erp('workspace',c)->'documents') d,
  jsonb_array_elements(d->'lines') l where d->>'number'=x->>'number' and l->>'bank_no'='SAVINGS';
 b:=jsonb_build_object('id',gen_random_uuid(),'account','SAVINGS','through','2026-08-31','entries',array[id_in],'book',10500,'closing',10500);
 perform public.school_erp('bank_finish',c,b);
 begin
  perform public.school_erp('post',c,j||jsonb_build_object('request',gen_random_uuid()));
  raise exception 'Closed bank date accepted';
 exception when raise_exception then if sqlerrm not like 'Bank statement closed%' then raise; end if; end;
 perform public.school_erp('bank_reopen',c,b);
 r:=public.school_erp('workspace',c)->'rules';
 perform public.school_erp('posting_rules',c,r||'{"require_approval":true,"allow_from":"2026-08-01","owner_reconcile":true}');
 begin
  perform public.school_erp('preview',c,j||jsonb_build_object('request',gen_random_uuid(),'date','2026-07-30'));
  raise exception 'Posting window ignored';
 exception when raise_exception then if sqlerrm not like 'Date is outside%' then raise; end if; end;
 perform set_config('request.jwt.claim.sub',current_setting('test.other'),true);
 begin
  perform public.school_erp('posting_rules',c,r);
  raise exception 'Accountant changed rules';
 exception when raise_exception then if sqlerrm not like 'Only the owner%' then raise; end if; end;
 begin
  perform public.school_erp('post',c,j||jsonb_build_object('request',gen_random_uuid()));
  raise exception 'Direct posting bypassed review';
 exception when raise_exception then if sqlerrm not like 'Send the journal%' then raise; end if; end;
 begin
  perform public.school_erp('batch_post',c,'{}');
  raise exception 'Batch bypassed review';
 exception when raise_exception then if sqlerrm not like 'Send the journal%' then raise; end if; end;
 begin
  perform public.school_erp('bank_finish',c,b);
  raise exception 'Bank permissions ignored';
 exception when raise_exception then if sqlerrm not like 'Only the owner%' then raise; end if; end;
end $controls$;
do $packages$
declare c uuid; p jsonb; r jsonb; bad jsonb;
begin
 perform set_config('request.jwt.claim.sub',current_setting('test.owner'),true);
 c:=(public.school_erp('companies')#>>'{0,id}')::uuid;
 p:='{"code":"SETUP","name":"New trading accounts","revision":0,"rows":[
 {"table":"customers","group":"RETAIL","name":"Retail Buyer","terms":"7"},
 {"table":"accounts","code":"119901","category":"Asset","purpose":"General","name":"Retail debtors"},
 {"table":"posting_groups","party":"Customer","code":"RETAIL","account":"119901","name":"Retail"},
 {"table":"bank_accounts","number":"JOINT","name":"Second current account","account":"110200"},
 {"table":"vendors","name":"New vendor","group":"TRADE-AP","terms":"10"}]}';
 r:=public.school_erp('package_save',c,p);
 assert r->>'revision'='1';
 p:=p||'{"revision":1}'::jsonb;
 assert public.school_erp('package_read',c,p)->'rows'=p->'rows';
 bad:=jsonb_set(p,'{rows,1,table}','"entries"');
 begin
  perform public.school_erp('package_apply',c,bad);
  raise exception 'Unsafe table allowed';
 exception when raise_exception then if sqlerrm not like 'Row % has an unsupported%' then raise; end if; end;
 bad:=jsonb_set(p,'{rows,0,terms}','"500"');
 r:=public.school_erp('package_apply',c,bad);
 assert r->>'errors'='1',r::text;
 r:=public.school_erp('package_validate',c,p);
 assert r->>'errors'='0',r::text;
 assert not (public.school_erp('workspace',c)->'accounts' @> '[{"code":"119901"}]');
 p:=p||jsonb_build_object('stamp',r->>'stamp');
 r:=public.school_erp('package_apply',c,p);
 assert r->>'revision'='2',r::text;
 assert public.school_erp('workspace',c)->'customers' @> '[{"name":"Retail Buyer","terms":7}]';
 assert public.school_erp('workspace',c)->'banks' @> '[{"number":"JOINT"}]';
 begin
  perform public.school_erp('package_apply',c,p);
  raise exception 'Duplicate apply allowed';
 exception when raise_exception then if sqlerrm not like 'Package already applied%' then raise; end if; end;
 perform set_config('request.jwt.claim.sub',current_setting('test.other'),true);
 begin
  perform public.school_erp('packages',c,p);
  raise exception 'Accountant accessed packages';
 exception when raise_exception then if sqlerrm not like 'Only the owner%' then raise; end if; end;
end $packages$;

-- Controls shared by direct posting, approvals, review and period close.
do $integrity$
declare c uuid; bill jsonb; p jsonb; v jsonb; x jsonb; customer text; inv text; settlement text;
 b jsonb; owner_id text:=current_setting('test.owner');
begin
 perform set_config('request.jwt.claim.sub',owner_id,true);
 c:=(public.school_erp('companies')#>>'{0,id}')::uuid;
 customer:=public.school_erp('customer',c,'{"name":"Timeline test","terms":10}')->>'number';
 bill:=jsonb_build_object('kind','Invoice','customer',customer,'date','2026-09-01','memo','Services',
  'request',gen_random_uuid(),'lines','[{"account":"410100","amount":10000}]'::jsonb);
 inv:=public.school_erp('post',c,bill)->>'number';
 -- Repeated submission must return the same ID. A separate duplicate needs confirmation.
 assert public.school_erp('post',c,bill)->>'number'=inv;
 bill:=bill||jsonb_build_object('request',gen_random_uuid());
 v:=public.school_erp('preview',c,bill);
 assert v->>'duplicate'=inv;
 begin
  perform public.school_erp('post',c,bill);
  raise exception 'Duplicate posted without confirmation';
 exception when raise_exception then if sqlerrm not like 'This looks like%' then raise; end if; end;
 assert public.school_erp('post',c,bill||jsonb_build_object('confirm_duplicate',inv,'review_key',v->>'review_key'))->>'number'<>inv;
 p:=jsonb_build_object('kind','Receipt','amount',10000,'reference',inv,'account','SAVINGS','date','2026-09-03',
    'memo','Cash receipt','request',gen_random_uuid());
 settlement:=public.school_erp('post',c,p)->>'number';
 perform public.school_erp('post',c,jsonb_build_object('kind','Reversal','reference',settlement,'date','2026-09-10',
    'memo','Receipt void','request',gen_random_uuid()));
 p:=p||jsonb_build_object('request',gen_random_uuid(),'date','2026-09-02','amount',2000);
 begin
  perform public.school_erp('preview',c,p);
  raise exception 'A later reversal permitted historical overpayment';
 exception when raise_exception then if sqlerrm not like 'Applying this amount%' then raise; end if; end;
 p:=p||'{"date":"2026-09-10","memo":"Replacement"}'::jsonb;
 v:=public.school_erp('preview',c,p);
 assert v#>>'{application,available}'='10000' and v#>>'{application,after}'='8000';
 perform public.school_erp('post',c,p||jsonb_build_object('memo','Another receipt','amount',1000,'request',gen_random_uuid()));
 begin
  perform public.school_erp('post',c,p||jsonb_build_object('review_key',v->>'review_key'));
  raise exception 'Stale application posted';
 exception when raise_exception then if sqlerrm not like 'Posting details changed%' then raise; end if; end;
 v:=public.school_erp('preview',c,p);
 assert v#>>'{application,before}'='9000' and v#>>'{application,after}'='7000';
 perform public.school_erp('post',c,p||jsonb_build_object('review_key',v->>'review_key'));
 -- Approval must describe exactly what the preparer sent.
 perform set_config('request.jwt.claim.sub',current_setting('test.other'),true);
 b:=jsonb_build_object('id',gen_random_uuid(),'revision',0,'payload',jsonb_build_object('title','Approved sale','kind','Journal',
  'style','Vouchers','memo','Customer service','date','2026-09-20',
  'rows',jsonb_build_array(jsonb_build_object('type','Customer','side','Debit','account',customer,'amount',3000,'bal','410100'))));
 perform public.school_erp('batch_save',c,b);
 perform public.school_erp('batch_submit',c,b||'{"revision":1}');
 perform set_config('request.jwt.claim.sub',owner_id,true);
 perform public.school_erp('assign',c,jsonb_build_object('number',customer,'party','Customer','group','BOARD'));
 begin
  perform public.school_erp('batch_preview',c,b||'{"revision":2}');
  raise exception 'Posting group changed during approval';
 exception when raise_exception then if sqlerrm not like 'Submitted posting details%' then raise; end if; end;
 perform public.school_erp('batch_reopen',c,b||'{"revision":2}');
 -- Matching vouchers within one batch and across different batches.
 b:=jsonb_build_object('id',gen_random_uuid(),'revision',0,'payload',
  '{"style":"Vouchers","title":"Bank checks","kind":"Journal","date":"2026-09-25","memo":"Utilities","rows":[
  {"type":"G/L Account","account":"510300","bal":"SAVINGS","amount":1720,"side":"Debit"},
  {"type":"G/L Account","account":"510300","bal":"SAVINGS","amount":1720,"side":"Debit"}]}'::jsonb);
 perform public.school_erp('batch_save',c,b);
 b:=b||'{"revision":1}';
 v:=public.school_erp('batch_preview',c,b);
 assert v#>>'{items,1,duplicate}'='Row 1' and v#>>'{items,0,duplicate}' is null,v::text;
 begin
  perform public.school_erp('batch_post',c,b||jsonb_build_object('preview',v->'items'));
  raise exception 'Duplicate rows posted without confirmation';
 exception when raise_exception then if sqlerrm not like 'Possible duplicate%' then raise; end if; end;
 assert public.school_erp('batch_preview',c,b)=v;
 x:=public.school_erp('batch_post',c,b||jsonb_build_object('preview',v->'items','confirm_duplicates',true));
 b:=b||jsonb_build_object('id',gen_random_uuid(),'revision',0);
 perform public.school_erp('batch_save',c,b);
 v:=public.school_erp('batch_preview',c,b||'{"revision":1}');
 assert v#>>'{items,0,duplicate}' in (x#>>'{items,0,number}',x#>>'{items,1,number}'),v::text;
 x:=public.school_erp('book_review',c,'{"through":"2026-12-18"}');
 assert x->>'can_close'='true' and x->>'debits'=x->>'credits',x::text;
end $integrity$;

-- Recreate the two sides of an old payable in the disposable test company only.
reset role;
-- Verify every normal posting before simulating pre-migration documents.
set constraints all immediate;
set constraints all deferred;
do $batch_integrity$
declare c uuid; bid uuid;
begin
 select company into strict c from school.members where person=current_setting('test.owner')::uuid and role='Owner';
 select id into strict bid from school.batches where company=c and state='Posted' limit 1;
 begin
  update school.batches set result='{}' where company=c and id=bid;
  raise exception 'Batch result was editable';
 exception when raise_exception then if sqlerrm not like 'Posted entries are immutable%' then raise; end if; end;
 begin
  delete from school.batch_documents where company=c and batch=bid;
  raise exception 'Batch link was removable';
 exception when raise_exception then if sqlerrm not like 'Posted entries are immutable%' then raise; end if; end;
 begin
  insert into school.batch_documents values(c,bid,'GJ-000001');
  raise exception 'Late batch link accepted';
 exception when raise_exception then if sqlerrm not like 'Cannot attach a document%' then raise; end if; end;
end $batch_integrity$;
savepoint simulated_history;
do $legacy_fixture$
declare c uuid; who uuid:=current_setting('test.owner')::uuid;
begin
 select company into strict c from school.members where person=who and role='Owner';
 insert into school.documents(company,number,kind,posting_date,memo,amount,posted_by,request_id,request_body)
 values(c,'OLD-BILL','Journal','2026-12-14','Legacy cost',100000,who,gen_random_uuid(),'{}'),
       (c,'OLD-PAY','Journal','2026-12-14','Legacy payment',100000,who,gen_random_uuid(),'{}');
 insert into school.entries(company,document,line_no,account,paise) values
 (c,'OLD-BILL',1,'510300',100000),(c,'OLD-BILL',2,'210100',-100000),
 (c,'OLD-PAY',1,'210100',100000),(c,'OLD-PAY',2,'110200',-100000);
 insert into school.bank_entries(company,document,line_no,bank_no,posting_group,account,paise)
 values(c,'OLD-PAY',2,'B-110200','BG-110200','110200',-100000);
 -- Deliberately incorrect reclassification must fail, even if net debits equal credits.
 begin
  insert into school.documents(company,number,kind,posting_date,memo,amount,posted_by,request_id,request_body,reverses)
  values(c,'BAD-REV','Reversal','2026-12-18','Wrong offset',100000,who,gen_random_uuid(),'{}','OLD-PAY');
  insert into school.entries(company,document,line_no,account,paise)
   values(c,'BAD-REV',1,'210100',-100000),(c,'BAD-REV',2,'110100',100000);
  perform school.validate_posted(c,'BAD-REV');
  raise exception 'Invalid reversal accepted';
 exception when raise_exception then if sqlerrm not like 'Historical reversal must%' then raise; end if; end;
end $legacy_fixture$;
set local role authenticated;
do $legacy$
declare c uuid; x jsonb; p jsonb; r jsonb; n text; before_count int; book bigint; entry_id bigint;
begin
 perform set_config('request.jwt.claim.sub',current_setting('test.owner'),true);
 c:=(public.school_erp('companies')#>>'{0,id}')::uuid;
 x:=public.school_erp('workspace',c);
 before_count:=jsonb_array_length(x->'documents');
 r:=public.school_erp('book_review',c,'{"through":"2026-12-17"}');
 assert r->>'can_close'='false' and r->>'differences'='0' and jsonb_array_length(r->'issues')=2,r::text;
 begin
  perform public.school_erp('lock',c,'{"starts":"2026-04-01","closed":true}');
  raise exception 'Period with unresolved control entries was closed';
 exception when raise_exception then if sqlerrm not like 'Accounting Review found%' then raise; end if; end;
 select sum((l->>'paise')::bigint),max((l->>'entry')::bigint) filter(where d->>'number'='OLD-PAY')
 into book,entry_id from jsonb_array_elements(x->'documents') d,
 jsonb_array_elements(d->'lines') l where l->>'bank_no'='B-110200' and d->>'posting_date'<='2026-12-17';
 perform public.school_erp('bank_finish',c,jsonb_build_object('id',gen_random_uuid(),'account','B-110200','through','2026-12-17',
 'book',book,'closing',-100000,'entries',array[entry_id]));
 p:=jsonb_build_object('kind','Reversal','reference','OLD-PAY','date','2026-12-18','memo','Correct old payment','request',gen_random_uuid());
 begin
  perform public.school_erp('preview',c,p||'{"date":"2026-12-17"}');
  raise exception 'Reversal touched closed bank date';
 exception when raise_exception then if sqlerrm not like 'Bank statement closed%' then raise; end if; end;
 begin
  perform public.school_erp('post',c,p||'{"amount":500}');
  raise exception 'Client override accepted';
 exception when raise_exception then if sqlerrm not like 'Reversal lines must%' then raise; end if; end;
 begin
  perform public.school_erp('post',c,p||'{"expectedImpact":[]}');
  raise exception 'Stale preview accepted';
 exception when raise_exception then if sqlerrm not like 'Reconciliation changed%' then raise; end if; end;
 r:=public.school_erp('preview',c,p);
 assert r->>'document_no'='OLD-PAY' and r->'reversed'='true'::jsonb;
 assert r->'control_impact' @> '[{"account":"210100","before":0,"after":100000}]',r::text;
 assert r->'lines' @> '[{"account":"210100","paise":-100000},{"account":"110200","bank_no":"B-110200","paise":100000}]';
 assert jsonb_array_length(public.school_erp('workspace',c)->'documents')=before_count;
 p:=p||jsonb_build_object('expectedImpact',r->'control_impact');
 n:=public.school_erp('post',c,p)->>'number';
 r:=public.school_erp('post',c,p);
 assert r->>'number'=n and n<>'OLD-PAY' and r->>'document_no'='OLD-PAY' and r->'reversed'='true'::jsonb;
 x:=public.school_erp('workspace',c);
 assert (select count(*)=2 and count(distinct d->>'number')=2
  from jsonb_array_elements(x->'documents') d
  where d->>'document_no'='OLD-PAY' and d->'reversed'='true'::jsonb);
 assert jsonb_array_length(x->'documents')=before_count+1;
 assert exists(select from jsonb_array_elements(x->'documents') d where d->>'number'=n and d->>'reverses'='OLD-PAY'
  and d->>'control' is null and d->>'vendor' is null and d->'lines' @> '[{"bank_no":"B-110200","bank_amount":100000}]');
 begin
  perform public.school_erp('post',c,p||jsonb_build_object('request',gen_random_uuid()));
  raise exception 'Duplicate reversal accepted';
 exception when raise_exception then if sqlerrm not like 'Document unavailable%' then raise; end if; end;
 p:=(p-'expectedImpact')||jsonb_build_object('reference','OLD-BILL','request',gen_random_uuid());
 r:=public.school_erp('preview',c,p);
 assert r->'control_impact' @> '[{"account":"210100","before":100000,"after":0}]';
 r:=public.school_erp('book_review',c,'{"through":"2026-12-18"}');
 assert r->>'differences'='1' and jsonb_array_length(r->'issues')=1,r::text;
 perform public.school_erp('post',c,p);
 r:=public.school_erp('book_review',c,'{"through":"2026-12-18"}');
 assert r->>'can_close'='true' and r->>'differences'='0',r::text;
 assert public.school_erp('book_review',c,'{"through":"2026-12-17"}')->>'can_close'='false';
 begin
  perform public.school_erp('lock',c,'{"starts":"2026-04-01","closed":true,"review":{}}');
  raise exception 'Stale period review accepted';
 exception when raise_exception then if sqlerrm not like 'Entries changed%' then raise; end if; end;
 r:=public.school_erp('book_review',c,'{"through":"2027-03-31"}');
 perform public.school_erp('lock',c,jsonb_build_object('starts','2026-04-01','closed',true,'review',r));
end $legacy$;

reset role;
do $checks$
begin
 assert not has_function_privilege('authenticated','school.book_review(uuid,date)','execute');
 assert not has_function_privilege('anon','school.settlement_capacity(uuid,text,date,bigint)','execute');
 assert not has_function_privilege('authenticated','school.similar_document(uuid,jsonb,jsonb)','execute');
 assert not has_function_privilege('authenticated','school.unlinked_control_journal(uuid,text)','execute');
 assert not has_table_privilege('authenticated','school.bank_entries','select,insert,update,delete');
 assert not has_function_privilege('authenticated','school.save_bank(uuid,jsonb)','execute');
 assert not exists(select from school.entries e join school.accounts a on a.company=e.company and a.code=e.account
  left join school.bank_entries b on b.company=e.company and b.document=e.document and b.line_no=e.line_no
  where a.purpose='Bank' and b.bank_no is null);
 begin
  update school.documents set memo='tampered' where company in (select company from school.members where person=current_setting('test.owner')::uuid);
  raise exception 'Posted entries could be edited';
 exception when raise_exception then if sqlerrm not like 'Posted entries are immutable%' then raise; end if; end;
 assert not has_function_privilege('anon','public.school_erp(text,uuid,jsonb)','execute');
 assert not has_table_privilege('authenticated','school.entries','insert');
 assert not has_function_privilege('authenticated','school.post(uuid,jsonb,boolean)','execute');
 -- Each pair has one shared business number and opposite amounts on every ledger.
 assert not exists(select from school.documents r join school.documents d on d.company=r.company and d.number=r.reverses
  where d.document_no<>r.document_no or d.number=r.number);
 assert not exists(select from school.documents d join school.entries e on e.company=d.company and e.document=d.number
  left join school.bank_entries b on b.company=e.company and b.document=e.document and b.line_no=e.line_no
  where d.reverses is not null or exists(select from school.documents r where r.company=d.company and r.reverses=d.number)
  group by d.company,d.document_no,e.line_no,e.account,b.bank_no
  having count(*)<>2 or sum(e.paise)<>0 or coalesce(sum(b.paise),0)<>0);
 assert not exists(select from school.documents d join school.party_entries e on e.company=d.company and e.document=d.number
  where d.reverses is not null or exists(select from school.documents r where r.company=d.company and r.reverses=d.number)
  group by d.company,d.document_no,e.account,e.vendor_no,e.customer_no having count(*)<>2 or sum(e.paise)<>0);
 assert not exists(select from school.entries group by company,document having sum(paise)<>0);
end $checks$;
-- The fabricated historical headers intentionally have no posting receipts.
rollback to savepoint simulated_history;
set constraints all immediate;
select 'School ERP checks passed' as result;
rollback;
