-- 015: 仕訳エンジン（仕訳帳・仕訳明細・変更履歴・自動生成）。本番DBには適用済み。既存テーブルは変更しない。管理者のみ。
-- 書き込みはSECURITY DEFINER関数のみ（RLSは参照のみ）。仕訳は元データのスナップショットを保持するため、経費を月次削除しても残る。
create table if not exists public.acc_journal_counters (year int primary key, last_no int not null default 0);
create table if not exists public.acc_journals (
  id uuid primary key default gen_random_uuid(),
  journal_no text not null unique,
  entry_date date not null,
  fiscal_year int not null,
  source_type text not null check (source_type in ('expense_accrual','expense_payment','payroll','funding','bank_fee','salary_payment','manual','adjustment')),
  source_ref text,
  source_key text unique,
  description text,
  snapshot jsonb,
  is_auto boolean not null default false,
  needs_review boolean not null default false,
  review_note text,
  reviewed_at timestamptz, reviewed_by uuid,
  stale boolean not null default false,
  edited boolean not null default false,
  status text not null default 'posted' check (status in ('posted','void')),
  void_reason text, voided_at timestamptz, voided_by uuid,
  created_at timestamptz not null default now(), created_by uuid default auth.uid()
);
create index if not exists acc_journals_date on public.acc_journals(entry_date);
create table if not exists public.acc_lines (
  id uuid primary key default gen_random_uuid(),
  journal_id uuid not null references public.acc_journals(id),
  line_no int not null,
  account_id uuid not null references public.acc_accounts(id),
  debit numeric not null default 0 check (debit >= 0),
  credit numeric not null default 0 check (credit >= 0),
  memo text,
  check ((debit > 0) <> (credit > 0))
);
create index if not exists acc_lines_journal on public.acc_lines(journal_id);
create index if not exists acc_lines_account on public.acc_lines(account_id);
create table if not exists public.acc_journal_history (
  id uuid primary key default gen_random_uuid(),
  journal_id uuid not null references public.acc_journals(id),
  changed_at timestamptz not null default now(), changed_by uuid default auth.uid(),
  action text not null, reason text, before jsonb, after jsonb
);
create table if not exists public.acc_payment_map (
  payment_method text primary key,
  account_id uuid not null references public.acc_accounts(id),
  note text, updated_at timestamptz default now(), updated_by uuid default auth.uid()
);
insert into public.acc_payment_map(payment_method, account_id, note)
select v.m, a.id, v.n from (values
 ('銀行振込','1020','銀行預金から支払'),('現金','1010','現金から支払'),('個人立替','2090','従業員の立替。精算まで「その他未払」（精算は手入力の仕訳で処理）')
) v(m,c,n) join public.acc_accounts a on a.code = v.c on conflict (payment_method) do nothing;
alter table public.acc_journal_counters enable row level security;
alter table public.acc_journals enable row level security;
alter table public.acc_lines enable row level security;
alter table public.acc_journal_history enable row level security;
alter table public.acc_payment_map enable row level security;
do $$ declare t text; begin
  foreach t in array array['acc_journal_counters','acc_journals','acc_lines','acc_journal_history'] loop
    execute format('drop policy if exists %I on public.%I', t||'_sel', t);
    execute format('create policy %I on public.%I for select to authenticated using (public.is_admin())', t||'_sel', t);
  end loop;
  execute 'drop policy if exists acc_payment_map_admin on public.acc_payment_map';
  execute 'create policy acc_payment_map_admin on public.acc_payment_map for all to authenticated using (public.is_admin()) with check (public.is_admin())';
end $$;
create or replace function public.acc_direct_guard_fn() returns trigger language plpgsql as $$
begin
  if coalesce(current_setting('app.acc', true),'0') <> '1' then raise exception '仕訳は専用の機能からのみ変更できます'; end if;
  if tg_op = 'DELETE' then return old; end if; return new;
