-- 019. Company-owned dimensions. Selections are sealed in the immutable
-- posting result. Retiring a value cannot rewrite its past usage.
set local lock_timeout='3s';
create table school.dimensions(
 company uuid references school.companies not null, code text not null check(code ~ '^[A-Z][A-Z0-9_-]{0,19}$'),
 name text not null check(length(btrim(name)) between 1 and 60), choices text[] not null,
 required boolean not null, revision int not null default 1, primary key(company,code),
 check(cardinality(choices) between 1 and 100)
);
alter table school.dimensions enable row level security;
revoke all on school.dimensions from public,anon,authenticated;

create function school.save_dimension(c uuid,p jsonb) returns jsonb
language plpgsql set search_path='' as $$
declare key_in text:=upper(btrim(p->>'code')); opts text[]; result school.dimensions;
begin
 if jsonb_typeof(p->'choices') is distinct from 'array' or jsonb_typeof(p->'required') is distinct from 'boolean'
  or jsonb_typeof(p->'name') is distinct from 'string' or jsonb_typeof(p->'code') is distinct from 'string'
 then raise exception 'Check dimension fields'; end if;
 if jsonb_array_length(p->'choices') not between 1 and 100 or exists(
  select from jsonb_array_elements(p->'choices') v where jsonb_typeof(v)<>'string'
  or upper(btrim(v#>>'{}')) !~ '^[A-Z0-9][A-Z0-9_-]{0,29}$'
 ) then raise exception 'Use 1–100 dimension values with letters, numbers, underscores or hyphens'; end if;
 select array_agg(distinct upper(btrim(v)) order by upper(btrim(v))) into opts from jsonb_array_elements_text(p->'choices') v;
 if cardinality(opts)<>jsonb_array_length(p->'choices') then raise exception 'Duplicate dimension values'; end if;
 if (p->>'revision')::int=0 then
  if (select count(*) from school.dimensions where company=c)>=20 then raise exception 'Up to 20 dimensions per company'; end if;
  insert into school.dimensions(company,code,name,choices,required)
    values(c,key_in,btrim(p->>'name'),opts,(p->>'required')::boolean) returning * into result;
 else
  update school.dimensions set name=btrim(p->>'name'),choices=opts,required=(p->>'required')::boolean,revision=revision+1
   where company=c and code=key_in and revision=(p->>'revision')::int returning * into result;
  if not found then raise exception 'Dimension changed. Refresh before editing.'; end if;
 end if;
 insert into school.changes(company,actor,action,details) values(c,auth.uid(),'dimension',to_jsonb(result)-'company');
 return to_jsonb(result)-'company';
end $$;
revoke all on function school.save_dimension(uuid,jsonb) from public,anon,authenticated;

create or replace function school.plan_posting(c uuid,body jsonb) returns jsonb
language plpgsql stable set search_path='' as $$
declare
 plan jsonb:=school.trade_plan(c,body); dims jsonb:=coalesce(body->'dimensions','{}'); problem text;
begin
 if body->>'kind'='Reversal' then
  -- Older journals may predate posting receipts and never had dimensions.
  select coalesce((select r.result->'dimensions' from school.posting_receipts r
   where r.company=c and r.document=body->>'reference'),'{}'::jsonb) into dims;
  if body?'dimensions' and body->'dimensions' is distinct from dims
   then raise exception 'Reversals inherit the original dimensions'; end if;
 else
  if jsonb_typeof(dims) is distinct from 'object' then raise exception 'Invalid dimension selection'; end if;
  select k into problem from jsonb_each(dims) v(k,val) left join school.dimensions d on d.company=c and d.code=k
   where d.code is null or jsonb_typeof(val)<>'string' or not ((val#>>'{}')=any(d.choices)) limit 1;
  if found then raise exception 'Unknown or invalid dimension value for %',problem; end if;
  select code into problem from school.dimensions where company=c and required and not (dims?code) order by code limit 1;
  if found then raise exception 'Select a value for required dimension %',problem; end if;
 end if;
 return case when dims='{}' then plan else plan||jsonb_build_object('dimensions',dims) end;
end $$;

create or replace function school.dispatch(op text,c uuid,p jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare who uuid:=auth.uid(); access_role text; rules school.posting_rules;
begin
 if op in ('application', 'dimension') then
  if who is null or not exists(select from auth.users where id=who and not is_anonymous and email_confirmed_at is not null)
   then raise exception 'Sign in with a verified email'; end if;
  perform 1 from school.companies x join school.members m on m.company=x.id
    where x.id=c and m.person=who for update of x;
  select role into access_role from school.members where company=c and person=who;
  if access_role is null or access_role='Viewer' then raise exception 'Read-only access or missing company membership'; end if;
  select * into strict rules from school.posting_rules where company=c;
  if op='dimension' then
   if access_role<>'Owner' then raise exception 'Only owners can change dimensions'; end if;
   return school.save_dimension(c,p);
  end if;
  if access_role<>'Owner' and (rules.require_approval or (rules.owner_reverse and p->>'undoes' is not null))
  then raise exception 'Owner required for this application action'; end if;
  return school.change_application(c,p,who);
 end if;
 return school.dispatch_books(op,c,p);
end $$;
revoke all on function school.dispatch(text,uuid,jsonb) from public,anon,authenticated;
grant execute on function school.dispatch(text,uuid,jsonb) to authenticated;

CREATE OR REPLACE FUNCTION school.workspace(c uuid, access_role text)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
 with history as materialized (
  select x.number,jsonb_agg(to_jsonb(a)-'company' order by a.posting_date,a.recorded_at,a.id) events
  from school.allocations a cross join lateral (values(a.invoice),(a.source)) x(number)
  where a.company=c group by x.number
 )
 select jsonb_build_object(
 'open_entries',true,
 'dimensions',coalesce((select jsonb_agg(to_jsonb(d)-'company' order by d.code) from school.dimensions d where d.company=c),'[]'),
 'role',access_role,
 'batches',coalesce((select jsonb_agg(
    (to_jsonb(b)-'result'-'approval_snapshot')||jsonb_build_object('payload',
     case when b.payload->>'kind'='Invoice' then jsonb_build_object('kind','Invoice','date',b.payload->>'date',
        'memo',b.payload->>'memo','title',b.title,'rows',coalesce((select jsonb_agg(jsonb_build_object('amount',r->'amount'))
        from jsonb_array_elements(b.payload->'rows') r),'[]'))
      else b.payload-array['fee','grade','session'] end)
    order by b.changed_at desc) from school.batches b where company=c and (state='Posted' or b.payload->>'kind'<>'Invoice')),'[]'),
 'groups',coalesce((select jsonb_agg(x order by party,code) from school.posting_groups x where company=c),'[]'),
 'vendors',coalesce((select jsonb_agg(x order by number) from school.vendors x where company=c),'[]'),
 'periods',coalesce((select jsonb_agg(x order by starts desc) from school.periods x where company=c),'[]'),
 'series',coalesce((select jsonb_agg(x order by kind) from school.series x where company=c and kind<>'Student'),'[]'),
 'accounts',coalesce((select jsonb_agg(x order by code) from school.accounts x where company=c),'[]'),
 'customers',coalesce((select jsonb_agg(x order by number) from school.customers x where company=c),'[]'),
 'banks',coalesce((select jsonb_agg(to_jsonb(b)||jsonb_build_object('account',g.account) order by number) from school.bank_accounts b
   join school.bank_posting_groups g on b.company=g.company and b.posting_group=g.code where b.company=c),'[]'),
 'rules',(select to_jsonb(r)-'company' from school.posting_rules r where r.company=c),
 'events',case when access_role='Owner' then coalesce((select jsonb_agg(z order by changed_at desc) from
   (select changed_at,action,actor,coalesce(details->>'number',details->>'code',details->>'id',details->>'starts') reference
    from school.changes where company=c order by changed_at desc limit 150) z),'[]') else '[]'::jsonb end,
 'documents',coalesce((select jsonb_agg((to_jsonb(x)-'request_body'-'request_id')||
   jsonb_build_object('customer',x.customer_no,'batch',(select batch from school.batch_documents bd where bd.company=c and bd.document=x.number),'vendor',pe.vendor_no,'control',pe.account,'movement',pe.paise,'posting_group',pe.posting_group,
    'dimensions',coalesce(seal.result->'dimensions','{}'),'trade_type',x.request_body->>'trade_type',
    'allocations',coalesce(h.events,'[]'::jsonb),'external_no',pe.external_no,'due_date',pe.due_date,'remaining',i.remaining,'reversed_by',u.number,
       'reversed',(x.reverses is not null or u.number is not null),'lines',
    (select jsonb_agg(jsonb_build_object('account',e.account,'paise',e.paise,'source_ref',e.fee,
      'bank_no',be.bank_no,'bank_group',be.posting_group,'direct_control',e.direct_control,'bank_amount',be.paise,'entry',r.entry_no,'review',r.review_id,'reviewer',r.reviewer,'reviewed_at',r.reviewed_at) order by e.line_no)
      from school.entries e join school.entry_registry r using(company,document,line_no) left join school.bank_entries be using(company,document,line_no) where e.company=c and e.document=x.number)) order by x.posted_at desc)
   from school.documents x left join school.party_entries pe on pe.company=c and pe.document=x.number
   left join school.posting_receipts seal on seal.company=c and seal.document=x.number
   left join history h on h.number=x.number
   left join school.open_invoices i on i.company=c and i.number=x.number
   left join school.documents u on u.company=c and u.reverses=x.number where x.company=c),'[]'),
 'members',case when access_role='Owner' then (select jsonb_agg(jsonb_build_object('email',u.email,'role',m.role) order by u.email)
  from school.members m join auth.users u on m.person=u.id where m.company=c) else '[]'::jsonb end)
$function$;

CREATE OR REPLACE FUNCTION school.worksheet(op text, c uuid, p jsonb, actor uuid, access_role text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
 b school.batches; bid uuid:=(p->>'id')::uuid; data jsonb:=p->'payload';
 action_kind text; row_item jsonb; body jsonb; res jsonb; results jsonb:='[]';
 source_no text; titles text:=btrim(data->>'title'); doc_no text; gross bigint:=0; seen text[]:='{}';
 signatures jsonb[]:='{}'; signature jsonb; duplicate_no text; earlier integer;
 paired boolean; count_rows integer; preview boolean:=op in ('batch_preview','batch_submit');
begin
 if bid is null then raise exception 'Missing worksheet ID'; end if;
 select * into b from school.batches where company=c and id=bid for update;
 if b.state='Posted' and op='batch_post' then return b.result; end if;
 if (p->>'revision')::int is distinct from coalesce(b.revision,0) then
  raise exception 'Worksheet changed in another session. Reload the saved batch.'; end if;
 if b.state='Posted' then raise exception 'This batch is posted'; end if;
 if op='batch_save' then
  if data ?| array['fee','grade','session'] or exists(select from jsonb_array_elements(data->'rows') r
      where r ?| array['student','fee'] or r->>'type'='Student' or r->>'balType'='Student')
    then raise exception 'Use accounting journal fields only'; end if;
  if b.state='Pending Approval' then raise exception 'Reopen before editing'; end if;
  if coalesce(length(titles),0) not between 1 and 80 or jsonb_typeof(data->'rows') is distinct from 'array'
     or coalesce(data->>'kind','') not in ('Journal','Payment','Receipt')
     or jsonb_array_length(data->'rows')>100 or octet_length(data::text)>60000
  then raise exception 'Enter a batch name and up to 100 lines'; end if;
  if jsonb_typeof(data->'title') is distinct from 'string'
     or jsonb_typeof(data->'date') is distinct from 'string' or length(data->>'date')<>10
     or exists(select from jsonb_each(data) t where t.key in ('memo','party','bank','due') and jsonb_typeof(t.value)<>'string')
     or exists(select from jsonb_array_elements(data->'rows') r where jsonb_typeof(r->'amount') is distinct from 'number'
            or (r->>'amount') !~ '^[0-9]{1,12}$')
     or (data?'total' and (jsonb_typeof(data->'total')<>'number' or data->>'total' !~ '^[0-9]{1,12}$'))
  then raise exception 'Invalid worksheet fields'; end if;
  if b.id is null then
   insert into school.batches(company,id,batch_no,title,payload,prepared_by)
   select c,bid,coalesce(max(batch_no),0)+1,titles,data,actor from school.batches where company=c returning * into b;
  else
   update school.batches set payload=data,revision=revision+1,title=titles,changed_at=now(),prepared_by=actor
    where company=c and id=bid returning * into b;
  end if;
 elsif op='batch_reopen' then
  if b.state is distinct from 'Pending Approval' or (actor<>b.submitted_by and access_role<>'Owner')
   then raise exception 'Only the submitter or owner can reopen a submitted batch'; end if;
  update school.batches set state='Open',submitted_by=null,approval_snapshot=null,revision=revision+1,changed_at=now()
   where company=c and id=bid returning * into b;
 elsif op in ('batch_preview','batch_submit','batch_post') then
  if b.id is null then raise exception 'Save this worksheet first'; end if;
  if op='batch_post' and b.state='Pending Approval' and (access_role<>'Owner' or actor=b.submitted_by)
    then raise exception 'A different owner must approve and post this batch'; end if;
  if op='batch_submit' and (b.state<>'Open' or access_role='Owner') then raise exception 'Only an accountant can submit an open batch'; end if;
  data:=b.payload;
  action_kind:=data->>'kind'; paired:=action_kind='Journal' and coalesce(data->>'style','')='Vouchers'; count_rows:=jsonb_array_length(data->'rows');
  if action_kind not in ('Journal','Receipt','Payment') then raise exception 'Unsupported accounting worksheet'; end if;
  if count_rows<1 then raise exception 'Add a line before preview'; end if;
  if action_kind in ('Receipt','Payment') and coalesce(data->>'party','')='' then raise exception 'Choose a customer or vendor'; end if;
  for row_item in select value from jsonb_array_elements(data->'rows') loop
   body:=jsonb_build_object('kind',action_kind,'date',data->>'date','memo',data->>'memo',
    'request',gen_random_uuid());
   if paired then
    -- Keep the saved row in the user's orientation. Resolve a balancing party
    -- on its own side before applying the standard posting and application checks.
    if row_item->>'balType' in ('Customer','Vendor') then
     if coalesce(row_item->>'type','') not in ('G/L Account','Bank Account')
       then raise exception 'Use one customer or vendor per journal line'; end if;
     row_item:=row_item||jsonb_build_object('type',row_item->>'balType','account',row_item->>'bal',
        'balType',row_item->>'type','bal',row_item->>'account',
        'side',case row_item->>'side' when 'Credit' then 'Debit' when 'Debit' then 'Credit' end);
    end if;
    if row_item?'balType' and (
      coalesce(row_item->>'balType','') not in ('G/L Account','Bank Account') or
      (row_item->>'balType'='Bank Account') <> exists(select from school.posting_options
          where company=c and code=row_item->>'bal' and bank_no is not null))
    then raise exception 'Check the balancing account type and number'; end if;
    body:=school.journal_voucher(data,row_item);
    source_no:=row_item->>'account';
    if row_item->>'type'='Bank Account' and not exists(select from school.posting_options where company=c and code=source_no and purpose='Bank')
      then raise exception 'Choose a bank account'; end if;
    if row_item->>'type'='G/L Account' and exists(select from school.posting_options where company=c and code=source_no and purpose='Bank')
      then raise exception 'Select Bank Account for bank movements'; end if;
    if body->>'kind' in ('Payment','Receipt') then
     if body->>'reference'=any(seen) then raise exception 'An invoice can be applied only once per batch'; end if;
     seen:=array_append(seen,body->>'reference');
    elsif body->>'kind'='Purchase' then
     if (source_no||':'||upper(btrim(body->>'external')))=any(seen) then raise exception 'Duplicate vendor invoice in journal'; end if;
     seen:=array_append(seen,source_no||':'||upper(btrim(body->>'external')));
    end if;
   elsif action_kind='Journal' then
    body:=body||jsonb_build_object('lines',data->'rows');
   else
    source_no:=row_item->>'reference';
    if source_no=any(seen) then raise exception 'An invoice can be applied only once per batch'; end if;
    seen:=array_append(seen,source_no);
    body:=body||jsonb_build_object('reference',source_no,'account',data->>'bank','amount',row_item->>'amount');
   end if;
   if data?'dimensions' then body:=body||jsonb_build_object('dimensions',data->'dimensions'); end if;
   res:=school.post(c,body,preview);
   -- Compare the whole voucher and prefer the earlier row for an intra-batch match.
   -- During final posting exclude the number just created in this transaction.
   if body->>'kind' in ('Journal','Invoice','Receipt','Payment') then
    signature:=jsonb_build_array(body->>'kind',(body->>'date')::date,lower(btrim(body->>'memo')),
      res->'amount',res->>'customer',res->>'vendor',res#>>'{application,number}',school.economic_lines(res));
    earlier:=array_position(signatures,signature);
    duplicate_no:=case when earlier is not null then 'Row '||earlier else school.similar_document(c,body,res) end;
    if duplicate_no is not null then
     res:=res||jsonb_build_object('duplicate',duplicate_no);
     if op='batch_post' and p->'confirm_duplicates' is distinct from 'true'::jsonb then
      raise exception 'Possible duplicate of %. Review and confirm the matching rows before posting.',duplicate_no;
     end if;
    end if;
   else signature:=null;
   end if;
   signatures:=array_append(signatures,signature);
   if action_kind in ('Receipt','Payment') and coalesce(res->>'customer',res->>'vendor') is distinct from data->>'party'
    then raise exception 'Apply invoices belonging to the selected party only'; end if;
   if paired then
    if row_item->>'type' in ('Customer','Vendor') and coalesce(res->>'customer',res->>'vendor') is distinct from source_no
     then raise exception 'Application belongs to another party'; end if;
    res:=res||jsonb_build_object('kind',body->>'kind','posting_date',body->>'date','memo',body->>'memo');
   end if;
   gross:=gross+(res->>'amount')::bigint;
   if not preview then
    doc_no:=res->>'number';
    insert into school.batch_documents values(c,bid,doc_no);
   end if;
   results:=results||jsonb_build_array(res||jsonb_build_object('source',source_no));
   exit when action_kind='Journal' and not paired;
  end loop;
  if action_kind in ('Receipt','Payment') and gross is distinct from school.amount(data->>'total')
   then raise exception 'Applied amounts must equal the payment total'; end if;
  -- A change after submission must go back to the preparer for review.
  if b.state='Pending Approval' and b.approval_snapshot is distinct from
    (select jsonb_agg(item-'number' order by ord) from jsonb_array_elements(results) with ordinality e(item,ord)) then
   raise exception 'Submitted posting details have changed. Reopen this batch and submit it again.';
  end if;
  if op='batch_post' then
   if (select jsonb_agg(item-'number' order by ord) from jsonb_array_elements(results) with ordinality e(item,ord))
    is distinct from p->'preview' then raise exception 'Posting details changed. Preview again.'; end if;
   update school.batches set state='Posted',changed_at=now(),posted_by=actor,revision=revision+1,
     result=jsonb_build_object('items',results,'amount',gross) where company=c and id=bid returning * into b;
  elsif op='batch_submit' then
   update school.batches set state='Pending Approval',submitted_by=actor,approval_snapshot=results,revision=revision+1,changed_at=now()
     where company=c and id=bid returning * into b;
  else return jsonb_build_object('items',results,'amount',gross); end if;
 else raise exception 'Invalid worksheet action'; end if;
 insert into school.changes(company,actor,action,details) values(c,actor,op,jsonb_build_object('id',bid,'revision',b.revision));
 if op='batch_post' then return jsonb_build_object('items',results,'amount',gross); end if;
 return to_jsonb(b);
end $function$;
