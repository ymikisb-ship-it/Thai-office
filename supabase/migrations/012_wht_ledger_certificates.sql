-- 012: WHT台帳・50 Tawi証明書（本番DBには適用済み）
alter table public.payroll_company add column if not exists signer_name text not null default '', add column if not exists signer_title text not null default '';

create table public.wht_rules (
  id uuid primary key default gen_random_uuid(),
  label text not null,
  payee_type text not null check (payee_type in ('individual','domestic_corp','foreign_corp')),
  income_type text not null check (income_type in ('1','2','3','4a','4b','5','6')),
  form text not null check (form in ('pnd3','pnd53','pnd54')),
  rate_pct numeric not null check (rate_pct >= 0 and rate_pct <= 100),
  confirmed_by text, note text, active boolean not null default true,
  created_at timestamptz not null default now(), created_by uuid default auth.uid());

create table public.wht_entries (
  id uuid primary key default gen_random_uuid(),
  expense_id uuid references public.expenses(id),
  applicable text not null default 'tbd' check (applicable in ('yes','no','tbd')),
  form text check (form in ('pnd3','pnd53','pnd54')),
  payee_type text check (payee_type in ('individual','domestic_corp','foreign_corp')),
  payee_name text, payee_tax_id text, payee_address text,
  vendor text, invoice_no text, invoice_date date, description text,
  income_type text check (income_type in ('1','2','3','4a','4b','5','6')), income_note text,
  rule_id uuid references public.wht_rules(id),
  rate_pct numeric check (rate_pct is null or (rate_pct >= 0 and rate_pct <= 100)),
  invoice_total numeric, vat_amount numeric not null default 0, base_amount numeric,
  wht_amount numeric, net_payment numeric,
  payment_date date,
  payer_mode text not null default 'withhold' check (payer_mode in ('withhold','every_time','one_time','other')),
  note text,
  created_at timestamptz not null default now(), created_by uuid default auth.uid(),
  updated_at timestamptz not null default now(), updated_by uuid default auth.uid());

create table public.wht_counters (year int primary key, last_no int not null default 0);

create table public.wht_certificates (
  id uuid primary key default gen_random_uuid(),
  entry_id uuid not null references public.wht_entries(id),
  cert_no text not null unique,
  book_no text,
  status text not null default 'issued' check (status in ('issued','cancelled')),
  issued_at timestamptz not null default now(), issued_by uuid default auth.uid(),
  snapshot jsonb not null, file_path text,
  replaces_id uuid references public.wht_certificates(id), reason text,
  cancelled_at timestamptz, cancelled_by uuid, cancel_reason text);
create unique index wht_one_active_cert on public.wht_certificates(entry_id) where status = 'issued';

alter table public.wht_rules enable row level security;
alter table public.wht_entries enable row level security;
alter table public.wht_counters enable row level security;
alter table public.wht_certificates enable row level security;
create policy wr_all on public.wht_rules for all using (public.is_admin()) with check (public.is_admin());
create policy we_all on public.wht_entries for all using (public.is_admin()) with check (public.is_admin());
create policy wc_sel on public.wht_certificates for select using (public.is_admin());
-- wht_counters / wht_certificates の書き込みは SECURITY DEFINER 関数のみ

create trigger audit_wrules after insert or update or delete on public.wht_rules for each row execute function public.payroll_audit_fn();
create trigger audit_wentries after insert or update or delete on public.wht_entries for each row execute function public.payroll_audit_fn();
create trigger audit_wcerts after insert or update or delete on public.wht_certificates for each row execute function public.payroll_audit_fn();

-- 金額はDB側で計算(小数第2位で四捨五入)。発行済みの証明書がある台帳行は変更不可
create or replace function public.wht_entry_fn() returns trigger language plpgsql as $f$
begin
  if tg_op = 'UPDATE' and exists (select 1 from public.wht_certificates c where c.entry_id = old.id and c.status = 'issued') then
    raise exception '発行済みの証明書があるため変更できません。先に証明書を取消してください';
  end if;
  if new.applicable = 'no' then
    new.form := null; new.rate_pct := null; new.base_amount := null; new.wht_amount := null; new.net_payment := null;
  else
    if new.base_amount is null and new.invoice_total is not null then new.base_amount := new.invoice_total - coalesce(new.vat_amount,0); end if;
    if new.base_amount is not null and new.rate_pct is not null then
      new.wht_amount := round(new.base_amount * new.rate_pct / 100, 2);
      new.net_payment := coalesce(new.invoice_total, new.base_amount + coalesce(new.vat_amount,0)) - new.wht_amount;
    else new.wht_amount := null; new.net_payment := null; end if;
  end if;
  new.updated_at := now(); new.updated_by := auth.uid();
  return new;
end $f$;
create trigger entry_calc before insert or update on public.wht_entries for each row execute function public.wht_entry_fn();

