-- 019: 会計ダッシュボード用の集計関数（参照のみ）。管理者のみ。本番DBには適用済み。
create or replace function public.acc__net(p_code text, p_type text, d1 date, d2 date, p_excl_close boolean) returns numeric
language sql stable security definer set search_path = public as $$
  select coalesce(sum(l.debit - l.credit), 0)
  from acc_lines l join acc_journals j on j.id = l.journal_id join acc_accounts a on a.id = l.account_id
  where j.status = 'posted' and j.entry_date between d1 and d2
    and (p_code is null or a.code = p_code) and (p_type is null or a.type = p_type)
    and (not p_excl_close or coalesce(j.source_key,'') not like 'close:%')
$$;
revoke all on function public.acc__net(text,text,date,date,boolean) from public, anon, authenticated;

create or replace function public.acc_dashboard(p_asof date) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare p record; fs date; ms date; months_ jsonb := '[]'::jsonb; m date; me date;
  cash numeric; bank numeric; ap numeric; accrued numeric; prepaid numeric; wht numeric; sso numeric; other_pay numeric;
  exp_fy numeric; rev_fy numeric; exp_m numeric; rev_m numeric; fund_gl numeric; fund_ft numeric; bank_book numeric; avg_exp numeric; n_exp int;
  mc_total int; mc_closed int; n_review int; n_stale int; g jsonb; unposted int;
begin
  if not public.is_admin() then raise exception 'admin only'; end if;
  select * into p from acc_periods where p_asof between start_date and end_date;
  if not found then select * into p from acc_periods where start_date <= p_asof order by start_date desc limit 1; end if;
  if not found then return jsonb_build_object('error','会計年度が見つかりません'); end if;
  fs := p.start_date; ms := date_trunc('month', p_asof)::date;
  cash := acc__net('1010',null,'2000-01-01',p_asof,false); bank := acc__net('1020',null,'2000-01-01',p_asof,false);
  ap := -acc__net('2010',null,'2000-01-01',p_asof,false); accrued := -acc__net('2020',null,'2000-01-01',p_asof,false); prepaid := acc__net('1040',null,'2000-01-01',p_asof,false);
  wht := -acc__net('2030',null,'2000-01-01',p_asof,false); sso := -acc__net('2040',null,'2000-01-01',p_asof,false); other_pay := -acc__net('2090',null,'2000-01-01',p_asof,false);
  exp_fy := acc__net(null,'expense',fs,p_asof,true); rev_fy := -acc__net(null,'revenue',fs,p_asof,true);
  exp_m := acc__net(null,'expense',greatest(ms,fs),p_asof,true); rev_m := -acc__net(null,'revenue',greatest(ms,fs),p_asof,true);
  fund_gl := -(acc__net('3010',null,'2000-01-01',p_asof,false) + acc__net('3020',null,'2000-01-01',p_asof,false));
  -- 資金受入の仕訳は「入金額＋送金手数料（途中控除分）」を貸方に計上するため、同じ基準で比較する
  select coalesce(sum(amount_received_thb + coalesce(remittance_fee_thb,0)),0) into fund_ft from fund_transfers where status = 'received' and receipt_date <= p_asof;
  select coalesce(sum(book_balance),0) into bank_book from bank_balances where is_active;
  select count(*) into unposted from fund_transfers f where f.status = 'received' and f.receipt_date <= p_asof and not exists (select 1 from acc_journals j where j.source_key = 'fund:' || f.id and j.status = 'posted');
  m := date_trunc('month', fs)::date;
  while m <= ms loop
    me := (m + interval '1 month' - interval '1 day')::date;
    months_ := months_ || jsonb_build_array(jsonb_build_object('ym', to_char(m,'YYYY-MM'),
      'funding_in', -(acc__net('3010',null,greatest(m,fs),least(me,p_asof),false) + acc__net('3020',null,greatest(m,fs),least(me,p_asof),false)),
      'expense', acc__net(null,'expense',greatest(m,fs),least(me,p_asof),true),
      'cash_bank', acc__net('1010',null,'2000-01-01',least(me,p_asof),false) + acc__net('1020',null,'2000-01-01',least(me,p_asof),false)));
    m := (m + interval '1 month')::date;
  end loop;
  select count(*) filter (where true), count(*) filter (where status = 'closed') into mc_total, mc_closed from acc_month_closes where fiscal_year = p.fiscal_year;
  n_review := (select count(*) from acc_journals where status = 'posted' and needs_review);
  n_stale := (select count(*) from acc_journals where status = 'posted' and stale);
  g := acc_generate(true);
  select count(*), coalesce(avg(x), 0) into n_exp, avg_exp from (select (e->>'expense')::numeric x from jsonb_array_elements(months_) e where (e->>'expense')::numeric > 0) t;
  return jsonb_build_object('fiscal_year', p.fiscal_year, 'fy_start', p.start_date, 'fy_end', p.end_date, 'fy_status', p.status, 'asof', p_asof,
    'cash', cash, 'bank', bank, 'ap', ap, 'accrued', accrued, 'prepaid', prepaid, 'wht_payable', wht, 'sso_payable', sso, 'other_payables', other_pay,
    'exp_fy', exp_fy, 'rev_fy', rev_fy, 'result_fy', rev_fy - exp_fy, 'exp_month', exp_m, 'rev_month', rev_m, 'result_month', rev_m - exp_m,
    'funding_gl', fund_gl, 'funding_transfers', fund_ft, 'funding_unposted', unposted, 'bank_book_balance', bank_book,
    'months_closed', coalesce(mc_closed,0), 'months_total', (extract(year from age(date_trunc('month', p.end_date), date_trunc('month', p.start_date)))*12 + extract(month from age(date_trunc('month', p.end_date), date_trunc('month', p.start_date))) + 1)::int,
    'needs_review', n_review, 'stale', n_stale, 'ungenerated', coalesce((g->>'would')::int,0),
    'avg_monthly_expense', round(avg_exp,2), 'runway_months', case when avg_exp > 0 then round(((cash + bank - ap - accrued)/avg_exp)::numeric, 1) end,
    'months', months_);
end $$;
revoke all on function public.acc_dashboard(date) from public, anon;
grant execute on function public.acc_dashboard(date) to authenticated;
