-- 021: Business Travel & Visa（フェーズ1）出張者・出張案件・国別Visaプロファイル・チェックリスト・Invitation Letter
-- 既存テーブルは変更しない。追加のみ（例外: payroll_company に列を追加、payroll_audit_fn にpassport_noのマスクを追加）。管理者(is_admin)のみ。
-- 国籍・居住国・出発国・申請国は独立した項目。プロファイルの必須区分は初期は全て「未確認(pending)」。

-- 会社情報（既存の会社情報マスターpayroll_companyを再利用し、列を追加）
alter table public.payroll_company
  add column if not exists addr_th text, add column if not exists email text,
  add column if not exists logo_path text, add column if not exists stamp_path text, add column if not exists signature_path text;

-- 監査ログ: パスポート番号をマスク（既存関数の更新。他のキーの挙動は変更なし）
create or replace function public.payroll_audit_fn() returns trigger
language plpgsql security definer set search_path to 'public' as $function$
declare o jsonb; n jsonb; k text;
begin
  o := case when tg_op in ('UPDATE','DELETE') then to_jsonb(old) end;
  n := case when tg_op in ('INSERT','UPDATE') then to_jsonb(new) end;
  foreach k in array array['national_id','tax_id','sso_no','bank_name','bank_account','passport_no'] loop
    if n ? k and o is not null and (o->>k) is distinct from (n->>k) then n := jsonb_set(n, array[k], to_jsonb('*** (changed)'::text)); elsif n ? k then n := jsonb_set(n, array[k], to_jsonb('***'::text)); end if;
    if o ? k then o := jsonb_set(o, array[k], to_jsonb('***'::text)); end if;
  end loop;
  insert into public.payroll_audit(table_name,row_id,op,changed_by,old_data,new_data)
  values (tg_table_name, coalesce((n->>'id'),(o->>'id')), tg_op, auth.uid(), o, n);
  return coalesce(new, old);
end $function$;

create or replace function public.visa_touch_fn() returns trigger language plpgsql as $f$
begin new.updated_at := now(); new.updated_by := auth.uid(); return new; end $f$;

-- 出張元企業マスタ（origin_company_master）
create table public.visa_origin_companies (
  id uuid primary key default gen_random_uuid(),
  name text not null, name_local text, country text, address text, contact_name text, contact_email text, note text, active boolean not null default true,
  created_at timestamptz not null default now(), created_by uuid default auth.uid(), updated_at timestamptz not null default now(), updated_by uuid default auth.uid());

-- 出張者（business_travelers）。国籍と居住国は独立項目
create table public.business_travelers (
  id uuid primary key default gen_random_uuid(),
  full_name text not null, name_local text, nationality text not null,
  origin_company_id uuid references public.visa_origin_companies(id),
  employer_name text, department text, position text, email text, phone text,
  passport_no text, passport_country text, passport_issue date, passport_expiry date,
  residence_country text, residence_status text, residence_expiry date,
  abtc_holder boolean not null default false, abtc_note text,
  retention_until date, purged_at timestamptz, note text,
  created_at timestamptz not null default now(), created_by uuid default auth.uid(), updated_at timestamptz not null default now(), updated_by uuid default auth.uid());

-- 国別Visa申請プロファイル。nullの条件は「指定なし(どれでも可)」。国籍だけでは決めない
create table public.visa_profiles (
  id uuid primary key default gen_random_uuid(),
  name text not null, visa_type text not null default 'Non-Immigrant B',
  nationality text, residence_country text, departure_country text, application_country text, application_office text,
  embassy_name text, official_url text, doc_language text default 'English', validity_note text, lead_time_note text, additional_requirements text,
  verification_status text not null default 'pending_confirmation' check (verification_status in ('pending_confirmation','verified')),
  last_verified_date date, notes text, active boolean not null default true, version int not null default 1,
  created_at timestamptz not null default now(), created_by uuid default auth.uid(), updated_at timestamptz not null default now(), updated_by uuid default auth.uid());

