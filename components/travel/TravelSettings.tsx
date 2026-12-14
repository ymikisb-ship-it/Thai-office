'use client'
// Business Travel & Visa 設定: 国別Visaプロファイル（履歴付き）/ 招聘会社情報 / 出張元企業マスタ
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { type SB, type Flash, type Profile, type ProfileDoc, type OriginCo, type CompanySnap, COUNTRIES, REQ, openFile, uploadFile } from './common'

const inp = 'h-8 border rounded-md px-2 text-sm bg-white w-full'
const L = (label: string, node: React.ReactNode) => <label className="text-xs space-y-1 block"><span className="text-slate-500">{label}</span>{node}</label>
const nz = (s: string | null | undefined) => (s ?? '').trim() || null

type Sec = 'profiles' | 'company' | 'origins'
export default function TravelSettings({ sb, flash, profiles, origins, company, reload }: { sb: SB; flash: Flash; profiles: Profile[]; origins: OriginCo[]; company: CompanySnap | null; reload: () => Promise<void> }) {
  const [sec, setSec] = useState<Sec>('profiles')
  const S: [Sec, string][] = [['profiles', '国別Visaプロファイル'], ['company', '招聘会社情報（Invitation Letter）'], ['origins', '出張元企業マスタ']]
  return (
    <div className="space-y-3">
      <div className="flex gap-2">{S.map(([k, l]) => <button key={k} onClick={() => setSec(k)} className={'px-3 py-1 text-xs rounded-full border ' + (sec === k ? 'bg-blue-600 text-white border-blue-600' : 'bg-white text-slate-600')}>{l}</button>)}</div>
      {sec === 'profiles' && <Profiles sb={sb} flash={flash} profiles={profiles} reload={reload} />}
      {sec === 'company' && <CompanyInfo sb={sb} flash={flash} company={company} reload={reload} />}
      {sec === 'origins' && <Origins sb={sb} flash={flash} origins={origins} reload={reload} />}
    </div>)
}

