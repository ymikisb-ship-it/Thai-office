'use client'
// Journal: 仕訳帳（自動生成・確認・修正・無効・手入力）。管理者のみ。書き込みは専用RPCのみ。
import { Fragment, useCallback, useEffect, useMemo, useState } from 'react'
import { createBrowserClient } from '@/lib/supabase/client'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'

type SB = ReturnType<typeof createBrowserClient>
type Flash = (t: 'ok' | 'err', s: string) => void
type Journal = { id: string; journal_no: string; entry_date: string; fiscal_year: number; source_type: string; source_ref: string | null; source_key: string | null; description: string | null; snapshot: Record<string, unknown> | null; is_auto: boolean; needs_review: boolean; review_note: string | null; stale: boolean; edited: boolean; status: 'posted' | 'void'; void_reason: string | null; created_at: string }
type Line = { id: string; journal_id: string; line_no: number; account_id: string; debit: number; credit: number; memo: string | null }
type Acc = { id: string; code: string; name_en: string; name_ja: string; type: string; is_active: boolean }
type Hist = { id: string; changed_at: string; action: string; reason: string | null; before: unknown; after: unknown }
type PM = { payment_method: string; account_id: string; note: string | null }
type EditLine = { account_code: string; debit: string; credit: string; memo: string }
const SRC: Record<string, string> = { expense_accrual: '経費計上', expense_payment: '経費支払', payroll: '給与', funding: '資金受入', bank_fee: '銀行手数料', salary_payment: '給与支払', manual: '手入力', adjustment: '決算整理' }
const ACT: Record<string, string> = { create: '作成', edit: '修正', void: '無効', review: '確認', regenerate: '再作成' }
const inp = 'h-8 border rounded-md px-2 text-sm bg-white'
const money = (n: number | null | undefined) => n === null || n === undefined ? '-' : Number(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const ymd = (d: Date) => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0')
const emptyLines = (): EditLine[] => [{ account_code: '', debit: '', credit: '', memo: '' }, { account_code: '', debit: '', credit: '', memo: '' }]

export default function AccountingJournal({ sb, flash }: { sb: SB; flash: Flash }) {
  const [js, setJs] = useState<Journal[]>([])
  const [ls, setLs] = useState<Line[]>([])
  const [accs, setAccs] = useState<Acc[]>([])
  const [pms, setPms] = useState<PM[]>([])
  const [open, setOpen] = useState<string | null>(null)
  const [hist, setHist] = useState<Hist[]>([])
  const [ym, setYm] = useState('')
  const [src, setSrc] = useState('')
  const [flag, setFlag] = useState('')
  const [showVoid, setShowVoid] = useState(false)
  const [q, setQ] = useState('')
  const [gen, setGen] = useState<{ dry: boolean; created: number; would: number; exists: number; stale: number; errors: number; skipped: { key: string; date?: string; vendor?: string; amount?: number; reason: string }[] } | null>(null)
  const [busy, setBusy] = useState(false)
  const [form, setForm] = useState<{ id?: string; date: string; type: string; desc: string; lines: EditLine[]; reason: string } | null>(null)
  const reload = useCallback(async () => {
    const [a, b, c, d] = await Promise.all([sb.from('acc_journals').select('*').order('entry_date', { ascending: false }).order('journal_no', { ascending: false }).limit(3000),
      sb.from('acc_lines').select('*').limit(30000), sb.from('acc_accounts').select('id,code,name_en,name_ja,type,is_active').order('sort_order'), sb.from('acc_payment_map').select('*')])
    if (a.error) { flash('err', a.error.message); return }
    setJs((a.data ?? []) as unknown as Journal[]); setLs((b.data ?? []) as unknown as Line[]); setAccs((c.data ?? []) as unknown as Acc[]); setPms((d.data ?? []) as unknown as PM[])
  }, [sb, flash])
  useEffect(() => { reload() }, [reload])
  const accOf = useMemo(() => new Map(accs.map(a => [a.id, a])), [accs])
  const linesOf = useMemo(() => { const m = new Map<string, Line[]>(); ls.forEach(l => { const a = m.get(l.journal_id) ?? []; a.push(l); m.set(l.journal_id, a) }); m.forEach(a => a.sort((x, y) => x.line_no - y.line_no)); return m }, [ls])
  const tot = (j: Journal) => (linesOf.get(j.id) ?? []).reduce((s, l) => s + Number(l.debit), 0)
  const list = js.filter(j => (showVoid || j.status === 'posted') && (!ym || j.entry_date.startsWith(ym)) && (!src || j.source_type === src) && (!flag || (flag === 'review' ? j.needs_review : flag === 'stale' ? j.stale : j.edited))
    && (!q || ((j.description ?? '') + j.journal_no).toLowerCase().includes(q.toLowerCase())))
  const nReview = js.filter(j => j.status === 'posted' && j.needs_review).length
  const nStale = js.filter(j => j.status === 'posted' && j.stale).length
  async function run(dry: boolean) {
    setBusy(true)
    const { data, error } = await sb.rpc('acc_generate', { p_dry: dry })
    setBusy(false)
    if (error) { flash('err', error.message); return }
    const d = data as unknown as Record<string, unknown>
    if (d.error) { flash('err', String(d.error)); return }
    setGen({ dry, created: Number(d.created), would: Number(d.would), exists: Number(d.exists), stale: Number(d.stale), errors: Number(d.errors), skipped: (d.skipped ?? []) as never })
    if (!dry) { await reload(); flash('ok', '仕訳を生成しました（既にある仕訳は重複して作りません）') }
  }
  async function expand(j: Journal) {
    if (open === j.id) { setOpen(null); return }
    setOpen(j.id)
    const { data } = await sb.from('acc_journal_history').select('*').eq('journal_id', j.id).order('changed_at')
    setHist((data ?? []) as unknown as Hist[])
  }
  async function review(j: Journal) { const n = prompt('確認メモ（任意）') ; if (n === null) return; const { error } = await sb.rpc('acc_mark_reviewed', { p_id: j.id, p_note: n || null }); if (error) flash('err', error.message); else { await reload(); flash('ok', '確認済にしました') } }
  async function voidJ(j: Journal) { const r = prompt('無効にする理由を入力してください（仕訳は削除されず履歴に残ります）'); if (!r) return; const { error } = await sb.rpc('acc_void_journal', { p_id: j.id, p_reason: r }); if (error) flash('err', error.message); else { await reload(); flash('ok', '無効にしました') } }
  async function regen(j: Journal) { const r = prompt('再作成の理由（元データが変更されたため、など）'); if (!r) return; const { data, error } = await sb.rpc('acc_regenerate', { p_id: j.id, p_reason: r }); if (error) flash('err', error.message); else { await reload(); flash('ok', '最新の元データで再作成しました。旧仕訳は無効として履歴に残ります。'); void data } }
  function startEdit(j: Journal) { setForm({ id: j.id, date: j.entry_date, type: j.source_type, desc: j.description ?? '', reason: '', lines: (linesOf.get(j.id) ?? []).map(l => ({ account_code: accOf.get(l.account_id)?.code ?? '', debit: Number(l.debit) > 0 ? String(l.debit) : '', credit: Number(l.credit) > 0 ? String(l.credit) : '', memo: l.memo ?? '' })) }) }
  const fd = form ? form.lines.reduce((s, l) => s + (Number(l.debit) || 0), 0) : 0
  const fc = form ? form.lines.reduce((s, l) => s + (Number(l.credit) || 0), 0) : 0
  async function submit() {
    if (!form) return
    const lines = form.lines.filter(l => l.account_code && (Number(l.debit) || Number(l.credit))).map(l => ({ account_code: l.account_code, debit: Number(l.debit) || 0, credit: Number(l.credit) || 0, memo: l.memo || null }))
    const r = form.id ? await sb.rpc('acc_edit_journal', { p_id: form.id, p_date: form.date, p_desc: form.desc, p_lines: lines, p_reason: form.reason })
      : await sb.rpc('acc_post_manual', { p_date: form.date, p_type: form.type, p_desc: form.desc, p_lines: lines })
    if (r.error) flash('err', r.error.message); else { setForm(null); await reload(); flash('ok', form.id ? '修正しました（変更履歴に記録されます）' : '仕訳を登録しました') }
  }
  async function receipt(j: Journal) {
    const p = j.snapshot?.receipt_path as string | undefined; if (!p) return
    const { data, error } = await sb.storage.from('receipts').createSignedUrl(p, 120); if (error || !data) flash('err', error?.message ?? 'URLを取得できません'); else window.open(data.signedUrl, '_blank')
  }
  async function evidence(j: Journal) {
    const p = j.snapshot?.evidence_path as string | undefined; if (!p) return
    const { data, error } = await sb.storage.from('funding-docs').createSignedUrl(p, 120); if (error || !data) flash('err', error?.message ?? 'URLを取得できません'); else window.open(data.signedUrl, '_blank')
  }
  async function savePm(method: string, accountId: string) { const { error } = await sb.from('acc_payment_map').upsert({ payment_method: method, account_id: accountId } as never); if (error) flash('err', error.message); else reload() }
  const [npm, setNpm] = useState({ m: '', a: '' })
  const accSel = (v: string, on: (x: string) => void, w = 'w-56') => <select value={v} onChange={ev => on(ev.target.value)} className={inp + ' ' + w}><option value="">勘定科目</option>{accs.filter(a => a.is_active).map(a => <option key={a.id} value={a.code}>{a.code + ' ' + a.name_en + ' / ' + a.name_ja}</option>)}</select>
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" onClick={() => run(true)} disabled={busy}>生成の確認（実行しない）</Button>
        <Button size="sm" onClick={() => run(false)} disabled={busy}>仕訳を生成</Button>
        <Button size="sm" variant="outline" onClick={() => setForm({ date: ymd(new Date()), type: 'manual', desc: '', reason: '', lines: emptyLines() })}>仕訳を手入力</Button>
        <span className="text-xs text-slate-500">要確認 {nReview}件 / 元データ変更あり {nStale}件</span>
      </div>
      {gen && <Card><CardContent className="pt-4 space-y-2 text-sm"><p className="font-semibold">{gen.dry ? '生成の確認（登録はしていません）' : '生成結果'}</p>
        <p>{gen.dry ? '新規作成予定 ' + gen.would : '新規作成 ' + gen.created}件 / 既存（重複なし） {gen.exists}件 / 元データ変更あり {gen.stale}件 / エラー {gen.errors}件 / 対象外 {gen.skipped.length}件</p>
        {gen.skipped.length > 0 && <table className="w-full text-xs"><thead><tr className="border-b text-slate-500"><th className="text-left p-1.5">日付</th><th className="text-left p-1.5">相手先</th><th className="p-1.5 text-right">金額</th><th className="text-left p-1.5">理由</th></tr></thead>
          <tbody>{gen.skipped.map((s, i) => <tr key={i} className="border-b"><td className="p-1.5">{s.date ?? ''}</td><td className="p-1.5">{s.vendor ?? ''}</td><td className="p-1.5 text-right">{money(s.amount)}</td><td className="p-1.5 text-red-700">{s.reason}</td></tr>)}</tbody></table>}
        <p className="text-[11px] text-slate-500">経費は費目の勘定科目マッピングに従い、計上日に「費用／未払金」、支払日に「未払金／預金・現金」を仕訳します。源泉徴収（WHT台帳）がある支払いは、預り金を分けて計上します。会計年度の期間外の経費は対象外です。</p></CardContent></Card>}
      {form && <Card><CardContent className="pt-4 space-y-3"><p className="text-sm font-semibold">{form.id ? '仕訳の修正' : '仕訳の手入力'}</p>
        <div className="flex flex-wrap items-end gap-2">
          <label className="text-xs space-y-1 block"><span className="text-slate-500">計上日</span><input type="date" value={form.date} onChange={ev => setForm({ ...form, date: ev.target.value })} className={inp} /></label>
          {!form.id && <label className="text-xs space-y-1 block"><span className="text-slate-500">区分</span><select value={form.type} onChange={ev => setForm({ ...form, type: ev.target.value })} className={inp}><option value="manual">手入力</option><option value="adjustment">決算整理</option></select></label>}
          <label className="text-xs space-y-1 block"><span className="text-slate-500">摘要</span><input value={form.desc} onChange={ev => setForm({ ...form, desc: ev.target.value })} className={inp + ' w-72'} /></label>
          {form.id && <label className="text-xs space-y-1 block"><span className="text-slate-500">修正理由（必須）</span><input value={form.reason} onChange={ev => setForm({ ...form, reason: ev.target.value })} className={inp + ' w-64'} /></label>}</div>
        <table className="w-full text-xs"><thead><tr className="border-b text-slate-500"><th className="text-left p-1.5">勘定科目</th><th className="p-1.5 text-right">借方</th><th className="p-1.5 text-right">貸方</th><th className="text-left p-1.5">メモ</th><th /></tr></thead>
          <tbody>{form.lines.map((l, i) => <tr key={i}><td className="p-1">{accSel(l.account_code, v => setForm({ ...form, lines: form.lines.map((x, k) => k === i ? { ...x, account_code: v } : x) }))}</td>
            <td className="p-1 text-right"><input type="number" step="0.01" value={l.debit} onChange={ev => setForm({ ...form, lines: form.lines.map((x, k) => k === i ? { ...x, debit: ev.target.value, credit: ev.target.value ? '' : x.credit } : x) })} className={inp + ' w-32 text-right'} /></td>
            <td className="p-1 text-right"><input type="number" step="0.01" value={l.credit} onChange={ev => setForm({ ...form, lines: form.lines.map((x, k) => k === i ? { ...x, credit: ev.target.value, debit: ev.target.value ? '' : x.debit } : x) })} className={inp + ' w-32 text-right'} /></td>
            <td className="p-1"><input value={l.memo} onChange={ev => setForm({ ...form, lines: form.lines.map((x, k) => k === i ? { ...x, memo: ev.target.value } : x) })} className={inp + ' w-56'} /></td>
            <td className="p-1"><button className="text-red-600 text-xs" onClick={() => setForm({ ...form, lines: form.lines.filter((_, k) => k !== i) })}>削除</button></td></tr>)}</tbody></table>
        <div className="flex items-center gap-3 text-sm"><button className="text-blue-600 underline text-xs" onClick={() => setForm({ ...form, lines: [...form.lines, { account_code: '', debit: '', credit: '', memo: '' }] })}>行を追加</button>
          <span>借方 <b>{money(fd)}</b> / 貸方 <b>{money(fc)}</b></span><span className={Math.abs(fd - fc) < 0.005 && fd > 0 ? 'text-green-700' : 'text-red-600'}>{Math.abs(fd - fc) < 0.005 && fd > 0 ? '一致' : '不一致（差額 ' + money(fd - fc) + '）'}</span></div>
        <div className="flex gap-2"><Button size="sm" onClick={submit}>{form.id ? '修正を保存' : '登録'}</Button><Button size="sm" variant="outline" onClick={() => setForm(null)}>キャンセル</Button></div></CardContent></Card>}
      <div className="flex flex-wrap items-center gap-2">
        <input type="month" value={ym} onChange={ev => setYm(ev.target.value)} className={inp} />
        <select value={src} onChange={ev => setSrc(ev.target.value)} className={inp}><option value="">区分: すべて</option>{Object.entries(SRC).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
        <select value={flag} onChange={ev => setFlag(ev.target.value)} className={inp}><option value="">状態: すべて</option><option value="review">要確認</option><option value="stale">元データ変更あり</option><option value="edited">修正済み</option></select>
        <input placeholder="摘要・番号" value={q} onChange={ev => setQ(ev.target.value)} className={inp + ' w-40'} />
        <label className="text-xs flex items-center gap-1"><input type="checkbox" checked={showVoid} onChange={ev => setShowVoid(ev.target.checked)} />無効も表示</label></div>
      <Card><CardContent className="p-0 overflow-x-auto"><table className="w-full text-xs"><thead><tr className="border-b bg-slate-50 text-slate-500"><th className="text-left p-2">仕訳番号</th><th className="text-left p-2">計上日</th><th className="text-left p-2">区分</th><th className="text-left p-2">摘要</th><th className="p-2 text-right">金額</th><th className="text-left p-2">状態</th></tr></thead>
        <tbody>{list.map(j => <Fragment key={j.id}>
          <tr className={'border-b cursor-pointer hover:bg-slate-50 ' + (j.status === 'void' ? 'text-slate-400 line-through' : '')} onClick={() => expand(j)}>
            <td className="p-2 font-mono">{j.journal_no}</td><td className="p-2">{j.entry_date}</td><td className="p-2">{SRC[j.source_type]}{j.is_auto ? '（自動）' : ''}</td><td className="p-2">{j.description}</td><td className="p-2 text-right">{money(tot(j))}</td>
            <td className="p-2 no-underline">{j.status === 'void' ? '無効' : [j.needs_review && '要確認', j.stale && '元データ変更あり', j.edited && '修正済'].filter(Boolean).join(' / ') || '確認不要'}</td></tr>
          {open === j.id && <tr className="border-b bg-slate-50"><td colSpan={6} className="p-3 space-y-2">
            <table className="w-full text-xs max-w-2xl"><thead><tr className="text-slate-500"><th className="text-left p-1">勘定科目</th><th className="p-1 text-right">借方</th><th className="p-1 text-right">貸方</th><th className="text-left p-1">メモ</th></tr></thead>
              <tbody>{(linesOf.get(j.id) ?? []).map(l => { const a = accOf.get(l.account_id); return <tr key={l.id}><td className="p-1">{a ? a.code + ' ' + a.name_en + ' / ' + a.name_ja : ''}</td><td className="p-1 text-right">{Number(l.debit) > 0 ? money(l.debit) : ''}</td><td className="p-1 text-right">{Number(l.credit) > 0 ? money(l.credit) : ''}</td><td className="p-1">{l.memo}</td></tr> })}</tbody></table>
            {j.review_note && <p className="text-amber-700">確認事項: {j.review_note}</p>}
            {j.status === 'void' && <p className="text-slate-600">無効の理由: {j.void_reason}</p>}
            {j.snapshot && <details className="text-slate-600"><summary className="cursor-pointer">元データ（作成時のスナップショット）</summary><pre className="whitespace-pre-wrap text-[11px] bg-white border rounded p-2 mt-1">{JSON.stringify(j.snapshot, null, 1)}</pre></details>}
            <div className="flex flex-wrap gap-3 items-center">
              {j.snapshot?.receipt_path ? <button className="text-blue-600 underline" onClick={() => receipt(j)}>領収書を開く</button> : null}
              {j.snapshot?.evidence_path ? <button className="text-blue-600 underline" onClick={() => evidence(j)}>送金証憑を開く</button> : null}
              {j.status === 'posted' && <>
                {j.needs_review && <button className="text-blue-600 underline" onClick={() => review(j)}>確認済にする</button>}
                <button className="text-blue-600 underline" onClick={() => startEdit(j)}>修正</button>
                {j.stale && j.is_auto && <button className="text-blue-600 underline" onClick={() => regen(j)}>最新の元データで再作成</button>}
                <button className="text-red-600 underline" onClick={() => voidJ(j)}>無効にする</button></>}</div>
            <div><p className="text-slate-500">変更履歴</p>{hist.map(h => <p key={h.id} className="text-[11px]">{h.changed_at.slice(0, 16).replace('T', ' ')} {ACT[h.action] ?? h.action}{h.reason ? '：' + h.reason : ''}</p>)}</div>
          </td></tr>}</Fragment>)}
          {list.length === 0 && <tr><td colSpan={6} className="p-6 text-center text-slate-400">仕訳はありません。「仕訳を生成」で経費・給与・資金受入から作成できます。</td></tr>}</tbody></table></CardContent></Card>
      <Card><CardContent className="pt-4 space-y-2"><p className="text-sm font-semibold">支払方法 → 貸方の勘定科目</p>
        <table className="w-full text-xs max-w-xl"><tbody>{pms.map(p => <tr key={p.payment_method} className="border-b"><td className="p-1.5">{p.payment_method}</td><td className="p-1.5">{accSel(accOf.get(p.account_id)?.code ?? '', v => { const a = accs.find(x => x.code === v); if (a) savePm(p.payment_method, a.id) })}</td><td className="p-1.5 text-slate-500">{p.note}</td></tr>)}</tbody></table>
        <div className="flex items-center gap-2"><input placeholder="支払方法（経費入力の表記）" value={npm.m} onChange={ev => setNpm({ ...npm, m: ev.target.value })} className={inp + ' w-48'} />{accSel(npm.a, v => setNpm({ ...npm, a: v }))}<Button size="sm" onClick={() => { const a = accs.find(x => x.code === npm.a); if (a && npm.m) { savePm(npm.m, a.id); setNpm({ m: '', a: '' }) } }}>追加</Button></div>
        <p className="text-[11px] text-slate-400">個人立替は「その他未払」に計上します（従業員への精算は手入力の仕訳で処理）。会計処理は現地CPAの確認事項です。</p></CardContent></Card>
      <p className="text-[11px] text-slate-400">仕訳は元データのコピー（スナップショット）を保持するため、経費を月次削除しても残ります。確定済みの会計年度の仕訳は変更できません。給与・資金受入・源泉税の勘定区分は現地CPA確認後に確定してください。</p>
    </div>)
}
