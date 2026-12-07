-- 013: 会計マスター（勘定科目・費目マッピング・会計年度）。本番DBには適用済み。既存テーブルは変更しない。管理者のみ。
create table if not exists public.acc_settings (
  key text primary key, value text, note text, updated_at timestamptz default now(), updated_by uuid default auth.uid()
);
create table if not exists public.acc_accounts (
  id uuid primary key default gen_random_uuid(),
  code text not null unique,
  name_en text not null,
  name_ja text not null,
  type text not null check (type in ('asset','liability','equity','revenue','expense')),
  normal_side text not null check (normal_side in ('debit','credit')),
  is_contra boolean not null default false,
  is_active boolean not null default true,
  is_system boolean not null default false,
  cpa_status text not null default 'unconfirmed' check (cpa_status in ('unconfirmed','confirmed')),
  note text,
  sort_order int not null default 0,
  created_at timestamptz default now(), created_by uuid default auth.uid(),
  updated_at timestamptz default now(), updated_by uuid
);
create table if not exists public.acc_item_map (
  id uuid primary key default gen_random_uuid(),
  item_code text not null unique,
  account_id uuid not null references public.acc_accounts(id),
  cpa_status text not null default 'unconfirmed' check (cpa_status in ('unconfirmed','confirmed')),
  note text,
  updated_at timestamptz default now(), updated_by uuid
);
create table if not exists public.acc_periods (
  id uuid primary key default gen_random_uuid(),
  fiscal_year int not null unique,
  label text not null,
  start_date date not null,
  end_date date not null,
  status text not null default 'open' check (status in ('open','closed')),
  closed_at timestamptz, closed_by uuid,
  note text,
  created_at timestamptz default now(), updated_at timestamptz default now(), updated_by uuid,
  check (end_date >= start_date)
);
create or replace function public.acc_touch_fn() returns trigger language plpgsql as $$
begin new.updated_at := now(); new.updated_by := auth.uid(); return new; end $$;
create or replace function public.acc_account_guard_fn() returns trigger language plpgsql as $$
begin
  if tg_op = 'DELETE' then raise exception '勘定科目は削除できません。無効にしてください'; end if;
  if tg_op = 'UPDATE' and new.type is distinct from old.type and exists (select 1 from public.acc_item_map m where m.account_id = old.id) then
    raise exception 'マッピング済みの勘定科目は区分を変更できません';
  end if;
  return new;
end $$;
create or replace function public.acc_period_guard_fn() returns trigger language plpgsql as $$
begin
  if tg_op = 'DELETE' then raise exception '会計年度は削除できません'; end if;
  if exists (select 1 from public.acc_periods p where p.id is distinct from new.id and daterange(p.start_date, p.end_date, '[]') && daterange(new.start_date, new.end_date, '[]')) then
    raise exception '他の会計年度と期間が重複しています';
  end if;
  if tg_op = 'UPDATE' and old.status = 'closed' and (new.start_date, new.end_date, new.fiscal_year) is distinct from (old.start_date, old.end_date, old.fiscal_year) then
    raise exception '確定済みの会計年度の期間は変更できません';
  end if;
  return new;
end $$;
drop trigger if exists acc_accounts_touch on public.acc_accounts;
create trigger acc_accounts_touch before update on public.acc_accounts for each row execute function public.acc_touch_fn();
drop trigger if exists acc_accounts_guard on public.acc_accounts;
create trigger acc_accounts_guard before update or delete on public.acc_accounts for each row execute function public.acc_account_guard_fn();
drop trigger if exists acc_map_touch on public.acc_item_map;
create trigger acc_map_touch before update on public.acc_item_map for each row execute function public.acc_touch_fn();
drop trigger if exists acc_periods_touch on public.acc_periods;
create trigger acc_periods_touch before update on public.acc_periods for each row execute function public.acc_touch_fn();
drop trigger if exists acc_periods_guard on public.acc_periods;
create trigger acc_periods_guard before insert or update or delete on public.acc_periods for each row execute function public.acc_period_guard_fn();
drop trigger if exists acc_settings_touch on public.acc_settings;
create trigger acc_settings_touch before update on public.acc_settings for each row execute function public.acc_touch_fn();
do $$ declare t text; begin
  foreach t in array array['acc_accounts','acc_item_map','acc_periods'] loop
    execute format('drop trigger if exists %I on public.%I', t||'_audit', t);
    execute format('create trigger %I after insert or update or delete on public.%I for each row execute function public.payroll_audit_fn()', t||'_audit', t);
  end loop;
