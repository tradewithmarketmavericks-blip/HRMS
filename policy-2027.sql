-- ============================================================================
-- Market Mavericks HRMS: leave and holiday policy 2027 + private pay details
-- Supabase > SQL Editor > New query > paste all > Run. Safe to run again.
-- It runs as one step: if anything fails, nothing is changed.
-- ============================================================================
begin;

-- ── who is asking ──────────────────────────────────────────────────────────
create or replace function public.mm_is_admin() returns boolean
language sql stable security definer set search_path=public as
$$ select exists(select 1 from employees where user_id=auth.uid() and role='admin') $$;

create or replace function public.mm_emp_id() returns uuid
language sql stable security definer set search_path=public as
$$ select id from employees where user_id=auth.uid() limit 1 $$;

create or replace function public.mm_manages(emp uuid) returns boolean
language sql stable security definer set search_path=public as
$$ select exists(select 1 from employees e where e.id=emp and e.manager_id=(select id from employees where user_id=auth.uid() limit 1)) $$;

-- ── 1. pay is private: the person and HR / admin only, never managers ──────
-- Colleagues and managers read this list instead of the employees table. It has no pay, bank or PF columns.
drop view if exists public.employee_directory;
create view public.employee_directory with (security_barrier=true) as
  select id, employee_code, first_name, last_name, email, phone, department, designation, avatar_color, status,
         manager_id, is_manager, weekly_off_day, date_of_joining, role
  from public.employees
  where public.mm_emp_id() is not null;
revoke all on public.employee_directory from public, anon, authenticated;
grant select on public.employee_directory to authenticated;

alter table public.employees  enable row level security;
alter table public.payroll    enable row level security;
alter table public.incentives enable row level security;

-- every older rule on these three tables is removed, then the strict ones are added
do $$ declare r record; begin
  for r in select policyname, tablename from pg_policies
           where schemaname='public' and tablename in ('employees','payroll','incentives')
  loop execute format('drop policy %I on public.%I', r.policyname, r.tablename); end loop;
end $$;
revoke all on public.employees, public.payroll, public.incentives from anon;

create policy emp_own    on public.employees for select to authenticated using (user_id=auth.uid());
create policy emp_admin  on public.employees for all    to authenticated using (mm_is_admin()) with check (mm_is_admin());
create policy pay_own    on public.payroll   for select to authenticated using (employee_id=mm_emp_id());
create policy pay_admin  on public.payroll   for all    to authenticated using (mm_is_admin()) with check (mm_is_admin());
create policy inc_own    on public.incentives for select to authenticated using (employee_id=mm_emp_id());
create policy inc_admin  on public.incentives for all    to authenticated using (mm_is_admin()) with check (mm_is_admin());

-- ── 2. half days and annual leave ──────────────────────────────────────────
update public.leave_balances set used_days=0 where used_days is null;
update public.leave_balances set total_days=0 where total_days is null;
alter table public.leave_balances alter column used_days set default 0;
alter table public.leave_requests add column if not exists approved_as_paid boolean not null default false;
alter table public.employees drop constraint if exists employees_status_check;
alter table public.employees add constraint employees_status_check
  check (status in ('active','probation','on-leave','inactive','resigned','terminated','absconded'));
drop trigger if exists mm_leave_balance on public.leave_requests;
drop trigger if exists mm_leave_guard on public.leave_requests;
alter table public.leave_requests alter column days       type numeric(5,1);
alter table public.leave_balances alter column total_days type numeric(5,1);
alter table public.leave_balances alter column used_days  type numeric(5,1);
alter table public.leave_requests drop constraint if exists leave_requests_leave_type_check;
alter table public.leave_requests add constraint leave_requests_leave_type_check check (leave_type in
  ('Annual Leave','Sick Leave','Casual Leave','Comp Off','Work From Home','Maternity Leave','Paternity Leave','Unpaid Leave','LOP')) not valid;

