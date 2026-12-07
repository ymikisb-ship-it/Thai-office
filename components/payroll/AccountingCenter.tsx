'use client'
// Accounting: 勘定科目 / 費目マッピング / 会計年度 / 基本設定（手順1）。管理者のみ。
// 会計基準・資金受入の勘定区分などは現地CPA確認前のため「未確認」を明示し、確定は管理者が手動で行う。
import { useCallback, useEffect, useMemo, useState } from 'react'
import { createBrowserClient } from '@/lib/supabase/client'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import AccountingJournal from '@/components/payroll/AccountingJournal'
import AccountingReports from '@/components/payroll/AccountingReports'
import AccountingClosing from '@/components/payroll/AccountingClosing'
import AccountingAssets from '@/components/payroll/AccountingAssets'
import AuditDocs from '@/components/payroll/AuditDocs'
import AccountingDashboard from '@/components/payroll/AccountingDashboard'

type Tab = 'dashboard' | 'journal' | 'reports' | 'closing' | 'assets' | 'audit' | 'accounts' | 'map' | 'periods' | 'settings'
const TABS: [Tab, string][] = [['dashboard', 'ダッシュボード'], ['journal', '仕訳帳 / Journal'], ['reports', '帳票（試算表・元帳・PL・BS）'], ['closing', '月次・年度末締め'], ['assets', '固定資産・減価償却'], ['audit', '監査資料出力'], ['accounts', '勘定科目 / Chart of Accounts'], ['map', '費目マッピング'], ['periods', '会計年度'], ['settings', '基本設定']]
type Acc = { id: string; code: string; name_en: string; name_ja: string; type: string; normal_side: string; is_contra: boolean; is_active: boolean; is_system: boolean; cpa_status: string; note: string | null }
type Map_ = { id: string; item_code: string; account_id: string; cpa_status: string; note: string | null }
type Item = { code: string; category_code: string; category_name: string; name: string; sort_order: number | null }
type Per = { id: string; fiscal_year: number; label: string; start_date: string; end_date: string; status: string; note: string | null }
type Set_ = { key: string; value: string | null; note: string | null }
const TYPE: Record<string, string> = { asset: '資産', liability: '負債', equity: '資金受入・純資産', revenue: '収益（例外的）', expense: '費用' }
const SIDE_OF: Record<string, string> = { asset: 'debit', expense: 'debit', liability: 'credit', equity: 'credit', revenue: 'credit' }
const inp = 'h-8 border rounded-md px-2 text-sm bg-white'

