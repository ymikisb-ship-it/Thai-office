-- 016: 総勘定元帳・試算表（参照専用。有効な仕訳のみ集計。PL/BSは試算表から画面で作成）。本番DBには適用済み。
create or replace function public.acc_trial_balance(p_from date, p_to date) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare rows_ jsonb; td numeric; tc numeric;
begin
  if not public.is_admin() then raise exception 'admin only'; end if;
  select coalesce(jsonb_agg(jsonb_build_object('code',a.code,'name_en',a.name_en,'name_ja',a.name_ja,'type',a.type,'normal_side',a.normal_side,'is_active',a.is_active,
     'open_net',s.open_net,'debit',s.d,'credit',s.c,'close_net',s.open_net + s.d - s.c) order by a.code), '[]'::jsonb) into rows_
  from acc_accounts a
  cross join lateral (
    select coalesce(sum(case when j.entry_date < p_from then l.debit - l.credit end),0) open_net,
           coalesce(sum(case when j.entry_date between p_from and p_to then l.debit end),0) d,
           coalesce(sum(case when j.entry_date between p_from and p_to then l.credit end),0) c
    from acc_lines l join acc_journals j on j.id = l.journal_id
    where l.account_id = a.id and j.status = 'posted' and j.entry_date <= p_to) s
  where a.is_active or s.open_net <> 0 or s.d <> 0 or s.c <> 0;
  select coalesce(sum(l.debit),0), coalesce(sum(l.credit),0) into td, tc from acc_lines l join acc_journals j on j.id = l.journal_id where j.status = 'posted' and j.entry_date <= p_to;
  return jsonb_build_object('rows', rows_, 'cum_debit', td, 'cum_credit', tc, 'balanced', td = tc);
end $$;
create or replace function public.acc_ledger(p_code text, p_from date, p_to date) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare a record; op numeric; rows_ jsonb;
begin
  if not public.is_admin() then raise exception 'admin only'; end if;
  select * into a from acc_accounts where code = p_code;
  if not found then raise exception '勘定科目が見つかりません'; end if;
  select coalesce(sum(l.debit - l.credit),0) into op from acc_lines l join acc_journals j on j.id = l.journal_id where l.account_id = a.id and j.status = 'posted' and j.entry_date < p_from;
  select coalesce(jsonb_agg(jsonb_build_object('journal_id',x.jid,'journal_no',x.jno,'entry_date',x.ed,'source_type',x.st,'source_ref',x.sr,'description',x.ds,'memo',x.memo,'debit',x.debit,'credit',x.credit,
     'balance', op + x.run) order by x.ed, x.jno, x.line_no), '[]'::jsonb) into rows_
  from (select j.id jid, j.journal_no jno, j.entry_date ed, j.source_type st, j.source_ref sr, j.description ds, l.memo, l.debit, l.credit, l.line_no,
          sum(l.debit - l.credit) over (order by j.entry_date, j.journal_no, l.line_no) run
        from acc_lines l join acc_journals j on j.id = l.journal_id
        where l.account_id = a.id and j.status = 'posted' and j.entry_date between p_from and p_to) x;
  return jsonb_build_object('code',a.code,'name_en',a.name_en,'name_ja',a.name_ja,'type',a.type,'normal_side',a.normal_side,'opening_net',op,'rows',rows_);
end $$;
revoke all on function public.acc_trial_balance(date,date), public.acc_ledger(text,date,date) from public, anon;
grant execute on function public.acc_trial_balance(date,date), public.acc_ledger(text,date,date) to authenticated;
