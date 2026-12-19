-- Run as a single migration transaction. Fail promptly if finance is busy.
set local lock_timeout = '3s';
lock table school.companies, school.documents in share row exclusive mode;

-- The document and its immutable posting result must commit together.
-- Historical application balances cannot be reconstructed from today's open items.
create table school.posting_receipts (
 company uuid not null,
 document text not null,
 result jsonb,
 sealed_at timestamptz not null default clock_timestamp(),
 primary key (company,document),
 foreign key (company,document) references school.documents(company,number)
);
alter table school.posting_receipts enable row level security;
revoke all on school.posting_receipts from public,anon,authenticated;
insert into school.posting_receipts(company,document)
 select company,number from school.documents;
alter table school.documents add constraint posting_requires_receipt
 foreign key (company,number) references school.posting_receipts(company,document)
 deferrable initially deferred;

-- Existing UPDATE/DELETE guards on ledger rows do not prevent appending lines.
-- Require a visible header too, so a concurrent insert cannot wait on an
-- uncommitted header's FK and slip through after its receipt becomes visible.
create function school.guard_posting_line() returns trigger
language plpgsql set search_path='' as $$
begin
 if not exists(select from school.documents where company=new.company and number=new.document)
    or exists(select from school.posting_receipts where company=new.company and document=new.document)
 then raise exception 'Posting is not open for lines. Use a reversal.'; end if;
 return new;
end $$;
create trigger open_gl before insert on school.entries
 for each row execute function school.guard_posting_line();
create trigger open_bank before insert on school.bank_entries
 for each row execute function school.guard_posting_line();
create trigger open_party before insert on school.party_entries
 for each row execute function school.guard_posting_line();
create trigger open_registry before insert on school.entry_registry
 for each row execute function school.guard_posting_line();

-- Entry review metadata may still be updated without renumbering the ledger.
create trigger fixed_entry_number before update of company,document,line_no,entry_no or delete on school.entry_registry
 for each row execute function school.keep_posted();
create trigger fixed_posting_result before update or delete on school.posting_receipts
 for each row execute function school.keep_posted();
create trigger fixed_posted_batch before update or delete on school.batches
 for each row when (old.state='Posted') execute function school.keep_posted();
create trigger fixed_batch_link before update or delete on school.batch_documents
 for each row execute function school.keep_posted();

-- A worksheet is final only when its saved result lists exactly the linked
-- postings. Lock the batch when adding a link, including for internal writers.
create function school.guard_batch_link() returns trigger
language plpgsql set search_path='' as $$
begin
 perform 1 from school.batches where company=new.company and id=new.batch and state<>'Posted' for update;
 if not found then raise exception 'Cannot attach a document to a closed or missing batch'; end if;
 return new;
end $$;
create trigger open_batch_link before insert on school.batch_documents
 for each row execute function school.guard_batch_link();

create function school.verify_batch_result() returns trigger
language plpgsql set search_path='' as $$
declare total numeric; linked text[]; listed text[];
begin
 select sum(d.amount),array_agg(d.number order by d.number) into total,linked
 from school.batch_documents b join school.documents d on d.company=b.company and d.number=b.document
 where b.company=new.company and b.batch=new.id;
 select array_agg(item->>'number' order by item->>'number') into listed
 from jsonb_array_elements(new.result->'items') item;
 if linked is null or linked is distinct from listed or new.result->'amount' is distinct from to_jsonb(total)
    or exists(select from jsonb_array_elements(new.result->'items') item
              join school.posting_receipts r on r.company=new.company and r.document=item->>'number'
              where r.result is null or not item @> r.result)
 then raise exception 'Posted batch does not match its documents'; end if;
 return new;
end $$;
create trigger verify_posted_batch before insert or update of state on school.batches
 for each row when (new.state='Posted') execute function school.verify_batch_result();
revoke all on function school.guard_batch_link(),school.verify_batch_result() from public,anon,authenticated;

-- Compare signed amounts in paise, in posting order, including bank identities.
create function school.posted_lines(c uuid, doc text, direction integer) returns jsonb
language sql stable set search_path='' as $$
 select jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
   'account',e.account,'paise',direction*e.paise,'fee',e.fee,
   'bank_no',b.bank_no,'bank_group',b.posting_group)) order by e.line_no)
 from school.entries e left join school.bank_entries b using(company,document,line_no)
 where e.company=c and e.document=doc
$$;

create function school.check_posting_receipt() returns trigger
language plpgsql set search_path='' as $$
declare
 c uuid:=new.company; doc text:=new.document; d school.documents; src school.documents;
 p school.party_entries; original school.party_entries; lines jsonb;
