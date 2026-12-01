-- 従業員本人が自分の確定済み給与明細だけを取得する(機微情報は返さない)。従業員マスタの user_email とログインメールで照合。
alter table public.payroll_employees add column if not exists user_email text;
create unique index if not exists payroll_employees_user_email_key on public.payroll_employees (lower(user_email)) where user_email is not null;

create or replace function public.my_payslips()
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(jsonb_agg(x order by x->'month'->>'ym' desc), '[]'::jsonb) from (
    select jsonb_build_object(
      'company', jsonb_build_object('name_th', c.name_th, 'name_en', c.name_en),
      'month', jsonb_build_object('ym', m.ym, 'pay_date', m.pay_date, 'period_start', m.period_start, 'period_end', m.period_end),
      'emp', jsonb_build_object('code', e.code, 'title_th', e.title_th, 'name_th', e.name_th, 'name_en', e.name_en, 'department', e.department, 'position', e.position),
      'pay', to_jsonb(r) - 'id' - 'month_id' - 'employee_id' - 'note' - 'er_sso' - 'created_at' - 'updated_at' - 'updated_by',
      'ytd', (select jsonb_build_object(
                'income', coalesce(sum(r2.basic+r2.ot1+r2.ot15+r2.ot2+r2.ot3+r2.bonus+r2.attendance+r2.skill+r2.food+r2.gasoline+r2.telephone+r2.accommodation+r2.shift+r2.other_income),0),
                'tax', coalesce(sum(r2.income_tax),0), 'sso', coalesce(sum(r2.emp_sso),0),
                'prov', coalesce(sum(r2.prov_fund),0), 'ewf', coalesce(sum(r2.ewf),0))
              from payroll_records r2 join payroll_months m2 on m2.id = r2.month_id
              where r2.employee_id = e.id and m2.status = 'finalized' and m2.ym >= substr(m.ym,1,4)||'-01' and m2.ym <= m.ym)
    ) as x
    from payroll_employees e
    join payroll_records r on r.employee_id = e.id
    join payroll_months m on m.id = r.month_id and m.status = 'finalized'
    cross join payroll_company c
    where c.id = 1 and e.user_email is not null and lower(e.user_email) = lower(coalesce(auth.jwt() ->> 'email', ''))
  ) t
$$;
revoke all on function public.my_payslips() from public, anon;
grant execute on function public.my_payslips() to authenticated;
