-- Iqama renewals: invoice (with mandatory attachment) -> payment -> renewed, enforced on the server.
-- Each renewal has two government payments: wp (levy + work permit) and iqama.

------------------------------------------------------------------ private invoice storage
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('gov-invoices', 'gov-invoices', false, 10485760, array['application/pdf','image/jpeg','image/png','image/webp'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

-- No update or delete policy on purpose: invoices are accounting evidence. A correction uploads a new file.
create policy gov_invoices_insert on storage.objects for insert to authenticated with check (
  bucket_id = 'gov-invoices' and public.app_role() in ('admin','hr','finance') and (storage.foldername(name))[1] like 'REN-%');
create policy gov_invoices_read on storage.objects for select to authenticated using (
  bucket_id = 'gov-invoices' and public.app_role() in ('admin','hr','finance','viewer'));

------------------------------------------------------------------ the cycle
create or replace function public.renewal_cycle_guard() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  k text; np jsonb; op jsonb; o jsonb := '{}'::jsonb; n jsonb := new.data; lbl text; f text;
begin
  if new.collection <> 'renewals' then return new; end if;
  if tg_op = 'UPDATE' then o := old.data; end if;

  if coalesce(n->>'financeDate','') <> '' and coalesce(o->>'financeDate','') = '' and coalesce(n->>'hrDate','') = '' then
    raise exception 'HR approval comes before finance approval.';
  end if;
  if coalesce(o->>'completedDate','') <> '' and (n->'payments') is distinct from (o->'payments') then
    raise exception 'This renewal is completed, so its payments cannot change.';
  end if;

  foreach k in array array['wp','iqama'] loop
    np := coalesce(n->'payments'->k, '{}'::jsonb); op := coalesce(o->'payments'->k, '{}'::jsonb);
    if np = op then continue; end if;
    lbl := case k when 'wp' then 'Levy + work permit' else 'Iqama fee' end;
    if coalesce(np->>'sadadNo','') = '' and coalesce(np->>'paymentDate','') = '' and coalesce(np->>'invoicePath','') = '' then continue; end if;
    if coalesce(n->>'financeDate','') = '' then raise exception '%: finance approval comes before the invoice.', lbl; end if;
    if coalesce(np->>'sadadNo','') = '' or coalesce(np->>'sadadDate','') = '' then
      raise exception '%: record the invoice number and date first.', lbl; end if;
    if coalesce(np->>'invoicePath','') = '' then
      raise exception '%: attach the invoice first. Refresh the page if you do not see the attachment field.', lbl; end if;
    foreach f in array array['invoicePath','receiptPath'] loop
      if coalesce(np->>f,'') <> '' and (np->>f not like new.id || '/%' or not exists (
           select 1 from storage.objects s where s.bucket_id = 'gov-invoices' and s.name = np->>f)) then
        raise exception '%: the attached file was not found. Upload it again.', lbl; end if;
    end loop;
    if coalesce(np->>'paymentDate','') <> '' and np->>'paymentDate' < np->>'sadadDate' then
      raise exception '%: the payment date is before the invoice date.', lbl; end if;
  end loop;

  if coalesce(n->>'paymentDate','') <> '' and coalesce(o->>'paymentDate','') is distinct from n->>'paymentDate' then
    foreach k in array array['wp','iqama'] loop
      if coalesce(n->'payments'->k->>'paymentDate','') = '' and coalesce(n->'payments'->k->>'none','') <> 'true' then
        raise exception 'Both payments must be recorded, each with its invoice attached. Refresh the page and try again.'; end if;
    end loop;
  end if;
  if coalesce(n->>'completedDate','') <> '' and coalesce(o->>'completedDate','') = '' and coalesce(n->>'paymentDate','') = '' then
    raise exception 'Record both payments before marking the renewal complete.'; end if;
  return new;
end $$;
revoke all on function public.renewal_cycle_guard() from public, anon, authenticated;

drop trigger if exists records_renewal_cycle on public.records;
create trigger records_renewal_cycle before insert or update on public.records
  for each row execute function public.renewal_cycle_guard();
