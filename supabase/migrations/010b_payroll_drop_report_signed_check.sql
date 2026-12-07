-- 010b: 010の「Salary Report署名・返却」チェックを廃止（本番DBには適用済み。010の関数を置き換える）
create or replace function public.payroll_gate_fn() returns trigger language plpgsql as $f$
declare miss text[] := '{}'; t text;
begin
  if new.status = 'finalized' and old.status <> 'finalized' then
    if coalesce(new.checks->>'data_checked','') <> 'true' then miss := miss || '給与データの確認'; end if;
    foreach t in array array['payslip','pnd1p1','pnd1p2','salary_report','sso1','sso2'] loop
      if not exists (select 1 from public.payroll_documents d where d.month_id = new.id and d.is_latest and d.doc_type = t) then miss := miss || ('書類未保存:' || t); end if;
    end loop;
    if exists (select 1 from public.payroll_documents d where d.month_id = new.id and d.is_latest and d.review_status <> 'reviewed') then miss := miss || '書類の確認が未完了'; end if;
    if array_length(miss,1) > 0 then raise exception '給与を確定できません。未完了: %', array_to_string(miss, ' / '); end if;
    new.finalized_at := coalesce(new.finalized_at, now()); new.finalized_by := auth.uid();
  end if;
  if new.completed_at is not null and old.completed_at is null then
    if new.status <> 'finalized' then raise exception '給与確定前に月次完了にはできません'; end if;
    foreach t in array array['pnd1p1','pnd1p2','sso1','sso2'] loop
      if not exists (select 1 from public.payroll_documents d where d.month_id = new.id and d.is_latest and d.doc_type = t and d.filed_at is not null) then miss := miss || ('未申告:' || t); end if;
    end loop;
    if not exists (select 1 from public.payroll_documents d where d.month_id = new.id and d.is_latest and d.doc_type in ('sso1','sso2') and d.paid_at is not null) then miss := miss || 'SSO納付日が未入力'; end if;
    if array_length(miss,1) > 0 then raise exception '月次を完了できません。未完了: %', array_to_string(miss, ' / '); end if;
    new.completed_by := auth.uid();
  end if;
  return new;
end $f$;