export default function AccountingCenter() {
  const sb = useMemo(() => createBrowserClient(), [])
  const [admin, setAdmin] = useState<boolean | null>(null)
  const [tab, setTab] = useState<Tab>('dashboard')
  const [accs, setAccs] = useState<Acc[]>([])
  const [maps, setMaps] = useState<Map_[]>([])
  const [items, setItems] = useState<Item[]>([])
  const [pers, setPers] = useState<Per[]>([])
  const [sets, setSets] = useState<Set_[]>([])
  const [msg, setMsg] = useState<{ t: 'ok' | 'err'; s: string } | null>(null)
  const flash = useCallback((t: 'ok' | 'err', s: string) => { setMsg({ t, s }); setTimeout(() => setMsg(null), 8000) }, [])
  const reload = useCallback(async () => {
    const [a, m, i, p, s] = await Promise.all([
      sb.from('acc_accounts').select('*').order('sort_order'), sb.from('acc_item_map').select('*'),
      sb.from('cost_items').select('code,category_code,category_name,name,sort_order').order('sort_order').order('code'),
      sb.from('acc_periods').select('*').order('start_date'), sb.from('acc_settings').select('key,value,note').order('key')])
    if (a.error) { flash('err', a.error.message); return }
    setAccs((a.data ?? []) as unknown as Acc[]); setMaps((m.data ?? []) as unknown as Map_[]); setItems((i.data ?? []) as unknown as Item[])
    setPers((p.data ?? []) as unknown as Per[]); setSets((s.data ?? []) as unknown as Set_[])
  }, [sb, flash])
  useEffect(() => {
    sb.auth.getUser().then(async (res) => {
      const user = res.data.user
      if (!user) { setAdmin(false); return }
      const { data } = await sb.from('users').select('role').eq('id', user.id).single()
      const ok = data?.role === 'admin'; setAdmin(ok); if (ok) reload()
    })
  }, [sb, reload])
  if (admin === null) return <div className="p-6 text-slate-400">読み込み中...</div>
  if (!admin) return <div className="p-6 text-sm text-slate-600">この機能は管理者のみ利用できます。 / Administrators only.</div>
  const unc = accs.filter(a => a.is_active && a.cpa_status === 'unconfirmed').length
  const uncMap = maps.filter(m => m.cpa_status === 'unconfirmed').length
  return (
    <div className="p-4 md:p-6 space-y-4 max-w-[1400px]">
      <div><h1 className="text-xl font-bold text-slate-900">Accounting / 会計</h1>
        <p className="text-xs text-slate-500 mt-0.5">勘定科目・費目マッピング・会計年度の設定です。売上は計上しません。会計基準や親会社からの資金受入の勘定区分は現地CPAの確認事項で、確認前の項目は「未確認」と表示されます。</p></div>
      <div className="text-xs bg-amber-50 text-amber-800 rounded px-3 py-2">現地CPA未確認: 勘定科目 {unc}件 / 費目マッピング {uncMap}件。確認後に各行を「確認済」へ変更してください。法定様式の提出が完了したことを示す機能ではありません。</div>
      <div className="flex flex-wrap gap-1 border-b">
        {TABS.map(([k, l]) => <button key={k} onClick={() => setTab(k)} className={'px-3 py-2 text-sm border-b-2 -mb-px ' + (tab === k ? 'border-blue-600 text-blue-700 font-medium' : 'border-transparent text-slate-500 hover:text-slate-800')}>{l}</button>)}
      </div>
      {msg && <div className={'text-sm rounded-md px-3 py-2 ' + (msg.t === 'ok' ? 'bg-green-50 text-green-700' : 'bg-red-50 text-red-700')}>{msg.s}</div>}
      {tab === 'dashboard' && <AccountingDashboard sb={sb} flash={flash} />}
      {tab === 'journal' && <AccountingJournal sb={sb} flash={flash} />}
      {tab === 'reports' && <AccountingReports sb={sb} flash={flash} />}
      {tab === 'closing' && <AccountingClosing sb={sb} flash={flash} />}
      {tab === 'assets' && <AccountingAssets sb={sb} flash={flash} />}
      {tab === 'audit' && <AuditDocs sb={sb} flash={flash} />}
      {tab === 'accounts' && <Accounts sb={sb} accs={accs} maps={maps} reload={reload} flash={flash} />}
      {tab === 'map' && <Mapping sb={sb} accs={accs} maps={maps} items={items} reload={reload} flash={flash} />}
      {tab === 'periods' && <Periods sb={sb} pers={pers} reload={reload} flash={flash} />}
      {tab === 'settings' && <Settings sb={sb} sets={sets} reload={reload} flash={flash} />}
    </div>)
}

type P = { sb: ReturnType<typeof createBrowserClient>; reload: () => Promise<void>; flash: (t: 'ok' | 'err', s: string) => void }

