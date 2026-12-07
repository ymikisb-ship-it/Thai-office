-- 018: 固定資産台帳・減価償却（定額法・月単位）。管理者のみ。本番DBには適用済み。耐用年数・償却方法は現地CPA確認事項のため初期値なし。
create table if not exists public.acc_fixed_assets (
  id uuid primary key default gen_random_uuid(),
  asset_no text not null unique,
  name text not null,
  category text,
  acquired_date date not null,
  cost numeric not null check (cost > 0),
  salvage numeric not null default 0 check (salvage >= 0),
  life_months int not null check (life_months > 0),
  method text not null default 'straight_line' check (method in ('straight_line','none')),
  dep_start_date date not null,
  status text not null default 'in_use' check (status in ('in_use','disposed')),
  disposed_date date,
  expense_id uuid,
  supplier text,
  location text,
  note text,
  cpa_status text not null default 'unconfirmed' check (cpa_status in ('unconfirmed','confirmed')),
  created_at timestamptz not null default now(), created_by uuid default auth.uid(),
  updated_at timestamptz not null default now(), updated_by uuid,
  check (salvage < cost)
);
alter table public.acc_fixed_assets enable row level security;
drop policy if exists acc_fixed_assets_admin on public.acc_fixed_assets;
create policy acc_fixed_assets_admin on public.acc_fixed_assets for all to authenticated using (public.is_admin()) with check (public.is_admin());

create or replace function public.acc_fa_guard_fn() returns trigger language plpgsql as $$
begin
  if tg_op = 'DELETE' then raise exception '固定資産は削除できません。除却・売却の場合は状態を「処分済」にしてください'; end if;
  if tg_op = 'UPDATE' then
    new.updated_at := now(); new.updated_by := auth.uid();
    if (new.cost, new.salvage, new.life_months, new.method, new.dep_start_date) is distinct from (old.cost, old.salvage, old.life_months, old.method, old.dep_start_date)
       and exists (select 1 from public.acc_journals j where j.source_key like 'dep:' || old.id || ':%' and j.status = 'posted') then
      raise exception '減価償却の仕訳が作成済みのため、取得価額・耐用年数・償却方法・償却開始日は変更できません。変更が必要な場合は該当する償却仕訳を無効にしてください';
    end if;
  end if;
  return new;
end $$;
drop trigger if exists acc_fa_guard on public.acc_fixed_assets;
create trigger acc_fa_guard before update or delete on public.acc_fixed_assets for each row execute function public.acc_fa_guard_fn();
drop trigger if exists acc_fa_audit on public.acc_fixed_assets;
create trigger acc_fa_audit after insert or update or delete on public.acc_fixed_assets for each row execute function public.payroll_audit_fn();

-- 月次償却額（定額法。償却開始月から耐用月数。最終月で端数調整。処分月以降は償却しない）
create or replace function public.acc__fa_dep(a public.acc_fixed_assets, m date) returns numeric
language plpgsql immutable as $$
declare k int; base numeric; per numeric; sm date := date_trunc('month', a.dep_start_date)::date;
begin
  if a.method <> 'straight_line' then return 0; end if;
  k := (extract(year from m)::int - extract(year from sm)::int) * 12 + (extract(month from m)::int - extract(month from sm)::int);
  if k < 0 or k >= a.life_months then return 0; end if;
  if a.status = 'disposed' and a.disposed_date is not null and date_trunc('month', m) >= date_trunc('month', a.disposed_date) then return 0; end if;
  base := a.cost - a.salvage; per := round(base / a.life_months, 2);
  if k = a.life_months - 1 then return base - per * (a.life_months - 1); end if;
  return per;
end $$;