end $$;
alter table public.acc_settings enable row level security;
alter table public.acc_accounts enable row level security;
alter table public.acc_item_map enable row level security;
alter table public.acc_periods enable row level security;
do $$ declare t text; begin
  foreach t in array array['acc_settings','acc_accounts','acc_item_map','acc_periods'] loop
    execute format('drop policy if exists %I on public.%I', t||'_admin', t);
    execute format('create policy %I on public.%I for all to authenticated using (public.is_admin()) with check (public.is_admin())', t||'_admin', t);
  end loop;
end $$;
insert into public.acc_settings(key,value,note) values
 ('functional_currency','THB','機能通貨'),
 ('fiscal_year_end_md','12-31','会計年度末（暦年）'),
 ('first_period_start','2026-11-01','会計開始日（第1期は2026-11-01〜2026-12-31の短期）'),
 ('opening_balance','0','期首残高は全て0（銀行口座未開設・資本金払込前）'),
 ('accounting_standard','未確認','適用する会計基準は現地CPAの確認事項'),
 ('funding_classification','未確認','親会社からの資金受入の勘定区分は現地CPAの確認事項')
on conflict (key) do nothing;
insert into public.acc_accounts(code,name_en,name_ja,type,normal_side,is_contra,is_system,note,sort_order) values
 ('1010','Cash on Hand','現金','asset','debit',false,true,null,1010),
 ('1020','Bank Account','銀行預金','asset','debit',false,true,null,1020),
 ('1030','Advance Payment','前渡金・立替金','asset','debit',false,true,null,1030),
 ('1040','Prepaid Expenses','前払費用','asset','debit',false,true,null,1040),
 ('1050','Security Deposits','敷金・保証金','asset','debit',false,false,'指示書の初期候補にない追加科目（J-01用）。要CPA確認',1050),
 ('1100','Fixed Assets','固定資産','asset','debit',false,true,'資産計上基準は現地CPAの確認事項',1100),
 ('1110','Accumulated Depreciation','減価償却累計額','asset','credit',true,true,'固定資産の評価勘定',1110),
 ('2010','Accounts Payable','未払金','liability','credit',false,true,null,2010),
 ('2020','Accrued Expenses','未払費用','liability','credit',false,true,null,2020),
 ('2030','Withholding Tax Payable','源泉徴収税預り金','liability','credit',false,true,null,2030),
 ('2040','Social Security Payable','社会保険料未払金','liability','credit',false,true,null,2040),
 ('2090','Other Payables','その他未払・負債','liability','credit',false,true,null,2090),
 ('3010','Head Office Funding','本社からの資金受入','equity','credit',false,true,'勘定区分（資本金・負債・その他）は現地CPA確認後に確定。売上ではない',3010),
 ('3020','Registered Capital','登録資本金','equity','credit',false,true,'必要に応じて使用。登録資本金・許可上の必要資金・実送金額・会計上の勘定は別管理（現地CPA確認）',3020),
 ('3030','Accumulated Balance','累積損益','equity','credit',false,true,'年度末の損益振替先',3030),
 ('3040','Current Year Result','当期損益','equity','credit',false,true,'表示用。決算で累積損益へ振替',3040),
 ('4090','Other Income (exceptional)','その他収入（例外的）','revenue','credit',false,false,'売上は計上しない。例外的な収入を記録する場合のみ使用。親会社からの送金には使用しない',4090),
 ('5010','Salary & Wages','給与・手当','expense','debit',false,true,null,5010),
 ('5020','Social Security Expenses','社会保険料（会社負担）','expense','debit',false,true,null,5020),
 ('5030','Employee Benefits','福利厚生・採用・研修費','expense','debit',false,false,'追加科目',5030),
 ('5110','Rent','家賃・管理費','expense','debit',false,true,null,5110),
 ('5120','Utilities','水道光熱費','expense','debit',false,true,null,5120),
 ('5130','Communication Expenses','通信費','expense','debit',false,true,null,5130),
 ('5140','IT & Software Expenses','ソフトウェア・クラウド費','expense','debit',false,false,'追加科目',5140),
 ('5150','Insurance Expenses','保険料','expense','debit',false,false,'追加科目',5150),
 ('5210','Transportation Expenses','交通費','expense','debit',false,true,null,5210),
 ('5220','Travel Expenses','出張・旅費','expense','debit',false,true,null,5220),
 ('5310','Office Supplies','事務用品・消耗品費','expense','debit',false,true,null,5310),
 ('5410','Professional Fees','専門家報酬・業務委託費','expense','debit',false,true,null,5410),
 ('5420','Government & Statutory Fees','法定費用・行政手数料','expense','debit',false,false,'追加科目（VISA・Work Permit等）',5420),
 ('5430','Entertainment & Marketing','接待・営業販促費','expense','debit',false,false,'追加科目',5430),
 ('5510','Bank Charges','銀行手数料','expense','debit',false,true,null,5510),
 ('5520','Foreign Exchange Gain/Loss','為替差損益','expense','debit',false,false,'追加科目。差益は貸方に記録',5520),
 ('5610','Depreciation Expenses','減価償却費','expense','debit',false,true,null,5610),
 ('5990','Other Expenses','雑費・その他','expense','debit',false,true,null,5990)
