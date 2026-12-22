-- 020. Enforce maker / checker controls inside the company lock.
set local lock_timeout='3s';
alter table school.posting_rules add column independent_review boolean not null default false;

-- The old procedure remains internal. Enforce replay identity and review
-- segregation before any early return or allocation of document numbers.
alter function school.worksheet(text,uuid,jsonb,uuid,text) rename to process_worksheet;
revoke all on function school.process_worksheet(text,uuid,jsonb,uuid,text) from public,anon,authenticated;

create function school.worksheet(op text,c uuid,p jsonb,actor uuid,access_role text)
returns jsonb language plpgsql set search_path='' as $$
declare b school.batches; approved jsonb; reply jsonb; require_check boolean;
begin
 if actor is null or actor is distinct from auth.uid() or not exists(
    select from school.members where company=c and person=actor and role=access_role and role in ('Owner','Accountant'))
 then raise exception 'No posting access'; end if;
 select * into b from school.batches where company=c and id=(p->>'id')::uuid for update;
 if op='batch_post' and b.state='Posted' then
  select jsonb_agg(x-'number' order by ord) into approved from jsonb_array_elements(b.result->'items') with ordinality a(x,ord);
  if actor is distinct from b.posted_by or (p->>'revision')::int is distinct from b.revision-1
     or (p?'payload' and p->'payload' is distinct from b.payload)
     or (p?'preview' and p->'preview' is distinct from approved)
     or (exists(select from jsonb_array_elements(approved) x where x?'duplicate')
         and p->'confirm_duplicates' is distinct from 'true'::jsonb)
  then raise exception 'Posted batch does not match the original user, revision or posting details'; end if;
  return b.result;
 end if;
 if op='batch_submit' and b.id is not null and b.prepared_by<>actor
 then raise exception 'Only the preparer may submit this batch'; end if;
 if op='batch_post' and b.id is not null then
  select require_approval into strict require_check from school.posting_rules where company=c;
  if b.state='Pending Approval' and (b.submitted_by is distinct from b.prepared_by or b.prepared_by=actor
       or b.submitted_by=actor or access_role<>'Owner')
   then raise exception 'A different owner must approve and post this batch'; end if;
  if require_check and b.prepared_by<>actor and b.state<>'Pending Approval'
   then raise exception 'The preparer must submit the saved batch for approval first'; end if;
 end if;
 reply:=school.process_worksheet(op,c,p,actor,access_role);
 if op='batch_post' and b.state='Pending Approval' then
  insert into school.changes(company,actor,action,details) values(c,actor,'batch_approved',
   jsonb_build_object('id',b.id,'number',b.batch_no,'revision',b.revision,'prepared_by',b.prepared_by,
    'submitted_by',b.submitted_by,'approved_by',actor,'amount',reply->'amount',
    'documents',(select jsonb_agg(x->'number') from jsonb_array_elements(reply->'items') x)));
 end if;
 return reply;
end $$;
revoke all on function school.worksheet(text,uuid,jsonb,uuid,text) from public,anon,authenticated;

-- Checks also cover the preparer of an approved entry, even when someone
-- else ultimately posted it. Optional for companies with a single user.
create function school.guard_review() returns trigger language plpgsql set search_path='' as $$
begin
 if new.review_id is not null and new.review_id is distinct from old.review_id
    and exists(select from school.posting_rules where company=new.company and independent_review)
    and exists(
     select from school.documents d
     left join school.batch_documents link on link.company=d.company and link.document=d.number
     left join school.batches b on b.company=link.company and b.id=link.batch
     where d.company=new.company and d.number=new.document
      and (new.reviewer=d.posted_by or new.reviewer=b.prepared_by or new.reviewer=b.submitted_by)
    )
 then raise exception 'Independent review required. Choose a reviewer who did not prepare or post these entries.'; end if;
 return new;
end $$;
create trigger separate_reviewer before update of review_id on school.entry_registry
 for each row execute function school.guard_review();
revoke all on function school.guard_review() from public,anon,authenticated;

