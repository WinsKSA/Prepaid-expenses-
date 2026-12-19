-- Employee status: only known values, and no phone check-in while suspended or after leaving (the kiosk already refuses).
create or replace function public.punch(p_kind text, p_lat double precision, p_lng double precision, p_accuracy double precision,
  p_device text default null, p_note text default null, p_device_id text default null, p_photo text default null)
returns public.attendance language plpgsql security definer set search_path = public as $$
declare v_emp text := public.app_emp_no();
begin
  if v_emp is null then raise exception 'This login is not linked to an employee.'; end if;
  if exists (select 1 from public.records where collection='employees' and id = v_emp and data->>'status' in ('Suspended','Final Exit','Transferred','Huroob')) then
    raise exception 'Check-in is closed for your employee record. Ask HR.'; end if;
  return public.punch_core(v_emp, lower(coalesce(auth.jwt()->>'email','')), p_kind, p_lat, p_lng, p_accuracy, p_device, p_note, p_device_id, p_photo, 'phone');
end $$;

create or replace function public.employee_status_guard() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.collection = 'employees' and coalesce(nullif(new.data->>'status',''),'Active') not in ('Active','On Vacation','Suspended','Final Exit','Transferred','Huroob') then
    raise exception 'Unknown employee status: %. Refresh the page and try again.', new.data->>'status'; end if;
  return new;
end $$;
revoke all on function public.employee_status_guard() from public, anon, authenticated;
drop trigger if exists records_employee_status on public.records;
create trigger records_employee_status before insert or update on public.records
  for each row execute function public.employee_status_guard();