create table public.visa_profile_docs (
  id uuid primary key default gen_random_uuid(),
  profile_id uuid not null references public.visa_profiles(id) on delete cascade,
  doc_key text not null, name_en text not null, name_zh text,
  side text not null check (side in ('traveler','thai')),
  requirement text not null default 'pending' check (requirement in ('required','conditional','optional','not_required','pending')),
  note text, sort_order int not null default 100,
  unique (profile_id, doc_key));

create table public.visa_profile_history (
  id uuid primary key default gen_random_uuid(),
  profile_id uuid not null references public.visa_profiles(id),
  version int not null, snapshot jsonb not null, reason text,
  changed_at timestamptz not null default now(), changed_by uuid default auth.uid());

-- 出張案件（business_trips）。適用したプロファイルはスナップショットで保持
create table public.business_trips (
  id uuid primary key default gen_random_uuid(),
  traveler_id uuid not null references public.business_travelers(id),
  destination_country text not null default 'Thailand', departure_country text,
  departure_date date, arrival_date date, entry_date date, exit_date date,
  purposes text[] not null default '{}', purpose_other text, visa_type text not null default 'Non-Immigrant B',
  entry_type text not null default 'single' check (entry_type in ('single','multiple')),
  visiting_company text, visiting_location text, activities text, purpose_detail text, accommodation text, cost_responsibility text, remarks text,
  application_country text, application_office text,
  profile_id uuid references public.visa_profiles(id), profile_snapshot jsonb,
  abtc_exempt boolean not null default false,
  app_status text not null default 'planning' check (app_status in ('planning','document_preparation','documents_completed','submitted','approved','rejected','cancelled')),
  application_date date, application_ref text, visa_issue_date date, visa_expiry_date date, visa_entry_type text, visa_file_path text, app_remarks text,
  created_at timestamptz not null default now(), created_by uuid default auth.uid(), updated_at timestamptz not null default now(), updated_by uuid default auth.uid(),
  check (exit_date is null or entry_date is null or exit_date >= entry_date));

create table public.visa_checklist_items (
  id uuid primary key default gen_random_uuid(),
  trip_id uuid not null references public.business_trips(id) on delete cascade,
  doc_key text not null, name_en text not null, name_zh text,
  side text not null check (side in ('traveler','thai')),
  requirement text not null default 'pending' check (requirement in ('required','conditional','optional','not_required','pending')),
  status text not null default 'not_started' check (status in ('not_started','preparing','completed','not_required','pending')),
  file_path text, note text, sort_order int not null default 100,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(), updated_by uuid default auth.uid(),
  unique (trip_id, doc_key));

-- Invitation Letter（発行履歴・バージョン管理。上書きしない）
create table public.visa_counters (year int primary key, last_no int not null default 0);
create table public.visa_letters (
  id uuid primary key default gen_random_uuid(),
  trip_id uuid not null references public.business_trips(id),
  letter_no text not null, version int not null,
  status text not null default 'issued' check (status in ('issued','superseded')),
  content jsonb not null, company_snapshot jsonb not null,
  file_path text, issued_at timestamptz not null default now(), issued_by uuid default auth.uid(),
  replaces_id uuid references public.visa_letters(id), reason text,
  superseded_at timestamptz, superseded_by uuid,
  unique (trip_id, version));
create unique index visa_one_active_letter on public.visa_letters(trip_id) where status = 'issued';

-- 閲覧・ダウンロード・発行・削除の記録（追記のみ）
create table public.visa_access_log (
  id uuid primary key default gen_random_uuid(),
  at timestamptz not null default now(), user_id uuid default auth.uid(),
  action text not null, ref_type text, ref_id uuid, note text);

