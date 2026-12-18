-- The database invokes this event trigger internally on DDL.
-- Leave the trigger enabled. Neither web role needs to call it as an RPC.
do $permissions$
begin
 if exists (
   select from pg_proc p join pg_event_trigger t on t.evtfoid=p.oid
   where p.oid=to_regprocedure('public.rls_auto_enable()')
    and p.prorettype='event_trigger'::regtype and pg_get_userbyid(p.proowner)=current_user
    and not exists(select from pg_depend d where d.classid='pg_proc'::regclass and d.objid=p.oid and d.deptype='e')
 ) then
  revoke execute on function public.rls_auto_enable() from public,anon,authenticated;
 end if;
end $permissions$;
notify pgrst,'reload schema';
