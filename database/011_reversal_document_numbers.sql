-- The immutable posting ID (number) is referenced by every ledger, application
-- and audit record. The business document number belongs to the original and
-- its opposite posting. Generate it for existing and future rows alike.
alter table school.documents
 add constraint valid_reversal_reference check (
   (kind='Reversal') = (reverses is not null) and reverses is distinct from number
 ),
 add column document_no text generated always as (coalesce(reverses,number)) stored not null;

create index documents_by_business_number on school.documents(company,document_no);

-- The join to the opposite posting supplies status for both sides without
-- updating posted records. The original posting IDs remain available for navigation.
create or replace function school.workspace(c uuid, access_role text) returns jsonb
language sql stable set search_path='' as $$
 select jsonb_build_object(
 'role',access_role,
 'batches',coalesce((select jsonb_agg(to_jsonb(b)-'result' order by b.changed_at desc) from school.batches b where company=c),'[]'),
 'groups',coalesce((select jsonb_agg(x order by party,code) from school.posting_groups x where company=c),'[]'),
 'vendors',coalesce((select jsonb_agg(x order by number) from school.vendors x where company=c),'[]'),
 'periods',coalesce((select jsonb_agg(x order by starts desc) from school.periods x where company=c),'[]'),
 'series',coalesce((select jsonb_agg(x order by kind) from school.series x where company=c),'[]'),
 'accounts',coalesce((select jsonb_agg(x order by code) from school.accounts x where company=c),'[]'),
 'fees',coalesce((select jsonb_agg(x order by code) from school.fees x where company=c),'[]'),
 'customers',coalesce((select jsonb_agg(x order by number) from school.customers x where company=c),'[]'),
 'students',coalesce((select jsonb_agg(to_jsonb(x)||jsonb_build_object('grade',p.grade,'session',p.session) order by x.number)
   from school.student_profiles p join school.customers x on x.company=p.company and x.number=p.customer_no where p.company=c),'[]'),
 'banks',coalesce((select jsonb_agg(to_jsonb(b)||jsonb_build_object('account',g.account) order by number) from school.bank_accounts b
   join school.bank_posting_groups g on b.company=g.company and b.posting_group=g.code where b.company=c),'[]'),
 'rules',(select to_jsonb(r)-'company' from school.posting_rules r where r.company=c),
 'events',case when access_role='Owner' then coalesce((select jsonb_agg(z order by changed_at desc) from
   (select changed_at,action,actor,coalesce(details->>'number',details->>'code',details->>'id',details->>'starts') reference
    from school.changes where company=c order by changed_at desc limit 150) z),'[]') else '[]'::jsonb end,
 'documents',coalesce((select jsonb_agg((to_jsonb(x)-'request_body'-'request_id')||
   jsonb_build_object('student',x.customer_no,'batch',(select batch from school.batch_documents bd where bd.company=c and bd.document=x.number),'vendor',pe.vendor_no,'control',pe.account,'movement',pe.paise,'posting_group',pe.posting_group,
    'external_no',pe.external_no,'due_date',pe.due_date,'remaining',i.remaining,'reversed_by',u.number,
       'reversed',(x.reverses is not null or u.number is not null),'lines',
    (select jsonb_agg(jsonb_build_object('account',e.account,'paise',e.paise,'fee',e.fee,
      'bank_no',be.bank_no,'bank_group',be.posting_group,'bank_amount',be.paise,'entry',r.entry_no,'review',r.review_id,'reviewer',r.reviewer,'reviewed_at',r.reviewed_at) order by e.line_no)
      from school.entries e join school.entry_registry r using(company,document,line_no) left join school.bank_entries be using(company,document,line_no) where e.company=c and e.document=x.number)) order by x.posted_at desc)
   from school.documents x left join school.party_entries pe on pe.company=c and pe.document=x.number
   left join school.open_invoices i on i.company=c and i.number=x.number
   left join school.documents u on u.company=c and u.reverses=x.number where x.company=c),'[]'),
 'members',case when access_role='Owner' then (select jsonb_agg(jsonb_build_object('email',u.email,'role',m.role) order by u.email)
  from school.members m join auth.users u on m.person=u.id where m.company=c) else '[]'::jsonb end)
$$;
revoke all on function school.workspace(uuid,text) from public,anon,authenticated;

-- Keep the RPC's existing unique return key. A validated reversal's reference
-- is the original document. Dispatch exactly once, including on request retries.
create or replace function public.school_erp(op text,c uuid default null,p jsonb default '{}')
returns jsonb language sql security invoker set search_path='' as $$
 with reply as materialized (select school.dispatch(op,c,p) as result)
 select case
   when op in ('preview','post') and p->>'kind'='Reversal'
    then result||jsonb_build_object('document_no',p->>'reference','reversed',true)
   when op='post' then result||jsonb_build_object('document_no',result->>'number')
   else result
 end from reply
$$;
revoke execute on function public.school_erp(text,uuid,jsonb) from public,anon;
grant execute on function public.school_erp(text,uuid,jsonb) to authenticated;
notify pgrst,'reload schema';
