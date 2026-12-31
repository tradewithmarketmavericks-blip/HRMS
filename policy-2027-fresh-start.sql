begin;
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
update public.leave_balances set total_days=0 where year=2027 and leave_type='Comp Off' and used_days=0
  and not exists (select 1 from public.holiday_work_requests w where w.employee_id=leave_balances.employee_id and w.status='approved_comp' and w.holiday_date>='2027-01-01');
select public.mm_setup_year(2027);
commit;
select e.first_name, b.total_days as comp_off_2027 from public.leave_balances b join public.employees e on e.id=b.employee_id where b.year=2027 and b.leave_type='Comp Off' order by 1;