-- ── 3. holidays 2027 ───────────────────────────────────────────────────────
with p(name, d, t) as (values
  ('Republic Day','2027-01-26'::date,'National'), ('Id-ul-Fitr','2027-03-10','Festival'), ('Holi','2027-03-22','Festival'),
  ('Good Friday','2027-03-26','Festival'), ('Vishu','2027-04-15','Festival'), ('May Day','2027-05-01','National'),
  ('Independence Day','2027-08-15','National'), ('Thiruvonam','2027-09-12','Festival'), ('Gandhi Jayanti','2027-10-02','National'),
  ('Vijayadashami','2027-10-10','Festival'), ('Deepavali','2027-10-28','Festival'), ('Christmas','2027-12-25','Festival'),
  ('Maha Shivaratri','2027-03-06','Optional'), ('Mahavir Jayanti','2027-04-19','Optional'), ('Bakrid','2027-05-17','Optional'),
  ('Karkadaka Vavu','2027-08-02','Optional'), ('First Onam (Uthradam)','2027-09-11','Optional'), ('Guru Nanak Jayanti','2027-11-14','Optional')),
upd as (update public.holidays h set name=p.name, type=p.t from p where h.date=p.d returning h.date)
insert into public.holidays(name, date, type)
  select name, d, t from p where not exists (select 1 from public.holidays h where h.date=p.d);

-- each person's one optional holiday
create table if not exists public.optional_holiday_choices(
  id uuid primary key default gen_random_uuid(),
  employee_id uuid not null references public.employees(id) on delete cascade,
  holiday_id uuid not null references public.holidays(id) on delete cascade,
  year int not null default 0,
  created_at timestamptz default now(),
  unique(employee_id, year)
);
create or replace function public.mm_optional_choice() returns trigger
language plpgsql security definer set search_path=public as $$
declare h record; today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  if tg_op<>'INSERT' and not mm_is_admin() then
    select * into h from holidays where id=old.holiday_id;
    if found and h.date - today < 14 then
      raise exception 'An optional holiday can be changed only until 2 weeks before it. Ask HR.';
    end if;
  end if;
  if tg_op='DELETE' then return old; end if;
  select * into h from holidays where id=new.holiday_id;
  if not found or h.type<>'Optional' or h.date<'2027-01-01' then raise exception 'Choose one of the optional holidays.'; end if;
  if not mm_is_admin() and h.date - today < 14 then
    raise exception 'An optional holiday is chosen at least 2 weeks ahead. Ask HR.';
  end if;
  new.year := extract(year from h.date);
  return new;
end $$;
drop trigger if exists mm_optional_choice on public.optional_holiday_choices;
create trigger mm_optional_choice before insert or update on public.optional_holiday_choices
  for each row execute function public.mm_optional_choice();
alter table public.optional_holiday_choices enable row level security;
revoke all on public.optional_holiday_choices from anon;
grant select, insert, update, delete on public.optional_holiday_choices to authenticated;
drop policy if exists ohc_sel on public.optional_holiday_choices;
drop policy if exists ohc_ins on public.optional_holiday_choices;
drop policy if exists ohc_upd on public.optional_holiday_choices;
drop policy if exists ohc_del on public.optional_holiday_choices;
create policy ohc_sel on public.optional_holiday_choices for select to authenticated using (employee_id=mm_emp_id() or mm_is_admin() or mm_manages(employee_id));
create policy ohc_ins on public.optional_holiday_choices for insert to authenticated with check (employee_id=mm_emp_id() or mm_is_admin());
create policy ohc_upd on public.optional_holiday_choices for update to authenticated using (employee_id=mm_emp_id() or mm_is_admin()) with check (employee_id=mm_emp_id() or mm_is_admin());
create policy ohc_del on public.optional_holiday_choices for delete to authenticated using (mm_is_admin());

-- ── 4. leave days per year ─────────────────────────────────────────────────
-- casual 12 and sick 6 (by joining month in the joining year), annual 6 after 12 months of service, at most 24 with carry
create or replace function public.mm_leave_days(emp uuid, kind text, y int) returns numeric
language plpgsql stable security definer set search_path=public as $$
declare joined date; carry numeric; full_days numeric;
begin
  select date_of_joining into joined from employees where id=emp;
  if kind='Annual Leave' then
    if joined is null or joined + interval '1 year' > make_date(y,12,31) then return 0; end if;
    select greatest(coalesce(total_days,0)-coalesce(used_days,0),0) into carry from leave_balances
      where employee_id=emp and leave_type=kind and year=y-1 and y-1>=2027;
    return least(24, coalesce(carry,0)+6);
  end if;
  full_days := case kind when 'Casual Leave' then 12 when 'Sick Leave' then 6 when 'Work From Home' then 8 else 0 end;
  if kind in ('Casual Leave','Sick Leave') and extract(year from joined)=y then
    return round(full_days*(13-extract(month from joined))/12*2)/2;
  end if;
  return full_days;
