-- 014: 資金拠出・銀行口座・現金管理。本番DBには適用済み。既存テーブルは変更しない。管理者のみ。
-- 登録資本金・許可上の必要資金・初期運営資金予定・実送金額・実入金額・会計上の勘定は、それぞれ別の項目として保持する（自動で同一視しない）。
create table if not exists public.fund_settings (
  id uuid primary key default gen_random_uuid(),
  singleton boolean not null default true unique check (singleton),
  registered_capital numeric, registered_capital_ccy text default 'THB',
  required_investment numeric, required_investment_ccy text default 'THB',
  planned_initial_funds numeric, planned_initial_funds_ccy text default 'THB',
  parent_name text, parent_country text, parent_address text,
  required_transfer_amount numeric, required_transfer_deadline date,
  first_planned_date date,
  note text,
  updated_at timestamptz default now(), updated_by uuid
);
insert into public.fund_settings(singleton) values (true) on conflict do nothing;
create table if not exists public.bank_accounts (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  kind text not null default 'bank' check (kind in ('bank','cash')),
  bank_name text, branch text, account_no_masked text,
  currency text not null default 'THB' check (currency = 'THB'),
  opening_date date, opening_balance numeric not null default 0,
  is_active boolean not null default true,
  note text,
  created_at timestamptz default now(), created_by uuid default auth.uid(),
  updated_at timestamptz default now(), updated_by uuid
);
create table if not exists public.fund_transfers (
  id uuid primary key default gen_random_uuid(),
  status text not null default 'planned' check (status in ('planned','sent','received','cancelled')),
  planned_date date, planned_amount numeric, planned_ccy text,
  transfer_date date,
  source_name text,
  amount_sent numeric, currency_sent text, fx_rate numeric,
  thb_equivalent numeric,
  receipt_date date, bank_account_id uuid references public.bank_accounts(id),
  amount_received_thb numeric,
  remittance_fee_thb numeric not null default 0,
  fx_diff_thb numeric,
  evidence_path text, evidence_name text,
  acc_account_id uuid references public.acc_accounts(id),
  cancel_reason text,
  note text,
  created_at timestamptz default now(), created_by uuid default auth.uid(),
  updated_at timestamptz default now(), updated_by uuid
);
create table if not exists public.bank_transactions (
  id uuid primary key default gen_random_uuid(),
  bank_account_id uuid not null references public.bank_accounts(id),
  tx_date date not null,
  direction text not null check (direction in ('in','out')),
  amount_thb numeric not null check (amount_thb > 0),
  tx_type text not null default 'other' check (tx_type in ('funding_in','expense_payment','salary','tax_payment','bank_fee','transfer','other')),
  description text, counterparty text, ref_no text,
  fund_transfer_id uuid references public.fund_transfers(id),
  expense_id uuid,
  recon_status text not null default 'unmatched' check (recon_status in ('unmatched','matched')),
  matched_at timestamptz, matched_by uuid,
  status text not null default 'posted' check (status in ('posted','void')),
  void_reason text,
  created_at timestamptz default now(), created_by uuid default auth.uid(),
  updated_at timestamptz default now(), updated_by uuid
);
create unique index if not exists bank_tx_one_per_transfer on public.bank_transactions(fund_transfer_id) where fund_transfer_id is not null and status = 'posted';
create index if not exists bank_tx_acc_date on public.bank_transactions(bank_account_id, tx_date);
-- 銀行明細・実査との照合記録（追記のみ）
create table if not exists public.bank_reconciliations (
  id uuid primary key default gen_random_uuid(),
  bank_account_id uuid not null references public.bank_accounts(id),
  as_of date not null,
  statement_balance numeric not null,
  book_balance numeric not null,
  difference numeric not null,
  note text,
  created_at timestamptz default now(), created_by uuid default auth.uid()
);
create or replace function public.fund_touch_fn() returns trigger language plpgsql as $$
begin new.updated_at := now(); new.updated_by := auth.uid(); return new; end $$;
create or replace function public.fund_transfer_calc_fn() returns trigger language plpgsql as $$
begin
  if tg_op = 'DELETE' then raise exception '資金拠出の記録は削除できません。取消にしてください'; end if;
  if tg_op = 'UPDATE' and old.status = 'cancelled' then raise exception '取消済みの記録は変更できません'; end if;
  if new.status = 'cancelled' and coalesce(trim(new.cancel_reason),'') = '' then raise exception '取消の理由を入力してください'; end if;
  if new.status = 'planned' and (new.planned_date is null or new.planned_amount is null) then raise exception '送金予定日と予定額を入力してください'; end if;
  if new.status in ('sent','received') then
    if new.transfer_date is null or new.amount_sent is null or new.currency_sent is null or new.fx_rate is null then raise exception '送金日・送金額・通貨・為替レートを入力してください'; end if;
  end if;
  if new.status = 'received' then
    if new.receipt_date is null or new.bank_account_id is null or new.amount_received_thb is null then raise exception '入金日・入金先口座・入金額を入力してください'; end if;
  end if;
  if new.amount_sent is not null and new.fx_rate is not null then new.thb_equivalent := round(new.amount_sent * new.fx_rate, 2); else new.thb_equivalent := null; end if;
  if new.status = 'received' then new.fx_diff_thb := round(new.amount_received_thb + coalesce(new.remittance_fee_thb,0) - new.thb_equivalent, 2); else new.fx_diff_thb := null; end if;
  new.updated_at := now(); new.updated_by := auth.uid();
  return new;