create or replace function public.wht_cert_guard_fn() returns trigger language plpgsql as $f$
begin
  if tg_op = 'DELETE' then raise exception '証明書は削除できません（取消してください）'; end if;
  if new.cert_no is distinct from old.cert_no or new.snapshot is distinct from old.snapshot or new.entry_id is distinct from old.entry_id
     or new.issued_at is distinct from old.issued_at or new.issued_by is distinct from old.issued_by or new.replaces_id is distinct from old.replaces_id then
    raise exception '発行済みの証明書の内容は変更できません（取消して再発行してください）';
  end if;
  if old.file_path is not null and new.file_path is distinct from old.file_path then raise exception 'PDFは差し替えできません'; end if;
  if old.status = 'cancelled' and new.status <> 'cancelled' then raise exception '取消済みの証明書は戻せません'; end if;
  return new;
end $f$;
create trigger cert_guard before update or delete on public.wht_certificates for each row execute function public.wht_cert_guard_fn();

create or replace function public.wht_issue(p_entry uuid, p_snapshot jsonb, p_replaces uuid default null, p_reason text default null) returns public.wht_certificates
language plpgsql security definer set search_path = public as $f$
declare e public.wht_entries; n int; y int := extract(year from now())::int; c public.wht_certificates; miss text[] := '{}';
begin
  if not public.is_admin() then raise exception 'admin only'; end if;
  select * into e from wht_entries where id = p_entry for update;
  if not found then raise exception '台帳行が見つかりません'; end if;
  if e.applicable <> 'yes' then raise exception 'WHT対象（yes）の支払いだけ証明書を発行できます'; end if;
  if e.form is null then miss := miss || '申告区分'; end if;
  if coalesce(e.payee_name,'') = '' then miss := miss || '支払先名称'; end if;
  if coalesce(e.payee_tax_id,'') = '' then miss := miss || '支払先Tax ID'; end if;
  if coalesce(e.payee_address,'') = '' then miss := miss || '支払先住所'; end if;
  if e.income_type is null then miss := miss || '所得区分'; end if;
  if e.rate_pct is null or e.base_amount is null or e.wht_amount is null then miss := miss || '税率・対象金額'; end if;
  if e.payment_date is null then miss := miss || '支払日'; end if;
  if array_length(miss,1) > 0 then raise exception '証明書を発行できません。未入力: %', array_to_string(miss, ' / '); end if;
  if p_replaces is not null then
    if not exists (select 1 from wht_certificates where id = p_replaces and entry_id = p_entry and status = 'cancelled') then raise exception '再発行は、同じ支払いの取消済み証明書を指定してください'; end if;
    if coalesce(p_reason,'') = '' then raise exception '再発行の理由を入力してください'; end if;
  end if;
  insert into wht_counters(year,last_no) values (y,0) on conflict do nothing;
  update wht_counters set last_no = last_no + 1 where year = y returning last_no into n;
  insert into wht_certificates(entry_id, cert_no, book_no, snapshot, replaces_id, reason)
  values (p_entry, 'WHT-' || y || '-' || lpad(n::text, 4, '0'), y::text,
          jsonb_set(p_snapshot, '{cert_no}', to_jsonb('WHT-' || y || '-' || lpad(n::text, 4, '0'))), p_replaces, p_reason)
  returning * into c;
  return c;
end $f$;

create or replace function public.wht_attach_file(p_cert uuid, p_path text) returns void language plpgsql security definer set search_path = public as $f$
begin
  if not public.is_admin() then raise exception 'admin only'; end if;
  update wht_certificates set file_path = p_path where id = p_cert and file_path is null;
  if not found then raise exception 'PDFを登録できません（登録済みか、証明書が存在しません）'; end if;
end $f$;

create or replace function public.wht_cancel(p_cert uuid, p_reason text) returns void language plpgsql security definer set search_path = public as $f$
begin
  if not public.is_admin() then raise exception 'admin only'; end if;
  if coalesce(trim(p_reason),'') = '' then raise exception '取消の理由を入力してください'; end if;
  update wht_certificates set status = 'cancelled', cancelled_at = now(), cancelled_by = auth.uid(), cancel_reason = p_reason where id = p_cert and status = 'issued';
  if not found then raise exception '発行済みの証明書が見つかりません'; end if;
end $f$;

-- 月次のWHT申告タスクを用意(給与PND1とは別のタスク)
create or replace function public.wht_ensure_task(p_ym text) returns uuid language plpgsql security definer set search_path = public as $f$
declare nxt date; id uuid; g int := (select value::int from compliance_settings where key='pnd1_due_day_efiling');
begin
  if not public.is_admin() then raise exception 'admin only'; end if;
  nxt := (to_date(p_ym || '-01','YYYY-MM-DD') + interval '1 month')::date;
  insert into compliance_tasks(kind, period, title, due_date, note)
  values ('wht', p_ym, '源泉徴収税(PND.3/53/54) 申告・納付（' || p_ym || '支払分）', make_date(extract(year from nxt)::int, extract(month from nxt)::int, g), '取引先への支払に伴う源泉徴収税。給与のPND1とは別。期限はTTTP確認のうえ変更可。')
  on conflict (kind, period) do nothing;
  select t.id into id from compliance_tasks t where kind = 'wht' and period = p_ym;
  return id;
end $f$;
