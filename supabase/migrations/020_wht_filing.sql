-- 020: WHT 月次申告管理（PND.3 / PND.53）
-- 既存の wht_entries / wht_certificates / wht_rules / 既存の月次集計は変更しない。追加のみ。
-- 申告対象月＝実際の支払日(payment_date)の月。e-Filingへの送信は行わない（記録のみ）。

-- 集計元ビュー（台帳 + 有効な50 Tawi + 連携経費）。RLSは呼び出し元に従う
create or replace view public.wht_filing_src with (security_invoker = true) as
select e.*,
  (select c.cert_no from public.wht_certificates c where c.entry_id = e.id and c.status = 'issued') as cert_no,
  (select c.snapshot from public.wht_certificates c where c.entry_id = e.id and c.status = 'issued') as cert_snap,
  x.id as x_id, x.payment_date as x_payment_date, x.amount_thb as x_amount, x.payment_status as x_status
from public.wht_entries e left join public.expenses x on x.id = e.expense_id;
revoke all on public.wht_filing_src from anon;

-- 確定した申告データ（スナップショット）。更新・削除不可（状態の取消のみ）
create table public.wht_filings (
  id uuid primary key default gen_random_uuid(),
  ym text not null check (ym ~ '^\d{4}-\d{2}$'),
  form text not null check (form in ('pnd3','pnd53')),
  version int not null,
  status text not null default 'finalized' check (status in ('finalized','superseded')),
  snapshot jsonb not null,
  line_count int not null, payee_count int not null, payment_count int not null,
  base_total numeric not null, wht_total numeric not null,
  note text,
  finalized_at timestamptz not null default now(), finalized_by uuid default auth.uid(),
  superseded_at timestamptz, superseded_by uuid, supersede_reason text,
  unique (ym, form, version));
create unique index wht_filing_one_active on public.wht_filings(ym, form) where status = 'finalized';

-- e-Filingでの申告・納付結果の記録（担当者が入力）
create table public.wht_filing_records (
  id uuid primary key default gen_random_uuid(),
  filing_id uuid not null unique references public.wht_filings(id),
  filed_date date, receipt_no text, filed_amount numeric check (filed_amount is null or filed_amount >= 0),
  paid_date date, paid_amount numeric check (paid_amount is null or paid_amount >= 0), pay_method text,
  filing_pdf_path text, receipt_pdf_path text, note text,
  created_at timestamptz not null default now(), created_by uuid default auth.uid(),
  updated_at timestamptz not null default now(), updated_by uuid default auth.uid());

alter table public.wht_filings enable row level security;
alter table public.wht_filing_records enable row level security;
create policy wf_sel on public.wht_filings for select using (public.is_admin());
create policy wfr_sel on public.wht_filing_records for select using (public.is_admin());
-- 書き込みは SECURITY DEFINER 関数のみ

create trigger audit_wfilings after insert or update or delete on public.wht_filings for each row execute function public.payroll_audit_fn();
create trigger audit_wfrecords after insert or update or delete on public.wht_filing_records for each row execute function public.payroll_audit_fn();

create or replace function public.wht_filing_guard_fn() returns trigger language plpgsql as $f$
begin
  if tg_op = 'DELETE' then raise exception '確定した申告データは削除できません（確定を取消すと履歴が残ります）'; end if;
  if new.snapshot is distinct from old.snapshot or new.ym is distinct from old.ym or new.form is distinct from old.form or new.version is distinct from old.version
     or new.line_count is distinct from old.line_count or new.payee_count is distinct from old.payee_count or new.payment_count is distinct from old.payment_count
     or new.base_total is distinct from old.base_total or new.wht_total is distinct from old.wht_total or new.finalized_at is distinct from old.finalized_at
     or new.finalized_by is distinct from old.finalized_by or new.note is distinct from old.note then
    raise exception '確定した申告データの内容は変更できません（確定を取消して再集計してください）';
  end if;
  if old.status = 'superseded' and new.status <> 'superseded' then raise exception '取消済みの確定は戻せません'; end if;
  return new;
end $f$;
create trigger wfiling_guard before update or delete on public.wht_filings for each row execute function public.wht_filing_guard_fn();

create or replace function public.wht_filing_rec_guard_fn() returns trigger language plpgsql as $f$
begin
  if tg_op = 'DELETE' then raise exception '申告・納付の記録は削除できません'; end if;
  if new.filing_id is distinct from old.filing_id then raise exception '記録の対象は変更できません'; end if;
  new.updated_at := now(); new.updated_by := auth.uid();
  return new;