alter table public.visa_origin_companies enable row level security;
alter table public.business_travelers enable row level security;
alter table public.visa_profiles enable row level security;
alter table public.visa_profile_docs enable row level security;
alter table public.visa_profile_history enable row level security;
alter table public.business_trips enable row level security;
alter table public.visa_checklist_items enable row level security;
alter table public.visa_counters enable row level security;
alter table public.visa_letters enable row level security;
alter table public.visa_access_log enable row level security;
create policy voc_all on public.visa_origin_companies for all using (public.is_admin()) with check (public.is_admin());
create policy bt_all on public.business_travelers for all using (public.is_admin()) with check (public.is_admin());
create policy btr_all on public.business_trips for all using (public.is_admin()) with check (public.is_admin());
create policy vci_all on public.visa_checklist_items for all using (public.is_admin()) with check (public.is_admin());
create policy vp_sel on public.visa_profiles for select using (public.is_admin());
create policy vpd_sel on public.visa_profile_docs for select using (public.is_admin());
create policy vph_sel on public.visa_profile_history for select using (public.is_admin());
create policy vl_sel on public.visa_letters for select using (public.is_admin());
create policy val_sel on public.visa_access_log for select using (public.is_admin());
-- visa_counters は直接アクセス不可（関数のみ）

create trigger touch_voc before update on public.visa_origin_companies for each row execute function public.visa_touch_fn();
create trigger touch_bt before update on public.business_travelers for each row execute function public.visa_touch_fn();
create trigger touch_vp before update on public.visa_profiles for each row execute function public.visa_touch_fn();
create trigger touch_btr before update on public.business_trips for each row execute function public.visa_touch_fn();
create trigger touch_vci before update on public.visa_checklist_items for each row execute function public.visa_touch_fn();
create trigger audit_voc after insert or update or delete on public.visa_origin_companies for each row execute function public.payroll_audit_fn();
create trigger audit_bt after insert or update or delete on public.business_travelers for each row execute function public.payroll_audit_fn();
create trigger audit_vp after insert or update or delete on public.visa_profiles for each row execute function public.payroll_audit_fn();
create trigger audit_btr after insert or update or delete on public.business_trips for each row execute function public.payroll_audit_fn();
create trigger audit_vci after insert or update or delete on public.visa_checklist_items for each row execute function public.payroll_audit_fn();

-- 発行済みレターは内容変更不可（状態の更新とPDFの添付のみ）
create or replace function public.visa_letter_guard_fn() returns trigger language plpgsql as $f$
begin
  if tg_op = 'DELETE' then raise exception 'Invitation Letterは削除できません（再発行すると旧版は「置換済み」として残ります）'; end if;
  if coalesce(current_setting('app.visa_purge', true), '') = '1' then return new; end if;
  if new.trip_id is distinct from old.trip_id or new.letter_no is distinct from old.letter_no or new.version is distinct from old.version or new.content is distinct from old.content
     or new.company_snapshot is distinct from old.company_snapshot or new.issued_at is distinct from old.issued_at or new.issued_by is distinct from old.issued_by or new.replaces_id is distinct from old.replaces_id then
    raise exception '発行済みのInvitation Letterの内容は変更できません（再発行してください）';
  end if;
  if old.file_path is not null and new.file_path is distinct from old.file_path then raise exception 'PDFは差し替えできません'; end if;
  if old.status = 'superseded' and new.status <> 'superseded' then raise exception '置換済みの版は戻せません'; end if;
  return new;
end $f$;
create trigger visa_letter_guard before update or delete on public.visa_letters for each row execute function public.visa_letter_guard_fn();

-- 記録
create or replace function public.visa_log(p_action text, p_type text, p_id uuid, p_note text default null) returns void
language plpgsql security definer set search_path = public as $f$
begin
  if not public.is_admin() then raise exception 'admin only'; end if;
  insert into visa_access_log(action, ref_type, ref_id, note) values (p_action, p_type, p_id, p_note);
end $f$;