end $$;
drop trigger if exists acc_journals_guard on public.acc_journals;
create trigger acc_journals_guard before update or delete on public.acc_journals for each row execute function public.acc_direct_guard_fn();
drop trigger if exists acc_lines_guard on public.acc_lines;
create trigger acc_lines_guard before update or delete on public.acc_lines for each row execute function public.acc_direct_guard_fn();
create or replace function public.acc_history_guard_fn() returns trigger language plpgsql as $$ begin raise exception '変更履歴は変更・削除できません'; end $$;
drop trigger if exists acc_history_guard on public.acc_journal_history;
create trigger acc_history_guard before update or delete on public.acc_journal_history for each row execute function public.acc_history_guard_fn();
drop trigger if exists acc_journals_audit on public.acc_journals;
create trigger acc_journals_audit after insert or update or delete on public.acc_journals for each row execute function public.payroll_audit_fn();
create or replace function public.acc_account_guard_fn() returns trigger language plpgsql as $$
begin
  if tg_op = 'DELETE' then raise exception '勘定科目は削除できません。無効にしてください'; end if;
  if tg_op = 'UPDATE' and new.type is distinct from old.type and (exists (select 1 from public.acc_item_map m where m.account_id = old.id) or exists (select 1 from public.acc_lines l where l.account_id = old.id)) then
    raise exception '使用中の勘定科目は区分を変更できません';
  end if;
  return new;
end $$;
create or replace function public.acc__open_period(d date) returns int language plpgsql stable as $$
declare p record;
begin
  select * into p from public.acc_periods where d between start_date and end_date;
  if not found then raise exception '会計年度が未登録です（%）', d; end if;
  if p.status <> 'open' then raise exception '会計年度 % は確定済みのため変更できません', p.fiscal_year; end if;
  return p.fiscal_year;
end $$;
create or replace function public.acc__snap(jid uuid) returns jsonb language sql stable as $$
  select jsonb_build_object('journal', to_jsonb(j), 'lines', coalesce((select jsonb_agg(to_jsonb(x) order by x.line_no) from public.acc_lines x where x.journal_id = j.id), '[]'::jsonb)) from public.acc_journals j where j.id = jid
$$;
create or replace function public.acc__lines_insert(jid uuid, p_lines jsonb) returns void language plpgsql as $$
declare l jsonb; d numeric := 0; c numeric := 0; i int := 0; a record; dv numeric; cv numeric;
begin
  for l in select * from jsonb_array_elements(p_lines) loop
    dv := round(coalesce((l->>'debit')::numeric,0),2); cv := round(coalesce((l->>'credit')::numeric,0),2);
    if dv = 0 and cv = 0 then continue; end if;
    if dv < 0 or cv < 0 or (dv > 0 and cv > 0) then raise exception '借方・貸方の金額が不正です'; end if;
    select * into a from public.acc_accounts where code = l->>'account_code';
    if not found then raise exception '勘定科目が見つかりません: %', l->>'account_code'; end if;
    if not a.is_active then raise exception '無効な勘定科目には仕訳できません: % %', a.code, a.name_en; end if;
    i := i + 1; d := d + dv; c := c + cv;
    insert into public.acc_lines(journal_id, line_no, account_id, debit, credit, memo) values (jid, i, a.id, dv, cv, l->>'memo');
  end loop;
  if i < 2 or d <= 0 or d <> c then raise exception '借方と貸方が一致しません（借方 %、貸方 %）', d, c; end if;