end $f$;
create trigger wfrec_guard before update or delete on public.wht_filing_records for each row execute function public.wht_filing_rec_guard_fn();

-- 集計 + 申告前チェック（読み取りのみ）。確定前の下書きとして使う
create or replace function public.wht_filing_preview(p_ym text, p_form text) returns jsonb
language plpgsql security definer set search_path = public as $f$
declare d1 date; d2 date; iss jsonb; iss2 jsonb; lines jsonb; pays jsonb; tot jsonb; co jsonb; ec int; wc int;
begin
  if not public.is_admin() then raise exception 'admin only'; end if;
  if p_form not in ('pnd3','pnd53') then raise exception '申告区分はPND.3またはPND.53を指定してください'; end if;
  if p_ym !~ '^\d{4}-\d{2}$' then raise exception '対象年月の形式が正しくありません'; end if;
  d1 := to_date(p_ym || '-01', 'YYYY-MM-DD'); d2 := (d1 + interval '1 month')::date;

  -- 申告を妨げるエラー(error) / 軽微な警告(warn)
  select coalesce(jsonb_agg(jsonb_build_object('level', q.lv, 'code', q.cd, 'field', q.fld, 'message', q.msg, 'entry_id', q.id, 'vendor', q.vn, 'payment_date', q.pd) order by (q.lv = 'warn'), q.pd, q.vn, q.cd), '[]'::jsonb) into iss
  from (
    select v.lv, v.cd, v.fld, v.msg, a.id, coalesce(nullif(a.vendor,''), a.payee_name, '(不明)') as vn, a.payment_date as pd
    from public.wht_filing_src a
    cross join lateral (values
      (a.applicable = 'tbd', 'error', 'applicable_tbd', 'WHT対象', 'WHT対象かどうかの判定が未了です（対象／対象外を確定してください）'),
      (a.applicable = 'yes' and a.form is null, 'error', 'form_missing', '申告区分', '申告区分（PND.3/PND.53）が未設定です'),
      (a.applicable = 'yes' and a.payee_type is null, 'error', 'payee_type_missing', '支払先区分', '支払先区分（個人／国内法人）が未設定です'),
      (a.applicable = 'yes' and a.payee_type is not null and a.form is not null and a.form <> case a.payee_type when 'individual' then 'pnd3' when 'domestic_corp' then 'pnd53' else 'pnd54' end,
        'error', 'form_mismatch', '申告区分/支払先区分', '支払先区分と申告区分が一致しません（個人=PND.3、国内法人=PND.53）'),
      (a.applicable = 'yes' and coalesce(a.payee_tax_id,'') !~ '^\d{13}$', 'error', 'tax_id_missing', '支払先Tax ID', '支払先のTax ID（13桁）が未登録または桁数が不正です'),
      (a.applicable = 'yes' and coalesce(trim(a.payee_name),'') = '', 'error', 'name_missing', '支払先正式名称', '支払先の正式名称が未登録です'),
      (a.applicable = 'yes' and coalesce(trim(a.payee_address),'') = '', 'error', 'address_missing', '支払先住所', '支払先の住所が未登録です'),
      (a.applicable = 'yes' and a.income_type is null, 'error', 'income_type_missing', '所得区分', '所得区分が未設定です'),
      (a.applicable = 'yes' and a.rate_pct is null, 'error', 'rate_missing', 'WHT税率', 'WHT税率が未設定です'),
      (a.applicable = 'yes' and (a.base_amount is null or (a.rate_pct is not null and a.wht_amount is null)), 'error', 'amount_missing', 'WHT対象金額', 'WHT対象金額またはWHT額が未計算です'),
      (a.applicable = 'yes' and a.base_amount is not null and a.rate_pct is not null and a.wht_amount is distinct from round(a.base_amount * a.rate_pct / 100, 2),
        'error', 'calc_mismatch', 'WHT額', 'WHT額が「対象金額×税率」の計算結果と一致しません'),
      (a.applicable = 'yes' and a.payment_date > current_date, 'error', 'future_payment_date', '支払日', '支払日が未来日です（未払いの支払いは申告に含められません）'),
      (a.applicable = 'yes' and a.x_id is not null and coalesce(a.x_status,'') <> '支払済', 'error', 'expense_unpaid', '連携経費の支払状況', '連携している経費が「支払済」ではありません（未払いの請求書は申告に含めません）'),
      (a.applicable = 'yes' and a.cert_no is null, 'warn', 'cert_missing', '50 Tawi', '50 Tawi（源泉徴収証明書）が未発行です'),
      (a.applicable = 'yes' and a.cert_no is not null and (
          (a.cert_snap->>'base_amount')::numeric is distinct from a.base_amount or (a.cert_snap->>'rate_pct')::numeric is distinct from a.rate_pct
          or (a.cert_snap->>'wht_amount')::numeric is distinct from a.wht_amount or a.cert_snap->>'form' is distinct from a.form
          or (a.cert_snap->>'payment_date')::date is distinct from a.payment_date),
        'error', 'cert_mismatch', '50 Tawi照合', '発行済み50 Tawi（' || coalesce(a.cert_no,'') || '）の金額・税率・区分・支払日が台帳と一致しません'),
      (a.applicable = 'yes' and coalesce(a.invoice_no,'') <> '' and exists (select 1 from public.wht_entries o where o.id <> a.id and o.applicable = 'yes'
          and coalesce(o.payee_tax_id, lower(o.payee_name)) = coalesce(a.payee_tax_id, lower(a.payee_name)) and o.invoice_no = a.invoice_no and o.base_amount is not distinct from a.base_amount),
        'error', 'duplicate_invoice', '重複', '同じ支払先・請求書番号・金額の支払いが重複して登録されています'),
      (a.applicable = 'yes' and coalesce(a.invoice_no,'') = '' and exists (select 1 from public.wht_entries o where o.id <> a.id and o.applicable = 'yes'
          and coalesce(o.payee_tax_id, lower(o.payee_name)) = coalesce(a.payee_tax_id, lower(a.payee_name)) and o.payment_date is not distinct from a.payment_date and o.base_amount is not distinct from a.base_amount),
        'warn', 'duplicate_possible', '重複', '同じ支払先・支払日・金額の支払いが他にもあります（重複登録でないか確認してください）'),
      (a.applicable = 'yes' and a.x_id is not null and a.x_payment_date is distinct from a.payment_date, 'warn', 'expense_date_mismatch', '支払日', '連携経費の支払日と台帳の支払日が異なります'),
      (a.applicable = 'yes' and a.x_id is not null and a.x_amount is distinct from a.invoice_total, 'warn', 'expense_amount_mismatch', '請求額', '連携経費の金額と台帳の請求額が異なります'),
      (a.applicable = 'yes' and coalesce(a.payee_tax_id,'') ~ '^\d{13}$' and exists (select 1 from public.wht_entries o where o.id <> a.id and o.applicable <> 'no' and o.payee_tax_id = a.payee_tax_id
          and (o.payee_name is distinct from a.payee_name or o.payee_type is distinct from a.payee_type or o.payee_address is distinct from a.payee_address)),
        'warn', 'payee_inconsistent', '支払先情報', '同じTax IDで、名称・住所・支払先区分が異なる登録があります（支払先情報の不整合）'),
      (a.applicable = 'yes' and coalesce(a.payee_tax_id,'') ~ '^\d{13}$' and exists (select 1 from public.wht_entries o where o.id <> a.id and o.applicable <> 'no' and o.payee_name = a.payee_name
          and coalesce(o.payee_tax_id,'') ~ '^\d{13}$' and o.payee_tax_id <> a.payee_tax_id),
        'warn', 'payee_taxid_conflict', '支払先Tax ID', '同じ名称で異なるTax IDの登録があります')
    ) as v(c, lv, cd, fld, msg)
    where v.c and a.payment_date >= d1 and a.payment_date < d2 and a.applicable in ('yes','tbd') and (a.form is null or a.form = p_form)
  ) q;

  -- 支払日が未登録の対象(集計に含まれない)・PND.54(本機能の対象外)
  select coalesce(jsonb_agg(jsonb_build_object('level', 'warn', 'code', t.cd, 'field', t.fld, 'message', t.msg, 'entry_id', t.id, 'vendor', t.vn, 'payment_date', t.pd)), '[]'::jsonb) into iss2
  from (
    select a.id, coalesce(nullif(a.vendor,''), a.payee_name, '(不明)') as vn, a.payment_date as pd, 'payment_date_missing' as cd, '支払日' as fld,
      '支払日が未登録のため、どの月にも集計されていません（未払いなら問題ありません。支払済みなら支払日を登録してください）' as msg
    from public.wht_filing_src a where a.applicable = 'yes' and a.payment_date is null and (a.form is null or a.form = p_form)
    union all
    select a.id, coalesce(nullif(a.vendor,''), a.payee_name, '(不明)'), a.payment_date, 'out_of_scope_pnd54', '申告区分',
      'PND.54（海外法人）は本機能の対象外です。別途対応が必要です（この集計には含まれません）'
    from public.wht_filing_src a where a.applicable = 'yes' and a.form = 'pnd54' and a.payment_date >= d1 and a.payment_date < d2
  ) t;
  iss := iss || iss2;

  -- 申告明細: 支払先 × 所得区分 × 税率 ごとに集計（異なる区分・税率は別行）
  select coalesce(jsonb_agg(g.l order by g.l->>'payee_name', g.l->>'income_type', (g.l->>'rate_pct')::numeric), '[]'::jsonb) into lines from (
    select jsonb_build_object('payee_key', z.k, 'payee_tax_id', max(z.payee_tax_id), 'payee_name', max(coalesce(z.payee_name, z.vendor)), 'payee_address', max(z.payee_address),
      'income_type', z.income_type, 'rate_pct', z.rate_pct,
      'description', string_agg(distinct coalesce(nullif(z.description,''), nullif(z.income_note,'')), ' / '),
      'count', count(*), 'base_amount', sum(coalesce(z.base_amount, 0)), 'wht_amount', sum(coalesce(z.wht_amount, 0)),
      'first_payment_date', min(z.payment_date), 'last_payment_date', max(z.payment_date)) as l
    from (select s.*, coalesce(nullif(s.payee_tax_id,''), 'name:' || lower(coalesce(s.payee_name, s.vendor, ''))) as k
          from public.wht_filing_src s where s.applicable = 'yes' and s.form = p_form and s.payment_date >= d1 and s.payment_date < d2) z
    group by z.k, z.income_type, z.rate_pct
  ) g;

  -- 支払明細
  select coalesce(jsonb_agg(jsonb_build_object('entry_id', s.id, 'payee_key', coalesce(nullif(s.payee_tax_id,''), 'name:' || lower(coalesce(s.payee_name, s.vendor, ''))),
      'payee_tax_id', s.payee_tax_id, 'payee_name', coalesce(s.payee_name, s.vendor), 'vendor', s.vendor, 'payee_address', s.payee_address, 'payment_date', s.payment_date,
      'income_type', s.income_type, 'income_note', s.income_note, 'description', s.description, 'invoice_no', s.invoice_no, 'invoice_date', s.invoice_date,
      'rate_pct', s.rate_pct, 'base_amount', s.base_amount, 'wht_amount', s.wht_amount, 'net_payment', s.net_payment, 'cert_no', s.cert_no)
    order by coalesce(s.payee_name, s.vendor), s.income_type, s.payment_date), '[]'::jsonb) into pays
  from public.wht_filing_src s where s.applicable = 'yes' and s.form = p_form and s.payment_date >= d1 and s.payment_date < d2;

  select jsonb_build_object('count', count(*), 'payees', count(distinct coalesce(nullif(s.payee_tax_id,''), 'name:' || lower(coalesce(s.payee_name, s.vendor, '')))),
      'base', coalesce(sum(s.base_amount), 0), 'wht', coalesce(sum(s.wht_amount), 0)) into tot
  from public.wht_filing_src s where s.applicable = 'yes' and s.form = p_form and s.payment_date >= d1 and s.payment_date < d2;

  select jsonb_build_object('name_th', c.name_th, 'name_en', c.name_en, 'tax_id', c.tax_id) into co from public.payroll_company c where c.id = 1;

  select count(*) filter (where e->>'level' = 'error'), count(*) filter (where e->>'level' = 'warn') into ec, wc from jsonb_array_elements(iss) e;

  return jsonb_build_object('ym', p_ym, 'form', p_form, 'company', coalesce(co, '{}'::jsonb), 'lines', lines, 'payments', pays, 'totals', tot,
    'issues', iss, 'error_count', ec, 'warn_count', wc, 'generated_at', now());