begin
 select * into strict d from school.documents where company=c and number=doc;
 perform school.validate_posted(c,doc);
 lines:=school.posted_lines(c,doc,1);
 if new.result->>'number' is distinct from doc
    or new.result->'amount' is distinct from to_jsonb(d.amount)
    or jsonb_strip_nulls(new.result->'lines') is distinct from lines
    or jsonb_array_length(lines) not between 2 and 100
    or (select count(*) from school.entry_registry where company=c and document=doc)<>jsonb_array_length(lines)
    or exists(select from school.entries where company=c and document=doc
              and line_no not between 1 and jsonb_array_length(lines))
 then raise exception 'Posting result does not match the registered G/L lines'; end if;

 select * into p from school.party_entries where company=c and document=doc;
 if (d.kind in ('Receipt','Payment'))<>(d.applies_to is not null)
    or (d.kind in ('Invoice','Purchase','Payment','Receipt') and p.party is null)
    or (d.kind='Journal' and p.party is not null)
    or (d.kind in ('Invoice','Receipt') and p.party<>'Customer')
    or (d.kind in ('Purchase','Payment') and p.party<>'Vendor')
    or (d.kind in ('Invoice','Payment') and p.paise<>d.amount)
    or (d.kind in ('Purchase','Receipt') and p.paise<>-d.amount)
    or (d.customer_no,new.result->>'student',new.result->>'vendor',new.result->>'control',new.result->>'posting_group')
       is distinct from (p.customer_no,p.customer_no,p.vendor_no,p.account,p.posting_group)
    or (p.party is not null and 1<>(select count(*) from school.entries e
         join school.accounts a on a.company=e.company and a.code=e.account
         where e.company=c and e.document=doc and e.account=p.account and e.paise=p.paise
         and a.purpose=case p.party when 'Customer' then 'Receivable' else 'Payable' end))
 then raise exception 'Posting does not match its customer or vendor ledger'; end if;

 if d.applies_to is not null then
  select * into strict src from school.documents where company=c and number=d.applies_to;
  select * into strict original from school.party_entries where company=c and document=d.applies_to;
  -- The new application is already included in the dated capacity calculation.
  if src.kind<>(case when d.kind='Receipt' then 'Invoice' else 'Purchase' end)
     or src.posting_date>d.posting_date
     or exists(select from school.documents where company=c and reverses=d.applies_to)
     or (p.customer_no,p.vendor_no,p.account,p.posting_group) is distinct from
        (original.customer_no,original.vendor_no,original.account,original.posting_group)
     or new.result#>>'{application,number}' is distinct from d.applies_to
     or school.settlement_capacity(c,d.applies_to,d.posting_date,src.amount)<0
  then raise exception 'Invalid settlement or insufficient invoice balance'; end if;
 elsif d.kind='Reversal' then
  select * into strict src from school.documents where company=c and number=d.reverses;
  select * into original from school.party_entries where company=c and document=d.reverses;
  if src.kind='Reversal' or src.posting_date>d.posting_date or src.document_no<>d.document_no
     or lines is distinct from school.posted_lines(c,d.reverses,-1)
     or (p.party,p.customer_no,p.vendor_no,p.account,p.posting_group,p.paise) is distinct from
        (original.party,original.customer_no,original.vendor_no,original.account,original.posting_group,-original.paise)
     or exists(select from school.documents a where a.company=c and a.applies_to=d.reverses
               and not exists(select from school.documents r where r.company=c and r.reverses=a.number
                              and r.posting_date<=d.posting_date))
  then raise exception 'Reversal must offset the original document and all related ledgers'; end if;
 end if;
 return new;
end $$;
create trigger verify_posting after insert on school.posting_receipts
 for each row execute function school.check_posting_receipt();

-- Keep the existing calculation and validation code shared by previews, single
-- postings and worksheets. Only the dispatcher can authorize these operations.
alter function school.post(uuid,jsonb,boolean) rename to build_posting;
create function school.post(c uuid,body jsonb,preview boolean) returns jsonb
language plpgsql set search_path='' as $$
declare prior school.documents; response jsonb;
begin
 select * into prior from school.documents where company=c and request_id=(body->>'request')::uuid;
 if found then
  if prior.posted_by is distinct from auth.uid() or prior.request_body is distinct from body
  then raise exception 'Request already used for another document'; end if;
  select r.result into strict response from school.posting_receipts r where r.company=c and r.document=prior.number;
  return coalesce(response,jsonb_build_object('number',prior.number,'amount',prior.amount));
 end if;
 response:=school.build_posting(c,body,preview);
 if not preview then
  insert into school.posting_receipts(company,document,result) values(c,response->>'number',response);
 end if;
 return response;
end $$;
revoke all on function school.guard_posting_line(),school.check_posting_receipt(),
 school.posted_lines(uuid,text,integer),school.post(uuid,jsonb,boolean),
 school.build_posting(uuid,jsonb,boolean) from public,anon,authenticated;
