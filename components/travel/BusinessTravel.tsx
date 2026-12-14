'use client'
// Business Travel & Visa（フェーズ1）: 出張案件 / 出張者 / 設定（国別プロファイル・会社情報・出張元企業）。管理者のみ。
// Visa申請そのもの（e-Visa等）は外部サイトで担当者が実施する（このシステムは書類の準備・管理のみ）。
import { useCallback, useEffect, useMemo, useState } from 'react'
import { createBrowserClient } from '@/lib/supabase/client'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { type SB, type Flash, type Traveler, type Trip, type Profile, type Item, type Letter, type OriginCo, type CompanySnap, COUNTRIES, PURPOSES, REQ, CK, APPST, maskPassport, daysBetween, openFile, uploadFile } from './common'
import InvitationLetter from './InvitationLetter'
import TravelSettings from './TravelSettings'

type Tab = 'trips' | 'travelers' | 'settings'
const TABS: [Tab, string][] = [['trips', '出張案件 / Business Trips'], ['travelers', '出張者 / Travelers'], ['settings', '設定 / Settings']]
const inp = 'h-8 border rounded-md px-2 text-sm bg-white w-full'
const L = (label: string, node: React.ReactNode) => <label className="text-xs space-y-1 block"><span className="text-slate-500">{label}</span>{node}</label>
const nz = (s: string | null | undefined) => (s ?? '').trim() || null

export default function BusinessTravel() {
  const sb = useMemo(() => createBrowserClient(), [])
  const [admin, setAdmin] = useState<boolean | null>(null)
  const [tab, setTab] = useState<Tab>('trips')
  const [travelers, setTravelers] = useState<Traveler[]>([])
  const [trips, setTrips] = useState<Trip[]>([])
  const [items, setItems] = useState<Item[]>([])
  const [profiles, setProfiles] = useState<Profile[]>([])
  const [letters, setLetters] = useState<Letter[]>([])
  const [origins, setOrigins] = useState<OriginCo[]>([])
  const [company, setCompany] = useState<CompanySnap | null>(null)
  const [newFor, setNewFor] = useState<string | null>(null)
  const [msg, setMsg] = useState<{ t: 'ok' | 'err'; s: string } | null>(null)
  const flash: Flash = useCallback((t, s) => { setMsg({ t, s }); setTimeout(() => setMsg(null), 9000) }, [])
  const reload = useCallback(async () => {
    const [a, b, c, d, e, f, g] = await Promise.all([sb.from('business_travelers').select('*').order('full_name'), sb.from('business_trips').select('*').order('entry_date', { ascending: false, nullsFirst: true }),
      sb.from('visa_checklist_items').select('*').order('sort_order'), sb.from('visa_profiles').select('*').order('name'), sb.from('visa_letters').select('*').order('issued_at', { ascending: false }),
      sb.from('visa_origin_companies').select('*').order('name'), sb.from('payroll_company').select('*').eq('id', 1).single()])
    const err = [a, b, c, d, e, f].find(x => x.error); if (err?.error) { flash('err', err.error.message); return }
    setTravelers((a.data ?? []) as unknown as Traveler[]); setTrips((b.data ?? []) as unknown as Trip[]); setItems((c.data ?? []) as unknown as Item[]); setProfiles((d.data ?? []) as unknown as Profile[])
    setLetters((e.data ?? []) as unknown as Letter[]); setOrigins((f.data ?? []) as unknown as OriginCo[])
    const k = (g.data ?? null) as unknown as Record<string, string | null> | null
    setCompany(k ? { name_en: k.name_en ?? '', name_th: k.name_th ?? '', addr_en: k.addr_en ?? '', addr_th: k.addr_th ?? '', phone: k.phone ?? '', email: k.email ?? '', signer_name: k.signer_name ?? '', signer_title: k.signer_title ?? '', logo_path: k.logo_path ?? null, stamp_path: k.stamp_path ?? null, signature_path: k.signature_path ?? null } : null)
  }, [sb, flash])
  useEffect(() => {
    sb.auth.getUser().then(async ({ data: { user } }: { data: { user: { id: string } | null } }) => {
      if (!user) { setAdmin(false); return }
      const { data } = await sb.from('users').select('role').eq('id', user.id).single()
      const ok = data?.role === 'admin'; setAdmin(ok); if (ok) reload()
    })
  }, [sb, reload])
  if (admin === null) return <div className="p-6 text-slate-400">読み込み中...</div>
  if (!admin) return <div className="p-6 text-sm text-slate-600">この機能は管理者のみ利用できます。 / Administrators only.</div>
  return (
    <div className="p-4 md:p-6 space-y-4 max-w-[1400px]">
      <div><h1 className="text-xl font-bold text-slate-900">Business Travel &amp; Visa（出張者・Visa書類管理）</h1>
        <p className="text-xs text-slate-500 mt-0.5">タイへの出張者の情報・出張案件・Visa申請書類の準備状況を管理し、Invitation Letterを作成します。Visa申請そのもの（e-Visa等）は担当者が公式サイトで行います。必要書類の区分は、公式の確認が取れるまで「Pending Confirmation」です。</p></div>
      <div className="flex flex-wrap gap-1 border-b">{TABS.map(([k, l]) => <button key={k} onClick={() => setTab(k)} className={'px-3 py-2 text-sm border-b-2 -mb-px ' + (tab === k ? 'border-blue-600 text-blue-700 font-medium' : 'border-transparent text-slate-500 hover:text-slate-800')}>{l}</button>)}</div>
      {msg && <div className={'text-sm rounded-md px-3 py-2 ' + (msg.t === 'ok' ? 'bg-green-50 text-green-700' : 'bg-red-50 text-red-700')}>{msg.s}</div>}
      {tab === 'trips' && <Trips sb={sb} flash={flash} travelers={travelers} trips={trips} items={items} profiles={profiles} letters={letters} company={company} reload={reload} newFor={newFor} clearNew={() => setNewFor(null)} />}
      {tab === 'travelers' && <Travelers sb={sb} flash={flash} travelers={travelers} origins={origins} reload={reload} startTrip={id => { setNewFor(id); setTab('trips') }} />}
      {tab === 'settings' && <TravelSettings sb={sb} flash={flash} profiles={profiles} origins={origins} company={company} reload={reload} />}
    </div>
  )
}