-- プロファイルの一致判定: 指定された条件(nullでない項目)がすべて一致するものを、一致項目数の多い順に返す
create or replace function public.visa_profile_match(p_nat text, p_res text, p_dep text, p_appc text, p_office text, p_visa text)
returns table(profile_id uuid, score int) language plpgsql security definer set search_path = public as $f$
begin
  if not public.is_admin() then raise exception 'admin only'; end if;
  return query
  select p.id,
    (case when p.nationality is not null then 1 else 0 end + case when p.residence_country is not null then 1 else 0 end + case when p.departure_country is not null then 1 else 0 end
     + case when p.application_country is not null then 1 else 0 end + case when p.application_office is not null then 1 else 0 end + 1)::int as score
  from visa_profiles p
  where p.active
    and (p.nationality is null or lower(p.nationality) = lower(coalesce(p_nat, '')))
    and (p.residence_country is null or lower(p.residence_country) = lower(coalesce(p_res, '')))
    and (p.departure_country is null or lower(p.departure_country) = lower(coalesce(p_dep, '')))
    and (p.application_country is null or lower(p.application_country) = lower(coalesce(p_appc, '')))
    and (p.application_office is null or lower(p.application_office) = lower(coalesce(p_office, '')))
    and lower(p.visa_type) = lower(coalesce(nullif(p_visa, ''), p.visa_type))
  order by 2 desc, p.name;
end $f$;

-- プロファイルの保存（履歴を残す。理由メモ付き）
create or replace function public.visa_profile_save(p_id uuid, p_profile jsonb, p_docs jsonb, p_reason text default null) returns uuid
language plpgsql security definer set search_path = public as $f$
declare pid uuid := p_id; v int; snap jsonb;
begin
  if not public.is_admin() then raise exception 'admin only'; end if;
  if coalesce(trim(p_profile->>'name'), '') = '' then raise exception 'プロファイル名を入力してください'; end if;
  if pid is null then
    insert into visa_profiles(name, visa_type, nationality, residence_country, departure_country, application_country, application_office, embassy_name, official_url, doc_language, validity_note, lead_time_note, additional_requirements, verification_status, last_verified_date, notes, active)
    values (trim(p_profile->>'name'), coalesce(nullif(p_profile->>'visa_type',''), 'Non-Immigrant B'), nullif(trim(p_profile->>'nationality'),''), nullif(trim(p_profile->>'residence_country'),''), nullif(trim(p_profile->>'departure_country'),''),
      nullif(trim(p_profile->>'application_country'),''), nullif(trim(p_profile->>'application_office'),''), nullif(trim(p_profile->>'embassy_name'),''), nullif(trim(p_profile->>'official_url'),''), coalesce(nullif(p_profile->>'doc_language',''), 'English'),
      nullif(p_profile->>'validity_note',''), nullif(p_profile->>'lead_time_note',''), nullif(p_profile->>'additional_requirements',''), coalesce(nullif(p_profile->>'verification_status',''), 'pending_confirmation'),
      nullif(p_profile->>'last_verified_date','')::date, nullif(p_profile->>'notes',''), coalesce((p_profile->>'active')::boolean, true))
    returning id, version into pid, v;
  else
    update visa_profiles set name = trim(p_profile->>'name'), visa_type = coalesce(nullif(p_profile->>'visa_type',''), 'Non-Immigrant B'), nationality = nullif(trim(p_profile->>'nationality'),''),
      residence_country = nullif(trim(p_profile->>'residence_country'),''), departure_country = nullif(trim(p_profile->>'departure_country'),''), application_country = nullif(trim(p_profile->>'application_country'),''),
      application_office = nullif(trim(p_profile->>'application_office'),''), embassy_name = nullif(trim(p_profile->>'embassy_name'),''), official_url = nullif(trim(p_profile->>'official_url'),''),
      doc_language = coalesce(nullif(p_profile->>'doc_language',''), 'English'), validity_note = nullif(p_profile->>'validity_note',''), lead_time_note = nullif(p_profile->>'lead_time_note',''),
      additional_requirements = nullif(p_profile->>'additional_requirements',''), verification_status = coalesce(nullif(p_profile->>'verification_status',''), 'pending_confirmation'),
      last_verified_date = nullif(p_profile->>'last_verified_date','')::date, notes = nullif(p_profile->>'notes',''), active = coalesce((p_profile->>'active')::boolean, true), version = version + 1
    where id = pid returning version into v;
    if not found then raise exception 'プロファイルが見つかりません'; end if;
  end if;
  delete from visa_profile_docs where profile_id = pid;
  insert into visa_profile_docs(profile_id, doc_key, name_en, name_zh, side, requirement, note, sort_order)
  select pid, d.doc_key, d.name_en, nullif(d.name_zh,''), d.side, coalesce(nullif(d.requirement,''), 'pending'), nullif(d.note,''), coalesce(d.sort_order, 100)
  from jsonb_to_recordset(coalesce(p_docs, '[]'::jsonb)) as d(doc_key text, name_en text, name_zh text, side text, requirement text, note text, sort_order int);
  snap := jsonb_build_object('profile', (select to_jsonb(p) from visa_profiles p where p.id = pid),
    'docs', (select coalesce(jsonb_agg(to_jsonb(d) order by d.sort_order), '[]'::jsonb) from visa_profile_docs d where d.profile_id = pid));
  insert into visa_profile_history(profile_id, version, snapshot, reason) values (pid, v, snap, nullif(trim(coalesce(p_reason,'')), ''));
  return pid;
