-- 2段階確定: 給与確定(データ固定・本人表示) と 月次完了(申告・納付)。前提未達はDB側で拒否する。
alter table public.payroll_months
  add column if not exists checks jsonb not null default '{}'::jsonb,
  add column if not exists completed_at timestamptz,
  add column if not exists completed_by uuid;

create or replace function public.payroll_lock_fn() returns trigger language plpgsql as $f$
declare st text; mid uuid; skip text[] := array['updated_at','updated_by','pnd_due','sso_due','checks','completed_at','completed_by'];
begin
  if tg_table_name = 'payroll_records' then
    mid := case when tg_op = 'DELETE' then old.month_id else new.month_id end;
    select status into st from public.payroll_months where id = mid;
    if st = 'finalized' then raise exception '確定済みの月の給与データは変更できません'; end if;
  elsif tg_table_name = 'payroll_months' and tg_op = 'UPDATE' then
    if old.status = 'finalized' and new.status <> 'finalized' then raise exception '確定済みの月を作業中に戻すことはできません'; end if;
    if old.status = 'finalized' and new.status = 'finalized' then
      if (to_jsonb(new) - skip) is distinct from (to_jsonb(old) - skip) then raise exception '確定済みの月は変更できません'; end if;
      if old.completed_at is not null and (new.completed_at is distinct from old.completed_at or new.checks is distinct from old.checks) then raise exception '月次完了済みのため変更できません'; end if;
    end if;
  end if;
  return coalesce(new, old);
end $f$;

create or replace function public.payroll_gate_fn() returns trigger language plpgsql as $f$
declare miss text[] := '{}'; t text;
begin
  if new.status = 'finalized' and old.status <> 'finalized' then
    if coalesce(new.checks->>'data_checked','') <> 'true' then miss := miss || '給与データの確認'; end if;
    if coalesce(new.checks->>'report_signed','') <> 'true' then miss := miss || 'Salary Reportの署名・返却'; end if;
    foreach t in array array['payslip','pnd1p1','pnd1p2','salary_report','sso1','sso2'] loop
      if not exists (select 1 from public.payroll_documents d where d.month_id = new.id and d.is_latest and d.doc_type = t) then miss := miss || ('書類未保存:' || t); end if;
    end loop;
    if exists (select 1 from public.payroll_documents d where d.month_id = new.id and d.is_latest and d.review_status <> 'reviewed') then miss := miss || '書類の確認が未完了'; end if;
    if array_length(miss,1) > 0 then raise exception '給与を確定できません。未完了: %', array_to_string(miss, ' / '); end if;
    new.finalized_at := coalesce(new.finalized_at, now()); new.finalized_by := auth.uid();
  end if;
  if new.completed_at is not null and old.completed_at is null then
    if new.status <> 'finalized' then raise exception '給与確定前に月次完了にはできません'; end if;
    foreach t in array array['pnd1p1','pnd1p2'] loop
      if not exists (select 1 from public.payroll_documents d where d.month_id = new.id and d.is_latest and d.doc_type = t and d.filed_at is not null) then miss := miss || ('PND1未申告:' || t); end if;
    end loop;
    foreach t in array array['sso1','sso2'] loop
      if not exists (select 1 from public.payroll_documents d where d.month_id = new.id and d.is_latest and d.doc_type = t and d.filed_at is not null) then miss := miss || ('SSO未申告:' || t); end if;
    end loop;
    if not exists (select 1 from public.payroll_documents d where d.month_id = new.id and d.is_latest and d.doc_type in ('sso1','sso2') and d.paid_at is not null) then miss := miss || 'SSO納付日が未入力'; end if;
    if array_length(miss,1) > 0 then raise exception '月次を完了できません。未完了: %', array_to_string(miss, ' / '); end if;
    new.completed_by := auth.uid();
  end if;
  return new;
end $f$;

drop trigger if exists gate_months on public.payroll_months;
create trigger gate_months before update on public.payroll_months for each row execute function public.payroll_gate_fn();
