-- Staff phone app: one-time codes instead of email, and an employee's own records only.

-- People who left lose access by themselves: they are no longer linked to an employee.
create or replace function public.app_emp_no() returns text
language sql stable security definer set search_path = public as $$
  select u.emp_no from public.app_users u where u.email = lower(coalesce(auth.jwt()->>'email',''))
   and not exists (select 1 from public.records r where r.collection='employees' and r.id = u.emp_no and r.data->>'status' in ('Final Exit','Transferred','Huroob'));
$$;

------------------------------------------------------------------ one-time codes (only a fingerprint of the code is kept)
create table if not exists public.staff_codes (
  code_hash text primary key, emp_no text not null, kind text not null check (kind in ('hr','self')),
  created_by text not null, created_at timestamptz not null default now(), expires_at timestamptz not null, used_at timestamptz
);
create index if not exists staff_codes_emp on public.staff_codes(emp_no);
alter table public.staff_codes enable row level security;
revoke all on public.staff_codes from anon, authenticated;

create or replace function public.staff_new_code(p_emp text, p_kind text, p_ttl interval) returns text
language plpgsql security definer set search_path = public, extensions as $$
declare a constant text := 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; c text := ''; b bytea := gen_random_bytes(40); i int := 0;
begin
  while length(c) < 10 loop if get_byte(b, i) < 248 then c := c || substr(a, 1 + get_byte(b, i) % 31, 1); end if; i := i + 1; end loop;
  delete from public.staff_codes where emp_no = p_emp and kind = p_kind and used_at is null;
  insert into public.staff_codes(code_hash, emp_no, kind, created_by, expires_at)
  values (encode(digest(c, 'sha256'), 'hex'), p_emp, p_kind, lower(coalesce(auth.jwt()->>'email','')), now() + p_ttl);
  return c;
end $$;

create or replace function public.staff_invite(p_emps text[]) returns table(emp_no text, code text, expires_at timestamptz)
language plpgsql security definer set search_path = public as $$
declare e text;
begin
  if coalesce(public.app_role(),'') not in ('admin','hr') then raise exception 'Only HR can create staff codes.'; end if;
  if coalesce(array_length(p_emps,1),0) not between 1 and 300 then raise exception 'Choose between 1 and 300 employees.'; end if;
  foreach e in array p_emps loop
    if not exists (select 1 from public.records r where r.collection='employees' and r.id = e and coalesce(r.data->>'status','') not in ('Final Exit','Transferred','Huroob')) then continue; end if;
    emp_no := e; code := public.staff_new_code(e, 'hr', interval '7 days'); expires_at := now() + interval '7 days'; return next;
  end loop;
end $$;

create or replace function public.my_device_code() returns text
language plpgsql security definer set search_path = public as $$
declare e text := public.app_emp_no();
begin
  if public.app_role() is distinct from 'employee' or e is null then raise exception 'Staff sign-in required.'; end if;
  return public.staff_new_code(e, 'self', interval '10 minutes');
end $$;

create or replace function public.staff_access() returns table(emp_no text, active boolean, last_seen timestamptz, code_expires timestamptz)
language plpgsql stable security definer set search_path = public as $$
begin
  if coalesce(public.app_role(),'') not in ('admin','hr') then raise exception 'Only HR can see this.'; end if;
  return query
  select x.e, bool_or(x.act), max(x.seen), max(x.exp) from (
    select u.emp_no e, true act, greatest(au.last_sign_in_at, (select max(coalesce(s.refreshed_at at time zone 'utc', s.created_at)) from auth.sessions s where s.user_id = au.id)) seen, null::timestamptz exp
      from public.app_users u left join auth.users au on lower(au.email) = u.email where u.role = 'employee' and u.emp_no is not null
    union all select c.emp_no, false, null, c.expires_at from public.staff_codes c where c.kind='hr' and c.used_at is null and c.expires_at > now()
  ) x group by x.e;
end $$;