// ───────── 出張者 ─────────
function Travelers({ sb, flash, travelers, origins, reload, startTrip }: { sb: SB; flash: Flash; travelers: Traveler[]; origins: OriginCo[]; reload: () => Promise<void>; startTrip: (id: string) => void }) {
  const [q, setQ] = useState('')
  const [f, setF] = useState<Partial<Traveler> | null>(null)
  const [shown, setShown] = useState<Record<string, boolean>>({})
  const [busy, setBusy] = useState(false)
  const set = (k: keyof Traveler, v: unknown) => setF(p => ({ ...p, [k]: v }))
  const list = travelers.filter(t => !q || (t.full_name + (t.name_local ?? '') + (t.employer_name ?? '') + t.nationality).toLowerCase().includes(q.toLowerCase()))
  const soon = new Date(); soon.setMonth(soon.getMonth() + 6); const soonS = soon.toISOString().slice(0, 10)
  async function open(t: Partial<Traveler>) { if (t.id) await sb.rpc('visa_log', { p_action: 'view_passport', p_type: 'traveler', p_id: t.id, p_note: 'edit form' }); setF(t) }
  async function reveal(t: Traveler) { await sb.rpc('visa_log', { p_action: 'view_passport', p_type: 'traveler', p_id: t.id, p_note: 'list reveal' }); setShown(s => ({ ...s, [t.id]: !s[t.id] })) }
  async function save() {
    if (!f) return
    if (!nz(f.full_name) || !nz(f.nationality)) { flash('err', '氏名（パスポート表記）と国籍は必須です'); return }
    const b = { full_name: nz(f.full_name), name_local: nz(f.name_local), nationality: nz(f.nationality), origin_company_id: f.origin_company_id || null, employer_name: nz(f.employer_name), department: nz(f.department), position: nz(f.position), email: nz(f.email), phone: nz(f.phone),
      passport_no: nz(f.passport_no), passport_country: nz(f.passport_country), passport_issue: f.passport_issue || null, passport_expiry: f.passport_expiry || null, residence_country: nz(f.residence_country), residence_status: nz(f.residence_status), residence_expiry: f.residence_expiry || null,
      abtc_holder: !!f.abtc_holder, abtc_note: nz(f.abtc_note), retention_until: f.retention_until || null, note: nz(f.note) }
    setBusy(true)
    const r = f.id ? await sb.from('business_travelers').update(b as never).eq('id', f.id) : await sb.from('business_travelers').insert(b as never)
    setBusy(false)
    if (r.error) flash('err', r.error.message); else { setF(null); await reload(); flash('ok', '保存しました') }
  }
  async function purge(t: Traveler) {
    const reason = prompt('パスポート情報を削除する理由を入力してください（記録に残ります）。発行済みレター内の控えのパスポート番号も伏せられます。PDFファイルは別途削除が必要です。'); if (!reason) return
    if (!confirm(t.full_name + ' のパスポート情報を削除します。元に戻せません。よろしいですか？')) return
    const { error } = await sb.rpc('visa_traveler_purge', { p_traveler: t.id, p_reason: reason })
    if (error) flash('err', error.message); else { await reload(); flash('ok', 'パスポート情報を削除しました') }
  }
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2"><Button size="sm" onClick={() => setF({ nationality: '', abtc_holder: false })}>新規出張者</Button><input placeholder="氏名・会社・国籍で検索" value={q} onChange={e => setQ(e.target.value)} className="h-8 border rounded-md px-2 text-sm bg-white w-56" />
        <span className="text-[11px] text-slate-400">パスポート情報は管理者のみ閲覧できます。一覧では下4桁のみ表示し、表示・編集の操作は記録されます。</span></div>
      {f && <Card><CardContent className="pt-4 space-y-3"><p className="text-sm font-semibold">{f.id ? '出張者の編集' : '出張者の登録'}</p>
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
          {L('氏名（パスポート表記）*', <input value={f.full_name ?? ''} onChange={e => set('full_name', e.target.value)} className={inp} />)}
          {L('氏名（現地語）', <input value={f.name_local ?? ''} onChange={e => set('name_local', e.target.value)} className={inp} />)}
          {L('国籍 Nationality *', <input list="countries" value={f.nationality ?? ''} onChange={e => set('nationality', e.target.value)} className={inp} />)}
          {L('出張元企業（マスタ）', <select value={f.origin_company_id ?? ''} onChange={e => { const o = origins.find(x => x.id === e.target.value); setF(p => ({ ...p, origin_company_id: e.target.value || null, employer_name: o ? o.name : p?.employer_name })) }} className={inp}><option value="">未選択</option>{origins.filter(o => o.active).map(o => <option key={o.id} value={o.id}>{o.name}</option>)}</select>)}
          {L('所属会社名 Employer', <input value={f.employer_name ?? ''} onChange={e => set('employer_name', e.target.value)} className={inp} />)}
          {L('部署', <input value={f.department ?? ''} onChange={e => set('department', e.target.value)} className={inp} />)}
          {L('役職 Position', <input value={f.position ?? ''} onChange={e => set('position', e.target.value)} className={inp} />)}
          {L('メール', <input value={f.email ?? ''} onChange={e => set('email', e.target.value)} className={inp} />)}
          {L('電話', <input value={f.phone ?? ''} onChange={e => set('phone', e.target.value)} className={inp} />)}
          {L('居住国 Country of Residence', <input list="countries" value={f.residence_country ?? ''} onChange={e => set('residence_country', e.target.value)} className={inp} />)}
          {L('現在の在留資格・滞在資格', <input value={f.residence_status ?? ''} onChange={e => set('residence_status', e.target.value)} className={inp} />)}
          {L('在留期限（該当する場合）', <input type="date" value={f.residence_expiry ?? ''} onChange={e => set('residence_expiry', e.target.value)} className={inp} />)}
          {L('パスポート番号', <input value={f.passport_no ?? ''} onChange={e => set('passport_no', e.target.value)} className={inp} />)}
          {L('発行国', <input list="countries" value={f.passport_country ?? ''} onChange={e => set('passport_country', e.target.value)} className={inp} />)}
          {L('発行日', <input type="date" value={f.passport_issue ?? ''} onChange={e => set('passport_issue', e.target.value)} className={inp} />)}
          {L('有効期限', <input type="date" value={f.passport_expiry ?? ''} onChange={e => set('passport_expiry', e.target.value)} className={inp} />)}
          {L('ABTC保有', <select value={f.abtc_holder ? '1' : '0'} onChange={e => set('abtc_holder', e.target.value === '1')} className={inp}><option value="0">なし</option><option value="1">あり</option></select>)}
          {L('ABTCメモ（タイ入国承認の有無など）', <input value={f.abtc_note ?? ''} onChange={e => set('abtc_note', e.target.value)} className={inp} />)}
          {L('個人情報の保管期限', <input type="date" value={f.retention_until ?? ''} onChange={e => set('retention_until', e.target.value)} className={inp} />)}
          {L('備考', <input value={f.note ?? ''} onChange={e => set('note', e.target.value)} className={inp} />)}
        </div>
        <p className="text-[11px] text-slate-400">国籍・居住国は別々の項目です。出発国・申請国・申請先は、出張案件ごとに指定します（国籍から自動決定しません）。</p>
        <div className="flex gap-2"><Button size="sm" onClick={save} disabled={busy}>保存</Button><Button size="sm" variant="outline" onClick={() => setF(null)}>キャンセル</Button></div></CardContent></Card>}
      <datalist id="countries">{COUNTRIES.map(c => <option key={c} value={c} />)}</datalist>
      <Card><CardContent className="p-0 overflow-x-auto"><table className="w-full text-xs"><thead><tr className="border-b bg-slate-50 text-slate-500"><th className="p-2 text-left">氏名</th><th className="p-2 text-left">国籍</th><th className="p-2 text-left">居住国</th><th className="p-2 text-left">所属会社</th><th className="p-2 text-left">パスポート</th><th className="p-2 text-left">有効期限</th><th className="p-2">ABTC</th><th className="p-2 text-left">保管期限</th><th className="p-2" /></tr></thead>
        <tbody>{list.map(t => { const exp = t.passport_expiry && t.passport_expiry < soonS; const ret = t.retention_until && t.retention_until < new Date().toISOString().slice(0, 10); return (
          <tr key={t.id} className="border-b"><td className="p-2">{t.full_name}{t.name_local ? <span className="text-slate-400"> {t.name_local}</span> : ''}</td><td className="p-2">{t.nationality}</td><td className="p-2">{t.residence_country ?? '-'}</td><td className="p-2">{t.employer_name ?? '-'}</td>
            <td className="p-2">{t.purged_at ? <span className="text-slate-400">削除済み</span> : shown[t.id] ? t.passport_no ?? '-' : maskPassport(t.passport_no)} {t.passport_no && <button className="text-blue-600 underline ml-1" onClick={() => reveal(t)}>{shown[t.id] ? '隠す' : '表示'}</button>}</td>
            <td className={'p-2 ' + (exp ? 'text-red-700' : '')}>{t.passport_expiry ?? '-'}{exp ? '（6か月以内に期限）' : ''}</td><td className="p-2 text-center">{t.abtc_holder ? '●' : ''}</td><td className={'p-2 ' + (ret ? 'text-red-700' : '')}>{t.retention_until ?? '-'}{ret ? '（期限超過）' : ''}</td>
            <td className="p-2 text-right whitespace-nowrap"><button className="text-blue-600 underline mr-2" onClick={() => open(t)}>編集</button><button className="text-blue-600 underline mr-2" onClick={() => startTrip(t.id)}>出張案件を作成</button>{t.passport_no && <button className="text-red-600 underline" onClick={() => purge(t)}>パスポート情報を削除</button>}</td></tr>) })}
          {list.length === 0 && <tr><td colSpan={9} className="p-6 text-center text-slate-400">出張者が登録されていません</td></tr>}</tbody></table></CardContent></Card>
    </div>)
}

