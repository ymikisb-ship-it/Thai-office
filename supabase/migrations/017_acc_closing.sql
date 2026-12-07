-- 017: 月次締め・年度末締め・期間ロック。管理者のみ。書き込みは専用関数のみ。既存データは変更しない。本番DBには適用済み。
create table if not exists public.acc_month_closes (
  ym text primary key check (ym ~ '^\d{4}-\d{2}$'),
  fiscal_year int not null,
  status text not null default 'closed' check (status in ('closed','open')),
  closed_at timestamptz, closed_by uuid,
  note text, checks jsonb
);
create table if not exists public.acc_close_history (
  id uuid primary key default gen_random_uuid(),
  scope text not null check (scope in ('month','year')),
  scope_key text not null,
  action text not null check (action in ('close','reopen')),
  reason text, checks jsonb,
  at timestamptz not null default now(), by uuid default auth.uid()
);
alter table public.acc_month_closes enable row level security;
alter table public.acc_close_history enable row level security;
drop policy if exists acc_month_closes_sel on public.acc_month_closes;
create policy acc_month_closes_sel on public.acc_month_closes for select to authenticated using (public.is_admin());
drop policy if exists acc_close_history_sel on public.acc_close_history;
create policy acc_close_history_sel on public.acc_close_history for select to authenticated using (public.is_admin());

create or replace function public.acc_month_close_guard_fn() returns trigger language plpgsql as $$
begin
  if coalesce(current_setting('app.acc', true),'0') <> '1' then raise exception '月次締めは専用の機能からのみ変更できます'; end if;
  if tg_op = 'DELETE' then raise exception '月次締めの記録は削除できません'; end if;
  return new;
end $$;
drop trigger if exists acc_month_closes_guard on public.acc_month_closes;
create trigger acc_month_closes_guard before insert or update or delete on public.acc_month_closes for each row execute function public.acc_month_close_guard_fn();
drop trigger if exists acc_close_history_guard on public.acc_close_history;
create trigger acc_close_history_guard before update or delete on public.acc_close_history for each row execute function public.acc_history_guard_fn();
create or replace function public.acc_close_history_ins_guard_fn() returns trigger language plpgsql as $$
begin
  if coalesce(current_setting('app.acc', true),'0') <> '1' then raise exception '締め履歴は専用の機能からのみ記録されます'; end if;
  return new;
end $$;
drop trigger if exists acc_close_history_ins on public.acc_close_history;
create trigger acc_close_history_ins before insert on public.acc_close_history for each row execute function public.acc_close_history_ins_guard_fn();

create or replace function public.acc_period_status_guard_fn() returns trigger language plpgsql as $$
begin
  if tg_op = 'UPDATE' and new.status is distinct from old.status and coalesce(current_setting('app.acc', true),'0') <> '1' then
    raise exception '会計年度の確定・再オープンは決算処理の機能からのみ行えます';
  end if;
  return new;
end $$;
drop trigger if exists acc_periods_status_guard on public.acc_periods;
create trigger acc_periods_status_guard before update on public.acc_periods for each row execute function public.acc_period_status_guard_fn();

-- 期間チェック：年度が確定済み、または月が締め済みなら仕訳不可（決算振替のみ app.acc_force で月締めを無視）
create or replace function public.acc__open_period(d date) returns int language plpgsql stable as $$
declare p record; m record;
begin
  select * into p from public.acc_periods where d between start_date and end_date;
  if not found then raise exception '会計年度が未登録です（%）', d; end if;
  if p.status <> 'open' then raise exception '会計年度 % は確定済みのため変更できません', p.fiscal_year; end if;
  if coalesce(current_setting('app.acc_force', true),'0') <> '1' then
    select * into m from public.acc_month_closes where ym = to_char(d,'YYYY-MM') and status = 'closed';
    if found then raise exception '会計月 % は締め済みです。修正するには月次締めを解除してください', m.ym; end if;
  end if;
  return p.fiscal_year;
end $$;

