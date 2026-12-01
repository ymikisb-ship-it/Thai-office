-- 給与・税務・社会保険書類の月次作成機能（管理者のみ閲覧・編集）
-- 会社情報・従業員の識別番号・口座などの実データはこのファイルに含めない（アプリの画面から登録する）

create table public.payroll_company (
  id int primary key default 1 check (id = 1),
  name_th text not null default '', name_en text not null default '', addr_en text not null default '',
  tax_id text not null default '', branch_no text not null default '00000',
  building text not null default '', room_no text not null default '', floor text not null default '', village text not null default '',
  house_no text not null default '', moo text not null default '', soi text not null default '', road text not null default '',
  tambon text not null default '', amphoe text not null default '', province text not null default '', postcode text not null default '', phone text not null default '',
  sso_account_no text not null default '', sso_branch_no text not null default '000000', sso_branch_name text not null default '',
  updated_at timestamptz not null default now(), updated_by uuid default auth.uid()
);

create table public.payroll_employees (
  id uuid primary key default gen_random_uuid(),
  code text not null unique,
  title_th text not null default '', name_th text not null default '', name_en text not null default '',
  department text not null default '', position text not null default '',
  hire_date date,
  national_id text not null default '', tax_id text not null default '', sso_no text not null default '',
  bank_name text not null default '', bank_account text not null default '',
  sso_registered boolean not null default true,
  status text not null default 'active' check (status in ('active','inactive')),
  is_sample boolean not null default false,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(), updated_by uuid default auth.uid()
);

create table public.payroll_months (
  id uuid primary key default gen_random_uuid(),
  ym text not null unique check (ym ~ '^[0-9]{4}-[0-9]{2}$'),
  period_start date not null, period_end date not null, pay_date date not null,
  pnd_due date, sso_due date,
  is_sample boolean not null default false,
  status text not null default 'draft' check (status in ('draft','finalized')),
  finalized_at timestamptz, finalized_by uuid,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(), updated_by uuid default auth.uid()
);

create table public.payroll_records (
  id uuid primary key default gen_random_uuid(),
  month_id uuid not null references public.payroll_months(id),
  employee_id uuid not null references public.payroll_employees(id),
  basic numeric(12,2) not null default 0,
  ot1_hrs numeric(8,2) not null default 0, ot1 numeric(12,2) not null default 0,
  ot15_hrs numeric(8,2) not null default 0, ot15 numeric(12,2) not null default 0,
  ot2_hrs numeric(8,2) not null default 0, ot2 numeric(12,2) not null default 0,
  ot3_hrs numeric(8,2) not null default 0, ot3 numeric(12,2) not null default 0,
  bonus numeric(12,2) not null default 0, attendance numeric(12,2) not null default 0, skill numeric(12,2) not null default 0,
  food numeric(12,2) not null default 0, gasoline numeric(12,2) not null default 0, telephone numeric(12,2) not null default 0,
  accommodation numeric(12,2) not null default 0, shift numeric(12,2) not null default 0, other_income numeric(12,2) not null default 0,
  income_tax numeric(12,2) not null default 0, emp_sso numeric(12,2) not null default 0, prov_fund numeric(12,2) not null default 0,
  student_loan numeric(12,2) not null default 0, late numeric(12,2) not null default 0, ewf numeric(12,2) not null default 0, other_ded numeric(12,2) not null default 0,
  er_sso numeric(12,2) not null default 0,   -- 会社負担（従業員の給与控除とは別管理）
  note text,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(), updated_by uuid default auth.uid(),
  unique (month_id, employee_id)
);

-- 設定値は履歴として追記のみ（更新・削除不可）。有効開始日が最新で基準日以前の行を使う
create table public.payroll_settings (
  id bigint generated always as identity primary key,
  key text not null,                       -- sso_rate_pct / sso_wage_min / sso_wage_max
  value numeric not null,
  effective_from date not null,
  note text,
  changed_at timestamptz not null default now(), changed_by uuid default auth.uid()
);

create table public.payroll_documents (
  id uuid primary key default gen_random_uuid(),
  month_id uuid not null references public.payroll_months(id),
  doc_type text not null check (doc_type in ('payslip','pnd1p1','pnd1p1_en','pnd1p2','salary_report','sso1','sso2','salary_report_signed')),
  employee_code text,
  version int not null default 1,
  file_path text not null, file_name text not null,
  is_latest boolean not null default true,
  review_status text not null default 'unreviewed',
  sign_required boolean not null default false, sign_status text not null default 'none',
  filing_required boolean not null default false, filed_at date, paid_at date,
  assignee text, note text,
  figures jsonb,
  created_at timestamptz not null default now(), created_by uuid default auth.uid()
);
create index on public.payroll_documents (month_id, doc_type, is_latest);

create table public.payroll_audit (
  id bigint generated always as identity primary key,
  table_name text not null, row_id text, op text not null,
  changed_by uuid, changed_at timestamptz not null default now(),
  old_data jsonb, new_data jsonb
);

-- 変更履歴（識別番号・口座は値を残さず「変更あり」のみ記録）
create or replace function public.payroll_audit_fn() returns trigger language plpgsql security definer set search_path = public as $$
declare o jsonb; n jsonb; k text;
begin
  o := case when tg_op in ('UPDATE','DELETE') then to_jsonb(old) end;
  n := case when tg_op in ('INSERT','UPDATE') then to_jsonb(new) end;
  foreach k in array array['national_id','tax_id','sso_no','bank_name','bank_account'] loop
    if n ? k and o is not null and (o->>k) is distinct from (n->>k) then n := jsonb_set(n, array[k], to_jsonb('*** (changed)'::text)); elsif n ? k then n := jsonb_set(n, array[k], to_jsonb('***'::text)); end if;
    if o ? k then o := jsonb_set(o, array[k], to_jsonb('***'::text)); end if;
  end loop;
  insert into public.payroll_audit(table_name,row_id,op,changed_by,old_data,new_data)
  values (tg_table_name, coalesce((n->>'id'),(o->>'id')), tg_op, auth.uid(), o, n);
  return coalesce(new, old);