end $$;

-- a new person's balances (made by the Add Employee function with the old figures) follow the policy from 2027
create or replace function public.mm_balance_policy() returns trigger
language plpgsql security definer set search_path=public as $$
begin
  new.used_days := coalesce(new.used_days,0);
  new.total_days := coalesce(new.total_days,0);
  if new.year>=2027 and new.leave_type in ('Casual Leave','Sick Leave','Annual Leave') then
    new.total_days := mm_leave_days(new.employee_id, new.leave_type, new.year);
    if new.leave_type='Sick Leave' then
      insert into leave_balances(employee_id, leave_type, total_days, used_days, year)
        values (new.employee_id, 'Annual Leave', mm_leave_days(new.employee_id,'Annual Leave',new.year), 0, new.year)
        on conflict (employee_id, leave_type, year) do nothing;
    end if;
  end if;
  return new;
end $$;
drop trigger if exists mm_balance_policy on public.leave_balances;
create trigger mm_balance_policy before insert on public.leave_balances
  for each row execute function public.mm_balance_policy();

-- gives everyone the year's leave. Running it again only adds what is missing; it never takes days away.
create or replace function public.mm_setup_year(y int) returns int
language plpgsql security definer set search_path=public as $$
declare e record; k text; want numeric; n int := 0;
begin
  for e in select id from employees where status in ('active','probation','on-leave') loop
    foreach k in array array['Casual Leave','Sick Leave','Annual Leave','Work From Home','LOP','Comp Off'] loop
      if k='Comp Off' then
        select least(5, greatest(coalesce(max(coalesce(total_days,0)-coalesce(used_days,0)),0),0)) into want from leave_balances
          where employee_id=e.id and leave_type=k and year=y-1 and y-1>=2027;   -- 2026 was the test year: nothing carries over
        want := want + (select count(*) from holiday_work_requests where employee_id=e.id and status='approved_comp'
                        and extract(year from holiday_date)=y);
      else want := mm_leave_days(e.id, k, y); end if;
      insert into leave_balances(employee_id, leave_type, total_days, used_days, year) values (e.id, k, want, 0, y)
        on conflict (employee_id, leave_type, year) do update set total_days=excluded.total_days
        where leave_balances.total_days=0 or (k='Comp Off' and leave_balances.total_days<excluded.total_days);
    end loop;
    n := n+1;
  end loop;
  return n;
end $$;
revoke all on function public.mm_setup_year(int) from public, anon, authenticated;
revoke all on function public.mm_leave_days(uuid,text,int) from public, anon, authenticated;

-- the Year-End button
drop function if exists public.year_end_rollover();
drop function if exists public.year_end_rollover(integer);   -- the old one: anyone could run it, 3 sick days
create function public.year_end_rollover() returns jsonb
language plpgsql security definer set search_path=public as $$
declare d date := (now() at time zone 'Asia/Kolkata')::date;
        y int := extract(year from d)::int + case when extract(month from d)<=6 then 0 else 1 end;
begin
  if not mm_is_admin() then raise exception 'Only HR / admin can run the year-end rollover.'; end if;
  return jsonb_build_object('success', true, 'employees_processed', mm_setup_year(y), 'new_year', y);
end $$;
revoke all on function public.year_end_rollover() from public, anon;
grant execute on function public.year_end_rollover() to authenticated;