function Accounts({ sb, accs, maps, reload, flash }: P & { accs: Acc[]; maps: Map_[] }) {
  const [e, setE] = useState<Partial<Acc> | null>(null)
  const [showOff, setShowOff] = useState(false)
  const used = (id: string) => maps.filter(m => m.account_id === id).length
  async function save() {
    if (!e) return
    if (!e.code || !e.name_en || !e.name_ja || !e.type) { flash('err', 'コード・名称（英/日）・区分は必須です'); return }
    const b = { name_en: e.name_en, name_ja: e.name_ja, note: e.note || null, is_active: e.is_active ?? true, cpa_status: e.cpa_status ?? 'unconfirmed' }
    const r = e.id ? await sb.from('acc_accounts').update(b as never).eq('id', e.id)
      : await sb.from('acc_accounts').insert({ ...b, code: e.code, type: e.type, normal_side: SIDE_OF[e.type as string], is_contra: !!e.is_contra, sort_order: Number(e.code) || 0 } as never)
    if (r.error) flash('err', r.error.message); else { setE(null); await reload(); flash('ok', '保存しました（変更履歴に記録されます）') }
  }
  const list = accs.filter(a => showOff || a.is_active)
  return (
    <div className="space-y-3">
      <div className="flex items-center gap-3"><Button size="sm" onClick={() => setE({ type: 'expense', is_active: true, cpa_status: 'unconfirmed' })}>科目を追加</Button>
        <label className="text-xs flex items-center gap-1"><input type="checkbox" checked={showOff} onChange={ev => setShowOff(ev.target.checked)} />無効な科目も表示</label></div>
      {e && <Card><CardContent className="pt-4 space-y-3"><p className="text-sm font-semibold">{e.id ? '勘定科目の編集（コード・区分は変更できません）' : '勘定科目の追加'}</p>
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
          <label className="text-xs space-y-1 block"><span className="text-slate-500">コード</span><input value={e.code ?? ''} disabled={!!e.id} onChange={ev => setE({ ...e, code: ev.target.value })} className={inp + ' w-full'} /></label>
          <label className="text-xs space-y-1 block"><span className="text-slate-500">区分</span><select value={e.type} disabled={!!e.id} onChange={ev => setE({ ...e, type: ev.target.value })} className={inp + ' w-full'}>{Object.entries(TYPE).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
          <label className="text-xs space-y-1 block"><span className="text-slate-500">名称（English）</span><input value={e.name_en ?? ''} onChange={ev => setE({ ...e, name_en: ev.target.value })} className={inp + ' w-full'} /></label>
          <label className="text-xs space-y-1 block"><span className="text-slate-500">名称（日本語）</span><input value={e.name_ja ?? ''} onChange={ev => setE({ ...e, name_ja: ev.target.value })} className={inp + ' w-full'} /></label>
          <label className="text-xs space-y-1 block md:col-span-2"><span className="text-slate-500">備考</span><input value={e.note ?? ''} onChange={ev => setE({ ...e, note: ev.target.value })} className={inp + ' w-full'} /></label>
          <label className="text-xs space-y-1 block"><span className="text-slate-500">現地CPA確認</span><select value={e.cpa_status} onChange={ev => setE({ ...e, cpa_status: ev.target.value })} className={inp + ' w-full'}><option value="unconfirmed">未確認</option><option value="confirmed">確認済</option></select></label>
          <label className="text-xs flex items-end gap-1 pb-2"><input type="checkbox" checked={e.is_active ?? true} onChange={ev => setE({ ...e, is_active: ev.target.checked })} />有効</label>
        </div><div className="flex gap-2"><Button size="sm" onClick={save}>保存</Button><Button size="sm" variant="outline" onClick={() => setE(null)}>キャンセル</Button></div></CardContent></Card>}
      {Object.keys(TYPE).map(t => { const rows = list.filter(a => a.type === t); if (!rows.length) return null; return (
        <Card key={t}><CardContent className="p-0 overflow-x-auto"><p className="text-sm font-semibold px-3 pt-3">{TYPE[t]}</p>
          <table className="w-full text-xs"><thead><tr className="border-b text-slate-500"><th className="text-left p-2 w-16">コード</th><th className="text-left p-2">English</th><th className="text-left p-2">日本語</th><th className="p-2">残高側</th><th className="p-2 text-right">マッピング</th><th className="p-2">CPA確認</th><th className="text-left p-2">備考</th><th className="p-2" /></tr></thead>
            <tbody>{rows.map(a => <tr key={a.id} className={'border-b ' + (a.is_active ? '' : 'text-slate-400')}><td className="p-2 font-mono">{a.code}</td><td className="p-2">{a.name_en}{a.is_contra ? '（評価勘定）' : ''}</td><td className="p-2">{a.name_ja}</td>
              <td className="p-2 text-center">{a.normal_side === 'debit' ? '借方' : '貸方'}</td><td className="p-2 text-right">{used(a.id)}</td>
              <td className="p-2 text-center">{a.cpa_status === 'confirmed' ? '確認済' : <span className="text-amber-700">未確認</span>}</td><td className="p-2">{a.note}</td>
              <td className="p-2 text-right"><button className="text-blue-600 underline" onClick={() => setE(a)}>編集</button></td></tr>)}</tbody></table></CardContent></Card>) })}
      <p className="text-[11px] text-slate-400">勘定科目は削除できません（無効にします）。マッピング済みの科目は区分を変更できません。「追加科目」は指示書の初期候補にない科目で、会計事務所の運用に合わせて変更できます。</p>
    </div>)
}

function Mapping({ sb, accs, maps, items, reload, flash }: P & { accs: Acc[]; maps: Map_[]; items: Item[] }) {
  const byItem = new Map(maps.map(m => [m.item_code, m]))
  const accOf = new Map(accs.map(a => [a.id, a]))
  const [cat, setCat] = useState('')
  const cats = [...new Map(items.map(i => [i.category_code, i.category_name])).entries()]
  async function upd(code: string, patch: Record<string, unknown>) {
    const cur = byItem.get(code)
    const r = cur ? await sb.from('acc_item_map').update(patch as never).eq('item_code', code) : await sb.from('acc_item_map').insert({ item_code: code, ...patch } as never)
    if (r.error) flash('err', r.error.message); else await reload()
  }
  const rows = items.filter(i => !cat || i.category_code === cat)
  return (
    <div className="space-y-3">
      <div className="flex items-center gap-2"><select value={cat} onChange={ev => setCat(ev.target.value)} className={inp}><option value="">カテゴリー: すべて</option>{cats.map(([c, n]) => <option key={c} value={c}>{c} {n}</option>)}</select>
        <span className="text-xs text-slate-500">経費の費目コードを、仕訳の借方科目へ対応づけます（仮置き。現地CPA確認後に確定）。</span></div>
      <Card><CardContent className="p-0 overflow-x-auto"><table className="w-full text-xs"><thead><tr className="border-b bg-slate-50 text-slate-500"><th className="text-left p-2">費目</th><th className="text-left p-2">名称</th><th className="text-left p-2">勘定科目</th><th className="p-2">CPA確認</th><th className="text-left p-2">備考</th></tr></thead>
        <tbody>{rows.map(i => { const m = byItem.get(i.code); const a = m ? accOf.get(m.account_id) : undefined; return (
          <tr key={i.code} className="border-b"><td className="p-2 font-mono">{i.code}</td><td className="p-2">{i.name}</td>
            <td className="p-2"><select value={m?.account_id ?? ''} onChange={ev => upd(i.code, { account_id: ev.target.value, cpa_status: 'unconfirmed' })} className={inp + ' w-64'}>{!m && <option value="">未設定</option>}{accs.filter(x => x.is_active || x.id === m?.account_id).map(x => <option key={x.id} value={x.id}>{x.code + ' ' + x.name_en + ' / ' + x.name_ja}</option>)}</select>{a && !a.is_active && <span className="text-red-600 ml-1">無効</span>}</td>
            <td className="p-2 text-center"><select value={m?.cpa_status ?? 'unconfirmed'} disabled={!m} onChange={ev => upd(i.code, { cpa_status: ev.target.value })} className={inp}><option value="unconfirmed">未確認</option><option value="confirmed">確認済</option></select></td>
            <td className="p-2 text-slate-500">{m?.note}</td></tr>) })}</tbody></table></CardContent></Card>
      <p className="text-[11px] text-slate-400">科目を変更すると「未確認」に戻ります。変更履歴は自動で記録されます。マッピングが未設定の費目は、仕訳の自動生成の対象外として「仕訳帳」の生成結果に警告を表示します。</p>
    </div>)
}

function Periods({ sb, pers, reload, flash }: P & { pers: Per[] }) {
  const [n, setN] = useState({ fiscal_year: '', label: '', start_date: '', end_date: '' })
  async function add() {
    if (!n.fiscal_year || !n.label || !n.start_date || !n.end_date) { flash('err', '全ての項目を入力してください'); return }
    const { error } = await sb.from('acc_periods').insert({ fiscal_year: Number(n.fiscal_year), label: n.label, start_date: n.start_date, end_date: n.end_date } as never)
    if (error) flash('err', error.message); else { setN({ fiscal_year: '', label: '', start_date: '', end_date: '' }); await reload(); flash('ok', '会計年度を追加しました') }
  }
  async function note(p: Per) { const s = prompt('メモ', p.note ?? ''); if (s === null) return; const { error } = await sb.from('acc_periods').update({ note: s || null } as never).eq('id', p.id); if (error) flash('err', error.message); else reload() }
  return (
    <div className="space-y-3">
      <Card><CardContent className="p-0 overflow-x-auto"><table className="w-full text-xs"><thead><tr className="border-b text-slate-500"><th className="text-left p-2">年度</th><th className="text-left p-2">名称</th><th className="text-left p-2">開始日</th><th className="text-left p-2">終了日</th><th className="p-2">状態</th><th className="text-left p-2">メモ</th><th className="p-2" /></tr></thead>
        <tbody>{pers.map(p => <tr key={p.id} className="border-b"><td className="p-2">{p.fiscal_year}</td><td className="p-2">{p.label}</td><td className="p-2">{p.start_date}</td><td className="p-2">{p.end_date}</td><td className="p-2 text-center">{p.status === 'open' ? '未確定（入力可）' : '確定済（ロック）'}</td><td className="p-2">{p.note}</td><td className="p-2 text-right"><button className="text-blue-600 underline" onClick={() => note(p)}>メモ</button></td></tr>)}</tbody></table></CardContent></Card>
      <Card><CardContent className="pt-4 space-y-2"><p className="text-sm font-semibold">会計年度を追加</p>
        <div className="flex flex-wrap items-end gap-2">
          <label className="text-xs space-y-1 block"><span className="text-slate-500">年度</span><input type="number" value={n.fiscal_year} onChange={ev => setN({ ...n, fiscal_year: ev.target.value })} className={inp + ' w-24'} /></label>
          <label className="text-xs space-y-1 block"><span className="text-slate-500">名称</span><input value={n.label} onChange={ev => setN({ ...n, label: ev.target.value })} className={inp + ' w-40'} /></label>
          <label className="text-xs space-y-1 block"><span className="text-slate-500">開始日</span><input type="date" value={n.start_date} onChange={ev => setN({ ...n, start_date: ev.target.value })} className={inp} /></label>
          <label className="text-xs space-y-1 block"><span className="text-slate-500">終了日</span><input type="date" value={n.end_date} onChange={ev => setN({ ...n, end_date: ev.target.value })} className={inp} /></label>
          <Button size="sm" onClick={add}>追加</Button></div>
        <p className="text-[11px] text-slate-400">期間の重複は登録できません。会計年度は削除できません。決算確定（ロック）は「月次・年度末締め」タブで行います。</p></CardContent></Card>
    </div>)
}

function Settings({ sb, sets, reload, flash }: P & { sets: Set_[] }) {
  const [draft, setDraft] = useState<Record<string, string>>({})
  async function save(k: string) {
    const { error } = await sb.from('acc_settings').update({ value: draft[k] } as never).eq('key', k)
    if (error) flash('err', error.message); else { setDraft(d => { const n = { ...d }; delete n[k]; return n }); await reload(); flash('ok', '保存しました') }
  }
  return (
    <Card><CardContent className="p-0 overflow-x-auto"><table className="w-full text-xs"><thead><tr className="border-b text-slate-500"><th className="text-left p-2">項目</th><th className="text-left p-2">値</th><th className="text-left p-2">説明</th><th className="p-2" /></tr></thead>
      <tbody>{sets.map(s => <tr key={s.key} className="border-b"><td className="p-2 font-mono">{s.key}</td>
        <td className="p-2"><input value={draft[s.key] ?? s.value ?? ''} onChange={ev => setDraft({ ...draft, [s.key]: ev.target.value })} className={inp + ' w-56'} /></td><td className="p-2 text-slate-500">{s.note}</td>
        <td className="p-2 text-right">{draft[s.key] !== undefined && <button className="text-blue-600 underline" onClick={() => save(s.key)}>保存</button>}</td></tr>)}</tbody></table></CardContent></Card>)
}