end $f$;

-- 確定: エラーが1件でも残っていれば確定できない。その時点のデータをスナップショットとして保存
create or replace function public.wht_filing_finalize(p_ym text, p_form text, p_note text default null) returns public.wht_filings
language plpgsql security definer set search_path = public as $f$
declare pv jsonb; v int; r public.wht_filings;
begin
  if not public.is_admin() then raise exception 'admin only'; end if;
  perform pg_advisory_xact_lock(hashtext('wht_filing:' || p_ym || ':' || p_form));
  if exists (select 1 from wht_filings where ym = p_ym and form = p_form and status = 'finalized') then
    raise exception 'この月・区分は既に確定済みです。修正する場合は「確定を取消して再集計」を行ってください';
  end if;
  pv := wht_filing_preview(p_ym, p_form);
  if (pv->>'error_count')::int > 0 then raise exception '申告を妨げるエラーが % 件あります。エラーを解消してから確定してください', pv->>'error_count'; end if;
  if (pv->'totals'->>'count')::int = 0 then raise exception '対象の支払いがありません（対象なしの場合の申告要否は未確認のため、確定できません）'; end if;
  select coalesce(max(version), 0) + 1 into v from wht_filings where ym = p_ym and form = p_form;
  insert into wht_filings(ym, form, version, snapshot, line_count, payee_count, payment_count, base_total, wht_total, note)
  values (p_ym, p_form, v, pv, jsonb_array_length(pv->'lines'), (pv->'totals'->>'payees')::int, (pv->'totals'->>'count')::int,
          (pv->'totals'->>'base')::numeric, (pv->'totals'->>'wht')::numeric, nullif(trim(coalesce(p_note, '')), ''))
  returning * into r;
  return r;
