-- Run as owner in a test SQL session. Even privileged writes must obey these rules.
begin;
set local lock_timeout='2s';
set local statement_timeout='12s';
set local plpgsql.check_asserts=on;
do $proof$
declare
 u uuid:=gen_random_uuid(); c uuid; a jsonb; r1 jsonb; r2 jsonb; n text; fake jsonb;
begin
 insert into auth.users(id,email,email_confirmed_at) values(u,u::text||'@example.invalid',now());
 perform set_config('request.jwt.claim.sub',u::text,true);
 c:=(public.school_erp('create',null,'{"name":"Rollback proof","starts":"2026-04-01"}')->>'id')::uuid;
 a:=jsonb_build_object('kind','Journal','date','2026-04-05','request',gen_random_uuid(),'memo','Test expense','lines',
 '[{"account":"510300","side":"Debit","amount":10000},{"account":"B-110200","side":"Credit","amount":10000}]'::jsonb);
 a:=a||jsonb_build_object('review_key',public.school_erp('preview',c,a)->>'review_key');
 r1:=public.school_erp('post',c,a);
 r2:=public.school_erp('post',c,a);
 n:=r1->>'number';
 assert r1=r2 and r2 ? 'lines' and n is not null, 'Retry lost the posting result';
 assert (select count(*) from school.documents where company=c)=1;
 assert (select count(*) from school.entry_registry where company=c)=2;
 assert (select count(*) from school.bank_entries where company=c)=1;
 assert (select count(*) from school.posting_receipts where company=c)=1;
 assert not has_table_privilege('authenticated','school.posting_receipts','select,insert,update,delete');
 assert not has_function_privilege('authenticated','school.build_posting(uuid,jsonb,boolean)','execute');
 assert not has_function_privilege('anon','school.posted_lines(uuid,text,integer)','execute');
 begin
  perform public.school_erp('post',c,a||'{"memo":"Another transaction"}'::jsonb);
  raise exception 'Request reused with changed payload';
 exception when raise_exception then if sqlerrm not like 'Request already used%' then raise; end if; end;
 begin
  perform set_config('request.jwt.claim.sub',gen_random_uuid()::text,true);
  perform school.post(c,a,false);
  raise exception 'Another actor recovered the result';
 exception when raise_exception then if sqlerrm not like 'Request already used%' then raise; end if; end;
 begin
  insert into school.entries(company,document,line_no,account,paise) values(c,n,3,'110100',1);
  raise exception 'Late G/L line accepted';
 exception when raise_exception then if sqlerrm not like 'Posting is not open%' then raise; end if; end;
 begin
  insert into school.bank_entries(company,document,line_no) values(c,n,1);
  raise exception 'Late bank line accepted';
 exception when raise_exception then if sqlerrm not like 'Posting is not open%' then raise; end if; end;
 begin
  insert into school.party_entries(company,document) values(c,n);
  raise exception 'Late party entry accepted';
 exception when raise_exception then if sqlerrm not like 'Posting is not open%' then raise; end if; end;
 begin
  update school.entry_registry set entry_no=1000 where company=c and document=n and line_no=1;
  raise exception 'Entry was renumbered';
 exception when raise_exception then if sqlerrm not like 'Posted entries are immutable%' then raise; end if; end;
 begin
  delete from school.posting_receipts where company=c and document=n;
  raise exception 'Posting reopened through receipt deletion';
 exception when raise_exception then if sqlerrm not like 'Posted entries are immutable%' then raise; end if; end;
 -- A future internal writer forgetting to finalize cannot leave a partial document.
 begin
  insert into school.documents(company,number,kind,posting_date,memo,amount,posted_by,request_id,request_body)
  values(c,'UNFINISHED','Journal','2026-04-05','Broken',10000,u,gen_random_uuid(),'{}');
  set constraints all immediate;
  raise exception 'Incomplete posting accepted';
 exception when foreign_key_violation then if sqlerrm not like '%posting_requires_receipt%' then raise; end if; end;
 begin
  fake:=school.build_posting(c,a||jsonb_build_object('request',gen_random_uuid(),'memo','Mismatch'),false);
  insert into school.posting_receipts(company,document,result)
   values(c,fake->>'number',jsonb_set(fake,'{lines,0,paise}','9999'));
  raise exception 'Wrong receipt accepted';
 exception when raise_exception then if sqlerrm not like 'Posting result does not match%' then raise; end if; end;
 -- The forged reversal balances but credits the expense against cash instead of the original bank.
 begin
  insert into school.documents(company,number,kind,posting_date,memo,amount,posted_by,request_id,request_body,reverses)
   values(c,'WRONG','Reversal','2026-04-05','Wrong cash account',10000,u,gen_random_uuid(),'{}',n);
  insert into school.entries(company,document,line_no,account,paise)
   values(c,'WRONG',1,'510300',-10000),(c,'WRONG',2,'110100',10000);
  insert into school.posting_receipts(company,document,result)
   values(c,'WRONG',jsonb_build_object('number','WRONG','amount',10000,'lines',school.posted_lines(c,'WRONG',1)));
  raise exception 'Balanced but false reversal accepted';
 exception when raise_exception then if sqlerrm not like 'Reversal must offset%' then raise; end if; end;
 fake:=public.school_erp('post',c,jsonb_build_object('kind','Reversal','reference',n,'date','2026-04-05',
   'memo','Correct expense','request',gen_random_uuid()));
 assert school.posted_lines(c,fake->>'number',1)=school.posted_lines(c,n,-1);
 assert (select count(*) from school.documents where company=c and document_no=n)=2;
 assert (select count(*) from school.posting_receipts where company=c)=2;
 assert (select sum(paise) from school.bank_entries where company=c)=0;
 assert public.school_erp('post',c,a)=r1, 'Retry changed after reversal';
end $proof$;
set constraints all immediate;
select 'Posting integrity checks passed' as result;
rollback;