end $$;
create or replace function public.acc__post(p_date date, p_type text, p_ref text, p_key text, p_desc text, p_snap jsonb, p_lines jsonb, p_auto boolean, p_review boolean, p_note text) returns uuid
language plpgsql security definer set search_path = public as $$
declare fy int; jid uuid; n int; ex uuid;
begin
  if p_key is not null then select id into ex from acc_journals where source_key = p_key; if found then return ex; end if; end if;
  fy := acc__open_period(p_date);
  perform set_config('app.acc','1',true);
  insert into acc_journal_counters(year,last_no) values (fy,0) on conflict do nothing;
  update acc_journal_counters set last_no = last_no + 1 where year = fy returning last_no into n;
  insert into acc_journals(journal_no, entry_date, fiscal_year, source_type, source_ref, source_key, description, snapshot, is_auto, needs_review, review_note)
  values ('J-' || fy || '-' || lpad(n::text, 6, '0'), p_date, fy, p_type, p_ref, p_key, p_desc, p_snap, p_auto, p_review, p_note) returning id into jid;
  perform acc__lines_insert(jid, p_lines);
  insert into acc_journal_history(journal_id, action, after) values (jid, 'create', acc__snap(jid));
  perform set_config('app.acc','0',true);
  return jid;
end $$;
revoke all on function public.acc__post(date,text,text,text,text,jsonb,jsonb,boolean,boolean,text) from public, anon, authenticated;
create or replace function public.acc__auto(p_dry boolean, p_date date, p_type text, p_ref text, p_key text, p_desc text, p_snap jsonb, p_lines jsonb, p_review boolean, p_note text) returns text
language plpgsql security definer set search_path = public as $$
declare ex record;
begin
  select * into ex from acc_journals where source_key = p_key;
  if found then
    if ex.status = 'posted' and ex.snapshot is distinct from p_snap and not ex.stale then
      if not p_dry then perform set_config('app.acc','1',true); update acc_journals set stale = true where id = ex.id; perform set_config('app.acc','0',true); end if;
      return 'stale';
    end if;
    return 'exists';
  end if;
  if p_dry then
    begin perform acc__open_period(p_date); exception when others then return 'error:' || sqlerrm; end;
    return 'would';
  end if;
  begin
    perform acc__post(p_date, p_type, p_ref, p_key, p_desc, p_snap, p_lines, true, p_review, p_note);
    return 'created';
  exception when others then
    perform set_config('app.acc','0',true);
    return 'error:' || sqlerrm;
  end;
end $$;
revoke all on function public.acc__auto(boolean,date,text,text,text,text,jsonb,jsonb,boolean,text) from public, anon, authenticated;
create or replace function public.acc_generate(p_dry boolean default false) returns jsonb
language plpgsql security definer set search_path = public as $$
declare lo date; hi date; e record; mp record; pr record; r record; t record;
  cnt jsonb := jsonb_build_object('created',0,'would',0,'exists',0,'stale',0,'errors',0); skipped jsonb := '[]'::jsonb;
  res text; snap jsonb; lines jsonb; payacc text; wht numeric; k text; gross numeric; net numeric; bankcode text; fcode text;
