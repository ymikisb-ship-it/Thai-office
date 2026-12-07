-- 011: Accounting & Compliance（申告カレンダー・e-Filingアカウント・書類）。本番DBには適用済み。
create table public.compliance_settings (
  key text primary key, value text not null, note text, updated_at timestamptz not null default now(), updated_by uuid default auth.uid());
insert into public.compliance_settings(key,value,note) values
 ('pnd1_due_day_efiling','15','PND1 電子申告: 翌月の日(TTTP案内)'),
 ('pnd1_due_day_paper','7','PND1 紙申告: 翌月の日(TTTP案内)'),
 ('sso_due_day','15','SSO 1-10 申告・納付: 翌月の日(TTTP案内)'),
 ('audit_months_after_close','4','会計監査・財務諸表登録: 決算後の月数(TTTP案内)'),
 ('cit_days_paper','150','法人税確定申告: 決算後の日数(TTTP案内)'),
 ('cit_days_efiling','158','法人税確定申告(電子): 決算後の日数(TTTP案内)'),
 ('fiscal_year_end_md','12-31','年度末(月-日)'),
 ('alert_days','30,14,7,3,0','アラート表示の残日数');

create table public.compliance_tasks (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('pnd1','sso','wht','closing','audit','fs_registration','cit','other')),
  period text not null,
  title text not null,
  due_date date,
  status text not null default 'todo' check (status in ('todo','filed','done')),
  assignee text, filing_type text not null default 'normal' check (filing_type in ('normal','additional')),
  filed_at date, paid_at date, ref_no text, receipt_no text,
  headcount int, base_amount numeric, amount numeric,
  steps jsonb not null default '{}'::jsonb,
  note text,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  created_by uuid default auth.uid(), updated_by uuid default auth.uid(),
  unique (kind, period));

create table public.compliance_files (
  id uuid primary key default gen_random_uuid(),
  task_id uuid not null references public.compliance_tasks(id),
  category text not null default 'receipt' check (category in ('filed_doc','ack','receipt','submitted_to_tttp','received_from_tttp','other')),
  version int not null default 1, is_latest boolean not null default true,
  file_path text not null, file_name text not null, note text,
  created_at timestamptz not null default now(), created_by uuid default auth.uid());

create table public.compliance_accounts (
  id uuid primary key default gen_random_uuid(),
  account_name text not null, website text, phone_masked text, otp_required boolean not null default false,
  responsible text, password_expiry date, last_password_change date, next_password_change date,
  phone_change_status text not null default 'not_started' check (phone_change_status in ('not_started','in_progress','done','na')),
  handover_status text not null default 'not_started' check (handover_status in ('not_started','in_progress','done','na')),
  remarks text, updated_at timestamptz not null default now(), updated_by uuid default auth.uid());

alter table public.compliance_settings enable row level security;
alter table public.compliance_tasks enable row level security;
alter table public.compliance_files enable row level security;
alter table public.compliance_accounts enable row level security;
create policy cs_all on public.compliance_settings for all using (public.is_admin()) with check (public.is_admin());
create policy ct_sel on public.compliance_tasks for select using (public.is_admin());
create policy ct_ins on public.compliance_tasks for insert with check (public.is_admin());
create policy ct_upd on public.compliance_tasks for update using (public.is_admin()) with check (public.is_admin());
create policy cf_sel on public.compliance_files for select using (public.is_admin());
create policy cf_ins on public.compliance_files for insert with check (public.is_admin());
create policy cf_upd on public.compliance_files for update using (public.is_admin()) with check (public.is_admin());
create policy ca_all on public.compliance_accounts for all using (public.is_admin()) with check (public.is_admin());

create trigger audit_ctasks after insert or update or delete on public.compliance_tasks for each row execute function public.payroll_audit_fn();
create trigger audit_cfiles after insert or update or delete on public.compliance_files for each row execute function public.payroll_audit_fn();
create trigger audit_caccounts after insert or update or delete on public.compliance_accounts for each row execute function public.payroll_audit_fn();
create trigger audit_csettings after insert or update or delete on public.compliance_settings for each row execute function public.payroll_audit_fn();

insert into storage.buckets(id,name,public) values ('compliance-docs','compliance-docs',false) on conflict do nothing;
create policy compliance_docs_insert on storage.objects for insert with check (bucket_id='compliance-docs' and public.is_admin());
create policy compliance_docs_select on storage.objects for select using (bucket_id='compliance-docs' and public.is_admin());