end $$;
create trigger audit_company after insert or update or delete on public.payroll_company for each row execute function public.payroll_audit_fn();
create trigger audit_employees after insert or update or delete on public.payroll_employees for each row execute function public.payroll_audit_fn();
create trigger audit_months after insert or update or delete on public.payroll_months for each row execute function public.payroll_audit_fn();
create trigger audit_records after insert or update or delete on public.payroll_records for each row execute function public.payroll_audit_fn();
create trigger audit_settings after insert on public.payroll_settings for each row execute function public.payroll_audit_fn();
create trigger audit_documents after insert or update on public.payroll_documents for each row execute function public.payroll_audit_fn();

-- 確定済みの月は給与・月情報を変更できない
create or replace function public.payroll_lock_fn() returns trigger language plpgsql as $$
declare st text; mid uuid;
begin
  if tg_table_name = 'payroll_records' then mid := case when tg_op = 'DELETE' then old.month_id else new.month_id end; select status into st from public.payroll_months where id = mid;
    if st = 'finalized' then raise exception '確定済みの月の給与データは変更できません'; end if;
  elsif tg_table_name = 'payroll_months' and tg_op = 'UPDATE' and old.status = 'finalized' and new.status = 'finalized' then
    if (to_jsonb(new) - 'updated_at' - 'updated_by' - 'pnd_due' - 'sso_due') is distinct from (to_jsonb(old) - 'updated_at' - 'updated_by' - 'pnd_due' - 'sso_due') then raise exception '確定済みの月は変更できません'; end if;
  end if;
  return coalesce(new, old);
end $$;
create trigger lock_records before insert or update or delete on public.payroll_records for each row execute function public.payroll_lock_fn();
create trigger lock_months before update on public.payroll_months for each row execute function public.payroll_lock_fn();

-- RLS: 閲覧も編集も管理者のみ（is_admin は 005 で定義済み）
alter table public.payroll_company enable row level security;
alter table public.payroll_employees enable row level security;
alter table public.payroll_months enable row level security;
alter table public.payroll_records enable row level security;
alter table public.payroll_settings enable row level security;
alter table public.payroll_documents enable row level security;
alter table public.payroll_audit enable row level security;
create policy "管理者のみ閲覧" on public.payroll_company for select using (public.is_admin());
create policy "管理者のみ追加" on public.payroll_company for insert with check (public.is_admin());
create policy "管理者のみ更新" on public.payroll_company for update using (public.is_admin()) with check (public.is_admin());
create policy "管理者のみ閲覧" on public.payroll_employees for select using (public.is_admin());
create policy "管理者のみ追加" on public.payroll_employees for insert with check (public.is_admin());
create policy "管理者のみ更新" on public.payroll_employees for update using (public.is_admin()) with check (public.is_admin());
create policy "管理者のみ閲覧" on public.payroll_months for select using (public.is_admin());
create policy "管理者のみ追加" on public.payroll_months for insert with check (public.is_admin());
create policy "管理者のみ更新" on public.payroll_months for update using (public.is_admin()) with check (public.is_admin());
create policy "管理者のみ閲覧" on public.payroll_records for select using (public.is_admin());
create policy "管理者のみ追加" on public.payroll_records for insert with check (public.is_admin());
create policy "管理者のみ更新" on public.payroll_records for update using (public.is_admin()) with check (public.is_admin());
create policy "管理者のみ削除(未確定月のみ)" on public.payroll_records for delete using (public.is_admin());
create policy "管理者のみ閲覧" on public.payroll_settings for select using (public.is_admin());
create policy "管理者のみ追加" on public.payroll_settings for insert with check (public.is_admin());
create policy "管理者のみ閲覧" on public.payroll_documents for select using (public.is_admin());
create policy "管理者のみ追加" on public.payroll_documents for insert with check (public.is_admin());
create policy "管理者のみ更新" on public.payroll_documents for update using (public.is_admin()) with check (public.is_admin());
create policy "管理者のみ閲覧" on public.payroll_audit for select using (public.is_admin());

-- PDF保管用の非公開バケット（管理者のみ・削除不可）
insert into storage.buckets (id, name, public) values ('payroll-docs', 'payroll-docs', false) on conflict (id) do nothing;
create policy "payroll_docs_select" on storage.objects for select to authenticated using (bucket_id = 'payroll-docs' and public.is_admin());
create policy "payroll_docs_insert" on storage.objects for insert to authenticated with check (bucket_id = 'payroll-docs' and public.is_admin());

-- 設定値の初期値（社会保険の料率・賃金の下限/上限）。値は設定画面から履歴付きで変更する
insert into public.payroll_settings (key, value, effective_from, note) values
  ('sso_rate_pct', 5, '2026-01-01', '初期値（11月分の原本SSO 1-10の記載）'),
  ('sso_wage_min', 1650, '2026-01-01', '初期値（11月分の原本SSO 1-10の記載）'),
  ('sso_wage_max', 17500, '2026-01-01', '初期値（11月分の原本SSO 1-10の記載）');
insert into public.payroll_company (id) values (1);