begin
  if not public.is_admin() then raise exception 'admin only'; end if;
  select min(start_date), max(end_date) into lo, hi from acc_periods where status = 'open';
  if lo is null then return jsonb_build_object('error','未確定の会計年度がありません'); end if;
  for e in select * from expenses where expense_date between lo and hi order by expense_date, created_at loop
    k := 'exp:' || e.id;
    select m.cpa_status, a.code, a.type, a.name_en into mp from acc_item_map m join acc_accounts a on a.id = m.account_id where m.item_code = e.item_code;
    if e.item_code is null or mp.code is null then skipped := skipped || jsonb_build_array(jsonb_build_object('key',k,'date',e.expense_date,'vendor',e.vendor,'amount',e.amount_thb,'reason','費目が未設定、または勘定科目にマッピングされていません')); continue; end if;
    if mp.type in ('equity','revenue') then skipped := skipped || jsonb_build_array(jsonb_build_object('key',k,'date',e.expense_date,'vendor',e.vendor,'amount',e.amount_thb,'reason','資金受入・収益の費目は経費として仕訳しません（資金管理で記録）')); continue; end if;
    if coalesce(e.amount_thb,0) <= 0 then continue; end if;
    snap := jsonb_build_object('expense_id', e.id, 'expense_date', e.expense_date, 'item_code', e.item_code, 'category', e.category, 'vendor', e.vendor, 'description', e.description, 'amount_thb', e.amount_thb,
      'payment_method', e.payment_method, 'payment_status', e.payment_status, 'payment_date', e.payment_date, 'receipt_path', e.receipt_path, 'receipt_no', e.receipt_no, 'has_receipt', e.has_receipt, 'advanced_by', e.advanced_by);
    lines := jsonb_build_array(jsonb_build_object('account_code', mp.code, 'debit', e.amount_thb, 'memo', coalesce(e.vendor,'') || ' ' || coalesce(e.description,'')), jsonb_build_object('account_code','2010','credit', e.amount_thb));
    res := acc__auto(p_dry, e.expense_date, 'expense_accrual', e.id::text, k || ':accr', '経費計上 ' || coalesce(e.vendor,'') || ' ' || coalesce(e.description,''), snap, lines, not coalesce(e.has_receipt,false), case when coalesce(e.has_receipt,false) then null else '領収書が未添付' end);
    if res like 'error:%' then cnt := jsonb_set(cnt,'{errors}', to_jsonb((cnt->>'errors')::int + 1)); skipped := skipped || jsonb_build_array(jsonb_build_object('key',k,'date',e.expense_date,'vendor',e.vendor,'amount',e.amount_thb,'reason',substr(res,7))); else cnt := jsonb_set(cnt, array[res], to_jsonb((cnt->>res)::int + 1)); end if;
    if e.payment_status = '支払済' then
      if e.payment_date is null then skipped := skipped || jsonb_build_array(jsonb_build_object('key',k,'date',e.expense_date,'vendor',e.vendor,'amount',e.amount_thb,'reason','支払済ですが支払日が未入力です')); continue; end if;
      if e.payment_date not between lo and hi then skipped := skipped || jsonb_build_array(jsonb_build_object('key',k,'date',e.payment_date,'vendor',e.vendor,'amount',e.amount_thb,'reason','支払日が会計期間外です')); continue; end if;
      select a.code into payacc from acc_payment_map p join acc_accounts a on a.id = p.account_id where p.payment_method = e.payment_method;
      if payacc is null then skipped := skipped || jsonb_build_array(jsonb_build_object('key',k,'date',e.payment_date,'vendor',e.vendor,'amount',e.amount_thb,'reason','支払方法「' || e.payment_method || '」の勘定科目が未設定です（支払方法マッピング）')); continue; end if;
      select wht_amount into wht from wht_entries where expense_id = e.id and applicable = 'yes' and wht_amount is not null order by created_at limit 1;
      wht := coalesce(wht, 0);
      if wht > e.amount_thb then wht := 0; end if;
      snap := snap || jsonb_build_object('wht_amount', wht);
      lines := jsonb_build_array(jsonb_build_object('account_code','2010','debit', e.amount_thb), jsonb_build_object('account_code', payacc, 'credit', e.amount_thb - wht, 'memo', coalesce(e.payment_method,'')));
      if wht > 0 then lines := lines || jsonb_build_array(jsonb_build_object('account_code','2030','credit', wht, 'memo','源泉徴収税(WHT)')); end if;
      res := acc__auto(p_dry, e.payment_date, 'expense_payment', e.id::text, k || ':pay', '経費支払 ' || coalesce(e.vendor,'') || ' ' || coalesce(e.description,''), snap, lines, e.payment_method not in ('銀行振込','現金'), case when e.payment_method not in ('銀行振込','現金') then '支払方法の会計処理を確認してください' else null end);
      if res like 'error:%' then cnt := jsonb_set(cnt,'{errors}', to_jsonb((cnt->>'errors')::int + 1)); skipped := skipped || jsonb_build_array(jsonb_build_object('key',k || ':pay','date',e.payment_date,'vendor',e.vendor,'amount',e.amount_thb,'reason',substr(res,7))); else cnt := jsonb_set(cnt, array[res], to_jsonb((cnt->>res)::int + 1)); end if;
    end if;
  end loop;
  for pr in select * from payroll_months where status = 'finalized' and not is_sample order by ym loop
    select coalesce(sum(basic+ot1+ot15+ot2+ot3+bonus+attendance+skill+food+gasoline+telephone+accommodation+shift+other_income),0) g, coalesce(sum(late),0) l, coalesce(sum(income_tax),0) tax, coalesce(sum(emp_sso),0) esso, coalesce(sum(er_sso),0) rsso,
           coalesce(sum(prov_fund+student_loan+ewf+other_ded),0) oth, count(*) n into r from payroll_records where month_id = pr.id;
    k := 'pay:' || pr.ym;
    if r.n = 0 then continue; end if;
    if pr.pay_date not between lo and hi then skipped := skipped || jsonb_build_array(jsonb_build_object('key',k,'date',pr.pay_date,'reason','給与支払日が会計期間外です')); continue; end if;
    gross := r.g - r.l; net := gross - r.tax - r.esso - r.oth;
    snap := jsonb_build_object('ym', pr.ym, 'pay_date', pr.pay_date, 'headcount', r.n, 'gross', r.g, 'late', r.l, 'income_tax', r.tax, 'emp_sso', r.esso, 'er_sso', r.rsso, 'other_deductions', r.oth, 'net', net, 'finalized_at', pr.finalized_at);
    lines := jsonb_build_array(jsonb_build_object('account_code','5010','debit', gross, 'memo','給与・手当（遅刻控除後）'), jsonb_build_object('account_code','5020','debit', r.rsso, 'memo','会社負担SSO'),
      jsonb_build_object('account_code','2030','credit', r.tax, 'memo','PND1 源泉所得税'), jsonb_build_object('account_code','2040','credit', r.esso + r.rsso, 'memo','SSO（従業員＋会社）'),
      jsonb_build_object('account_code','2090','credit', r.oth, 'memo','積立金・ローン・その他控除'), jsonb_build_object('account_code','2020','credit', net, 'memo','未払給与（手取り）'));
    res := acc__auto(p_dry, pr.pay_date, 'payroll', pr.ym, k, '給与 ' || pr.ym, snap, lines, true, '給与の仕訳方針（費用・預り金・未払の区分）は現地CPA未確認');
    if res like 'error:%' then cnt := jsonb_set(cnt,'{errors}', to_jsonb((cnt->>'errors')::int + 1)); skipped := skipped || jsonb_build_array(jsonb_build_object('key',k,'date',pr.pay_date,'reason',substr(res,7))); else cnt := jsonb_set(cnt, array[res], to_jsonb((cnt->>res)::int + 1)); end if;
  end loop;
  for t in select f.*, b.kind bkind from fund_transfers f left join bank_accounts b on b.id = f.bank_account_id where f.status = 'received' order by f.receipt_date loop
    k := 'fund:' || t.id;
    if t.receipt_date not between lo and hi then skipped := skipped || jsonb_build_array(jsonb_build_object('key',k,'date',t.receipt_date,'amount',t.amount_received_thb,'reason','入金日が会計期間外です（期首残高で管理）')); continue; end if;
    bankcode := case when t.bkind = 'cash' then '1010' else '1020' end;
    select a.code into fcode from acc_accounts a where a.id = t.acc_account_id; fcode := coalesce(fcode, '3010');
    snap := jsonb_build_object('transfer_id', t.id, 'status', t.status, 'receipt_date', t.receipt_date, 'amount_received_thb', t.amount_received_thb, 'remittance_fee_thb', t.remittance_fee_thb, 'thb_equivalent', t.thb_equivalent, 'fx_diff_thb', t.fx_diff_thb, 'acc_account', fcode, 'evidence_path', t.evidence_path);
    lines := jsonb_build_array(jsonb_build_object('account_code', bankcode, 'debit', t.amount_received_thb, 'memo','親会社からの入金'), jsonb_build_object('account_code', fcode, 'credit', t.amount_received_thb + coalesce(t.remittance_fee_thb,0), 'memo','資金受入（売上ではない）'));
    if coalesce(t.remittance_fee_thb,0) > 0 then lines := lines || jsonb_build_array(jsonb_build_object('account_code','5510','debit', t.remittance_fee_thb, 'memo','送金手数料（途中控除分）')); end if;
    res := acc__auto(p_dry, t.receipt_date, 'funding', t.id::text, k, '親会社からの資金受入 ' || coalesce(t.source_name,''), snap, lines, true,
      case when t.acc_account_id is null then '資金受入の勘定区分は未確定のため暫定的に「Head Office Funding」へ計上。現地CPA確認後に確定してください' else '資金受入の勘定区分・為替差額と手数料の処理は現地CPA確認事項' end);
    if res like 'error:%' then cnt := jsonb_set(cnt,'{errors}', to_jsonb((cnt->>'errors')::int + 1)); skipped := skipped || jsonb_build_array(jsonb_build_object('key',k,'date',t.receipt_date,'reason',substr(res,7))); else cnt := jsonb_set(cnt, array[res], to_jsonb((cnt->>res)::int + 1)); end if;
  end loop;
  for t in select x.*, b.kind bkind from bank_transactions x join bank_accounts b on b.id = x.bank_account_id where x.status = 'posted' and x.direction = 'out' and x.tx_type in ('bank_fee','salary') order by x.tx_date loop
    k := 'btx:' || t.id;
    if t.tx_date not between lo and hi then continue; end if;
    bankcode := case when t.bkind = 'cash' then '1010' else '1020' end;
    snap := jsonb_build_object('bank_tx_id', t.id, 'tx_date', t.tx_date, 'amount_thb', t.amount_thb, 'tx_type', t.tx_type, 'description', t.description, 'counterparty', t.counterparty, 'ref_no', t.ref_no, 'status', t.status);
    lines := jsonb_build_array(jsonb_build_object('account_code', case when t.tx_type = 'bank_fee' then '5510' else '2020' end, 'debit', t.amount_thb, 'memo', t.description), jsonb_build_object('account_code', bankcode, 'credit', t.amount_thb));
    res := acc__auto(p_dry, t.tx_date, case when t.tx_type = 'bank_fee' then 'bank_fee' else 'salary_payment' end, t.id::text, k, case when t.tx_type = 'bank_fee' then '銀行手数料 ' else '給与支払 ' end || coalesce(t.description,''), snap, lines, false, null);
    if res like 'error:%' then cnt := jsonb_set(cnt,'{errors}', to_jsonb((cnt->>'errors')::int + 1)); skipped := skipped || jsonb_build_array(jsonb_build_object('key',k,'date',t.tx_date,'amount',t.amount_thb,'reason',substr(res,7))); else cnt := jsonb_set(cnt, array[res], to_jsonb((cnt->>res)::int + 1)); end if;
  end loop;
  if not p_dry then
    perform set_config('app.acc','1',true);
    update acc_journals j set stale = true where j.status = 'posted' and not j.stale and j.source_type = 'funding' and exists (select 1 from fund_transfers f where f.id::text = j.source_ref and f.status <> 'received');
    update acc_journals j set stale = true where j.status = 'posted' and not j.stale and j.source_type in ('bank_fee','salary_payment') and exists (select 1 from bank_transactions x where x.id::text = j.source_ref and x.status = 'void');
    perform set_config('app.acc','0',true);
  end if;
  return cnt || jsonb_build_object('skipped', skipped, 'dry', p_dry);
