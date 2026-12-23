-- People modules: custody, on/offboarding, expense claims, reviews, penalties, documents, recruitment.
do $$ declare c text; begin
  select conname into c from pg_constraint where conrelid = 'public.records'::regclass and contype = 'c' and pg_get_constraintdef(oid) like '%employees%';
  if c is not null then execute format('alter table public.records drop constraint %I', c); end if;
end $$;
alter table public.records add constraint records_collection_check check (collection in
  ('employees','renewals','visas','contracts','leaves','loans','payruns','config','shifts',
   'custody','journeys','claims','reviews','penalties','documents','candidates'));

-- Restrictive rules narrow the existing role rules: personal files are for admin and HR only.
create policy records_private_read on public.records as restrictive for select to authenticated
  using (collection not in ('reviews','documents','candidates','journeys') or public.app_role() in ('admin','hr'));
create policy records_hr_insert on public.records as restrictive for insert to authenticated
  with check (collection not in ('custody','journeys','reviews','penalties','documents','candidates') or public.app_role() in ('admin','hr'));
create policy records_hr_update on public.records as restrictive for update to authenticated
  using (collection not in ('custody','journeys','reviews','penalties','documents','candidates') or public.app_role() in ('admin','hr'));
create policy records_hr_delete on public.records as restrictive for delete to authenticated
  using (collection not in ('custody','journeys','reviews','penalties','documents','candidates') or public.app_role() in ('admin','hr'));
create policy audit_private_read on public.audit_log as restrictive for select to authenticated
  using (collection not in ('reviews','documents','candidates','journeys') or public.app_role() in ('admin','hr'));

-- The order of steps is enforced here too, not only on the screen.
create or replace function public.people_rules() returns trigger
language plpgsql security definer set search_path = public as $$
declare d jsonb := new.data;
begin
  if new.collection = 'claims' then
    if coalesce(d->>'status','') not in ('Submitted','Approved','Paid','Rejected') then raise exception 'Unknown claim status'; end if;
    if coalesce((d->>'amount')::numeric,0) <= 0 then raise exception 'A claim needs an amount'; end if;
    if d->>'status' in ('Approved','Paid') and coalesce(d->'receipt'->>'path','') = '' then raise exception 'Attach the receipt before approval'; end if;
    if d->>'status' = 'Paid' and (coalesce(d->>'approvedDate','') = '' or coalesce(d->>'paidDate','') = '') then raise exception 'Approve the claim before payment'; end if;
  elsif new.collection = 'penalties' and d->>'status' = 'Approved' then
    if coalesce(d->>'notifiedDate','') = '' or coalesce(d->>'statement','') = '' then raise exception 'Record the notice and the employee''s statement before approval'; end if;
  end if;
  return new;
end $$;
revoke all on function public.people_rules() from public, anon, authenticated;
drop trigger if exists records_people_rules on public.records;
create trigger records_people_rules before insert or update on public.records for each row execute function public.people_rules();

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('hr-files','hr-files',false,10485760,array['application/pdf','image/jpeg','image/png','image/webp']) on conflict (id) do nothing;
create policy hr_files_insert on storage.objects for insert to authenticated with check (bucket_id = 'hr-files' and (
  (public.app_role() in ('admin','hr') and (storage.foldername(name))[1] in ('custody','claims','reviews','penalties','documents','candidates'))
  or (public.app_role() = 'finance' and (storage.foldername(name))[1] = 'claims')));
create policy hr_files_read on storage.objects for select to authenticated using (bucket_id = 'hr-files' and (
  public.app_role() in ('admin','hr') or (public.app_role() in ('finance','viewer') and (storage.foldername(name))[1] = 'claims')));