-- 台帳・償却明細（参照のみ）。p_from〜p_to の期間償却額と、p_to時点の累計・帳簿価額
create or replace function public.acc_fa_schedule(p_from date, p_to date) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare rows_ jsonb := '[]'::jsonb; a acc_fixed_assets; m date; per numeric; cum numeric; opn numeric; mrows jsonb;
begin
  if not public.is_admin() then raise exception 'admin only'; end if;
  for a in select * from acc_fixed_assets order by asset_no loop
    per := 0; cum := 0; opn := 0; mrows := '[]'::jsonb;
    m := date_trunc('month', a.dep_start_date)::date;
    while m <= p_to and m < (date_trunc('month', a.dep_start_date) + (a.life_months || ' months')::interval)::date loop
      declare d numeric := acc__fa_dep(a, m); begin
        cum := cum + d;
        if m < date_trunc('month', p_from)::date then opn := opn + d; end if;
        if m >= date_trunc('month', p_from)::date then per := per + d; mrows := mrows || jsonb_build_array(jsonb_build_object('ym', to_char(m,'YYYY-MM'), 'dep', d)); end if;
      end;
      m := (m + interval '1 month')::date;
    end loop;
    rows_ := rows_ || jsonb_build_array(jsonb_build_object('id',a.id,'asset_no',a.asset_no,'name',a.name,'category',a.category,'acquired_date',a.acquired_date,'cost',a.cost,'salvage',a.salvage,
      'life_months',a.life_months,'method',a.method,'dep_start_date',a.dep_start_date,'status',a.status,'disposed_date',a.disposed_date,'cpa_status',a.cpa_status,'supplier',a.supplier,'location',a.location,'note',a.note,
      'opening_acc_dep',opn,'period_dep',per,'closing_acc_dep',cum,'book_value',a.cost - cum,'months',mrows));
  end loop;
  return jsonb_build_object('rows', rows_, 'gl_cost', (select coalesce(sum(l.debit-l.credit),0) from acc_lines l join acc_journals j on j.id=l.journal_id join acc_accounts x on x.id=l.account_id where x.code='1100' and j.status='posted' and j.entry_date <= p_to),
    'gl_acc_dep', (select coalesce(sum(l.credit-l.debit),0) from acc_lines l join acc_journals j on j.id=l.journal_id join acc_accounts x on x.id=l.account_id where x.code='1110' and j.status='posted' and j.entry_date <= p_to));
end $$;

-- 償却仕訳の作成（月単位・重複作成なし）。p_dry=true は確認のみ
create or replace function public.acc_depreciate(p_ym text, p_dry boolean default true) returns jsonb
language plpgsql security definer set search_path = public as $$
declare ms date := (p_ym || '-01')::date; me date; a acc_fixed_assets; d numeric; res text; cnt jsonb := jsonb_build_object('created',0,'would',0,'exists',0,'stale',0,'errors',0); errs jsonb := '[]'::jsonb; lines jsonb;
begin
  if not public.is_admin() then raise exception 'admin only'; end if;
  me := (ms + interval '1 month' - interval '1 day')::date;
  for a in select * from acc_fixed_assets order by asset_no loop
    d := acc__fa_dep(a, ms);
    if d <= 0 then continue; end if;
    lines := jsonb_build_array(jsonb_build_object('account_code','5610','debit',d,'memo',a.asset_no || ' ' || a.name), jsonb_build_object('account_code','1110','credit',d,'memo',a.asset_no || ' ' || a.name));
    res := acc__auto(p_dry, me, 'adjustment', a.id::text, 'dep:' || a.id || ':' || p_ym, '減価償却 ' || a.asset_no || ' ' || a.name || ' ' || p_ym,
      jsonb_build_object('asset_id', a.id, 'asset_no', a.asset_no, 'ym', p_ym, 'cost', a.cost, 'salvage', a.salvage, 'life_months', a.life_months, 'amount', d), lines, true, '償却方法・耐用年数は現地CPA確認事項');
    if res like 'error:%' then cnt := jsonb_set(cnt,'{errors}', to_jsonb((cnt->>'errors')::int + 1)); errs := errs || jsonb_build_array(jsonb_build_object('asset_no',a.asset_no,'reason',substr(res,7)));
    else cnt := jsonb_set(cnt, array[res], to_jsonb((cnt->>res)::int + 1)); end if;
  end loop;
  return cnt || jsonb_build_object('errors_list', errs, 'dry', p_dry);
end $$;

revoke all on function public.acc_fa_schedule(date,date), public.acc_depreciate(text,boolean), public.acc__fa_dep(public.acc_fixed_assets,date) from public, anon;
grant execute on function public.acc_fa_schedule(date,date), public.acc_depreciate(text,boolean) to authenticated;