end $$;
create or replace function public.acc_post_manual(p_date date, p_type text, p_desc text, p_lines jsonb) returns uuid
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'admin only'; end if;
  if p_type not in ('manual','adjustment') then raise exception '区分が不正です'; end if;
  if coalesce(trim(p_desc),'') = '' then raise exception '摘要を入力してください'; end if;
  return acc__post(p_date, p_type, null, null, p_desc, null, p_lines, false, false, null);
end $$;
create or replace function public.acc_edit_journal(p_id uuid, p_date date, p_desc text, p_lines jsonb, p_reason text) returns void
language plpgsql security definer set search_path = public as $$
declare j record; before_ jsonb; fy int;
begin
  if not public.is_admin() then raise exception 'admin only'; end if;
  if coalesce(trim(p_reason),'') = '' then raise exception '修正理由を入力してください'; end if;
  select * into j from acc_journals where id = p_id for update;
  if not found or j.status <> 'posted' then raise exception '有効な仕訳が見つかりません'; end if;
  perform acc__open_period(j.entry_date);
  fy := acc__open_period(p_date);
  perform set_config('app.acc','1',true);
  before_ := acc__snap(p_id);
  delete from acc_lines where journal_id = p_id;
  perform acc__lines_insert(p_id, p_lines);
  update acc_journals set entry_date = p_date, fiscal_year = fy, description = p_desc, edited = true, stale = false where id = p_id;
  insert into acc_journal_history(journal_id, action, reason, before, after) values (p_id, 'edit', p_reason, before_, acc__snap(p_id));
  perform set_config('app.acc','0',true);