// ───────── 国別プロファイル ─────────
function Profiles({ sb, flash, profiles, reload }: { sb: SB; flash: Flash; profiles: Profile[]; reload: () => Promise<void> }) {
  const [f, setF] = useState<Partial<Profile> | null>(null)
  const [docs, setDocs] = useState<ProfileDoc[]>([])
  const [reason, setReason] = useState('')
  const [hist, setHist] = useState<{ version: number; reason: string | null; created_at: string }[] | null>(null)
  const [busy, setBusy] = useState(false)
  const set = (k: keyof Profile, v: unknown) => setF(p => ({ ...p, [k]: v }))
  async function open(p: Partial<Profile>) {
    setHist(null); setReason('')
    if (p.id) { const { data, error } = await sb.from('visa_profile_docs').select('doc_key,name_en,name_zh,side,requirement,note,sort_order').eq('profile_id', p.id).order('sort_order'); if (error) { flash('err', error.message); return }; setDocs((data ?? []) as unknown as ProfileDoc[]) } else setDocs([])
    setF(p)
  }
  async function showHist(id: string) {
    const { data, error } = await sb.from('visa_profile_history').select('version,reason,created_at').eq('profile_id', id).order('version', { ascending: false })
    if (error) flash('err', error.message); else setHist((data ?? []) as unknown as { version: number; reason: string | null; created_at: string }[])
  }
  const setDoc = (i: number, k: keyof ProfileDoc, v: unknown) => setDocs(d => d.map((x, j) => j === i ? { ...x, [k]: v } : x))
  async function save() {
    if (!f) return
    if (!nz(f.name)) { flash('err', 'プロファイル名を入力してください'); return }
    if (docs.some(d => !nz(d.name_en) || !nz(d.doc_key))) { flash('err', '書類名（英語）とキーは必須です'); return }
    setBusy(true)
    const prof = { name: f.name, visa_type: f.visa_type || 'Non-Immigrant B', nationality: f.nationality, residence_country: f.residence_country, departure_country: f.departure_country, application_country: f.application_country, application_office: f.application_office,
      embassy_name: f.embassy_name, official_url: f.official_url, doc_language: f.doc_language || 'English', validity_note: f.validity_note, lead_time_note: f.lead_time_note, additional_requirements: f.additional_requirements,
      verification_status: f.verification_status || 'pending_confirmation', last_verified_date: f.last_verified_date, notes: f.notes, active: f.active !== false }
    const { error } = await sb.rpc('visa_profile_save', { p_id: f.id ?? null, p_profile: prof, p_docs: docs.map((d, i) => ({ ...d, sort_order: d.sort_order ?? (i + 1) * 10 })), p_reason: reason || null })
    setBusy(false)
    if (error) flash('err', error.message); else { setF(null); await reload(); flash('ok', '保存しました（変更履歴を残しました。既存の出張案件のチェックリストは変わりません）') }
  }
  return (
    <div className="space-y-3">
      <p className="text-xs text-slate-500">国籍・居住国・出発国・申請国・申請先・Visa Typeの組み合わせで案件に適用するプロファイルを選びます。空欄の項目は「どれでも一致」として扱い、より多くの項目が一致するプロファイルが優先されます。書類の必要区分は初期値がすべて「Pending Confirmation」です。公式情報を確認してから変更してください。</p>
      <Button size="sm" onClick={() => open({ visa_type: 'Non-Immigrant B', doc_language: 'English', verification_status: 'pending_confirmation', active: true })}>プロファイルを追加</Button>
      <Card><CardContent className="p-0 overflow-x-auto"><table className="w-full text-xs"><thead><tr className="border-b bg-slate-50 text-slate-500"><th className="p-2 text-left">名称</th><th className="p-2 text-left">国籍</th><th className="p-2 text-left">居住国</th><th className="p-2 text-left">出発国</th><th className="p-2 text-left">申請国</th><th className="p-2 text-left">申請先</th><th className="p-2 text-left">Visa Type</th><th className="p-2 text-left">確認状況</th><th className="p-2">Ver.</th><th className="p-2" /></tr></thead>
        <tbody>{profiles.map(p => <tr key={p.id} className="border-b"><td className="p-2">{p.name}{!p.active && <span className="text-slate-400">（無効）</span>}</td><td className="p-2">{p.nationality ?? '指定なし'}</td><td className="p-2">{p.residence_country ?? '指定なし'}</td><td className="p-2">{p.departure_country ?? '指定なし'}</td><td className="p-2">{p.application_country ?? '指定なし'}</td><td className="p-2">{p.application_office ?? '指定なし'}</td><td className="p-2">{p.visa_type}</td>
          <td className={'p-2 ' + (p.verification_status === 'verified' ? 'text-green-700' : 'text-amber-700')}>{p.verification_status === 'verified' ? 'Verified' : 'Pending Confirmation'}</td><td className="p-2 text-center">{p.version}</td><td className="p-2 text-right whitespace-nowrap"><button className="text-blue-600 underline mr-2" onClick={() => open(p)}>編集</button><button className="text-blue-600 underline" onClick={() => showHist(p.id)}>履歴</button></td></tr>)}</tbody></table></CardContent></Card>
      {hist && <Card><CardContent className="pt-4 text-xs space-y-1"><p className="font-semibold">変更履歴</p>{hist.map(h => <p key={h.version}>v{h.version} — {new Date(h.created_at).toLocaleString('ja-JP')} — {h.reason ?? '（理由なし）'}</p>)}<button className="text-blue-600 underline" onClick={() => setHist(null)}>閉じる</button></CardContent></Card>}
      {f && <Card><CardContent className="pt-4 space-y-3"><p className="text-sm font-semibold">{f.id ? 'プロファイルの編集（保存すると版が上がり、履歴を残します）' : 'プロファイルの追加'}</p>
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
          {L('名称 *', <input value={f.name ?? ''} onChange={e => set('name', e.target.value)} className={inp} />)}
          {L('Visa Type', <input value={f.visa_type ?? ''} onChange={e => set('visa_type', e.target.value)} className={inp} />)}
          {L('国籍（空欄=指定なし）', <input list="pc" value={f.nationality ?? ''} onChange={e => set('nationality', e.target.value)} className={inp} />)}
          {L('居住国（空欄=指定なし）', <input list="pc" value={f.residence_country ?? ''} onChange={e => set('residence_country', e.target.value)} className={inp} />)}
          {L('出発国（空欄=指定なし）', <input list="pc" value={f.departure_country ?? ''} onChange={e => set('departure_country', e.target.value)} className={inp} />)}
          {L('申請国（空欄=指定なし）', <input list="pc" value={f.application_country ?? ''} onChange={e => set('application_country', e.target.value)} className={inp} />)}
          {L('申請先（空欄=指定なし）', <input value={f.application_office ?? ''} onChange={e => set('application_office', e.target.value)} className={inp} />)}
          {L('大使館・領事館名（レターの宛先）', <input value={f.embassy_name ?? ''} onChange={e => set('embassy_name', e.target.value)} className={inp} />)}
          {L('公式の申請URL', <input value={f.official_url ?? ''} onChange={e => set('official_url', e.target.value)} className={inp} />)}
          {L('書類の言語', <input value={f.doc_language ?? ''} onChange={e => set('doc_language', e.target.value)} className={inp} />)}
          {L('書類の有効期間', <input value={f.validity_note ?? ''} onChange={e => set('validity_note', e.target.value)} className={inp} />)}
          {L('申請リードタイム', <input value={f.lead_time_note ?? ''} onChange={e => set('lead_time_note', e.target.value)} className={inp} />)}
          {L('確認状況', <select value={f.verification_status ?? 'pending_confirmation'} onChange={e => set('verification_status', e.target.value)} className={inp}><option value="pending_confirmation">Pending Confirmation</option><option value="verified">Verified</option></select>)}
          {L('最終確認日', <input type="date" value={f.last_verified_date ?? ''} onChange={e => set('last_verified_date', e.target.value)} className={inp} />)}
          {L('有効', <select value={f.active === false ? '0' : '1'} onChange={e => set('active', e.target.value === '1')} className={inp}><option value="1">有効</option><option value="0">無効</option></select>)}
        </div>
        <div className="grid md:grid-cols-2 gap-3">{L('追加要件', <textarea rows={2} value={f.additional_requirements ?? ''} onChange={e => set('additional_requirements', e.target.value)} className="border rounded-md px-2 py-1 text-sm bg-white w-full" />)}{L('メモ', <textarea rows={2} value={f.notes ?? ''} onChange={e => set('notes', e.target.value)} className="border rounded-md px-2 py-1 text-sm bg-white w-full" />)}</div>
        <datalist id="pc">{COUNTRIES.map(c => <option key={c} value={c} />)}</datalist>
        <div><div className="flex items-center gap-2 mb-1"><p className="text-xs font-medium text-slate-600">書類要件</p><Button size="sm" variant="outline" onClick={() => setDocs(d => [...d, { doc_key: 'doc_' + Date.now(), name_en: '', name_zh: null, side: 'traveler', requirement: 'pending', note: null, sort_order: (d.length + 1) * 10 }])}>書類を追加</Button></div>
          <table className="w-full text-xs"><thead><tr className="border-b text-slate-500"><th className="p-1 text-left">書類名（英語）</th><th className="p-1 text-left">書類名（中国語）</th><th className="p-1 text-left">区分</th><th className="p-1 text-left">必要区分</th><th className="p-1 text-left">メモ</th><th className="p-1" /></tr></thead>
            <tbody>{docs.map((d, i) => <tr key={d.doc_key} className="border-b"><td className="p-1"><input value={d.name_en} onChange={e => setDoc(i, 'name_en', e.target.value)} className={inp} /></td><td className="p-1"><input value={d.name_zh ?? ''} onChange={e => setDoc(i, 'name_zh', e.target.value)} className={inp} /></td>
              <td className="p-1"><select value={d.side} onChange={e => setDoc(i, 'side', e.target.value)} className={inp}><option value="traveler">出張者側</option><option value="thai">タイ側</option></select></td>
              <td className="p-1"><select value={d.requirement} onChange={e => setDoc(i, 'requirement', e.target.value)} className={inp}>{Object.entries(REQ).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></td>
              <td className="p-1"><input value={d.note ?? ''} onChange={e => setDoc(i, 'note', e.target.value)} className={inp} /></td><td className="p-1"><button className="text-red-600 underline" onClick={() => setDocs(x => x.filter((_, j) => j !== i))}>削除</button></td></tr>)}</tbody></table></div>
        <div className="flex flex-wrap items-end gap-2"><div className="w-80">{L('変更理由（履歴に残ります）', <input value={reason} onChange={e => setReason(e.target.value)} className={inp} />)}</div><Button size="sm" onClick={save} disabled={busy}>保存</Button><Button size="sm" variant="outline" onClick={() => setF(null)}>キャンセル</Button></div></CardContent></Card>}
    </div>)
}

// ───────── 招聘会社情報 ─────────
function CompanyInfo({ sb, flash, company, reload }: { sb: SB; flash: Flash; company: CompanySnap | null; reload: () => Promise<void> }) {
  const [f, setF] = useState<CompanySnap>(company ?? { name_en: '', name_th: '', addr_en: '', addr_th: '', phone: '', email: '', signer_name: '', signer_title: '', logo_path: null, stamp_path: null, signature_path: null })
  const [busy, setBusy] = useState(false)
  const set = (k: keyof CompanySnap, v: string) => setF(p => ({ ...p, [k]: v }))
  async function save() {
    setBusy(true)
    const { error } = await sb.from('payroll_company').update({ name_en: nz(f.name_en), name_th: nz(f.name_th), addr_en: nz(f.addr_en), addr_th: nz(f.addr_th), phone: nz(f.phone), email: nz(f.email), signer_name: nz(f.signer_name), signer_title: nz(f.signer_title) } as never).eq('id', 1)
    setBusy(false)
    if (error) flash('err', error.message); else { await reload(); flash('ok', '保存しました（発行済みレターには、発行時点の内容が保存されています）') }
  }
  async function img(kind: 'logo' | 'stamp' | 'signature', file: File) {
    if (!/^image\/(png|jpe?g)$/.test(file.type)) { flash('err', 'PNGまたはJPEG画像を選択してください'); return }
    setBusy(true)
    try { const path = await uploadFile(sb, file, 'visa/company'); const { error } = await sb.from('payroll_company').update({ [kind + '_path']: path } as never).eq('id', 1); if (error) throw new Error(error.message); setF(p => ({ ...p, [kind + '_path']: path } as CompanySnap)); await reload(); flash('ok', '画像を登録しました') }
    catch (e) { flash('err', (e as Error).message) } finally { setBusy(false) }
  }
  const IMG: ['logo' | 'stamp' | 'signature', string][] = [['logo', 'ロゴ'], ['stamp', '社印'], ['signature', '署名（任意）']]
  return (
    <Card><CardContent className="pt-4 space-y-3"><p className="text-xs text-slate-500">Invitation Letterのレターヘッド・署名者に使う情報です。給与・源泉税の書類と共通の会社情報マスタを使います（新しいマスタは作りません）。</p>
      <div className="grid grid-cols-2 md:grid-cols-3 gap-3">
        {L('会社名（英語）', <input value={f.name_en} onChange={e => set('name_en', e.target.value)} className={inp} />)}
        {L('会社名（タイ語）', <input value={f.name_th} onChange={e => set('name_th', e.target.value)} className={inp} />)}
        {L('電話番号', <input value={f.phone} onChange={e => set('phone', e.target.value)} className={inp} />)}
        {L('住所（英語）', <textarea rows={2} value={f.addr_en} onChange={e => set('addr_en', e.target.value)} className="border rounded-md px-2 py-1 text-sm bg-white w-full" />)}
        {L('住所（タイ語）', <textarea rows={2} value={f.addr_th} onChange={e => set('addr_th', e.target.value)} className="border rounded-md px-2 py-1 text-sm bg-white w-full" />)}
        {L('メールアドレス', <input value={f.email} onChange={e => set('email', e.target.value)} className={inp} />)}
        {L('署名者（Authorized Representative）', <input value={f.signer_name} onChange={e => set('signer_name', e.target.value)} className={inp} />)}
        {L('署名者の役職', <input value={f.signer_title} onChange={e => set('signer_title', e.target.value)} className={inp} />)}
      </div>
      <Button size="sm" onClick={save} disabled={busy}>保存</Button>
      <div className="grid md:grid-cols-3 gap-3 pt-2 border-t">{IMG.map(([k, l]) => { const p = f[(k + '_path') as 'logo_path' | 'stamp_path' | 'signature_path']; return (
        <div key={k} className="text-xs space-y-1"><p className="text-slate-500">{l}（PNG / JPEG）</p>{p ? <button className="text-blue-600 underline" onClick={() => openFile(sb, p, flash)}>登録済み・開く</button> : <span className="text-slate-400">未登録</span>}
          <input type="file" accept="image/png,image/jpeg" disabled={busy} onChange={e => { const fl = e.target.files?.[0]; if (fl) img(k, fl) }} className="block text-[11px]" /></div>) })}</div>
      <p className="text-[11px] text-slate-400">画像は非公開のストレージに保存され、署名付きURL（短時間有効）でのみ開きます。社印・署名は、実際の使用権限を確認したうえで登録してください。</p></CardContent></Card>)
}

// ───────── 出張元企業マスタ ─────────
function Origins({ sb, flash, origins, reload }: { sb: SB; flash: Flash; origins: OriginCo[]; reload: () => Promise<void> }) {
  const [f, setF] = useState<Partial<OriginCo> | null>(null)
  const set = (k: keyof OriginCo, v: unknown) => setF(p => ({ ...p, [k]: v }))
  async function save() {
    if (!f || !nz(f.name)) { flash('err', '会社名を入力してください'); return }
    const b = { name: nz(f.name), name_local: nz(f.name_local), country: nz(f.country), address: nz(f.address), contact_name: nz(f.contact_name), contact_email: nz(f.contact_email), note: nz(f.note), active: f.active !== false }
    const r = f.id ? await sb.from('visa_origin_companies').update(b as never).eq('id', f.id) : await sb.from('visa_origin_companies').insert(b as never)
    if (r.error) flash('err', r.error.message); else { setF(null); await reload(); flash('ok', '保存しました') }
  }
  return (
    <div className="space-y-3"><p className="text-xs text-slate-500">日本・中国・マレーシアなど、出張者の所属元企業のマスタです。Recommendation Letter等は原則として出張元企業が発行します。</p>
      <Button size="sm" onClick={() => setF({ active: true })}>出張元企業を追加</Button>
      {f && <Card><CardContent className="pt-4 space-y-3"><div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        {L('会社名（英語）*', <input value={f.name ?? ''} onChange={e => set('name', e.target.value)} className={inp} />)}{L('会社名（現地語）', <input value={f.name_local ?? ''} onChange={e => set('name_local', e.target.value)} className={inp} />)}
        {L('国', <input list="oc" value={f.country ?? ''} onChange={e => set('country', e.target.value)} className={inp} />)}{L('住所', <input value={f.address ?? ''} onChange={e => set('address', e.target.value)} className={inp} />)}
        {L('担当者', <input value={f.contact_name ?? ''} onChange={e => set('contact_name', e.target.value)} className={inp} />)}{L('担当者メール', <input value={f.contact_email ?? ''} onChange={e => set('contact_email', e.target.value)} className={inp} />)}
        {L('備考', <input value={f.note ?? ''} onChange={e => set('note', e.target.value)} className={inp} />)}{L('有効', <select value={f.active === false ? '0' : '1'} onChange={e => set('active', e.target.value === '1')} className={inp}><option value="1">有効</option><option value="0">無効</option></select>)}</div>
        <datalist id="oc">{COUNTRIES.map(c => <option key={c} value={c} />)}</datalist><div className="flex gap-2"><Button size="sm" onClick={save}>保存</Button><Button size="sm" variant="outline" onClick={() => setF(null)}>キャンセル</Button></div></CardContent></Card>}
      <Card><CardContent className="p-0 overflow-x-auto"><table className="w-full text-xs"><thead><tr className="border-b bg-slate-50 text-slate-500"><th className="p-2 text-left">会社名</th><th className="p-2 text-left">国</th><th className="p-2 text-left">担当者</th><th className="p-2 text-left">備考</th><th className="p-2" /></tr></thead>
        <tbody>{origins.map(o => <tr key={o.id} className="border-b"><td className="p-2">{o.name}{o.name_local ? <span className="text-slate-400"> {o.name_local}</span> : ''}{!o.active && <span className="text-slate-400">（無効）</span>}</td><td className="p-2">{o.country ?? '-'}</td><td className="p-2">{o.contact_name ?? '-'} {o.contact_email ?? ''}</td><td className="p-2">{o.note ?? ''}</td><td className="p-2 text-right"><button className="text-blue-600 underline" onClick={() => setF(o)}>編集</button></td></tr>)}
          {origins.length === 0 && <tr><td colSpan={5} className="p-6 text-center text-slate-400">出張元企業が登録されていません</td></tr>}</tbody></table></CardContent></Card>
    </div>)
}