-- ── 5. strict rules in the database (the screens can't be bypassed) ────────
-- working days of a leave: weekly offs, holidays (fixed, or the optional one chosen) and company offs don't count
create or replace function public.mm_work_days(emp uuid, d1 date, d2 date) returns setof date
language sql stable security definer set search_path=public as $$
  select g::date from generate_series(d1::timestamp, d2::timestamp, interval '1 day') g
  where extract(dow from g) <> coalesce((select weekly_off_day from employees where id=emp),0)
    and not exists (select 1 from company_offs c where c.date=g::date)
    and not exists (select 1 from holidays h where h.date=g::date and (h.type<>'Optional' or h.date<'2027-01-01'
          or exists (select 1 from optional_holiday_choices o where o.employee_id=emp and o.holiday_id=h.id)))
$$;

-- every day already approved or asked for, of one leave type in one year
create or replace function public.mm_leave_used(emp uuid, kind text, y int)
returns table(d date, n numeric, st text)
language sql stable security definer set search_path=public as $$
  select w, case when l.days=0.5 then 0.5 else 1 end, l.status
  from leave_requests l, lateral mm_work_days(emp, l.from_date, l.to_date) w
  where l.employee_id=emp and l.leave_type=kind and l.status in ('pending','approved') and not l.approved_as_paid
    and extract(year from w)=y
$$;

create or replace function public.mm_leave_guard() returns trigger
language plpgsql security definer set search_path=public as $$
declare today date := (now() at time zone 'Asia/Kolkata')::date; joined date; y int; m int; need numeric; bal record;
        extra numeric; taken numeric; asked numeric; given numeric; first int; free numeric;
begin
  if auth.uid() is null or mm_is_admin() then return new; end if;     -- HR / admin may record anything
  if tg_op='UPDATE' then
    if not mm_manages(old.employee_id) or old.status<>'pending' or new.status not in ('approved','rejected') then
      raise exception 'Only a pending request of your own team can be approved or rejected.';
    end if;
    m := 0;
    declare st text := new.status; paid boolean := new.approved_as_paid; begin
      new := old; new.status := st; new.approved_as_paid := paid;
    end;
    new.approved_by := mm_emp_id(); new.approved_at := now();
    return new;
  end if;
  -- a new request always starts as pending
  new.status := 'pending'; new.approved_by := null; new.approved_at := null; new.approved_as_paid := false; new.created_at := now();
  if new.from_date is null or new.to_date is null or new.to_date<new.from_date then raise exception 'To date must be on or after from date'; end if;
  if new.to_date - new.from_date > 200 then raise exception 'These dates are too far apart.'; end if;
  perform pg_advisory_xact_lock(hashtext(new.employee_id::text));
  if exists (select 1 from leave_requests l where l.employee_id=new.employee_id and l.status in ('pending','approved')
             and l.from_date<=new.to_date and l.to_date>=new.from_date) then
    raise exception 'You already have leave applied for some of these dates.';
  end if;
  if new.days=0.5 and new.from_date=new.to_date then asked := 0.5; else asked := 1; end if;
  select count(*)*asked into need from mm_work_days(new.employee_id, new.from_date, new.to_date);
  if need=0 then raise exception 'All of these dates are days off, so there is nothing to apply for.'; end if;
  new.days := need;
  if new.leave_type in ('LOP','Unpaid Leave','Maternity Leave','Paternity Leave') then return new; end if;
  select date_of_joining into joined from employees where id=new.employee_id;
  if new.leave_type='Annual Leave' then
    if new.from_date<'2027-01-01' then raise exception 'Annual leave starts from 1 January 2027.'; end if;
    if joined is null or new.from_date < joined + interval '1 year' then raise exception 'Annual leave opens after 12 months of service.'; end if;
    if new.from_date - today < 14 then raise exception 'Annual leave needs at least 2 weeks'' notice.'; end if;
  end if;
  for y in select distinct extract(year from w)::int from mm_work_days(new.employee_id, new.from_date, new.to_date) w loop
    continue when new.leave_type='Sick Leave' and y<2027;
    select * into bal from leave_balances where employee_id=new.employee_id and leave_type=new.leave_type and year=y;
    if not found then raise exception 'Your % % balance is not set up yet. Ask HR.', y, new.leave_type; end if;
    select count(*)*asked into need from mm_work_days(new.employee_id, new.from_date, new.to_date) w where extract(year from w)=y;
    select coalesce(sum(n),0) into taken from mm_leave_used(new.employee_id, new.leave_type, y);
    select greatest(0, bal.used_days-coalesce(sum(n) filter (where st='approved'),0)) into extra from mm_leave_used(new.employee_id, new.leave_type, y);
    if bal.total_days-extra-taken < need then
      raise exception 'Not enough % for %: % days left. You can apply for LOP instead.', new.leave_type, y, greatest(0,bal.total_days-extra-taken);
    end if;
    if new.leave_type='Casual Leave' and y>=2027 then            -- credited 1 per month
      first := case when extract(year from joined)=y then extract(month from joined)::int else 1 end;
      for m in (case when extract(year from new.from_date)=y then extract(month from new.from_date)::int else 1 end)..12 loop
        given := least(bal.total_days, greatest(0,m-first+1) + greatest(0,bal.total_days-(13-first)));
        select coalesce(sum(n),0) into taken from mm_leave_used(new.employee_id, new.leave_type, y) u where extract(month from u.d)<=m;
        select count(*)*asked into need from mm_work_days(new.employee_id, new.from_date, new.to_date) w where extract(year from w)=y and extract(month from w)<=m;
        free := given-extra-taken;
        if need>free then
          raise exception 'Casual leave is credited 1 day per month. By % % of your days are free and this needs %. Choose fewer or later days, or apply for LOP.',
            to_char(make_date(y,m,1),'FMMonth YYYY'), greatest(0,free), need;
        end if;
      end loop;
    end if;
  end loop;
  return new;
end $$;
drop trigger if exists mm_leave_guard on public.leave_requests;
create trigger mm_leave_guard before insert or update on public.leave_requests for each row execute function public.mm_leave_guard();

-- the balance follows the request: taken when approved, given back if that is undone
create or replace function public.mm_add_used(emp uuid, kind text, d1 date, d2 date, n numeric, sign int) returns void
language plpgsql security definer set search_path=public as $$
declare y int; x numeric;
begin
  for y in extract(year from d1)::int..extract(year from d2)::int loop
    if extract(year from d1)=extract(year from d2) then x := n;
    else select count(*) into x from mm_work_days(emp,d1,d2) w where extract(year from w)=y; end if;
    continue when x=0 or not exists (select 1 from employees where id=emp);
    insert into leave_balances(employee_id, leave_type, total_days, used_days, year)
      values (emp, kind, case when y>=2027 then mm_leave_days(emp,kind,y) else 0 end, greatest(0,x*sign), y)
      on conflict (employee_id, leave_type, year) do update set used_days=greatest(0, coalesce(leave_balances.used_days,0)+x*sign);
  end loop;
end $$;
create or replace function public.mm_leave_balance() returns trigger
language plpgsql security definer set search_path=public as $$
begin
  if tg_op in ('UPDATE','DELETE') then
    if old.status='approved' and not old.approved_as_paid then
      perform mm_add_used(old.employee_id, old.leave_type, old.from_date, old.to_date, old.days, -1);
    end if;
  end if;
  if tg_op in ('INSERT','UPDATE') then
    if new.status='approved' and not new.approved_as_paid then
      perform mm_add_used(new.employee_id, new.leave_type, new.from_date, new.to_date, new.days, 1);
    end if;
  end if;
  return null;
end $$;
drop trigger if exists mm_leave_balance on public.leave_requests;
create trigger mm_leave_balance after insert or delete or update of status, approved_as_paid, days, from_date, to_date, leave_type
  on public.leave_requests for each row execute function public.mm_leave_balance();

-- clock in and out: today only, with the server's time; the first clock-in of the day is kept
create or replace function public.mm_attendance_guard() returns trigger
language plpgsql security definer set search_path=public as $$
declare today date := (now() at time zone 'Asia/Kolkata')::date; kind text; h numeric;
begin
  if auth.uid() is null or mm_is_admin() then return new; end if;
  if new.date<>today then raise exception 'You can clock in or out for today only. Use Regularise for another day.'; end if;
  select leave_type into kind from leave_requests where employee_id=new.employee_id and status='approved'
    and today between from_date and to_date and days<>0.5 order by (leave_type='Work From Home') limit 1;
  if kind is not null and kind<>'Work From Home' then raise exception 'You have approved % today.', kind; end if;
  if tg_op='INSERT' then
    new.check_in := now(); new.check_out := null; new.hours_worked := null; new.attendance_status := null;
    new.status := 'present'; new.type := case when kind is null then 'Office' else 'WFH' end;
    return new;
  end if;
  new.employee_id := old.employee_id;
  if new.check_out is not null and new.check_out is distinct from old.check_out then
    if old.check_in is null then raise exception 'Clock in first.'; end if;
    new.check_in := old.check_in; new.check_out := now();
    h := round((extract(epoch from now()-old.check_in)/3600)::numeric,1);
    new.hours_worked := h;
    new.attendance_status := case when h>=9 then 'full' when h>=4.5 then 'short' else 'half' end;
  else                                                   -- clocked in again: carry on from the first clock-in
    new.check_in := coalesce(old.check_in, now()); new.check_out := null; new.hours_worked := null; new.attendance_status := null;
  end if;
  new.status := 'present'; new.type := case when kind is null then 'Office' else 'WFH' end; new.lop_applied := old.lop_applied;
  return new;
end $$;
drop trigger if exists mm_attendance_guard on public.attendance;
create trigger mm_attendance_guard before insert or update on public.attendance for each row execute function public.mm_attendance_guard();

-- holiday work and corrections: staff can only ask; one request per day
create or replace function public.mm_request_guard() returns trigger
language plpgsql security definer set search_path=public as $$
declare today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  if auth.uid() is null or mm_is_admin() then return new; end if;
  new.status := 'pending'; new.approved_by := null; new.approved_at := null; new.created_at := now();
  if tg_table_name='holiday_work_requests' then
    if new.holiday_date>today then raise exception 'This day has not come yet.'; end if;
    if exists (select 1 from holiday_work_requests w where w.employee_id=new.employee_id and w.holiday_date=new.holiday_date) then
      raise exception 'You have already sent a request for this day.'; end if;
  else
    if new.date>today then raise exception 'This day has not come yet.'; end if;
    if exists (select 1 from regularisation_requests g where g.employee_id=new.employee_id and g.date=new.date and g.status<>'rejected') then
      raise exception 'You have already sent a correction for this day.'; end if;
    if (select count(*) from regularisation_requests g where g.employee_id=new.employee_id
        and date_trunc('month',g.created_at at time zone 'Asia/Kolkata')=date_trunc('month',now() at time zone 'Asia/Kolkata'))>=5 then
      raise exception 'You have used all 5 corrections for this month. Ask HR.'; end if;
  end if;
  return new;
end $$;
drop trigger if exists mm_request_guard on public.holiday_work_requests;
create trigger mm_request_guard before insert on public.holiday_work_requests for each row execute function public.mm_request_guard();
drop trigger if exists mm_request_guard on public.regularisation_requests;
create trigger mm_request_guard before insert on public.regularisation_requests for each row execute function public.mm_request_guard();

-- an approved comp off adds one day, once; double pay only for fixed holidays worked from 2027
create or replace function public.mm_holiday_work() returns trigger
language plpgsql security definer set search_path=public as $$
declare y int := case when new.holiday_date<'2027-01-01' then 2026       -- test year: never adds to 2027
  else greatest(extract(year from new.holiday_date)::int, extract(year from now() at time zone 'Asia/Kolkata')::int) end;
begin
  if new.status is not distinct from old.status then return new; end if;
  if new.status='approved_pay' and new.holiday_date>='2027-01-01' then
    if not exists (select 1 from holidays h where h.date=new.holiday_date and h.type<>'Optional') then
      raise exception 'Double pay is only for work on a fixed holiday. Give a comp off instead.'; end if;
    if coalesce(new.hours_worked,0)=0 then
      raise exception 'No work was reported for this holiday, so there is no double pay. Give another day off instead.'; end if;
  end if;
  if new.status='approved_comp' or old.status='approved_comp' then
    insert into leave_balances(employee_id, leave_type, total_days, used_days, year)
      values (new.employee_id, 'Comp Off', case when new.status='approved_comp' then 1 else 0 end, 0, y)
      on conflict (employee_id, leave_type, year) do update
        set total_days=greatest(0, coalesce(leave_balances.total_days,0)+case when new.status='approved_comp' then 1 else -1 end);
  end if;
  return new;
end $$;
drop trigger if exists mm_holiday_work on public.holiday_work_requests;
create trigger mm_holiday_work before update on public.holiday_work_requests for each row execute function public.mm_holiday_work();

-- payroll: no automatic PF, loss of pay is taken off, a locked month can't change, no future months
create or replace function public.compute_payroll() returns trigger
language plpgsql set search_path=public as $$
begin
  if tg_op='UPDATE' and old.locked and auth.uid() is not null then raise exception 'This month''s payroll is locked.'; end if;
  if make_date(new.year,new.month,1) > (now() at time zone 'Asia/Kolkata')::date then raise exception 'Payroll can''t be run for a future month.'; end if;
  new.basic := round(new.gross_salary*0.50,2);
  new.hra := round(new.gross_salary*0.20,2);
  new.special_allowance := round(new.gross_salary*0.20,2);
  new.transport_allowance := round(new.gross_salary*0.10,2);
  new.pf_deduction := coalesce(new.pf_deduction,0);
  new.net_pay := new.gross_salary + coalesce(new.double_pay_amount,0) - coalesce(new.lop_deduction,0) - new.pf_deduction
                 - coalesce(new.tax_deduction,0) - coalesce(new.professional_tax,0) - coalesce(new.other_deductions,0);
  return new;
end $$;

alter table public.payroll alter column professional_tax set default 0;      -- nothing the payslip doesn't show
alter table public.payroll alter column tax_deduction set default 0;
alter table public.payroll alter column pf_deduction set default 0;

-- a manager sees and decides leave for their own team (no pay)
drop policy if exists mm_lr_team_sel on public.leave_requests;
drop policy if exists mm_lr_team_upd on public.leave_requests;
drop policy if exists mm_lb_team_sel on public.leave_balances;
drop policy if exists mm_at_team_sel on public.attendance;
create policy mm_lr_team_sel on public.leave_requests for select to authenticated using (mm_manages(employee_id));
create policy mm_lr_team_upd on public.leave_requests for update to authenticated using (mm_manages(employee_id)) with check (mm_manages(employee_id));
create policy mm_lb_team_sel on public.leave_balances for select to authenticated using (mm_manages(employee_id));
create policy mm_at_team_sel on public.attendance for select to authenticated using (mm_manages(employee_id));

-- functions that change data are not open to everyone (Add / Delete Employee use the server's own key)
do $$ declare f text; begin
  foreach f in array array['delete_employee_cascade','create_employee_with_auth'] loop
    execute (select coalesce(string_agg(format('revoke all on function %s from public, anon, authenticated; grant execute on function %s to service_role;', p.oid::regprocedure, p.oid::regprocedure),' '),'select 1')
             from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname=f);
  end loop;
end $$;
revoke all on function public.mm_work_days(uuid,date,date), public.mm_leave_used(uuid,text,int),
  public.mm_add_used(uuid,text,date,date,numeric,int) from public, anon, authenticated;

-- ── 6. documents: private files, opened only by the person or HR ───────────
insert into storage.buckets(id,name,public) values ('documents','documents',false) on conflict (id) do update set public=false;
create or replace function public.mm_can_open_file(path text) returns boolean
language sql stable security definer set search_path=public as $$
  select mm_is_admin() or exists (select 1 from documents d where not coalesce(d.admin_only,false)
    and (d.employee_id=mm_emp_id() or (d.is_company_wide and mm_emp_id() is not null)) and right(d.file_url, length(path)+1)='/'||path)
$$;
drop policy if exists mm_docs_admin on storage.objects;
drop policy if exists mm_docs_read on storage.objects;
create policy mm_docs_admin on storage.objects for all to authenticated using (bucket_id='documents' and public.mm_is_admin()) with check (bucket_id='documents' and public.mm_is_admin());
create policy mm_docs_read on storage.objects for select to authenticated using (bucket_id='documents' and public.mm_can_open_file(name));

-- 2027 balances: made now; ones already made with the old 3 sick days become 6
update public.leave_balances set total_days=6 where year=2027 and leave_type='Sick Leave' and total_days=3;
select public.mm_setup_year(2027);

commit;

-- ── check: the result below should show 2027 leave for each person ─────────
select e.first_name || ' ' || e.last_name as employee, e.date_of_joining as joined,
       max(b.total_days) filter (where b.leave_type='Casual Leave') as casual,
       max(b.total_days) filter (where b.leave_type='Sick Leave')   as sick,
       max(b.total_days) filter (where b.leave_type='Annual Leave') as annual,
       max(b.total_days) filter (where b.leave_type='Comp Off') as comp_off_carried,
       case when e.date_of_joining is null then 'Add the joining date, then press Year-End again' else '' end as note,
       (select count(*) from public.holidays where date between '2027-01-01' and '2027-12-31') as holidays_2027_should_be_18
from public.employees e left join public.leave_balances b on b.employee_id=e.id and b.year=2027
where e.status in ('active','probation','on-leave') group by e.id order by 1;