end $f$;

-- 出張案件にプロファイルを適用: 適用時点の要件をスナップショット保存し、不足している書類項目をチェックリストに追加（既存の進捗・添付は維持）
create or replace function public.visa_trip_apply_profile(p_trip uuid, p_profile uuid) returns void
language plpgsql security definer set search_path = public as $f$
declare snap jsonb;
begin
  if not public.is_admin() then raise exception 'admin only'; end if;
  if not exists (select 1 from visa_profiles where id = p_profile) then raise exception 'プロファイルが見つかりません'; end if;
  snap := jsonb_build_object('profile', (select to_jsonb(p) from visa_profiles p where p.id = p_profile),
    'docs', (select coalesce(jsonb_agg(to_jsonb(d) order by d.sort_order), '[]'::jsonb) from visa_profile_docs d where d.profile_id = p_profile), 'applied_at', now());
  update business_trips set profile_id = p_profile, profile_snapshot = snap where id = p_trip;
  if not found then raise exception '出張案件が見つかりません'; end if;
  insert into visa_checklist_items(trip_id, doc_key, name_en, name_zh, side, requirement, note, sort_order)
  select p_trip, d.doc_key, d.name_en, d.name_zh, d.side, d.requirement, d.note, d.sort_order from visa_profile_docs d where d.profile_id = p_profile
  on conflict (trip_id, doc_key) do nothing;
end $f$;