end $$;
-- 入金済みの拠出は、入金先口座の入金取引へ自動で反映（二重登録しない）
create or replace function public.fund_transfer_sync_fn() returns trigger language plpgsql security definer set search_path = public as $$
begin
  perform set_config('app.sync','1',true);
  if new.status = 'received' then
    if exists (select 1 from bank_transactions where fund_transfer_id = new.id and status = 'posted') then
      update bank_transactions set bank_account_id = new.bank_account_id, tx_date = new.receipt_date, amount_thb = new.amount_received_thb
       where fund_transfer_id = new.id and status = 'posted';
    else
      insert into bank_transactions(bank_account_id, tx_date, direction, amount_thb, tx_type, description, counterparty, fund_transfer_id)
      values (new.bank_account_id, new.receipt_date, 'in', new.amount_received_thb, 'funding_in', '親会社からの資金受入', new.source_name, new.id);
    end if;
  else
    update bank_transactions set status = 'void', void_reason = '資金拠出が入金済みでなくなったため' where fund_transfer_id = new.id and status = 'posted';
  end if;
  perform set_config('app.sync','0',true);
  return new;
end $$;
create or replace function public.bank_tx_guard_fn() returns trigger language plpgsql as $$
begin
  if tg_op = 'DELETE' then raise exception '取引は削除できません。無効（void）にしてください'; end if;
  if coalesce(current_setting('app.sync', true),'0') = '1' then return new; end if;
  if old.status = 'void' then raise exception '無効にした取引は変更できません'; end if;
  if new.status = 'void' and coalesce(trim(new.void_reason),'') = '' then raise exception '無効にする理由を入力してください'; end if;
  if old.fund_transfer_id is not null and new.status <> 'void' and (new.amount_thb, new.tx_date, new.bank_account_id, new.direction) is distinct from (old.amount_thb, old.tx_date, old.bank_account_id, old.direction) then
    raise exception '資金拠出に紐付く取引は、資金拠出履歴から変更してください';
  end if;
  if old.recon_status = 'matched' and new.status <> 'void' and (new.amount_thb, new.tx_date, new.bank_account_id, new.direction) is distinct from (old.amount_thb, old.tx_date, old.bank_account_id, old.direction) then
    raise exception '照合済みの取引の金額・日付は変更できません。照合を外してください';
  end if;
  if new.recon_status = 'matched' and old.recon_status <> 'matched' then new.matched_at := now(); new.matched_by := auth.uid(); end if;
  if new.recon_status = 'unmatched' then new.matched_at := null; new.matched_by := null; end if;
  new.updated_at := now(); new.updated_by := auth.uid();
  return new;
