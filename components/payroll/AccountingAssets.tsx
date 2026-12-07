'use client'
// Assets: 固定資産台帳・減価償却。管理者のみ。耐用年数・償却方法は変更可能（現地CPA確認事項）。
import { Fragment, useCallback, useEffect, useState } from 'react'
import { createBrowserClient } from '@/lib/supabase/client'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'

type SB = ReturnType<typeof createBrowserClient>
type Flash = (t: 'ok' | 'err', s: string) => void
type Row = { id: string; asset_no: string; name: string; category: string | null; acquired_date: string; cost: number; salvage: number; life_months: number; method: string; dep_start_date: string; status: string; disposed_date: string | null; cpa_status: string; supplier: string | null; location: string | null; note: string | null; opening_acc_dep: number; period_dep: number; closing_acc_dep: number; book_value: number; months: { ym: string; dep: number }[] }
type Sched = { rows: Row[]; gl_cost: number; gl_acc_dep: number }
type Form = { id?: string; asset_no: string; name: string; category: string; acquired_date: string; cost: string; salvage: string; life_months: string; method: string; dep_start_date: string; supplier: string; location: string; note: string }
type Gen = { created: number; would: number; exists: number; stale: number; errors: number; errors_list: { asset_no: string; reason: string }[]; dry: boolean }
const inp = 'h-8 border rounded-md px-2 text-sm bg-white'
const num = (n: number | null | undefined) => Number(n ?? 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const ymd = (d: Date) => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0')
const empty = (): Form => ({ asset_no: '', name: '', category: '', acquired_date: '', cost: '', salvage: '0', life_months: '', method: 'straight_line', dep_start_date: '', supplier: '', location: '', note: '' })

export default function AccountingAssets({ sb, flash }: { sb: SB; flash: Flash }) {
  const [from, setFrom] = useState('2026-11-01')
  const [to, setTo] = useState(ymd(new Date()))
  const [sc, setSc] = useState<Sched | null>(null)
  const [form, setForm] = useState<Form | null>(null)
  const [open, setOpen] = useState<string | null>(null)
  const [ym, setYm] = useState(ymd(new Date()).slice(0, 7))
  const [gen, setGen] = useState<Gen | null>(null)
  const [busy, setBusy] = useState(false)
  const load = useCallback(async () => {
    const { data, error } = await sb.rpc('acc_fa_schedule', { p_from: from, p_to: to })
    if (error) { flash('err', error.message); return }
    setSc(data as unknown as Sched)
  }, [sb, from, to, flash])
  useEffect(() => { load() }, [load])

  async function save() {
    if (!form) return
    const f = form
    if (!f.asset_no.trim() || !f.name.trim() || !f.acquired_date || !f.cost || !f.life_months) { flash('err', '資産番号・名称・取得日・取得価額・耐用月数は必須です'); return }
    const b = { asset_no: f.asset_no.trim(), name: f.name.trim(), category: f.category || null, acquired_date: f.acquired_date, cost: Number(f.cost), salvage: Number(f.salvage || 0), life_months: Number(f.life_months), method: f.method,
      dep_start_date: f.dep_start_date || f.acquired_date, supplier: f.supplier || null, location: f.location || null, note: f.note || null }
    const r = f.id ? await sb.from('acc_fixed_assets').update({ ...b, cpa_status: 'unconfirmed' }).eq('id', f.id) : await sb.from('acc_fixed_assets').insert(b)
    if (r.error) { flash('err', r.error.message); return }
    setForm(null); flash('ok', '保存しました'); await load()
  }
  async function dispose(r: Row) {
    const d = prompt('処分日（YYYY-MM-DD）。処分月から償却を停止します。除却・売却の仕訳は「仕訳帳」で手入力してください（会計処理は現地CPA確認事項）', ymd(new Date())); if (!d) return
    const { error } = await sb.from('acc_fixed_assets').update({ status: 'disposed', disposed_date: d }).eq('id', r.id)
    if (error) flash('err', error.message); else { flash('ok', '処分済にしました'); await load() }
  }
  async function cpa(r: Row) {
    const { error } = await sb.from('acc_fixed_assets').update({ cpa_status: r.cpa_status === 'confirmed' ? 'unconfirmed' : 'confirmed' }).eq('id', r.id)
    if (error) flash('err', error.message); else await load()
  }
  async function run(dry: boolean) {
    setBusy(true)
    const { data, error } = await sb.rpc('acc_depreciate', { p_ym: ym, p_dry: dry })
    setBusy(false)
    if (error) { flash('err', error.message); return }
    setGen(data as unknown as Gen)
    if (!dry) { flash('ok', ym + ' の減価償却仕訳を作成しました（既にある仕訳は重複して作りません）'); await load() }
  }
  const rows = sc?.rows ?? []
  const tCost = rows.reduce((s, r) => s + Number(r.cost), 0)
  const tAcc = rows.reduce((s, r) => s + Number(r.closing_acc_dep), 0)
  const dc = sc ? Math.round((Number(sc.gl_cost) - tCost) * 100) / 100 : 0
  const dd = sc ? Math.round((Number(sc.gl_acc_dep) - tAcc) * 100) / 100 : 0
  const set = (k: keyof Form, v: string) => setForm(f => f ? { ...f, [k]: v } : f)
  const lab = 'text-xs space-y-1 block'
  const L = (t: string) => <span className="text-slate-500">{t}</span>

  return (
    <div className="space-y-3">
      <p className="text-xs text-slate-500">耐用年数・償却方法は現地CPAの確認事項のため、初期値は設けていません。資産の取得そのものは経費（固定資産の費目＝勘定1100）または手入力仕訳で記録し、この台帳には同じ資産を登録して償却を管理します。</p>
      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" onClick={() => setForm(empty())}>資産を追加</Button>
        <span className="mx-2 text-slate-300">|</span>
        <input type="date" className={inp} value={from} onChange={e => setFrom(e.target.value)} />〜<input type="date" className={inp} value={to} onChange={e => setTo(e.target.value)} />
      </div>

      {form && (
        <Card><CardContent className="p-3 space-y-2">
          <div className="font-semibold text-sm">{form.id ? '資産を編集' : '資産を追加'}</div>
          <div className="grid md:grid-cols-4 gap-2">
            <label className={lab}>{L('資産番号 *')}<input className={inp + ' w-full'} value={form.asset_no} onChange={e => set('asset_no', e.target.value)} placeholder="FA-001" /></label>
            <label className={lab + ' md:col-span-2'}>{L('名称 *')}<input className={inp + ' w-full'} value={form.name} onChange={e => set('name', e.target.value)} /></label>
            <label className={lab}>{L('区分')}<input className={inp + ' w-full'} value={form.category} onChange={e => set('category', e.target.value)} placeholder="PC・什器 など" /></label>
            <label className={lab}>{L('取得日 *')}<input type="date" className={inp + ' w-full'} value={form.acquired_date} onChange={e => set('acquired_date', e.target.value)} /></label>
            <label className={lab}>{L('取得価額（THB）*')}<input type="number" className={inp + ' w-full'} value={form.cost} onChange={e => set('cost', e.target.value)} /></label>
            <label className={lab}>{L('残存価額（THB）')}<input type="number" className={inp + ' w-full'} value={form.salvage} onChange={e => set('salvage', e.target.value)} /></label>
            <label className={lab}>{L('耐用月数 *（CPA確認）')}<input type="number" className={inp + ' w-full'} value={form.life_months} onChange={e => set('life_months', e.target.value)} /></label>
            <label className={lab}>{L('償却方法（CPA確認）')}<select className={inp + ' w-full'} value={form.method} onChange={e => set('method', e.target.value)}><option value="straight_line">定額法</option><option value="none">償却しない（土地など）</option></select></label>
            <label className={lab}>{L('償却開始日（空欄＝取得日）')}<input type="date" className={inp + ' w-full'} value={form.dep_start_date} onChange={e => set('dep_start_date', e.target.value)} /></label>
            <label className={lab}>{L('仕入先')}<input className={inp + ' w-full'} value={form.supplier} onChange={e => set('supplier', e.target.value)} /></label>
            <label className={lab}>{L('設置場所')}<input className={inp + ' w-full'} value={form.location} onChange={e => set('location', e.target.value)} /></label>
            <label className={lab}>{L('備考（関連する経費・領収書番号など）')}<input className={inp + ' w-full'} value={form.note} onChange={e => set('note', e.target.value)} /></label>
          </div>
          <p className="text-xs text-slate-500">償却は月単位の定額法で、償却開始月から耐用月数にわたり計上します（最終月で端数調整）。償却仕訳の作成後は、取得価額・耐用月数・償却方法・開始日は変更できません。</p>
          <div className="flex gap-2"><Button size="sm" onClick={save}>保存</Button><Button size="sm" variant="outline" onClick={() => setForm(null)}>キャンセル</Button></div>
        </CardContent></Card>
      )}

      <Card><CardContent className="p-3 overflow-x-auto">
        <table className="w-full text-sm"><thead><tr className="text-left border-b text-xs text-slate-500"><th className="px-2 py-1">資産番号</th><th className="px-2 py-1">名称</th><th className="px-2 py-1">取得日</th><th className="px-2 py-1 text-right">取得価額</th><th className="px-2 py-1 text-right">耐用月数</th><th className="px-2 py-1 text-right">期首償却累計</th><th className="px-2 py-1 text-right">期間償却額</th><th className="px-2 py-1 text-right">期末償却累計</th><th className="px-2 py-1 text-right">帳簿価額</th><th className="px-2 py-1">状態</th><th className="px-2 py-1">CPA</th><th className="px-2 py-1"></th></tr></thead>
          <tbody>{rows.length === 0 && <tr><td colSpan={12} className="p-3 text-center text-slate-500">固定資産は登録されていません。</td></tr>}
            {rows.map(r => <Fragment key={r.id}>
              <tr className="border-b"><td className="px-2 py-1"><button className="text-blue-700 hover:underline" onClick={() => setOpen(open === r.id ? null : r.id)}>{r.asset_no}</button></td><td className="px-2 py-1">{r.name}</td><td className="px-2 py-1">{r.acquired_date}</td>
                <td className="px-2 py-1 text-right tabular-nums">{num(r.cost)}</td><td className="px-2 py-1 text-right">{r.method === 'none' ? '-' : r.life_months}</td><td className="px-2 py-1 text-right tabular-nums">{num(r.opening_acc_dep)}</td><td className="px-2 py-1 text-right tabular-nums">{num(r.period_dep)}</td><td className="px-2 py-1 text-right tabular-nums">{num(r.closing_acc_dep)}</td><td className="px-2 py-1 text-right tabular-nums">{num(r.book_value)}</td>
                <td className="px-2 py-1">{r.status === 'in_use' ? '使用中' : '処分済 ' + (r.disposed_date ?? '')}</td>
                <td className="px-2 py-1"><button className={r.cpa_status === 'confirmed' ? '' : 'text-amber-700'} onClick={() => cpa(r)}>{r.cpa_status === 'confirmed' ? '確認済' : '未確認'}</button></td>
                <td className="px-2 py-1 text-right whitespace-nowrap"><button className="text-blue-700 underline text-xs mr-2" onClick={() => setForm({ id: r.id, asset_no: r.asset_no, name: r.name, category: r.category ?? '', acquired_date: r.acquired_date, cost: String(r.cost), salvage: String(r.salvage), life_months: String(r.life_months), method: r.method, dep_start_date: r.dep_start_date, supplier: r.supplier ?? '', location: r.location ?? '', note: r.note ?? '' })}>編集</button>{r.status === 'in_use' && <button className="text-blue-700 underline text-xs" onClick={() => dispose(r)}>処分</button>}</td></tr>
              {open === r.id && <tr className="bg-slate-50"><td colSpan={12} className="px-3 py-2 text-xs"><div>償却開始日 {r.dep_start_date} ／ 残存価額 {num(r.salvage)} ／ 方法 {r.method === 'none' ? '償却しない' : '定額法'} ／ 仕入先 {r.supplier ?? '-'} ／ 場所 {r.location ?? '-'} ／ {r.note ?? ''}</div>
                <div className="mt-1">期間内の月別償却額: {r.months.length === 0 ? 'なし' : r.months.map(m => m.ym + ' ' + num(m.dep)).join(' ／ ')}</div></td></tr>}
            </Fragment>)}
            {rows.length > 0 && <tr className="font-semibold bg-slate-50"><td className="px-2 py-1" colSpan={3}>合計</td><td className="px-2 py-1 text-right tabular-nums">{num(tCost)}</td><td></td><td className="px-2 py-1 text-right tabular-nums">{num(rows.reduce((s, r) => s + Number(r.opening_acc_dep), 0))}</td><td className="px-2 py-1 text-right tabular-nums">{num(rows.reduce((s, r) => s + Number(r.period_dep), 0))}</td><td className="px-2 py-1 text-right tabular-nums">{num(tAcc)}</td><td className="px-2 py-1 text-right tabular-nums">{num(tCost - tAcc)}</td><td colSpan={3}></td></tr>}
          </tbody></table>
        {sc && <div className="mt-3 text-sm space-y-1">
          <div className={dc === 0 ? 'text-green-700' : 'text-amber-700'}>{dc === 0 ? '✓ 台帳の取得価額合計と総勘定元帳（1100 固定資産）が一致' : '△ 台帳の取得価額合計と総勘定元帳(1100)の差額 ' + num(dc) + '（元帳 ' + num(sc.gl_cost) + ' ／ 台帳 ' + num(tCost) + '）。固定資産の取得仕訳または台帳登録の漏れを確認してください'}</div>
          <div className={dd === 0 ? 'text-green-700' : 'text-amber-700'}>{dd === 0 ? '✓ 台帳の償却累計額と総勘定元帳（1110 減価償却累計額）が一致' : '△ 台帳の償却累計額と総勘定元帳(1110)の差額 ' + num(dd) + '（元帳 ' + num(sc.gl_acc_dep) + ' ／ 台帳 ' + num(tAcc) + '）。償却仕訳が未作成の月があります'}</div>
        </div>}
      </CardContent></Card>

      <Card><CardContent className="p-3 space-y-2">
        <div className="font-semibold text-sm">減価償却仕訳の作成（月単位）</div>
        <div className="flex flex-wrap items-center gap-2">
          <input type="month" className={inp} value={ym} onChange={e => { setYm(e.target.value); setGen(null) }} />
          <Button size="sm" variant="outline" disabled={busy} onClick={() => run(true)}>作成内容の確認（実行しない）</Button>
          <Button size="sm" disabled={busy} onClick={() => run(false)}>償却仕訳を作成</Button>
        </div>
        {gen && <div className={'text-sm p-2 rounded border ' + (gen.errors > 0 ? 'border-red-300 bg-red-50' : 'border-slate-200 bg-slate-50')}>
          {gen.dry ? '確認（登録はしていません）: ' : '実行結果: '}新規 {gen.dry ? gen.would : gen.created}件 ／ 既存（重複なし） {gen.exists}件 ／ エラー {gen.errors}件
          {gen.errors_list.map((e, i) => <div key={i} className="text-red-700 text-xs">{e.asset_no}: {e.reason}</div>)}</div>}
        <p className="text-xs text-slate-500">償却仕訳は月末日付の「決算整理」仕訳（借方 5610 減価償却費／貸方 1110 減価償却累計額）で、CPA確認の要確認フラグが付きます。締め済みの月には作成できません。</p>
      </CardContent></Card>
    </div>
  )
}