-- Invitation Letter の発行（番号採番・版管理）。再発行は旧版を「置換済み」にして新しい版を作る
create or replace function public.visa_letter_issue(p_trip uuid, p_content jsonb, p_company jsonb, p_replaces uuid default null, p_reason text default null) returns public.visa_letters
language plpgsql security definer set search_path = public as $f$
declare n int; y int := extract(year from now())::int; v int; no text; r public.visa_letters; old public.visa_letters;
begin
  if not public.is_admin() then raise exception 'admin only'; end if;
  perform pg_advisory_xact_lock(hashtext('visa_letter:' || p_trip::text));
  if not exists (select 1 from business_trips where id = p_trip) then raise exception '出張案件が見つかりません'; end if;
  if p_replaces is null then
    if exists (select 1 from visa_letters where trip_id = p_trip and status = 'issued') then raise exception 'この出張案件には発行済みのInvitation Letterがあります。内容を直す場合は「再発行」を使ってください'; end if;
    select letter_no into no from visa_letters where trip_id = p_trip order by version desc limit 1;
  else
    select * into old from visa_letters where id = p_replaces and trip_id = p_trip and status = 'issued';
    if not found then raise exception '再発行の対象（同じ出張案件の発行済みレター）が見つかりません'; end if;
    if coalesce(trim(p_reason), '') = '' then raise exception '再発行の理由を入力してください'; end if;
    no := old.letter_no;
  end if;
  if no is null then
    insert into visa_counters(year, last_no) values (y, 0) on conflict do nothing;
    update visa_counters set last_no = last_no + 1 where year = y returning last_no into n;
    no := 'INV-' || y || '-' || lpad(n::text, 4, '0');
  end if;
  select coalesce(max(version), 0) + 1 into v from visa_letters where trip_id = p_trip;
  if p_replaces is not null then
    update visa_letters set status = 'superseded', superseded_at = now(), superseded_by = auth.uid() where id = p_replaces;
  end if;
  insert into visa_letters(trip_id, letter_no, version, content, company_snapshot, replaces_id, reason)
  values (p_trip, no, v, jsonb_set(p_content, '{letter_no}', to_jsonb(no)), p_company, p_replaces, nullif(trim(coalesce(p_reason,'')), ''))
  returning * into r;
  insert into visa_access_log(action, ref_type, ref_id, note) values ('issue_letter', 'visa_letter', r.id, no || ' v' || v);
  return r;
end $f$;

create or replace function public.visa_letter_attach(p_letter uuid, p_path text) returns void
language plpgsql security definer set search_path = public as $f$
begin
  if not public.is_admin() then raise exception 'admin only'; end if;
  update visa_letters set file_path = p_path where id = p_letter and file_path is null;
  if not found then raise exception 'PDFを登録できません（登録済みか、レターが存在しません）'; end if;
end $f$;

-- パスポート情報の削除（不要になった個人情報の削除）。発行済みレターの控え内のパスポート番号も伏せる。PDFファイルは別途削除が必要
create or replace function public.visa_traveler_purge(p_traveler uuid, p_reason text) returns void
language plpgsql security definer set search_path = public as $f$
begin
  if not public.is_admin() then raise exception 'admin only'; end if;
  if coalesce(trim(p_reason), '') = '' then raise exception '削除の理由を入力してください'; end if;
  update business_travelers set passport_no = null, passport_country = null, passport_issue = null, passport_expiry = null, purged_at = now() where id = p_traveler;
  if not found then raise exception '出張者が見つかりません'; end if;
  perform set_config('app.visa_purge', '1', true);
  update visa_letters set content = jsonb_set(content, '{traveler,passport_no}', to_jsonb('(deleted)'::text))
  where trip_id in (select id from business_trips where traveler_id = p_traveler) and content #>> '{traveler,passport_no}' is not null;
  insert into visa_access_log(action, ref_type, ref_id, note) values ('purge_passport', 'traveler', p_traveler, p_reason);
end $f$;

revoke execute on function public.visa_log(text, text, uuid, text) from public, anon;
revoke execute on function public.visa_profile_match(text, text, text, text, text, text) from public, anon;
revoke execute on function public.visa_profile_save(uuid, jsonb, jsonb, text) from public, anon;
revoke execute on function public.visa_trip_apply_profile(uuid, uuid) from public, anon;
revoke execute on function public.visa_letter_issue(uuid, jsonb, jsonb, uuid, text) from public, anon;
revoke execute on function public.visa_letter_attach(uuid, text) from public, anon;
revoke execute on function public.visa_traveler_purge(uuid, text) from public, anon;
grant execute on function public.visa_log(text, text, uuid, text) to authenticated;
grant execute on function public.visa_profile_match(text, text, text, text, text, text) to authenticated;
grant execute on function public.visa_profile_save(uuid, jsonb, jsonb, text) to authenticated;
grant execute on function public.visa_trip_apply_profile(uuid, uuid) to authenticated;
grant execute on function public.visa_letter_issue(uuid, jsonb, jsonb, uuid, text) to authenticated;
grant execute on function public.visa_letter_attach(uuid, text) to authenticated;
grant execute on function public.visa_traveler_purge(uuid, text) to authenticated;