end $$;
create or replace function public.acc_void_journal(p_id uuid, p_reason text) returns void
language plpgsql security definer set search_path = public as $$
declare j record; b jsonb;
begin
  if not public.is_admin() then raise exception 'admin only'; end if;
  if coalesce(trim(p_reason),'') = '' then raise exception '無効にする理由を入力してください'; end if;
  select * into j from acc_journals where id = p_id for update;
  if not found or j.status <> 'posted' then raise exception '有効な仕訳が見つかりません'; end if;
  perform acc__open_period(j.entry_date);
  perform set_config('app.acc','1',true);
  b := acc__snap(p_id);
  update acc_journals set status = 'void', void_reason = p_reason, voided_at = now(), voided_by = auth.uid() where id = p_id;
  insert into acc_journal_history(journal_id, action, reason, before, after) values (p_id, 'void', p_reason, b, acc__snap(p_id));
  perform set_config('app.acc','0',true);
end $$;
create or replace function public.acc_mark_reviewed(p_id uuid, p_note text default null) returns void
language plpgsql security definer set search_path = public as $$
declare b jsonb;
begin
  if not public.is_admin() then raise exception 'admin only'; end if;
  perform set_config('app.acc','1',true);
  b := acc__snap(p_id);
  update acc_journals set needs_review = false, reviewed_at = now(), reviewed_by = auth.uid(), review_note = coalesce(p_note, review_note) where id = p_id and status = 'posted';
  insert into acc_journal_history(journal_id, action, reason, before, after) values (p_id, 'review', p_note, b, acc__snap(p_id));
  perform set_config('app.acc','0',true);
end $$;
create or replace function public.acc_regenerate(p_id uuid, p_reason text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare j record; b jsonb;
begin
  if not public.is_admin() then raise exception 'admin only'; end if;
  if coalesce(trim(p_reason),'') = '' then raise exception '理由を入力してください'; end if;
  select * into j from acc_journals where id = p_id for update;
  if not found or j.status <> 'posted' or not j.is_auto then raise exception '再作成できるのは有効な自動仕訳のみです'; end if;
  perform acc__open_period(j.entry_date);
  perform set_config('app.acc','1',true);
  b := acc__snap(p_id);
  update acc_journals set status = 'void', void_reason = '再作成: ' || p_reason, voided_at = now(), voided_by = auth.uid(), source_key = source_key || '#v' || to_char(clock_timestamp(), 'MMDDHH24MISSMS') where id = p_id;
  insert into acc_journal_history(journal_id, action, reason, before, after) values (p_id, 'regenerate', p_reason, b, acc__snap(p_id));
  perform set_config('app.acc','0',true);
  return acc_generate(false);
end $$;