// ───────── 出張案件 ─────────
function Trips({ sb, flash, travelers, trips, items, profiles, letters, company, reload, newFor, clearNew }: { sb: SB; flash: Flash; travelers: Traveler[]; trips: Trip[]; items: Item[]; profiles: Profile[]; letters: Letter[]; company: CompanySnap | null; reload: () => Promise<void>; newFor: string | null; clearNew: () => void }) {
  const [f, setF] = useState<Partial<Trip> | null>(null)
  const [sel, setSel] = useState<string | null>(null)
  const [q, setQ] = useState('')
  const [fs, setFs] = useState('')
  const [busy, setBusy] = useState(false)
  const set = (k: keyof Trip, v: unknown) => setF(p => ({ ...p, [k]: v }))
  const trv = (id: string) => travelers.find(t => t.id === id)
  useEffect(() => { if (newFor) { pickTraveler(newFor, true); clearNew() } }, [newFor]) // eslint-disable-line react-hooks/exhaustive-deps
  function pickTraveler(id: string, fresh = false) {
    const t = trv(id)
    setF(p => ({ ...(fresh ? {} : p), traveler_id: id, destination_country: 'Thailand', visa_type: 'Non-Immigrant B', entry_type: 'single', purposes: p?.purposes ?? [], departure_country: p?.departure_country ?? t?.residence_country ?? null, application_country: p?.application_country ?? t?.residence_country ?? null }))
  }
  const list = trips.filter(t => { const tr = trv(t.traveler_id); return (!q || ((tr?.full_name ?? '') + (tr?.nationality ?? '') + (tr?.employer_name ?? '') + (t.application_country ?? '')).toLowerCase().includes(q.toLowerCase())) && (!fs || t.app_status === fs) })
  const prog = (id: string) => { const it = items.filter(i => i.trip_id === id && i.status !== 'not_required'); return it.length ? it.filter(i => i.status === 'completed').length + '/' + it.length : '-' }
  async function save() {
    if (!f?.traveler_id) { flash('err', '出張者を選択してください'); return }
    const b = { traveler_id: f.traveler_id, destination_country: f.destination_country || 'Thailand', departure_country: nz(f.departure_country), departure_date: f.departure_date || null, arrival_date: f.arrival_date || null, entry_date: f.entry_date || null, exit_date: f.exit_date || null,
      purposes: f.purposes ?? [], purpose_other: nz(f.purpose_other), visa_type: f.visa_type || 'Non-Immigrant B', entry_type: f.entry_type || 'single', visiting_company: nz(f.visiting_company), visiting_location: nz(f.visiting_location), activities: nz(f.activities), purpose_detail: nz(f.purpose_detail),
      accommodation: nz(f.accommodation), cost_responsibility: nz(f.cost_responsibility), remarks: nz(f.remarks), application_country: nz(f.application_country), application_office: nz(f.application_office) }
    if (b.entry_date && b.exit_date && b.exit_date < b.entry_date) { flash('err', '出国予定日が入国予定日より前です'); return }
    setBusy(true)
    try {
      if (f.id) { const r = await sb.from('business_trips').update(b as never).eq('id', f.id); if (r.error) throw new Error(r.error.message); flash('ok', '保存しました') }
      else {
        const r = await sb.from('business_trips').insert(b as never).select('id').single(); if (r.error) throw new Error(r.error.message)
        const id = (r.data as unknown as { id: string }).id; const t = trv(b.traveler_id)
        const m = await sb.rpc('visa_profile_match', { p_nat: t?.nationality ?? '', p_res: t?.residence_country ?? '', p_dep: b.departure_country ?? '', p_appc: b.application_country ?? '', p_office: b.application_office ?? '', p_visa: b.visa_type })
        const best = ((m.data ?? []) as unknown as { profile_id: string }[])[0]
        if (best) { const a = await sb.rpc('visa_trip_apply_profile', { p_trip: id, p_profile: best.profile_id }); if (a.error) throw new Error(a.error.message); flash('ok', '登録しました。プロファイル「' + (profiles.find(p => p.id === best.profile_id)?.name ?? '') + '」を適用し、チェックリストを作成しました') }
        else flash('ok', '登録しました。該当する国別プロファイルがありません。詳細でプロファイルを選択するか、設定で追加してください')
        setSel(id)
      }
      setF(null); await reload()
    } catch (e) { flash('err', (e as Error).message) } finally { setBusy(false) }
  }
  const dur = f ? daysBetween(f.entry_date ?? null, f.exit_date ?? null) : null
  const cur = sel ? trips.find(t => t.id === sel) : null
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2"><Button size="sm" onClick={() => setF({ destination_country: 'Thailand', visa_type: 'Non-Immigrant B', entry_type: 'single', purposes: [] })}>新規出張案件</Button>
        <input placeholder="氏名・国籍・会社で検索" value={q} onChange={e => setQ(e.target.value)} className="h-8 border rounded-md px-2 text-sm bg-white w-52" />
        <select value={fs} onChange={e => setFs(e.target.value)} className="h-8 border rounded-md px-2 text-sm bg-white"><option value="">申請状況:すべて</option>{Object.entries(APPST).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></div>
      {f && <Card><CardContent className="pt-4 space-y-3"><p className="text-sm font-semibold">{f.id ? '出張案件の編集' : '出張案件の登録'}</p>
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
          {L('出張者 *', <select value={f.traveler_id ?? ''} onChange={e => pickTraveler(e.target.value)} className={inp}><option value="">選択してください</option>{travelers.map(t => <option key={t.id} value={t.id}>{t.full_name + '（' + t.nationality + '）'}</option>)}</select>)}
          {L('出発国 Country of Departure', <input list="countries2" value={f.departure_country ?? ''} onChange={e => set('departure_country', e.target.value)} className={inp} />)}
          {L('ビザ申請国 Visa Application Country', <input list="countries2" value={f.application_country ?? ''} onChange={e => set('application_country', e.target.value)} className={inp} />)}
          {L('申請先（大使館・領事館）', <input value={f.application_office ?? ''} onChange={e => set('application_office', e.target.value)} placeholder="例: Royal Thai Embassy, Kuala Lumpur" className={inp} />)}
          {L('出発日', <input type="date" value={f.departure_date ?? ''} onChange={e => set('departure_date', e.target.value)} className={inp} />)}
          {L('到着日', <input type="date" value={f.arrival_date ?? ''} onChange={e => set('arrival_date', e.target.value)} className={inp} />)}
          {L('入国予定日 Planned Entry', <input type="date" value={f.entry_date ?? ''} onChange={e => set('entry_date', e.target.value)} className={inp} />)}
          {L('出国予定日 Planned Exit', <input type="date" value={f.exit_date ?? ''} onChange={e => set('exit_date', e.target.value)} className={inp} />)}
          {L('滞在日数（自動計算）', <input value={dur ? dur + '日' : ''} readOnly className={inp + ' bg-slate-50'} />)}
          {L('Visa Type', <input value={f.visa_type ?? 'Non-Immigrant B'} onChange={e => set('visa_type', e.target.value)} className={inp} />)}
          {L('Entry Type', <select value={f.entry_type ?? 'single'} onChange={e => set('entry_type', e.target.value)} className={inp}><option value="single">Single</option><option value="multiple">Multiple</option></select>)}
          {L('訪問先企業 Visiting Company', <input value={f.visiting_company ?? ''} onChange={e => set('visiting_company', e.target.value)} className={inp} />)}
          {L('訪問先工場・場所', <input value={f.visiting_location ?? ''} onChange={e => set('visiting_location', e.target.value)} className={inp} />)}
        </div>
        <div><p className="text-xs text-slate-500 mb-1">渡航目的（複数選択可）</p><div className="flex flex-wrap gap-x-4 gap-y-1">{PURPOSES.map(p => <label key={p} className="text-xs flex items-center gap-1"><input type="checkbox" checked={(f.purposes ?? []).includes(p)} onChange={e => set('purposes', e.target.checked ? [...(f.purposes ?? []), p] : (f.purposes ?? []).filter(x => x !== p))} />{p}</label>)}</div>
          {(f.purposes ?? []).includes('Other') && <input placeholder="Other（内容を英語で）" value={f.purpose_other ?? ''} onChange={e => set('purpose_other', e.target.value)} className={inp + ' mt-1 max-w-md'} />}</div>
        <div className="grid md:grid-cols-2 gap-3">
          {L('業務内容 Business Activities（英語）', <textarea rows={2} value={f.activities ?? ''} onChange={e => set('activities', e.target.value)} className="border rounded-md px-2 py-1 text-sm bg-white w-full" />)}
          {L('招聘の理由・詳細 Detailed Travel Purpose（英語）', <textarea rows={2} value={f.purpose_detail ?? ''} onChange={e => set('purpose_detail', e.target.value)} className="border rounded-md px-2 py-1 text-sm bg-white w-full" />)}
          {L('滞在先 Accommodation（英語）', <input value={f.accommodation ?? ''} onChange={e => set('accommodation', e.target.value)} className={inp} />)}
          {L('費用の負担 Cost Responsibility（英語・事実のみ）', <input value={f.cost_responsibility ?? ''} onChange={e => set('cost_responsibility', e.target.value)} className={inp} />)}
          {L('備考', <input value={f.remarks ?? ''} onChange={e => set('remarks', e.target.value)} className={inp} />)}
        </div>
        <datalist id="countries2">{COUNTRIES.map(c => <option key={c} value={c} />)}</datalist>
        <div className="flex gap-2"><Button size="sm" onClick={save} disabled={busy}>保存</Button><Button size="sm" variant="outline" onClick={() => setF(null)}>キャンセル</Button></div></CardContent></Card>}
      <Card><CardContent className="p-0 overflow-x-auto"><table className="w-full text-xs"><thead><tr className="border-b bg-slate-50 text-slate-500"><th className="p-2 text-left">出張者</th><th className="p-2 text-left">国籍</th><th className="p-2 text-left">居住国</th><th className="p-2 text-left">出発国</th><th className="p-2 text-left">申請国</th><th className="p-2 text-left">入国</th><th className="p-2 text-left">出国</th><th className="p-2 text-left">目的</th><th className="p-2 text-left">Visa Type</th><th className="p-2">書類</th><th className="p-2 text-left">申請状況</th><th className="p-2" /></tr></thead>
        <tbody>{list.map(t => { const tr = trv(t.traveler_id); return (
          <tr key={t.id} className={'border-b cursor-pointer ' + (sel === t.id ? 'bg-blue-50' : 'hover:bg-slate-50')} onClick={() => setSel(t.id)}><td className="p-2">{tr?.full_name}</td><td className="p-2">{tr?.nationality}</td><td className="p-2">{tr?.residence_country ?? '-'}</td><td className="p-2">{t.departure_country ?? '-'}</td><td className="p-2">{t.application_country ?? '-'}</td><td className="p-2">{t.entry_date ?? '-'}</td><td className="p-2">{t.exit_date ?? '-'}</td>
            <td className="p-2">{(t.purposes ?? []).join(', ')}</td><td className="p-2">{t.visa_type}{t.abtc_exempt ? ' (ABTC)' : ''}</td><td className="p-2 text-center">{prog(t.id)}</td><td className="p-2">{APPST[t.app_status]}</td><td className="p-2 text-right"><button className="text-blue-600 underline" onClick={e => { e.stopPropagation(); setF(t) }}>編集</button></td></tr>) })}
          {list.length === 0 && <tr><td colSpan={12} className="p-6 text-center text-slate-400">出張案件がありません。「新規出張案件」から登録してください。</td></tr>}</tbody></table></CardContent></Card>
      {cur && trv(cur.traveler_id) && <TripDetail key={cur.id} sb={sb} flash={flash} trip={cur} traveler={trv(cur.traveler_id) as Traveler} items={items.filter(i => i.trip_id === cur.id)} profiles={profiles} letters={letters} company={company} reload={reload} />}
    </div>)
}