-- 申告日・納付日を給与書類側へ反映(二重入力を避ける)。後半は status 'na'（対象外）追加後の定義
alter table public.compliance_tasks drop constraint compliance_tasks_status_check;
alter table public.compliance_tasks add constraint compliance_tasks_status_check check (status in ('todo','filed','done','na'));
create or replace function public.compliance_propagate_fn() returns trigger language plpgsql security definer set search_path=public as $f$
begin
  new.updated_at := now(); new.updated_by := auth.uid();
  if old.status in ('done','na') and (new.status is distinct from old.status or new.filed_at is distinct from old.filed_at or new.paid_at is distinct from old.paid_at) then raise exception '完了・対象外にした手続きは変更できません'; end if;
  if new.status = 'done' and new.filed_at is null then raise exception '申告日が未入力のため完了にできません'; end if;
  if new.status = 'na' and coalesce(new.note,'') = '' then raise exception '対象外にする理由を備考に入力してください'; end if;
  if new.kind in ('pnd1','sso') and (new.filed_at is distinct from old.filed_at or new.paid_at is distinct from old.paid_at) then
    update public.payroll_documents d set filed_at = new.filed_at, paid_at = new.paid_at
      from public.payroll_months m
     where m.ym = new.period and d.month_id = m.id and d.is_latest
       and d.doc_type = any (case when new.kind='pnd1' then array['pnd1p1','pnd1p2'] else array['sso1','sso2'] end);
  end if;
  return new;
end $f$;
create trigger propagate_ctasks before update on public.compliance_tasks for each row execute function public.compliance_propagate_fn();

-- 年度・月次タスクの自動生成(既存は上書きしない)
create or replace function public.compliance_generate(p_year int) returns int language plpgsql security definer set search_path=public as $f$
declare m int; n int := 0; per text; nxt date; cl date; s jsonb; rc int;
  g int := (select value::int from compliance_settings where key='pnd1_due_day_efiling');
  so int := (select value::int from compliance_settings where key='sso_due_day');
  am int := (select value::int from compliance_settings where key='audit_months_after_close');
  cd int := (select value::int from compliance_settings where key='cit_days_efiling');
begin
  if not public.is_admin() then raise exception 'admin only'; end if;
  for m in 1..12 loop
    per := p_year::text || '-' || lpad(m::text,2,'0');
    nxt := (make_date(p_year,m,1) + interval '1 month')::date;
    insert into compliance_tasks(kind,period,title,due_date) values ('pnd1',per,'PND 1 申告・納付（'||per||'分）', make_date(extract(year from nxt)::int, extract(month from nxt)::int, g)) on conflict do nothing; get diagnostics rc = row_count; n := n + rc;
    insert into compliance_tasks(kind,period,title,due_date) values ('sso',per,'SSO 1-10 申告・納付（'||per||'分）', make_date(extract(year from nxt)::int, extract(month from nxt)::int, so)) on conflict do nothing; get diagnostics rc = row_count; n := n + rc;
  end loop;
  cl := make_date(p_year,12,31);
  insert into compliance_tasks(kind,period,title,due_date) values ('closing',p_year::text,p_year||'年度 決算（12/31締め）',cl) on conflict do nothing; get diagnostics rc = row_count; n := n + rc;
  insert into compliance_tasks(kind,period,title,due_date) values ('audit',p_year::text,p_year||'年度 会計監査',(cl + make_interval(months=>am))::date) on conflict do nothing; get diagnostics rc = row_count; n := n + rc;
  insert into compliance_tasks(kind,period,title,due_date) values ('fs_registration',p_year::text,p_year||'年度 財務諸表登録',(cl + make_interval(months=>am))::date) on conflict do nothing; get diagnostics rc = row_count; n := n + rc;
  insert into compliance_tasks(kind,period,title,due_date,note) values ('cit',p_year::text,p_year||'年度 法人税確定申告（税額0でも申告要・TTTP確認）',cl + cd,'電子申告の期限(決算後158日)。紙は150日。') on conflict do nothing; get diagnostics rc = row_count; n := n + rc;
  return n;
end $f$;

-- 給与データから件数・金額を反映
create or replace function public.compliance_sync_payroll() returns int language plpgsql security definer set search_path=public as $f$
declare n int := 0; r record;
begin
  if not public.is_admin() then raise exception 'admin only'; end if;
  for r in select m.ym, count(*) cnt,
      sum(rec.basic+rec.ot1+rec.ot15+rec.ot2+rec.ot3+rec.bonus+rec.attendance+rec.skill+rec.food+rec.gasoline+rec.telephone+rec.accommodation+rec.shift+rec.other_income) inc,
      sum(rec.income_tax) tax, sum(rec.emp_sso+rec.er_sso) sso
    from payroll_months m join payroll_records rec on rec.month_id=m.id group by m.ym loop
    update compliance_tasks set headcount=r.cnt, base_amount=r.inc, amount=r.tax where kind='pnd1' and period=r.ym;
    update compliance_tasks set headcount=r.cnt, base_amount=r.inc, amount=r.sso where kind='sso' and period=r.ym;
    n := n + 1;
  end loop;
  return n;
end $f$;