end $f$;

-- 確定の取消（修正のための再集計）。理由必須。旧スナップショットと申告・納付記録は残る
create or replace function public.wht_filing_reopen(p_filing uuid, p_reason text) returns void
language plpgsql security definer set search_path = public as $f$
begin
  if not public.is_admin() then raise exception 'admin only'; end if;
  if coalesce(trim(p_reason), '') = '' then raise exception '取消の理由を入力してください'; end if;
  update wht_filings set status = 'superseded', superseded_at = now(), superseded_by = auth.uid(), supersede_reason = p_reason where id = p_filing and status = 'finalized';
  if not found then raise exception '確定済みの申告データが見つかりません'; end if;
end $f$;

-- 申告・納付結果の記録（e-Filingでの実施結果を担当者が入力）
create or replace function public.wht_filing_record_save(p_filing uuid, p_filed_date date, p_receipt_no text, p_filed_amount numeric, p_paid_date date, p_paid_amount numeric,
  p_pay_method text, p_filing_pdf text, p_receipt_pdf text, p_note text) returns public.wht_filing_records
language plpgsql security definer set search_path = public as $f$
declare f public.wht_filings; r public.wht_filing_records;
begin
  if not public.is_admin() then raise exception 'admin only'; end if;
  select * into f from wht_filings where id = p_filing;
  if not found then raise exception '確定済みの申告データが見つかりません'; end if;
  if f.status <> 'finalized' then raise exception '取消済みの確定には記録できません。現在の確定に記録してください'; end if;
  if (p_filed_date is null) <> (p_filed_amount is null) then raise exception '申告日と申告金額は両方入力してください'; end if;
  if (p_paid_date is null) <> (p_paid_amount is null) then raise exception '納付日と納付金額は両方入力してください'; end if;
  if p_filed_date is null and (coalesce(p_receipt_no,'') <> '' or p_filing_pdf is not null) then raise exception '申告受付番号・申告書PDFを登録するには申告日と申告金額を入力してください'; end if;
  if p_filed_date > current_date or p_paid_date > current_date then raise exception '申告日・納付日に未来日は入力できません'; end if;
  insert into wht_filing_records(filing_id, filed_date, receipt_no, filed_amount, paid_date, paid_amount, pay_method, filing_pdf_path, receipt_pdf_path, note)
  values (p_filing, p_filed_date, nullif(trim(coalesce(p_receipt_no,'')), ''), p_filed_amount, p_paid_date, p_paid_amount, nullif(trim(coalesce(p_pay_method,'')), ''), p_filing_pdf, p_receipt_pdf, nullif(trim(coalesce(p_note,'')), ''))
  on conflict (filing_id) do update set filed_date = excluded.filed_date, receipt_no = excluded.receipt_no, filed_amount = excluded.filed_amount, paid_date = excluded.paid_date,
    paid_amount = excluded.paid_amount, pay_method = excluded.pay_method, filing_pdf_path = coalesce(excluded.filing_pdf_path, wht_filing_records.filing_pdf_path),
    receipt_pdf_path = coalesce(excluded.receipt_pdf_path, wht_filing_records.receipt_pdf_path), note = excluded.note
  returning * into r;
  return r;
end $f$;

revoke execute on function public.wht_filing_preview(text, text) from public, anon;
revoke execute on function public.wht_filing_finalize(text, text, text) from public, anon;
revoke execute on function public.wht_filing_reopen(uuid, text) from public, anon;
revoke execute on function public.wht_filing_record_save(uuid, date, text, numeric, date, numeric, text, text, text, text) from public, anon;
grant execute on function public.wht_filing_preview(text, text) to authenticated;
grant execute on function public.wht_filing_finalize(text, text, text) to authenticated;
grant execute on function public.wht_filing_reopen(uuid, text) to authenticated;
grant execute on function public.wht_filing_record_save(uuid, date, text, numeric, date, numeric, text, text, text, text) to authenticated;