-- 試算表：決算振替仕訳（close:）の金額を別項目(cdebit/ccredit)で返す（PLは振替を除いて表示するため）
create or replace function public.acc_trial_balance(p_from date, p_to date) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare rows_ jsonb; td numeric; tc numeric;
begin
  if not public.is_admin() then raise exception 'admin only'; end if;
  select coalesce(jsonb_agg(jsonb_build_object('code',a.code,'name_en',a.name_en,'name_ja',a.name_ja,'type',a.type,'normal_side',a.normal_side,'is_active',a.is_active,
     'open_net',s.open_net,'debit',s.d,'credit',s.c,'cdebit',s.cd,'ccredit',s.cc,'close_net',s.open_net + s.d - s.c) order by a.code), '[]'::jsonb) into rows_
  from acc_accounts a
  cross join lateral (
    select coalesce(sum(case when j.entry_date < p_from then l.debit - l.credit end),0) open_net,
           coalesce(sum(case when j.entry_date between p_from and p_to then l.debit end),0) d,
           coalesce(sum(case when j.entry_date between p_from and p_to then l.credit end),0) c,
           coalesce(sum(case when j.entry_date between p_from and p_to and j.source_key like 'close:%' then l.debit end),0) cd,
           coalesce(sum(case when j.entry_date between p_from and p_to and j.source_key like 'close:%' then l.credit end),0) cc
    from acc_lines l join acc_journals j on j.id = l.journal_id
    where l.account_id = a.id and j.status = 'posted' and j.entry_date <= p_to) s
  where a.is_active or s.open_net <> 0 or s.d <> 0 or s.c <> 0;
  select coalesce(sum(l.debit),0), coalesce(sum(l.credit),0) into td, tc from acc_lines l join acc_journals j on j.id = l.journal_id where j.status = 'posted' and j.entry_date <= p_to;
  return jsonb_build_object('rows', rows_, 'cum_debit', td, 'cum_credit', tc, 'balanced', td = tc);
end $$;