function TripDetail({ sb, flash, trip, traveler, items, profiles, letters, company, reload }: { sb: SB; flash: Flash; trip: Trip; traveler: Traveler; items: Item[]; profiles: Profile[]; letters: Letter[]; company: CompanySnap | null; reload: () => Promise<void> }) {
  const [pid, setPid] = useState(trip.profile_id ?? '')
  const [a, setA] = useState({ app_status: trip.app_status, application_date: trip.application_date ?? '', application_ref: trip.application_ref ?? '', visa_issue_date: trip.visa_issue_date ?? '', visa_expiry_date: trip.visa_expiry_date ?? '', visa_entry_type: trip.visa_entry_type ?? '', app_remarks: trip.app_remarks ?? '', abtc_exempt: trip.abtc_exempt })
  const [busy, setBusy] = useState(false)
  const snap = trip.profile_snapshot?.profile ?? null
  const prof = profiles.find(p => p.id === pid) ?? null
  const embassy = (snap?.embassy_name ?? '').replace(/（[^）]*）/g, '').trim()
  async function apply() {
    if (!pid) return
    if (trip.profile_id && trip.profile_id !== pid && !confirm('プロファイルを切り替えます。既存のチェックリスト項目（進捗・添付）は維持し、不足している書類項目だけを追加します。よろしいですか？')) return
    const { error } = await sb.rpc('visa_trip_apply_profile', { p_trip: trip.id, p_profile: pid })
    if (error) flash('err', error.message); else { await reload(); flash('ok', 'プロファイルを適用しました（適用時点の要件を案件に保存しました）') }
  }
  async function upd(it: Item, patch: Partial<Item>) { const { error } = await sb.from('visa_checklist_items').update(patch as never).eq('id', it.id); if (error) flash('err', error.message); else await reload() }
  async function addItem() {
    const name = prompt('追加する書類名（英語）'); if (!name) return
    const side = confirm('タイ側の書類ですか？（OK=タイ側 / キャンセル=出張者側）') ? 'thai' : 'traveler'
    const { error } = await sb.from('visa_checklist_items').insert({ trip_id: trip.id, doc_key: 'custom_' + Date.now(), name_en: name, side, requirement: 'pending', sort_order: 200 } as never)
    if (error) flash('err', error.message); else await reload()
  }
  async function attach(it: Item, file: File) { setBusy(true); try { const path = await uploadFile(sb, file, 'visa/trips/' + trip.id); await upd(it, { file_path: path, status: it.status === 'not_started' ? 'preparing' : it.status } as Partial<Item>) } catch (e) { flash('err', (e as Error).message) } finally { setBusy(false) } }
  async function saveApp() {
    const b = { app_status: a.app_status, application_date: a.application_date || null, application_ref: nz(a.application_ref), visa_issue_date: a.visa_issue_date || null, visa_expiry_date: a.visa_expiry_date || null, visa_entry_type: nz(a.visa_entry_type), app_remarks: nz(a.app_remarks), abtc_exempt: a.abtc_exempt }
    const { error } = await sb.from('business_trips').update(b as never).eq('id', trip.id)
    if (error) flash('err', error.message); else { await reload(); flash('ok', '申請状況を保存しました') }
  }
  const sides: ('traveler' | 'thai')[] = ['traveler', 'thai']
  return (
    <div className="space-y-3 border-t pt-4">
      <p className="text-sm font-semibold">{traveler.full_name} — {trip.entry_date ?? '日程未定'} 〜 {trip.exit_date ?? ''}</p>
      <Card><CardContent className="pt-4 space-y-2"><p className="text-sm font-semibold">国別Visaプロファイル</p>
        <p className="text-xs text-slate-500">国籍: {traveler.nationality} ／ 居住国: {traveler.residence_country ?? '-'} ／ 出発国: {trip.departure_country ?? '-'} ／ 申請国: {trip.application_country ?? '-'} ／ 申請先: {trip.application_office ?? '-'} ／ Visa Type: {trip.visa_type}</p>
        <div className="flex flex-wrap items-center gap-2"><select value={pid} onChange={e => setPid(e.target.value)} className="h-8 border rounded-md px-2 text-sm bg-white max-w-md"><option value="">プロファイル未適用</option>{profiles.filter(p => p.active).map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</select><Button size="sm" variant="outline" onClick={apply} disabled={!pid}>適用（不足項目を追加）</Button></div>
        {snap && <div className="text-xs text-slate-600 space-y-0.5"><p>適用済み: {snap.name}（v{snap.version}・適用時点のスナップショット。その後プロファイルが変更されても、この案件のチェックリストは変わりません）</p>
          <p>申請先: {snap.embassy_name ?? '-'} ／ 書類言語: {snap.doc_language ?? '-'} ／ 確認状況: <b className={snap.verification_status === 'verified' ? 'text-green-700' : 'text-amber-700'}>{snap.verification_status === 'verified' ? 'Verified' : 'Pending Confirmation（要件は未確認）'}</b>{snap.official_url && <> ／ <a className="text-blue-600 underline" href={snap.official_url} target="_blank" rel="noreferrer">公式URL</a></>}</p>
          {snap.lead_time_note && <p>リードタイム: {snap.lead_time_note}</p>}{snap.additional_requirements && <p>追加要件: {snap.additional_requirements}</p>}{snap.notes && <p className="text-amber-800">{snap.notes}</p>}</div>}
        {!snap && prof && <p className="text-xs text-slate-500">{prof.notes}</p>}
        {traveler.abtc_holder && <label className="text-xs flex items-center gap-2"><input type="checkbox" checked={a.abtc_exempt} onChange={e => setA({ ...a, abtc_exempt: e.target.checked })} />ABTC保有者（タイの入国事前承認を確認済みのため、通常のビザ申請の対象から除外する）</label>}
      </CardContent></Card>
      <Card><CardContent className="pt-4 space-y-2"><div className="flex items-center gap-2"><p className="text-sm font-semibold">必要書類チェックリスト</p><Button size="sm" variant="outline" onClick={addItem}>書類を追加</Button></div>
        {items.length === 0 && <p className="text-xs text-slate-500">チェックリストがありません。上でプロファイルを適用してください。</p>}
        {sides.map(sd => { const rows = items.filter(i => i.side === sd); if (!rows.length) return null; return (
          <div key={sd}><p className="text-xs font-medium text-slate-600 mt-2">{sd === 'traveler' ? '出張者側書類 (Traveler)' : 'タイ側書類 (Thai host)'}</p>
            <table className="w-full text-xs"><thead><tr className="border-b text-slate-500"><th className="p-1.5 text-left">書類</th><th className="p-1.5 text-left">必要区分</th><th className="p-1.5 text-left">進捗</th><th className="p-1.5 text-left">ファイル</th><th className="p-1.5 text-left">メモ</th></tr></thead>
              <tbody>{rows.map(it => <tr key={it.id} className="border-b"><td className="p-1.5">{it.name_en}{it.name_zh ? <span className="text-slate-400"> / {it.name_zh}</span> : ''}</td>
                <td className={'p-1.5 ' + (it.requirement === 'pending' ? 'text-amber-700' : '')}>{REQ[it.requirement]}</td>
                <td className="p-1.5"><select value={it.status} onChange={e => upd(it, { status: e.target.value })} className="h-7 border rounded px-1 text-xs bg-white">{Object.entries(CK).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></td>
                <td className="p-1.5">{it.file_path ? <button className="text-blue-600 underline mr-2" onClick={() => openFile(sb, it.file_path as string, flash)}>開く</button> : null}<input type="file" disabled={busy} onChange={e => { const fl = e.target.files?.[0]; if (fl) attach(it, fl) }} className="text-[11px] w-44" /></td>
                <td className="p-1.5"><input defaultValue={it.note ?? ''} onBlur={e => { if ((e.target.value || null) !== it.note) upd(it, { note: e.target.value || null }) }} className="h-7 border rounded px-1 text-xs w-full min-w-[140px]" /></td></tr>)}</tbody></table></div>) })}
        <p className="text-[11px] text-slate-400">必要区分は適用時点のプロファイルの内容です。未確認の要件は「Pending Confirmation」のまま表示し、必須扱いにしません。</p></CardContent></Card>
      <InvitationLetter sb={sb} flash={flash} trip={trip} traveler={traveler} company={company} embassy={embassy} letters={letters} reload={reload} />
      <Card><CardContent className="pt-4 space-y-3"><p className="text-sm font-semibold">Visa申請・取得状況（担当者が公式サイトで申請し、結果をここに記録）</p>
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
          {L('ステータス', <select value={a.app_status} onChange={e => setA({ ...a, app_status: e.target.value })} className={inp}>{Object.entries(APPST).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>)}
          {L('申請日', <input type="date" value={a.application_date} onChange={e => setA({ ...a, application_date: e.target.value })} className={inp} />)}
          {L('申請受付番号', <input value={a.application_ref} onChange={e => setA({ ...a, application_ref: e.target.value })} className={inp} />)}
          {L('Visa Entry Type', <input value={a.visa_entry_type} onChange={e => setA({ ...a, visa_entry_type: e.target.value })} className={inp} />)}
          {L('Visa発行日', <input type="date" value={a.visa_issue_date} onChange={e => setA({ ...a, visa_issue_date: e.target.value })} className={inp} />)}
          {L('Visa有効期限', <input type="date" value={a.visa_expiry_date} onChange={e => setA({ ...a, visa_expiry_date: e.target.value })} className={inp} />)}
          {L('備考', <input value={a.app_remarks} onChange={e => setA({ ...a, app_remarks: e.target.value })} className={inp} />)}
        </div>
        <Button size="sm" onClick={saveApp}>保存</Button></CardContent></Card>
    </div>)
}