create or replace function public.staff_revoke(p_emp text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if coalesce(public.app_role(),'') not in ('admin','hr') then raise exception 'Only HR can remove staff access.'; end if;
  delete from auth.sessions s using auth.users au, public.app_users u where s.user_id = au.id and lower(au.email) = u.email and u.role = 'employee' and u.emp_no = p_emp;
  delete from public.app_users u where u.role = 'employee' and u.emp_no = p_emp;
  delete from public.staff_codes c where c.emp_no = p_emp;
end $$;

-- Used only by the staff-join function (service role).
create or replace function public.staff_code_claim(p_hash text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare c public.staff_codes;
begin
  update public.staff_codes set used_at = now() where code_hash = p_hash and used_at is null and expires_at > now() returning * into c;
  if not found then return null; end if;
  if not exists (select 1 from public.records r where r.collection='employees' and r.id = c.emp_no and coalesce(r.data->>'status','') not in ('Final Exit','Transferred','Huroob')) then return null; end if;
  return jsonb_build_object('empNo', c.emp_no, 'kind', c.kind, 'email', (select u.email from public.app_users u where u.emp_no = c.emp_no and u.role = 'employee' and u.email like '%@staff.muqeemdesk.invalid' limit 1));
end $$;
create or replace function public.staff_code_release(p_hash text) returns void
language sql security definer set search_path = public as $$ update public.staff_codes set used_at = null where code_hash = p_hash $$;
create or replace function public.staff_link(p_emp text, p_email text, p_fresh boolean) returns void
language plpgsql security definer set search_path = public as $$
begin
  if p_email !~ '@staff\.muqeemdesk\.invalid$' then raise exception 'Not a staff login'; end if;
  insert into public.app_users(email, role, emp_no) values (p_email, 'employee', p_emp) on conflict (email) do nothing;
  if p_fresh then delete from auth.sessions s using auth.users au where s.user_id = au.id and lower(au.email) = p_email; end if;
end $$;

------------------------------------------------------------------ the employee's own file
create or replace function public.my_home() returns jsonb
language sql stable security definer set search_path = public as $$
  with me as (select public.app_emp_no() no),
  mine as (select r.collection c, r.id, r.data d from public.records r, me where r.collection in ('renewals','leaves','loans','custody','claims','documents','penalties') and r.data->>'empNo' = me.no)
  select jsonb_build_object(
    'company', (select data->>'company' from public.records where collection='config' and id='settings'),
    'leaveRules', (select data->'hr'->'leave' from public.records where collection='config' and id='settings'),
    'emp', jsonb_build_object('empNo', e.id, 'hrNo', e.data->'hrNo', 'nameEn', e.data->'nameEn', 'nameAr', e.data->'nameAr', 'saudi', e.data->'saudi', 'status', e.data->'status',
      'jobTitle', e.data->'jobTitle', 'department', e.data->'department', 'costCentre', coalesce(e.data->>'costCentre', e.data->>'branch'), 'phone', e.data->'phone',
      'idEnd', right(coalesce(nullif(e.data->>'iqamaNo',''), e.data->>'nationalId'), 4), 'ibanEnd', right(e.data->'hr'->>'iban', 4),
      'iqamaExpiry', e.data->'iqamaExpiry', 'passportExpiry', e.data->'passportExpiry', 'insuranceExpiry', e.data->'insuranceExpiry',
      'hr', jsonb_build_object('hireDate', e.data->'hr'->'hireDate', 'annualLeaveOpening', e.data->'hr'->'annualLeaveOpening', 'openingAsOf', e.data->'hr'->'openingAsOf', 'contractEnd', e.data->'hr'->'contractEnd', 'probationEnd', e.data->'hr'->'probationEnd')),
    'renewals', (select coalesce(jsonb_agg(jsonb_build_object('empNo', e.id, 'oldExpiry', d->'oldExpiry', 'months', d->'months', 'completedDate', d->'completedDate')), '[]') from mine where c='renewals' and coalesce(d->>'completedDate','') <> ''),
    'leaves', (select coalesce(jsonb_agg(jsonb_build_object('id', id, 'empNo', e.id, 'type', d->'type', 'from', d->'from', 'to', d->'to', 'days', d->'days', 'status', d->'status', 'requestedAt', d->'requestedAt')), '[]') from mine where c='leaves'),
    'loans', (select coalesce(jsonb_agg(jsonb_build_object('id', id, 'amount', d->'amount', 'monthly', d->'monthly', 'startPeriod', d->'startPeriod', 'status', d->'status', 'repayments', d->'repayments')), '[]') from mine where c='loans'),
    'custody', (select coalesce(jsonb_agg(jsonb_build_object('id', id, 'kind', d->'kind', 'item', d->'item', 'serial', d->'serial', 'qty', d->'qty', 'handedDate', d->'handedDate', 'returnDue', d->'returnDue', 'ackDate', d->'ackDate')), '[]') from mine where c='custody' and coalesce(d->>'returnedDate','') = '' and coalesce(d->>'lost','') = ''),
    'claims', (select coalesce(jsonb_agg(jsonb_build_object('id', id, 'category', d->'category', 'date', d->'date', 'amount', d->'amount', 'status', d->'status', 'paidDate', d->'paidDate', 'withdrawn', d->'withdrawn', 'source', d->'source') order by d->>'date' desc), '[]') from mine where c='claims'),
    'documents', (select coalesce(jsonb_agg(jsonb_build_object('type', d->'type', 'expiry', d->'expiry')), '[]') from mine where c='documents'),
    'notices', (select coalesce(jsonb_agg(jsonb_build_object('id', id, 'violation', d->'violation', 'discoveredDate', d->'discoveredDate', 'notifiedDate', d->'notifiedDate', 'statement', d->'statement', 'status', d->'status', 'type', case when d->>'status'='Approved' then d->'type' end, 'days', case when d->>'status'='Approved' then d->'days' end)), '[]') from mine where c='penalties' and coalesce(d->>'notifiedDate','') <> '' and coalesce(d->>'status','') <> 'Cancelled'),
    'payslips', (select coalesce(jsonb_agg(p.x order by p.m desc), '[]') from (
        select r.id m, (l - 'iban' - 'idNo' - 'note' - 'gosiEr') || jsonb_build_object('month', r.id) x
        from public.records r cross join lateral jsonb_array_elements(case when jsonb_typeof(r.data->'run'->'lines')='array' then r.data->'run'->'lines' else '[]' end) l
        where r.collection='payruns' and r.data->>'status'='LOCKED' and l->>'empNo' = e.id order by r.id desc limit 12) p)
  ) from public.records e, me where e.collection='employees' and e.id = me.no;
$$;

create or replace function public.my_guard() returns text
language plpgsql stable security definer set search_path = public as $$
declare e text := public.app_emp_no();
begin
  if e is null then raise exception 'This sign-in is not linked to an employee. Ask HR.'; end if;
  return e;
end $$;
create or replace function public.my_next_id(p_col text, p_prefix text) returns text
language plpgsql security definer set search_path = public as $$
declare n int;
begin
  perform pg_advisory_xact_lock(hashtext('my_next_id:' || p_prefix));
  select coalesce(max(substr(id, length(p_prefix)+1)::int), 0) + 1 into n from public.records where collection = p_col and id ~ ('^' || p_prefix || '\d{1,8}$');
  return p_prefix || lpad(n::text, greatest(4, length(n::text)), '0');
end $$;

create or replace function public.my_claim(p_category text, p_date date, p_amount numeric, p_vat numeric, p_note text, p_path text) returns text
language plpgsql security definer set search_path = public as $$
declare e text := public.my_guard(); v_id text; cc text; t date := (now() at time zone 'Asia/Riyadh')::date;
begin
  if p_category not in ('Travel','Fuel','Meals and hospitality','Office supplies','Maintenance','Communications','Other') or p_category is null then raise exception 'Choose a category.'; end if;
  if p_amount is null or p_amount <= 0 or p_amount > 100000 then raise exception 'Enter the amount.'; end if;
  if p_date is null or p_date > t or p_date < t - 365 then raise exception 'Check the receipt date.'; end if;
  if coalesce(p_vat,0) < 0 or coalesce(p_vat,0) > round(p_amount*15/115,2) + 0.02 then raise exception 'VAT is more than 15%% of the amount before VAT.'; end if;
  if length(coalesce(p_note,'')) > 500 then raise exception 'The note is too long.'; end if;
  if p_path is null or p_path not like 'claims/' || e || '/%' or not exists (select 1 from storage.objects o where o.bucket_id='hr-files' and o.name = p_path) then raise exception 'Attach a photo of the receipt.'; end if;
  if exists (select 1 from public.records where collection='claims' and data->'receipt'->>'path' = p_path) then raise exception 'This receipt was already sent.'; end if;
  if (select count(*) from public.records where collection='claims' and data->>'empNo' = e and data->>'status'='Submitted') >= 30 then raise exception 'You have 30 claims waiting. Ask HR.'; end if;
  select coalesce(nullif(data->>'costCentre',''), data->>'branch') into cc from public.records where collection='employees' and id = e;
  v_id := public.my_next_id('claims', 'EA-');
  insert into public.records(collection, id, data) values ('claims', v_id, jsonb_strip_nulls(jsonb_build_object('id', v_id, 'empNo', e, 'category', p_category, 'date', p_date, 'amount', round(p_amount,2), 'vat', nullif(round(coalesce(p_vat,0),2),0),
    'note', nullif(trim(coalesce(p_note,'')),''), 'costCentre', nullif(cc,''), 'status', 'Submitted', 'source', 'phone', 'createdAt', now(), 'receipt', jsonb_build_object('path', p_path, 'name', regexp_replace(p_path, '^.*/', '')))));
  return v_id;
end $$;
create or replace function public.my_claim_withdraw(p_id text) returns void
language plpgsql security definer set search_path = public as $$
declare e text := public.my_guard();
begin
  update public.records set data = data || jsonb_build_object('status','Rejected','withdrawn',true,'rejectedDate',(now() at time zone 'Asia/Riyadh')::date) where collection='claims' and id = p_id and data->>'empNo' = e and data->>'status' = 'Submitted' and data->>'source' = 'phone';
  if not found then raise exception 'This claim can no longer be withdrawn.'; end if;
end $$;

create or replace function public.my_leave(p_type text, p_from date, p_to date, p_note text) returns text
language plpgsql security definer set search_path = public as $$
declare e text := public.my_guard(); v_id text; t date := (now() at time zone 'Asia/Riyadh')::date;
begin
  if p_type is null or p_type not in ('ANNUAL','SICK','MATERNITY','PATERNITY','MARRIAGE','BEREAVEMENT','HAJJ','EXAM','UNPAID') then raise exception 'Choose the leave type.'; end if;
  if p_from is null or p_to is null or p_to < p_from then raise exception 'The end date must be on or after the start date.'; end if;
  if p_to - p_from > 180 or p_from < t - 60 or p_from > t + 400 then raise exception 'Check the leave dates.'; end if;
  if length(coalesce(p_note,'')) > 500 then raise exception 'The note is too long.'; end if;
  perform pg_advisory_xact_lock(hashtext('my_leave:' || e));
  if exists (select 1 from public.records where collection='leaves' and data->>'empNo' = e and coalesce(data->>'status','APPROVED') in ('PENDING','APPROVED') and data->>'from' <= p_to::text and data->>'to' >= p_from::text) then raise exception 'You already have leave on these dates.'; end if;
  v_id := public.my_next_id('leaves', 'LA-');
  insert into public.records(collection, id, data) values ('leaves', v_id, jsonb_build_object('id', v_id, 'empNo', e, 'type', p_type, 'from', p_from, 'to', p_to, 'days', p_to - p_from + 1, 'note', trim(coalesce(p_note,'')), 'status', 'PENDING', 'source', 'phone', 'requestedAt', now()));
  return v_id;
end $$;
create or replace function public.my_leave_withdraw(p_id text) returns void
language plpgsql security definer set search_path = public as $$
declare e text := public.my_guard();
begin
  update public.records set data = data || jsonb_build_object('status','REJECTED','withdrawn',true) where collection='leaves' and id = p_id and data->>'empNo' = e and data->>'status' = 'PENDING';
  if not found then raise exception 'This request can no longer be withdrawn.'; end if;
end $$;

create or replace function public.my_custody_ack(p_id text) returns void
language plpgsql security definer set search_path = public as $$
declare e text := public.my_guard();
begin
  update public.records set data = data || jsonb_build_object('ackDate', (now() at time zone 'Asia/Riyadh')::date, 'ackAt', now()) where collection='custody' and id = p_id and data->>'empNo' = e and coalesce(data->>'ackDate','') = '' and coalesce(data->>'returnedDate','') = '' and coalesce(data->>'lost','') = '';
  if not found then raise exception 'This item is already confirmed.'; end if;
end $$;
create or replace function public.my_statement(p_id text, p_text text) returns void
language plpgsql security definer set search_path = public as $$
declare e text := public.my_guard();
begin
  if length(trim(coalesce(p_text,''))) not between 3 and 2000 then raise exception 'Write your statement.'; end if;
  update public.records set data = data || jsonb_build_object('statement', trim(p_text), 'statementAt', now(), 'statementSource', 'phone') where collection='penalties' and id = p_id and data->>'empNo' = e and coalesce(data->>'notifiedDate','') <> '' and coalesce(data->>'statement','') = '' and coalesce(data->>'status','') not in ('Approved','Cancelled');
  if not found then raise exception 'This notice already has a statement or a decision.'; end if;
end $$;

------------------------------------------------------------------ who may call what
do $$ declare f text; begin
  foreach f in array array['staff_new_code(text,text,interval)','staff_code_claim(text)','staff_code_release(text)','staff_link(text,text,boolean)','my_guard()','my_next_id(text,text)'] loop
    execute 'revoke all on function public.' || f || ' from public, anon, authenticated'; end loop;
  foreach f in array array['staff_code_claim(text)','staff_code_release(text)','staff_link(text,text,boolean)'] loop
    execute 'grant execute on function public.' || f || ' to service_role'; end loop;
  foreach f in array array['staff_invite(text[])','staff_access()','staff_revoke(text)','my_device_code()','my_home()','my_claim(text,date,numeric,numeric,text,text)','my_claim_withdraw(text)','my_leave(text,date,date,text)','my_leave_withdraw(text)','my_custody_ack(text)','my_statement(text,text)'] loop
    execute 'revoke all on function public.' || f || ' from public, anon'; execute 'grant execute on function public.' || f || ' to authenticated'; end loop;
end $$;

------------------------------------------------------------------ receipts: each employee has one private folder, claims/<employee>/
create policy hr_files_staff_insert on storage.objects for insert to authenticated with check (bucket_id = 'hr-files' and (storage.foldername(name))[1] = 'claims' and (storage.foldername(name))[2] = public.app_emp_no());
create policy hr_files_staff_read on storage.objects for select to authenticated using (bucket_id = 'hr-files' and (storage.foldername(name))[1] = 'claims' and (storage.foldername(name))[2] = public.app_emp_no());