end $$;
create or replace function public.bank_recon_guard_fn() returns trigger language plpgsql as $$
begin raise exception '照合記録は変更・削除できません'; end $$;
create or replace function public.bank_account_guard_fn() returns trigger language plpgsql as $$
begin
  if tg_op = 'DELETE' then raise exception '口座は削除できません。無効にしてください'; end if;
  if new.opening_balance is distinct from old.opening_balance and exists (select 1 from bank_transactions t where t.bank_account_id = old.id and t.status = 'posted') then
    raise exception '取引がある口座の期首残高は変更できません';
  end if;
  new.updated_at := now(); new.updated_by := auth.uid();
  return new;
end $$;
drop trigger if exists fund_settings_touch on public.fund_settings;
create trigger fund_settings_touch before update on public.fund_settings for each row execute function public.fund_touch_fn();
drop trigger if exists bank_accounts_guard on public.bank_accounts;
create trigger bank_accounts_guard before update or delete on public.bank_accounts for each row execute function public.bank_account_guard_fn();
drop trigger if exists fund_transfers_calc on public.fund_transfers;
create trigger fund_transfers_calc before insert or update or delete on public.fund_transfers for each row execute function public.fund_transfer_calc_fn();
drop trigger if exists fund_transfers_sync on public.fund_transfers;
create trigger fund_transfers_sync after insert or update on public.fund_transfers for each row execute function public.fund_transfer_sync_fn();
drop trigger if exists bank_tx_guard on public.bank_transactions;
create trigger bank_tx_guard before update or delete on public.bank_transactions for each row execute function public.bank_tx_guard_fn();
drop trigger if exists bank_recon_guard on public.bank_reconciliations;
create trigger bank_recon_guard before update or delete on public.bank_reconciliations for each row execute function public.bank_recon_guard_fn();
do $$ declare t text; begin
  foreach t in array array['fund_settings','bank_accounts','fund_transfers','bank_transactions','bank_reconciliations'] loop
    execute format('drop trigger if exists %I on public.%I', t||'_audit', t);
    execute format('create trigger %I after insert or update or delete on public.%I for each row execute function public.payroll_audit_fn()', t||'_audit', t);
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists %I on public.%I', t||'_admin', t);
    execute format('create policy %I on public.%I for all to authenticated using (public.is_admin()) with check (public.is_admin())', t||'_admin', t);
  end loop;
end $$;
create or replace view public.bank_balances with (security_invoker = true) as
select a.id, a.name, a.kind, a.is_active, a.opening_balance,
  a.opening_balance + coalesce(sum(case when t.direction = 'in' then t.amount_thb else -t.amount_thb end) filter (where t.status = 'posted'), 0) as book_balance,
  coalesce(sum(t.amount_thb) filter (where t.status = 'posted' and t.direction = 'in'), 0) as total_in,
  coalesce(sum(t.amount_thb) filter (where t.status = 'posted' and t.direction = 'out'), 0) as total_out
from public.bank_accounts a left join public.bank_transactions t on t.bank_account_id = a.id
group by a.id;
insert into storage.buckets(id,name,public) values ('funding-docs','funding-docs',false) on conflict do nothing;
drop policy if exists funding_docs_insert on storage.objects;
create policy funding_docs_insert on storage.objects for insert with check (bucket_id='funding-docs' and public.is_admin());
drop policy if exists funding_docs_select on storage.objects;
create policy funding_docs_select on storage.objects for select using (bucket_id='funding-docs' and public.is_admin());