-- 月次チェックリスト。level: ng=締め不可 / warn=要確認（メモ必須） / info / ok
create or replace function public.acc_month_checklist(p_ym text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare ms date; me date; p record; items jsonb := '[]'::jsonb; g jsonb; n int; tb jsonb; pm record; prev text; b record; missing text := '';
begin
  if not public.is_admin() then raise exception 'admin only'; end if;
  ms := (p_ym || '-01')::date; me := (ms + interval '1 month' - interval '1 day')::date;
  select * into p from acc_periods where ms between start_date and end_date;
  if not found then raise exception '会計年度が未登録です'; end if;
  if ms > p.start_date then
    prev := to_char(ms - interval '1 month', 'YYYY-MM');
    if exists (select 1 from acc_month_closes where ym = prev and status = 'closed') then items := items || jsonb_build_array(jsonb_build_object('key','prev','label','前月が締め済み','level','ok','detail',prev));
    else items := items || jsonb_build_array(jsonb_build_object('key','prev','label','前月が締め済み','level','ng','detail',prev || ' が未締めです。先に前月を締めてください')); end if;
  else items := items || jsonb_build_array(jsonb_build_object('key','prev','label','前月が締め済み','level','ok','detail','会計年度の最初の月')); end if;
  g := acc_generate(true);
  n := coalesce((g->>'would')::int,0);
  items := items || jsonb_build_array(jsonb_build_object('key','gen','label','未生成の仕訳（経費・給与・資金）','level', case when n > 0 then 'ng' else 'ok' end, 'detail', case when n > 0 then n || '件の仕訳が未作成です。仕訳帳で「仕訳を生成」を実行してください' else 'なし' end));
  n := (select count(*) from acc_journals where status = 'posted' and stale and entry_date between ms and me);
  items := items || jsonb_build_array(jsonb_build_object('key','stale','label','元データが変更された仕訳','level', case when n > 0 then 'ng' else 'ok' end, 'detail', case when n > 0 then n || '件。再作成または確認してください' else 'なし' end));
  n := (select count(*) from acc_journals where status = 'posted' and needs_review and entry_date between ms and me);
  items := items || jsonb_build_array(jsonb_build_object('key','review','label','要確認の仕訳','level', case when n > 0 then 'warn' else 'ok' end, 'detail', case when n > 0 then n || '件（領収書未添付、CPA未確認の方針など）' else 'なし' end));
  tb := acc_trial_balance(ms, me);
  items := items || jsonb_build_array(jsonb_build_object('key','tb','label','借方合計＝貸方合計','level', case when (tb->>'balanced')::boolean then 'ok' else 'ng' end, 'detail', case when (tb->>'balanced')::boolean then '一致' else '一致していません' end));
  n := (select count(*) from expenses where expense_date between ms and me and not coalesce(has_receipt,false));
  items := items || jsonb_build_array(jsonb_build_object('key','receipt','label','領収書が未添付の経費','level', case when n > 0 then 'warn' else 'ok' end, 'detail', case when n > 0 then n || '件' else 'なし' end));
  n := (select count(*) from expenses where expense_date between ms and me and coalesce(payment_status,'') <> '支払済');
  items := items || jsonb_build_array(jsonb_build_object('key','unpaid','label','未払の経費（月末の未払金として残ります）','level','info','detail', n || '件'));
  select * into pm from payroll_months where ym = p_ym and not is_sample limit 1;
  if found then
    items := items || jsonb_build_array(jsonb_build_object('key','payroll','label','給与の確定','level', case when pm.status = 'finalized' then 'ok' else 'warn' end, 'detail', case when pm.status = 'finalized' then '確定済み' else '給与が確定していません（仕訳が作成されません）' end));
  else items := items || jsonb_build_array(jsonb_build_object('key','payroll','label','給与の確定','level','info','detail','この月の給与データなし')); end if;
  for b in select * from bank_accounts where is_active and (opening_date is null or opening_date <= me) loop
    if not exists (select 1 from bank_reconciliations r where r.bank_account_id = b.id and r.as_of between ms and me) then missing := missing || b.name || ' '; end if;
  end loop;
  items := items || jsonb_build_array(jsonb_build_object('key','recon','label','銀行・現金の照合（月内の記録）','level', case when missing <> '' then 'warn' else 'ok' end, 'detail', case when missing <> '' then '未照合: ' || missing else '照合済み（または対象口座なし）' end));
  n := (select count(*) from acc_accounts where is_active and cpa_status = 'unconfirmed') + (select count(*) from acc_item_map where cpa_status = 'unconfirmed');
  items := items || jsonb_build_array(jsonb_build_object('key','cpa','label','現地CPA未確認の勘定科目・費目マッピング','level','info','detail', n || '件（確認前の暫定処理です）'));
  return jsonb_build_object('ym', p_ym, 'fiscal_year', p.fiscal_year, 'items', items,
    'ng', (select count(*) from jsonb_array_elements(items) x where x->>'level' = 'ng'),
    'warn', (select count(*) from jsonb_array_elements(items) x where x->>'level' = 'warn'),
    'closed', exists (select 1 from acc_month_closes where ym = p_ym and status = 'closed'));
end $$;

create or replace function public.acc_close_month(p_ym text, p_note text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare c jsonb; ms date; p record;
begin
  if not public.is_admin() then raise exception 'admin only'; end if;
  ms := (p_ym || '-01')::date;
  select * into p from acc_periods where ms between start_date and end_date;
  if not found then raise exception '会計年度が未登録です'; end if;
  if p.status <> 'open' then raise exception '会計年度は確定済みです'; end if;
  if exists (select 1 from acc_month_closes where ym = p_ym and status = 'closed') then raise exception '既に締め済みです'; end if;
  c := acc_month_checklist(p_ym);
  if (c->>'ng')::int > 0 then raise exception '締められない項目があります。チェックリストを確認してください'; end if;
  if (c->>'warn')::int > 0 and coalesce(trim(p_note),'') = '' then raise exception '要確認の項目があります。確認内容をメモに入力してください'; end if;
  perform set_config('app.acc','1',true);
  insert into acc_month_closes(ym, fiscal_year, status, closed_at, closed_by, note, checks) values (p_ym, p.fiscal_year, 'closed', now(), auth.uid(), p_note, c)
    on conflict (ym) do update set status = 'closed', closed_at = now(), closed_by = auth.uid(), note = p_note, checks = c;
  insert into acc_close_history(scope, scope_key, action, reason, checks) values ('month', p_ym, 'close', p_note, c);
  perform set_config('app.acc','0',true);
  return c;
end $$;

create or replace function public.acc_reopen_month(p_ym text, p_reason text) returns void
language plpgsql security definer set search_path = public as $$
declare ms date; p record;
begin
  if not public.is_admin() then raise exception 'admin only'; end if;
  if coalesce(trim(p_reason),'') = '' then raise exception '解除の理由を入力してください'; end if;
  ms := (p_ym || '-01')::date;
  select * into p from acc_periods where ms between start_date and end_date;
  if not found or p.status <> 'open' then raise exception '会計年度が確定済みのため解除できません。先に年度の再オープンが必要です'; end if;
  if not exists (select 1 from acc_month_closes where ym = p_ym and status = 'closed') then raise exception '締め済みではありません'; end if;
  if exists (select 1 from acc_month_closes where fiscal_year = p.fiscal_year and ym > p_ym and status = 'closed') then raise exception '後の月が締め済みです。後の月から順に解除してください'; end if;
  perform set_config('app.acc','1',true);
  update acc_month_closes set status = 'open' where ym = p_ym;
  insert into acc_close_history(scope, scope_key, action, reason) values ('month', p_ym, 'reopen', p_reason);
  perform set_config('app.acc','0',true);
end $$;

-- 年度末：損益を累積損益(3030)へ振替し、年度を確定（ロック）する
create or replace function public.acc_close_year(p_fy int, p_note text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare p record; m date; lines jsonb := '[]'::jsonb; r record; net numeric; res numeric := 0; jid uuid; open_m text := '';
begin
  if not public.is_admin() then raise exception 'admin only'; end if;
  if coalesce(trim(p_note),'') = '' then raise exception '確定メモ（会計事務所の確認内容など）を入力してください'; end if;
  select * into p from acc_periods where fiscal_year = p_fy;
  if not found then raise exception '会計年度が見つかりません'; end if;
  if p.status <> 'open' then raise exception '既に確定済みです'; end if;
  if p.end_date > current_date then raise exception '会計年度の末日（%）を過ぎてから確定できます', p.end_date; end if;
  m := date_trunc('month', p.start_date)::date;
  while m <= p.end_date loop
    if not exists (select 1 from acc_month_closes where ym = to_char(m,'YYYY-MM') and status = 'closed') then open_m := open_m || to_char(m,'YYYY-MM') || ' '; end if;
    m := (m + interval '1 month')::date;
  end loop;
  if open_m <> '' then raise exception '未締めの月があります: %', open_m; end if;
  for r in select a.code, a.type, coalesce(sum(l.debit),0) d, coalesce(sum(l.credit),0) c
           from acc_accounts a join acc_lines l on l.account_id = a.id join acc_journals j on j.id = l.journal_id
           where a.type in ('revenue','expense') and j.status = 'posted' and j.entry_date between p.start_date and p.end_date
           group by a.code, a.type order by a.code loop
    net := r.d - r.c;
    if net > 0 then lines := lines || jsonb_build_array(jsonb_build_object('account_code', r.code, 'credit', net, 'memo','決算振替')); res := res - net;
    elsif net < 0 then lines := lines || jsonb_build_array(jsonb_build_object('account_code', r.code, 'debit', -net, 'memo','決算振替')); res := res - net; end if;
  end loop;
  if jsonb_array_length(lines) > 0 then
    if res > 0 then lines := lines || jsonb_build_array(jsonb_build_object('account_code','3030','credit', res, 'memo','当期損益を累積損益へ振替'));
    elsif res < 0 then lines := lines || jsonb_build_array(jsonb_build_object('account_code','3030','debit', -res, 'memo','当期損益を累積損益へ振替')); end if;
    perform set_config('app.acc_force','1',true);
    jid := acc__post(p.end_date, 'adjustment', p_fy::text, 'close:' || p_fy, 'FY' || p_fy || ' 決算振替（損益→累積損益）', jsonb_build_object('fiscal_year', p_fy, 'result', res), lines, true, true, '決算振替の勘定区分は現地CPA確認事項');
    perform set_config('app.acc_force','0',true);
  end if;
  perform set_config('app.acc','1',true);
  update acc_periods set status = 'closed', closed_at = now(), closed_by = auth.uid() where fiscal_year = p_fy;
  insert into acc_close_history(scope, scope_key, action, reason, checks) values ('year', p_fy::text, 'close', p_note, jsonb_build_object('result', res, 'journal_id', jid));
  perform set_config('app.acc','0',true);
  return jsonb_build_object('fiscal_year', p_fy, 'result', res, 'journal_id', jid);
end $$;

create or replace function public.acc_reopen_year(p_fy int, p_reason text) returns void
language plpgsql security definer set search_path = public as $$
declare p record; cj record; b jsonb;
begin
  if not public.is_admin() then raise exception 'admin only'; end if;
  if coalesce(trim(p_reason),'') = '' then raise exception '再オープンの理由を入力してください'; end if;
  select * into p from acc_periods where fiscal_year = p_fy;
  if not found or p.status <> 'closed' then raise exception '確定済みの会計年度ではありません'; end if;
  if exists (select 1 from acc_journals j where j.status = 'posted' and j.entry_date > p.end_date) then raise exception '後の期間に仕訳があるため再オープンできません'; end if;
  perform set_config('app.acc','1',true);
  for cj in select * from acc_journals where source_key = 'close:' || p_fy and status = 'posted' loop
    b := acc__snap(cj.id);
    update acc_journals set status = 'void', void_reason = '年度再オープン: ' || p_reason, voided_at = now(), voided_by = auth.uid(), source_key = source_key || '#v' || to_char(clock_timestamp(), 'MMDDHH24MISSMS') where id = cj.id;
    insert into acc_journal_history(journal_id, action, reason, before, after) values (cj.id, 'void', '年度再オープン: ' || p_reason, b, acc__snap(cj.id));
  end loop;
  update acc_periods set status = 'open', closed_at = null, closed_by = null where fiscal_year = p_fy;
  insert into acc_close_history(scope, scope_key, action, reason) values ('year', p_fy::text, 'reopen', p_reason);
  perform set_config('app.acc','0',true);
end $$;

revoke all on function public.acc_month_checklist(text), public.acc_close_month(text,text), public.acc_reopen_month(text,text), public.acc_close_year(int,text), public.acc_reopen_year(int,text) from public, anon;
grant execute on function public.acc_month_checklist(text), public.acc_close_month(text,text), public.acc_reopen_month(text,text), public.acc_close_year(int,text), public.acc_reopen_year(int,text) to authenticated;