-- 初期プロファイル（初期設定候補。必須区分は全て「未確認」。法的要件は確定していない）
do $seed$
declare pid uuid; r record; d record;
begin
  for r in select * from (values
    ('Japan（日本国内から・Non-B）', 'Japan', 'Royal Thai Embassy, Tokyo（要確認）', 'TTTC人事通知(A-R1-076-2026, 2026-12-10)により、2027-01-01以降は日本国籍者も短期商用目的でビザ取得が前提。タイ政府の公式発表は未確認。ABTC保有者（タイ入国事前承認あり）は免除とされる。要件は申請先の公式案内で確認すること。', 'Recommendation Letter (issued by the home company)', '推荐信（派出公司出具）'),
    ('China（中国国内から・Non-B）', 'China', 'Royal Thai Embassy / Consulate General in China（管轄は要確認）', '中国国内の管轄(大使館/総領事館)ごとに要件が異なる可能性がある。中国語の書類名称を併記して管理する。', 'Employment Certificate / Recommendation Letter', '在职证明 / 推荐信'),
    ('Malaysia（マレーシア国内から・Non-B）', 'Malaysia', 'Royal Thai Embassy, Kuala Lumpur（要確認）', 'マレーシア在住者（国籍を問わない。日本人・中国人の駐在員等を含む）向け。マレーシアでの居住資格・申請条件は出張者ごとに確認すること。', 'Employment Certificate / Recommendation Letter', '在职证明 / 推荐信')
  ) as t(name, country, embassy, note, rec_en, rec_zh) loop
    insert into visa_profiles(name, visa_type, residence_country, departure_country, application_country, embassy_name, notes, verification_status)
    values (r.name, 'Non-Immigrant B', r.country, r.country, r.country, r.embassy, r.note, 'pending_confirmation') returning id into pid;
    insert into visa_profile_docs(profile_id, doc_key, name_en, name_zh, side, requirement, note, sort_order) values
      (pid, 'passport_copy', 'Passport Copy', '护照复印件', 'traveler', 'pending', '初期設定候補（法的要件は未確認）', 10),
      (pid, 'photo', 'Photograph', '照片', 'traveler', 'pending', '初期設定候補（法的要件は未確認）', 20),
      (pid, 'residence_proof', 'Proof of Current Residence', '现居住证明', 'traveler', 'pending', '初期設定候補（法的要件は未確認）', 30),
      (pid, 'recommendation_letter', r.rec_en, r.rec_zh, 'traveler', 'pending', '出張元企業が発行する書類。事務所では発行しない', 40),
      (pid, 'additional_traveler', 'Additional Supporting Documents (traveler side)', '其他证明文件（出差人员）', 'traveler', 'pending', '申請先の指定に応じて追加', 90),
      (pid, 'invitation_letter', 'Invitation Letter', '邀请函', 'thai', 'pending', '本システムで作成', 110),
      (pid, 'thai_host_registration', 'Thai Host Company Registration Documents (Representative Office Registration Certificate)', '泰国接待公司注册文件（代表处注册证明）', 'thai', 'pending', '代表事務所の登録書類がNon-B申請の招聘会社書類として受理されるかは未確認', 120),
      (pid, 'additional_thai', 'Additional Company Supporting Documents (Thai side)', '其他公司证明文件（泰国方）', 'thai', 'pending', '申請先の指定に応じて追加', 190);
    insert into visa_profile_history(profile_id, version, snapshot, reason)
    select pid, 1, jsonb_build_object('profile', (select to_jsonb(p) from visa_profiles p where p.id = pid), 'docs', (select jsonb_agg(to_jsonb(x) order by x.sort_order) from visa_profile_docs x where x.profile_id = pid)), '初期登録';
  end loop;
end $seed$;