CREATE OR REPLACE FUNCTION school.dispatch_books(op text, c uuid, p jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
 who uuid:=auth.uid(); access_role text; member_id uuid;
 label text:=btrim(p->>'name'); code_in text:=upper(btrim(p->>'code'));
 rules school.posting_rules; duplicate_no text; review_key text;
 first_day date; last_day date; result jsonb:='{}'; party_no text;
begin
 if who is null or not exists(select from auth.users where id=who and not is_anonymous and email_confirmed_at is not null)
 then raise exception 'Sign in with a verified email'; end if;
 -- Discard obsolete fields from clients still open during rollout.
 p:=p-'branch';
 if jsonb_typeof(p->'payload')='object' then p:=jsonb_set(p,'{payload}',(p->'payload')-'branch'); end if;
 if op='companies' then
  return coalesce((select jsonb_agg(jsonb_build_object('id',x.id,'name',x.name) order by x.name)
   from school.companies x join school.members m on m.company=x.id where m.person=who),'[]');
 end if;
 if op='create' then
  perform pg_advisory_xact_lock(hashtextextended(who::text,0));
  if exists(select from school.members where person=who) then raise exception 'A workspace is already set up for your account'; end if;
  insert into school.companies(name) values(label) returning id into c;
  insert into school.members values(c,who,'Owner');
  first_day:=(p->>'starts')::date;
  insert into school.periods(company,starts,ends) values(c,first_day,(first_day+interval '1 year - 1 day')::date);
  insert into school.series(company,kind,prefix) values
   (c,'Invoice','INV'),(c,'Receipt','REC'),(c,'Journal','GJ'),(c,'Reversal','REV');
  insert into school.accounts values
   (c,'110100','Cash in hand','Asset','Cash'),(c,'110200','Bank account','Asset','Bank'),
   (c,'110300','Trade receivables','Asset','Receivable'),(c,'110400','Staff advances','Asset','General'),
   (c,'210100','Vendor payables','Liability','General'),(c,'210200','Customer advances','Liability','General'),
   (c,'210300','Refundable deposits','Liability','General'),(c,'310100','Capital','Fund','General'),
   (c,'410100','Sales revenue','Income','General'),(c,'410200','Service revenue','Income','General'),
   (c,'410300','Other operating income','Income','General'),(c,'410400','Other income','Income','General'),
   (c,'510100','Salaries and wages','Expense','General'),(c,'510200','Administration','Expense','General'),
   (c,'510300','Electricity','Expense','General');
  perform school.seed_trade(c);
  result:=jsonb_build_object('id',c);
 else
  select role into access_role from school.members where company=c and person=who;
  if not found then raise exception 'No company access'; end if;
  if op='book_review' then
   if (p->>'through')::date is null then raise exception 'A review date is required'; end if;
   return school.book_review(c,(p->>'through')::date);
  end if;
  if op='workspace' then
   return school.workspace(c,access_role)||jsonb_build_object(
    'finance',(select config||jsonb_build_object('revision',revision) from school.finance_settings where company=c and scope='company'),
    'personal',(select config||jsonb_build_object('revision',revision) from school.finance_settings where company=c and scope=who::text),
    'statements',
    coalesce((select jsonb_agg((to_jsonb(s)-'company')||jsonb_build_object('account',s.bank_no,'control',s.account) order by s.through_date desc,s.finished_at desc)
     from school.bank_statements s where s.company=c),'[]'::jsonb));
  end if;
  perform 1 from school.companies where id=c for update;
  select role into access_role from school.members where company=c and person=who;
  if access_role is null then raise exception 'No company access'; end if;
  if op in ('school_read','school_student','school_head','school_charge','school_void') then
   return campus.operate(op,c,p,who,access_role);
  end if;
  select * into strict rules from school.posting_rules where company=c;
  if op in ('packages','package_read','package_save','package_validate','package_apply') then
   if access_role<>'Owner' then raise exception 'Only the owner can access configuration packages'; end if;
   return school.config_action(op,c,p,who);
  end if;
  if op in ('posting_rules','save_bank') then
   if access_role<>'Owner' then raise exception 'Only the owner can change accounting setup'; end if;
   if op='posting_rules' then
    if p?'independent_review' and jsonb_typeof(p->'independent_review')<>'boolean' then
     raise exception 'Choose whether an independent reviewer is required'; end if;
    update school.posting_rules set revision=revision+1,
     independent_review=coalesce((p->>'independent_review')::boolean,independent_review),
     allow_from=nullif(p->>'allow_from','')::date,allow_to=nullif(p->>'allow_to','')::date,
     allow_future=(p->>'allow_future')::boolean,require_approval=(p->>'require_approval')::boolean,
     owner_reverse=(p->>'owner_reverse')::boolean,owner_reconcile=(p->>'owner_reconcile')::boolean,
     customer_terms=(p->>'customer_terms')::int,vendor_terms=(p->>'vendor_terms')::int
     where company=c and revision=(p->>'revision')::int returning to_jsonb(posting_rules) into result;
    if not found then raise exception 'Posting rules changed. Refresh before saving.'; end if;
   else result:=school.save_bank(c,p);
   end if;
   insert into school.changes(company,actor,action,details) values(c,who,op,p||result);return result;
  end if;
  if op in ('finance_setup','personalize') then
   if op='finance_setup' and access_role<>'Owner' then raise exception 'Only the owner can change shared finance settings'; end if;
   result:=school.configure_finance(c,who,p,op='finance_setup');
   insert into school.changes(company,actor,action,details) values(c,who,op,p||result);
   return result;
  end if;
  if access_role='Viewer' then raise exception 'Read-only access'; end if;
  if access_role='Accountant' then
   if op in ('post','batch_post') and rules.require_approval then raise exception 'Send the journal batch for owner approval'; end if;
   if op='post' and p->>'kind'='Reversal' and rules.owner_reverse then raise exception 'Only the owner can reverse entries'; end if;
   if op='bank_finish' and rules.owner_reconcile then raise exception 'Only the owner can finish reconciliation'; end if;
  end if;
  if op in ('bank_finish','bank_reopen') then
   result:=school.bank_action(c,p,who,access_role='Owner',op='bank_reopen');
   insert into school.changes(company,actor,action,details) values(c,who,op,result);
   return result;
  end if;
  if op in ('review','unreview') then
   result:=school.review_lines(c,who,p,op='unreview');
   insert into school.changes(company,actor,action,details) values(c,who,op,p||result);
   return result;
  end if;
  if op like 'batch_%' then return school.worksheet(op,c,p,who,access_role); end if;
  if op in ('preview','post') then
   -- Return an earlier successful request unchanged, even when it settled
   -- the invoice or closed the last balance.
   if exists(select from school.documents where company=c and request_id=(p->>'request')::uuid)
    then return school.post(c,p,op='preview'); end if;
   result:=school.post(c,p,true);
   duplicate_no:=school.similar_document(c,p,result);
   -- A comparison token, not an authorisation credential. The posting rules
   -- and all line validations are independently re-run under the company lock.
   review_key:=md5(jsonb_build_array(c,p-array['expectedControl','expectedImpact','review_key','confirm_duplicate'],result,duplicate_no)::text);
   if op='preview' then
    return result||jsonb_build_object('review_key',review_key,'duplicate',duplicate_no);
   end if;
   if p?'review_key' and (p->>'review_key') is distinct from review_key then
     raise exception 'Posting details changed after preview. Edit and preview this document again.';
   end if;
   if duplicate_no is not null and (p->>'confirm_duplicate') is distinct from duplicate_no then
     raise exception 'This looks like %. Preview and confirm the duplicate before posting.',duplicate_no;
   end if;
   return school.post(c,p,false);
  elsif op='customer' then
   party_no:=school.allocate(c,'Customer');
   if not exists(select from school.posting_groups where company=c and party='Customer' and code=coalesce(p->>'group','TRADE-AR'))
    then raise exception 'Choose a customer posting group'; end if;
   insert into school.customers(company,number,name,posting_group,terms)
    values(c,party_no,label,coalesce(p->>'group','TRADE-AR'),coalesce((p->>'terms')::int,rules.customer_terms));
   result:=jsonb_build_object('number',party_no);
  elsif op='vendor' then
   if not exists(select from school.posting_groups where company=c and party='Vendor' and code=coalesce(p->>'group','TRADE-AP'))
    then raise exception 'Choose a vendor posting group'; end if;
   party_no:=school.allocate(c,'Vendor');
   insert into school.vendors values(c,party_no,label,coalesce(p->>'group','TRADE-AP'),coalesce((p->>'terms')::integer,rules.vendor_terms));
   result:=jsonb_build_object('number',party_no);
  elsif access_role<>'Owner' then raise exception 'Only the owner can change setup';
  elsif op='account_settings' then
   update school.accounts set name=label,subgroup=btrim(coalesce(p->>'subgroup','')),
    blocked=(p->>'blocked')::boolean,direct=(p->>'direct')::boolean,
    direct_side=coalesce(p->>'direct_side',direct_side),
    direct_owner=coalesce((p->>'direct_owner')::boolean,direct_owner),
    review_mode=p->>'review_mode',revision=revision+1
   where company=c and code=code_in and revision=(p->>'revision')::int;
   if not found then raise exception 'Account changed. Refresh and try again.'; end if;
  elsif op='group' then
   if p->>'party' not in ('Customer','Vendor') or p->>'party' is null then raise exception 'Choose a party type'; end if;
   update school.accounts a set revision=revision+1,purpose=case when p->>'party'='Customer' then 'Receivable' else 'Payable' end
    where a.company=c and not a.blocked and a.code=p->>'account'
    and a.category=case when p->>'party'='Customer' then 'Asset' else 'Liability' end
    and (a.purpose in ('Receivable','Payable') or (a.purpose='General' and not exists
      (select from school.entries e where e.company=c and e.account=a.code)));
   if not found then raise exception 'Use a matching control account or an unused general account'; end if;
   insert into school.posting_groups values(c,code_in,p->>'party',p->>'account',label);
  elsif op='assign' then
   if not exists(select from school.posting_groups where company=c and party=p->>'party' and code=p->>'group')
   then raise exception 'Invalid posting group'; end if;
   if p->>'party'='Vendor' then update school.vendors set posting_group=p->>'group' where company=c and number=p->>'number';
   else update school.customers set posting_group=p->>'group' where company=c and number=p->>'number'; end if;
   if not found then raise exception 'Unknown account'; end if;
  elsif op='account' then
   if p->>'purpose' in ('Receivable','Payable','Bank') then raise exception 'Use posting groups to designate a control account'; end if;
   insert into school.accounts values(c,code_in,label,p->>'category',p->>'purpose');
  elsif op='series' then
   update school.series set prefix=code_in where company=c and kind=p->>'kind' and kind<>'Student' and next_no=1;
   if not found then raise exception 'Only unused number series can be changed'; end if;
  elsif op='period' then
   first_day:=(p->>'starts')::date; last_day:=(p->>'ends')::date;
   if exists(select from school.periods where company=c and closed and ends>=first_day)
    then raise exception 'Reopen later closed periods before adding an earlier period'; end if;
   if exists(select from school.periods where company=c and starts<=last_day and ends>=first_day)
   then raise exception 'Accounting periods cannot overlap'; end if;
   insert into school.periods(company,starts,ends) values(c,first_day,last_day);
  elsif op='lock' then
   select ends into last_day from school.periods where company=c and starts=(p->>'starts')::date;
   if not found then raise exception 'Unknown accounting period'; end if;
   if coalesce(jsonb_typeof(p->'closed'),'')<>'boolean' then raise exception 'Choose close or reopen'; end if;
   if exists(select from school.periods where company=c and ends=last_day and closed=(p->>'closed')::boolean)
    then raise exception 'Period status changed. Refresh Accounting Periods.'; end if;
   if (p->>'closed')::boolean then
    if exists(select from school.periods where company=c and not closed and ends<last_day)
     then raise exception 'Close earlier periods first to protect the opening balances'; end if;
    result:=school.book_review(c,last_day);
    if p?'review' and p->'review' is distinct from result then
     raise exception 'Entries changed since the last review. Refresh and check the totals before closing.';
    end if;
    if not (result->>'can_close')::boolean then
     raise exception 'Accounting Review found unresolved ledger differences through %. Resolve them before closing.',last_day;
    end if;
    result:=jsonb_build_object('documents',result->'documents','debits',result->'debits','credits',result->'credits');
   elsif exists(select from school.periods where company=c and closed and ends>last_day) then
    raise exception 'Reopen the most recent closed period first';
   end if;
   update school.periods set closed=(p->>'closed')::boolean where company=c and starts=(p->>'starts')::date;
   if not found then raise exception 'Unknown accounting period'; end if;
  elsif op='member' then
   select id into member_id from auth.users where lower(email)=lower(btrim(p->>'email')) and email_confirmed_at is not null;
   if member_id is null or member_id=who then raise exception 'Choose another registered, verified user'; end if;
   if p->>'role'='Remove' then
    delete from school.members where company=c and person=member_id;
   elsif p->>'role' in ('Accountant','Viewer') then
    insert into school.members values(c,member_id,p->>'role')
     on conflict(company,person) do update set role=excluded.role;
   else raise exception 'Invalid role'; end if;
  else raise exception 'Unknown operation'; end if;
 end if;
 insert into school.changes(company,actor,action,details) values(c,who,op,
  case when op='lock' then (p-'review')||result else p||result end);
 return result;
end $function$
;

revoke all on function school.dispatch_books(text,uuid,jsonb) from public,anon,authenticated;