on conflict (code) do nothing;
insert into public.acc_item_map(item_code,account_id,note)
select v.i, a.id, v.n from (values
 ('A-01','5110',null),('A-02','5110',null),('A-03','5120',null),('A-04','5130',null),('A-05','5990',null),('A-06','5990',null),('A-07','5150',null),('A-08','5990',null),
 ('B-01','5010',null),('B-02','5010',null),('B-03','5010',null),('B-04','5010',null),('B-05','5010',null),('B-06','5020',null),('B-07','5030',null),('B-08','5030',null),('B-09','5030',null),('B-10','5030',null),('B-11','5030',null),
 ('B-90','2030','PND1の納付。源泉税預り金の支払として扱う想定（要確認）'),
 ('C-01','5210',null),('C-02','5210',null),('C-03','5210',null),('C-04','5220',null),('C-05','5220',null),('C-06','5210',null),('C-07','5220',null),('C-08','5210',null),('C-09','5220',null),
 ('D-01','5410',null),('D-02','5410',null),('D-03','5410',null),('D-04','5410',null),('D-05','5410',null),('D-06','5410',null),('D-07','5410',null),
 ('E-01','5420',null),('E-02','5420',null),('E-03','5420',null),('E-04','5420',null),('E-05','5410',null),('E-06','5410',null),('E-07','5420',null),('E-90','5420',null),
 ('F-01','5130',null),('F-02','5140',null),('F-03','5140',null),('F-04','5140',null),('F-05','5140',null),
 ('F-06','5310','資産計上基準が未確認のため暫定的に費用扱い（CPA確認後に固定資産へ変更可）'),('F-07','5310','資産計上基準が未確認のため暫定的に費用扱い'),
 ('F-08','5310',null),('F-09','5310',null),('F-10','5310',null),('F-11','5310',null),
 ('G-01','5430',null),('G-02','5430',null),('G-03','5430',null),('G-04','5430',null),('G-05','5430',null),('G-06','5430',null),
 ('H-01','5510',null),('H-02','5510',null),('H-03','5510',null),('H-04','5520',null),('H-05','5510',null),
 ('I-01','5990',null),('I-02','5990',null),('I-03','5990',null),('I-90','5990',null),
 ('J-01','1050',null),('J-02','1100',null),('J-03','1100',null),
 ('J-04','3010','資金受入。売上ではない。勘定区分は現地CPA確認後に確定'),('J-05','3020','資本金・資金移動の管理項目。現地CPA確認後に確定')
) v(i,c,n) join public.acc_accounts a on a.code = v.c
on conflict (item_code) do nothing;
insert into public.acc_periods(fiscal_year,label,start_date,end_date,note) values
 (2026,'FY2026（第1期・短期）','2026-11-01','2026-12-31','会計開始〜暦年末の短期'),
 (2027,'FY2027','2027-01-01','2027-12-31',null)
on conflict (fiscal_year) do nothing;
