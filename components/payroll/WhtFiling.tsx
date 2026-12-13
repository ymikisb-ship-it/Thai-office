'use client'
// WHT 月次申告管理(PND.3 / PND.53): 集計 → 申告前チェック → 確定(スナップショット) → Excel/CSV出力 → 申告・納付の記録。
// e-Filingへの接続・送信・納付は行わない（担当者が手動で実施し、結果をここに記録する）。申告対象月＝実際の支払日の月。
import { useCallback, useEffect, useState } from 'react'
import type { createBrowserClient } from '@/lib/supabase/client'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'

type SB = ReturnType<typeof createBrowserClient>
type Flash = (t: 'ok' | 'err', s: string) => void
type FormK = 'pnd3' | 'pnd53'
type Issue = { level: 'error' | 'warn'; code: string; field: string; message: string; entry_id: string | null; vendor: string | null; payment_date: string | null }
type Line = { payee_key: string; payee_tax_id: string | null; payee_name: string | null; payee_address: string | null; income_type: string | null; rate_pct: number | null; description: string | null; count: number; base_amount: number; wht_amount: number; first_payment_date: string | null; last_payment_date: string | null }
type Pay = { entry_id: string; payee_key: string; payee_tax_id: string | null; payee_name: string | null; vendor: string | null; payee_address: string | null; payment_date: string | null; income_type: string | null; income_note: string | null; description: string | null; invoice_no: string | null; invoice_date: string | null; rate_pct: number | null; base_amount: number | null; wht_amount: number | null; net_payment: number | null; cert_no: string | null }
type PV = { ym: string; form: FormK; company: { name_th?: string; name_en?: string; tax_id?: string }; lines: Line[]; payments: Pay[]; totals: { count: number; payees: number; base: number; wht: number }; issues: Issue[]; error_count: number; warn_count: number; generated_at: string }
type Filing = { id: string; ym: string; form: FormK; version: number; status: 'finalized' | 'superseded'; snapshot: PV; line_count: number; payee_count: number; payment_count: number; base_total: number; wht_total: number; note: string | null; finalized_at: string; supersede_reason: string | null; superseded_at: string | null }
type Rec = { id: string; filing_id: string; filed_date: string | null; receipt_no: string | null; filed_amount: number | null; paid_date: string | null; paid_amount: number | null; pay_method: string | null; filing_pdf_path: string | null; receipt_pdf_path: string | null; note: string | null }
type FD = { pv: PV; filing: Filing | null; rec: Rec | null; src: PV; drift: boolean }

const FORMS: FormK[] = ['pnd3', 'pnd53']
const FNAME: Record<FormK, string> = { pnd3: 'PND.3（個人）', pnd53: 'PND.53（国内法人）' }
const FSHORT: Record<FormK, string> = { pnd3: 'PND.3', pnd53: 'PND.53' }
const INCOME: Record<string, string> = { '1': '40(1) 給与・賃金等', '2': '40(2) 手数料等', '3': '40(3) ロイヤルティ等', '4a': '40(4)(a) 利子等', '4b': '40(4)(b) 配当等', '5': 'Section 3 Tredecim（賞金・広告料・賃料・運送費・サービス料・保険料等）', '6': 'その他' }
const money = (n: number | null | undefined) => n === null || n === undefined ? '-' : Number(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const near = (a: number | null | undefined, b: number | null | undefined) => Math.abs(Number(a ?? 0) - Number(b ?? 0)) < 0.005
const prevYm = () => { const d = new Date(); d.setDate(1); d.setMonth(d.getMonth() - 1); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') }
const safe = (s: string) => s.replace(/[^\w.-]+/g, '_').slice(0, 60)
const incomeLabel = (t: string | null) => t ? (INCOME[t] ?? t) : ''
const incomeContent = (l: { description: string | null }) => l.description ?? ''
function dl(data: BlobPart, name: string, type: string) { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([data], { type })); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000) }

async function openFile(sb: SB, path: string, flash: Flash) {
  const { data, error } = await sb.storage.from('compliance-docs').createSignedUrl(path, 120)
  if (error || !data) flash('err', error?.message ?? 'URLを取得できません'); else window.open(data.signedUrl, '_blank')
}

// ───── Excel（4シート） ─────
async function makeXlsx(ym: string, d: Record<FormK, FD>): Promise<ArrayBuffer> {
  const ExcelJS = (await import('exceljs')).default
  const wb = new ExcelJS.Workbook()
  const st = (x: FD) => x.filing ? '確定済み（v' + x.filing.version + '・' + x.filing.finalized_at.slice(0, 10) + '）' : x.src.error_count > 0 ? '未確定・エラーあり（要修正）' : '未確定（下書き）'
  const head = (ws: import('exceljs').Worksheet, title: string, sub: string) => { ws.addRow([title]).font = { bold: true, size: 14 }; ws.addRow([sub]); ws.addRow([]) }
  const hdr = (ws: import('exceljs').Worksheet, cols: string[]) => { const r = ws.addRow(cols); r.font = { bold: true }; r.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE2E8F0' } }; return r }
  const co = d.pnd3.src.company
  const sub = '対象年月（支払月）: ' + ym + '　支払者: ' + (co.name_en || co.name_th || '') + '　Tax ID: ' + (co.tax_id ?? '') + '　作成: ' + new Date().toISOString().slice(0, 16).replace('T', ' ')

  const s1 = wb.addWorksheet('申告サマリー'); head(s1, 'WHT 月次申告サマリー', sub)
  hdr(s1, ['項目', 'PND.3（個人）', 'PND.53（国内法人）'])
  const rows: [string, (x: FD) => string | number][] = [['対象年月', () => ym], ['データ状態', st], ['対象件数', x => x.src.totals.count], ['支払先数', x => x.src.totals.payees], ['支払総額（WHT対象金額）', x => Number(x.src.totals.base)], ['WHT総額', x => Number(x.src.totals.wht)]]
  rows.forEach(([k, f], i) => { const r = s1.addRow([k, f(d.pnd3), f(d.pnd53)]); if (i >= 4) r.eachCell((c, n) => { if (n > 1) c.numFmt = '#,##0.00' }) })
  s1.addRow([]); s1.addRow(['※ 本ファイルはe-Filing入力・転記用の整理データです。歳入局の公式取込形式ではありません。申告・納付は担当者がe-Filingで実施してください。'])
  s1.columns = [{ width: 28 }, { width: 34 }, { width: 34 }]

  const detail = (f: FormK, name: string) => {
    const x = d[f]; const ws = wb.addWorksheet(name); head(ws, FNAME[f] + ' 申告明細（支払先 × 所得区分 × 税率）', sub + '　状態: ' + st(x))
    hdr(ws, ['No.', 'Tax ID', '支払先正式名称', '支払先住所', '所得区分', '所得内容', '支払回数', '初回支払日', '最終支払日', '支払金額（WHT対象）', '税率%', 'WHT額'])
    x.src.lines.forEach((l, i) => { const r = ws.addRow([i + 1, l.payee_tax_id ?? '', l.payee_name ?? '', l.payee_address ?? '', incomeLabel(l.income_type), incomeContent(l), l.count, l.first_payment_date ?? '', l.last_payment_date ?? '', Number(l.base_amount), l.rate_pct === null ? '' : Number(l.rate_pct), Number(l.wht_amount)]); r.getCell(2).numFmt = '@'; r.getCell(10).numFmt = '#,##0.00'; r.getCell(12).numFmt = '#,##0.00' })
    const t = ws.addRow(['合計', '', '', '', '', '', x.src.totals.count, '', '', Number(x.src.totals.base), '', Number(x.src.totals.wht)]); t.font = { bold: true }; t.getCell(10).numFmt = '#,##0.00'; t.getCell(12).numFmt = '#,##0.00'
    ws.columns = [{ width: 6 }, { width: 16 }, { width: 38 }, { width: 44 }, { width: 30 }, { width: 28 }, { width: 9 }, { width: 12 }, { width: 12 }, { width: 18 }, { width: 8 }, { width: 14 }]
  }
  detail('pnd3', 'PND.3申告明細'); detail('pnd53', 'PND.53申告明細')

  const s4 = wb.addWorksheet('支払明細'); head(s4, '支払明細（個々の支払）', sub)
  hdr(s4, ['申告区分', '支払先', 'Tax ID', '支払日', '所得区分', '所得内容', '請求書番号', '支払金額（WHT対象）', '税率%', 'WHT額', '50 Tawi番号'])
  FORMS.forEach(f => d[f].src.payments.forEach(p => { const r = s4.addRow([FSHORT[f], p.payee_name ?? '', p.payee_tax_id ?? '', p.payment_date ?? '', incomeLabel(p.income_type), p.description ?? p.income_note ?? '', p.invoice_no ?? '', p.base_amount === null ? '' : Number(p.base_amount), p.rate_pct === null ? '' : Number(p.rate_pct), p.wht_amount === null ? '' : Number(p.wht_amount), p.cert_no ?? '']); r.getCell(3).numFmt = '@'; r.getCell(8).numFmt = '#,##0.00'; r.getCell(10).numFmt = '#,##0.00' }))
  s4.columns = [{ width: 10 }, { width: 38 }, { width: 16 }, { width: 12 }, { width: 30 }, { width: 28 }, { width: 16 }, { width: 18 }, { width: 8 }, { width: 14 }, { width: 16 }]
  return (await wb.xlsx.writeBuffer()) as unknown as ArrayBuffer
}

// ───── 汎用CSV（歳入局の公式取込形式ではない） ─────
function makeCsv(ym: string, f: FormK, src: PV): string {
  const esc = (s: unknown) => '"' + String(s ?? '').replace(/"/g, '""') + '"'
  const head = ['申告対象月', '申告区分', 'No.', 'Tax ID', '支払先正式名称', '支払先住所', '支払日', '所得区分', '所得内容', '支払金額(WHT対象)', '税率%', 'WHT額', '請求書番号', '50 Tawi番号']
  const keys: string[] = []; src.payments.forEach(p => { if (!keys.includes(p.payee_key)) keys.push(p.payee_key) })
  const body = src.payments.map(p => [ym, FSHORT[f], keys.indexOf(p.payee_key) + 1, p.payee_tax_id ?? '', p.payee_name, p.payee_address, p.payment_date, incomeLabel(p.income_type), p.description ?? p.income_note, p.base_amount, p.rate_pct, p.wht_amount, p.invoice_no, p.cert_no])
  return '\uFEFF' + [head, ...body].map(r => r.map(esc).join(',')).join('\r\n')
}

export default function WhtFiling({ sb, flash, goLedger }: { sb: SB; flash: Flash; goLedger: () => void }) {
  const [ym, setYm] = useState(prevYm())
  const [sel, setSel] = useState<FormK>('pnd53')
  const [data, setData] = useState<Record<FormK, FD> | null>(null)
  const [hist, setHist] = useState<{ f: Filing; r: Rec | null }[]>([])
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState('')
  const [rf, setRf] = useState({ filed_date: '', receipt_no: '', filed_amount: '', paid_date: '', paid_amount: '', pay_method: '', note: '' })
  const [files, setFiles] = useState<{ filing: File | null; receipt: File | null }>({ filing: null, receipt: null })

  const load = useCallback(async () => {
    setBusy(true)
    try {
      const [a, b, f] = await Promise.all([sb.rpc('wht_filing_preview', { p_ym: ym, p_form: 'pnd3' }), sb.rpc('wht_filing_preview', { p_ym: ym, p_form: 'pnd53' }),
        sb.from('wht_filings').select('*').eq('ym', ym).order('version', { ascending: false })])
      if (a.error) throw new Error(a.error.message); if (b.error) throw new Error(b.error.message); if (f.error) throw new Error(f.error.message)
      const filings = (f.data ?? []) as unknown as Filing[]
      const ids = filings.map(x => x.id)
      const rr = ids.length ? await sb.from('wht_filing_records').select('*').in('filing_id', ids) : { data: [], error: null }
      if (rr.error) throw new Error(rr.error.message)
      const recs = (rr.data ?? []) as unknown as Rec[]
      const pvs: Record<FormK, PV> = { pnd3: a.data as unknown as PV, pnd53: b.data as unknown as PV }
      const out = {} as Record<FormK, FD>
      FORMS.forEach(k => {
        const filing = filings.find(x => x.form === k && x.status === 'finalized') ?? null
        const rec = filing ? recs.find(x => x.filing_id === filing.id) ?? null : null
        const pv = pvs[k]
        const drift = !!filing && (!near(filing.base_total, pv.totals.base) || !near(filing.wht_total, pv.totals.wht) || filing.payment_count !== pv.totals.count)
        out[k] = { pv, filing, rec, src: filing ? filing.snapshot : pv, drift }
      })
      setData(out); setHist(filings.map(x => ({ f: x, r: recs.find(y => y.filing_id === x.id) ?? null })))
    } catch (e) { flash('err', (e as Error).message) } finally { setBusy(false) }
  }, [sb, ym, flash])
  useEffect(() => { load() }, [load])

  const cur = data ? data[sel] : null
  useEffect(() => {
    const r = cur?.rec
    setRf({ filed_date: r?.filed_date ?? '', receipt_no: r?.receipt_no ?? '', filed_amount: r?.filed_amount !== null && r?.filed_amount !== undefined ? String(r.filed_amount) : '', paid_date: r?.paid_date ?? '', paid_amount: r?.paid_amount !== null && r?.paid_amount !== undefined ? String(r.paid_amount) : '', pay_method: r?.pay_method ?? '', note: r?.note ?? '' })
    setFiles({ filing: null, receipt: null }); setNote('')
  }, [cur?.filing?.id, cur?.rec?.id, cur?.rec?.filed_amount, cur?.rec?.paid_amount, sel, ym]) // eslint-disable-line react-hooks/exhaustive-deps

  async function finalize() {
    if (!cur) return
    if (!confirm(FSHORT[sel] + ' ' + ym + ' の申告データを確定します。確定時点の内容がスナップショットとして保存され、後から台帳を変更しても書き換わりません。よろしいですか？')) return
    setBusy(true)
    const { error } = await sb.rpc('wht_filing_finalize', { p_ym: ym, p_form: sel, p_note: note || null })
    setBusy(false)
    if (error) flash('err', error.message); else { await load(); flash('ok', '確定しました。Excel/CSVを出力して、e-Filingで申告してください') }
  }
  async function reopen() {
    if (!cur?.filing) return
    const warn = cur.rec?.filed_date ? '\n※ 既に申告済みの記録があります。e-Filingでの訂正（追加申告など）の要否は税理士に確認してください。' : ''
    const reason = prompt('確定を取消して再集計する理由を入力してください（履歴に残ります）' + warn); if (!reason) return
    setBusy(true)
    const { error } = await sb.rpc('wht_filing_reopen', { p_filing: cur.filing.id, p_reason: reason })
    setBusy(false)
    if (error) flash('err', error.message); else { await load(); flash('ok', '確定を取消しました。台帳を修正して、再度確定してください（旧データと記録は履歴に残ります）') }
  }
  async function upload(file: File, kind: string, f: Filing): Promise<string> {
    const path = 'wht-filing/' + f.ym + '/' + f.form + '/v' + f.version + '/' + kind + '_' + Date.now() + '_' + safe(file.name)
    const r = await sb.storage.from('compliance-docs').upload(path, file, { upsert: false, contentType: file.type || 'application/octet-stream' })
    if (r.error) throw new Error(r.error.message)
    return path
  }
  async function saveRec() {
    if (!cur?.filing) return
    setBusy(true)
    try {
      const fp = files.filing ? await upload(files.filing, 'filing', cur.filing) : null
      const rp = files.receipt ? await upload(files.receipt, 'receipt', cur.filing) : null
      const n = (s: string) => s === '' ? null : Number(s)
      const { error } = await sb.rpc('wht_filing_record_save', { p_filing: cur.filing.id, p_filed_date: rf.filed_date || null, p_receipt_no: rf.receipt_no || null, p_filed_amount: n(rf.filed_amount),
        p_paid_date: rf.paid_date || null, p_paid_amount: n(rf.paid_amount), p_pay_method: rf.pay_method || null, p_filing_pdf: fp, p_receipt_pdf: rp, p_note: rf.note || null })
      if (error) throw new Error(error.message)
      await load(); flash('ok', '申告・納付の記録を保存しました')
    } catch (e) { flash('err', (e as Error).message) } finally { setBusy(false) }
  }
  async function exportXlsx() {
    if (!data) return
    try { const buf = await makeXlsx(ym, data); dl(buf, 'WHT_filing_' + ym + '.xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet') } catch (e) { flash('err', 'Excelの作成に失敗しました: ' + (e as Error).message) }
  }
  function exportCsv() { if (cur) dl(makeCsv(ym, sel, cur.src), 'WHT_' + FSHORT[sel].replace('.', '') + '_' + ym + '.csv', 'text/csv;charset=utf-8') }

  const inp = 'h-8 border rounded-md px-2 text-sm bg-white w-full'
  const L = (label: string, node: React.ReactNode) => <label className="text-xs space-y-1 block"><span className="text-slate-500">{label}</span>{node}</label>
  const stBadge = (ok: boolean, t1: string, t0: string) => <span className={'px-2 py-0.5 rounded text-xs ' + (ok ? 'bg-green-100 text-green-800' : 'bg-slate-100 text-slate-600')}>{ok ? t1 : t0}</span>
  const errs = cur ? cur.pv.issues.filter(i => i.level === 'error') : []
  const warns = cur ? cur.pv.issues.filter(i => i.level === 'warn') : []
  const fa = rf.filed_amount === '' ? null : Number(rf.filed_amount), pa = rf.paid_amount === '' ? null : Number(rf.paid_amount)
  const cmp: string[] = []
  if (cur?.filing) {
    if (fa !== null && !near(fa, cur.filing.wht_total)) cmp.push('申告金額（' + money(fa) + '）が確定データのWHT総額（' + money(cur.filing.wht_total) + '）と一致しません。e-Filingの申告内容と確定データを見比べてください')
    if (pa !== null && fa !== null && !near(pa, fa)) cmp.push('納付金額（' + money(pa) + '）が申告金額（' + money(fa) + '）と一致しません（加算金・追加納付などの場合は備考に理由を記録してください）')
    if (pa !== null && fa === null) cmp.push('納付が記録されていますが、申告が未記録です')
  }
  const canExport = !!cur && cur.src.error_count === 0

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <input type="month" value={ym} onChange={ev => setYm(ev.target.value)} className="h-8 border rounded-md px-2 text-sm bg-white" />
        <span className="text-xs text-slate-500">対象月＝実際の<b>支払日</b>の月（請求書日付・経費登録日ではありません）</span>
        <Button size="sm" variant="outline" onClick={load} disabled={busy}>再集計</Button>
        {busy && <span className="text-xs text-slate-400">処理中...</span>}
      </div>

      {/* 一覧: PND.3 / PND.53 を独立して確認 */}
      <Card><CardContent className="p-0 overflow-x-auto"><table className="w-full text-xs"><thead><tr className="border-b bg-slate-50 text-slate-500">
        <th className="text-left p-2">対象年月</th><th className="text-left p-2">申告区分</th><th className="p-2 text-right">対象取引件数</th><th className="p-2 text-right">支払先件数</th><th className="p-2 text-right">WHT対象支払総額</th><th className="p-2 text-right">WHT総額</th>
        <th className="p-2">チェック</th><th className="p-2">申告データ</th><th className="p-2">申告状況</th><th className="p-2">納付状況</th><th className="p-2" /></tr></thead>
        <tbody>{data && FORMS.map(k => { const x = data[k]; return (
          <tr key={k} className={'border-b cursor-pointer ' + (sel === k ? 'bg-blue-50' : 'hover:bg-slate-50')} onClick={() => setSel(k)}>
            <td className="p-2">{ym}</td><td className="p-2 font-medium">{FNAME[k]}</td><td className="p-2 text-right">{x.src.totals.count}</td><td className="p-2 text-right">{x.src.totals.payees}</td>
            <td className="p-2 text-right">{money(x.src.totals.base)}</td><td className="p-2 text-right font-medium">{money(x.src.totals.wht)}</td>
            <td className="p-2 text-center">{x.pv.error_count > 0 ? <span className="text-red-700">エラー {x.pv.error_count}</span> : <span className="text-green-700">OK</span>}{x.pv.warn_count > 0 && <span className="text-amber-700 ml-1">警告 {x.pv.warn_count}</span>}</td>
            <td className="p-2 text-center">{stBadge(!!x.filing, '作成済 v' + (x.filing?.version ?? ''), '未作成')}{x.drift && <span className="ml-1 text-amber-700" title="確定後に台帳が変更されています">要再確認</span>}</td>
            <td className="p-2 text-center">{stBadge(!!x.rec?.filed_date, '申告済', '未申告')}</td><td className="p-2 text-center">{stBadge(!!x.rec?.paid_date, '納付済', '未納付')}</td>
            <td className="p-2 text-right"><button className="text-blue-600 underline" onClick={() => setSel(k)}>開く</button></td></tr>) })}
          {!data && <tr><td colSpan={11} className="p-4 text-center text-slate-400">読み込み中...</td></tr>}</tbody></table></CardContent></Card>

      {cur && (<>
        <div className="flex flex-wrap items-center gap-2">
          <p className="text-sm font-semibold">{FNAME[sel]}　{ym}</p>
          {cur.filing ? <span className="text-xs text-green-700">確定済み v{cur.filing.version}（{cur.filing.finalized_at.slice(0, 16).replace('T', ' ')}）— 表示・出力は確定時のスナップショットです</span> : <span className="text-xs text-slate-500">未確定（台帳の現在の内容から集計した下書き）</span>}
        </div>
        {cur.drift && <p className="text-xs text-amber-800 bg-amber-50 rounded px-3 py-2">確定後に台帳の内容が変わっています（現在の集計: 件数 {cur.pv.totals.count} / WHT対象 {money(cur.pv.totals.base)} / WHT {money(cur.pv.totals.wht)}、確定データ: 件数 {cur.filing?.payment_count} / {money(cur.filing?.base_total)} / {money(cur.filing?.wht_total)}）。申告内容を変える場合は「確定を取消して再集計」してください。確定データ自体は書き換わっていません。</p>}

        {/* 申告前チェック */}
        <Card><CardContent className="pt-4 space-y-2">
          <p className="text-sm font-semibold">申告前チェック <span className="text-xs font-normal text-slate-500">　エラー {errs.length}件（確定を妨げる）／警告 {warns.length}件（確認のみ）</span></p>
          {errs.length === 0 && warns.length === 0 && <p className="text-xs text-green-700">問題は見つかりませんでした。</p>}
          {(errs.length > 0 || warns.length > 0) && <div className="overflow-x-auto"><table className="w-full text-xs"><thead><tr className="border-b text-slate-500"><th className="p-1.5 text-left">種別</th><th className="p-1.5 text-left">支払先</th><th className="p-1.5 text-left">支払日</th><th className="p-1.5 text-left">修正する項目</th><th className="p-1.5 text-left">内容</th></tr></thead>
            <tbody>{[...errs, ...warns].map((i, n) => <tr key={n} className="border-b"><td className={'p-1.5 whitespace-nowrap ' + (i.level === 'error' ? 'text-red-700 font-medium' : 'text-amber-700')}>{i.level === 'error' ? 'エラー' : '警告'}</td><td className="p-1.5">{i.vendor}</td><td className="p-1.5">{i.payment_date ?? '-'}</td><td className="p-1.5 whitespace-nowrap">{i.field}</td><td className="p-1.5">{i.message}</td></tr>)}</tbody></table>
            <button className="text-xs text-blue-600 underline mt-2" onClick={goLedger}>台帳タブで修正する</button></div>}
          <p className="text-[11px] text-slate-400">対象の判定は、WHT対象＝「対象」の台帳行のうち、支払日が対象月にあるものです。未払いの経費（支払済でない連携経費）はエラーになります。PND.54（海外法人）は対象外です。</p>
        </CardContent></Card>

        {/* 申告明細 */}
        <Card><CardContent className="p-0 overflow-x-auto"><p className="text-sm font-semibold px-3 pt-3">申告明細（支払先 × 所得区分 × 税率）</p>
          <table className="w-full text-xs"><thead><tr className="border-b text-slate-500"><th className="p-2 text-left">Tax ID</th><th className="p-2 text-left">支払先正式名称</th><th className="p-2 text-left">住所</th><th className="p-2 text-left">所得区分</th><th className="p-2 text-left">所得内容</th><th className="p-2 text-right">回数</th><th className="p-2 text-right">支払金額</th><th className="p-2 text-right">税率</th><th className="p-2 text-right">WHT額</th></tr></thead>
            <tbody>{cur.src.lines.map((l, i) => <tr key={i} className="border-b"><td className="p-2">{l.payee_tax_id ?? <span className="text-red-600">未登録</span>}</td><td className="p-2">{l.payee_name}</td><td className="p-2">{l.payee_address ?? <span className="text-red-600">未登録</span>}</td><td className="p-2">{l.income_type ? incomeLabel(l.income_type) : <span className="text-red-600">未設定</span>}</td><td className="p-2">{l.description}</td><td className="p-2 text-right">{l.count}</td><td className="p-2 text-right">{money(l.base_amount)}</td><td className="p-2 text-right">{l.rate_pct ?? '-'}</td><td className="p-2 text-right font-medium">{money(l.wht_amount)}</td></tr>)}
              {cur.src.lines.length === 0 && <tr><td colSpan={9} className="p-4 text-center text-slate-400">この月の対象取引はありません</td></tr>}
              {cur.src.lines.length > 0 && <tr className="font-semibold"><td colSpan={5} className="p-2">合計（{cur.src.totals.payees}支払先）</td><td className="p-2 text-right">{cur.src.totals.count}</td><td className="p-2 text-right">{money(cur.src.totals.base)}</td><td /><td className="p-2 text-right">{money(cur.src.totals.wht)}</td></tr>}</tbody></table>
          <p className="text-sm font-semibold px-3 pt-4">支払明細</p>
          <table className="w-full text-xs"><thead><tr className="border-b text-slate-500"><th className="p-2 text-left">支払日</th><th className="p-2 text-left">支払先</th><th className="p-2 text-left">所得区分</th><th className="p-2 text-left">支払内容</th><th className="p-2 text-left">請求書番号</th><th className="p-2 text-right">支払金額</th><th className="p-2 text-right">税率</th><th className="p-2 text-right">WHT額</th><th className="p-2 text-left">50 Tawi</th></tr></thead>
            <tbody>{cur.src.payments.map(p => <tr key={p.entry_id} className="border-b"><td className="p-2">{p.payment_date}</td><td className="p-2">{p.payee_name}</td><td className="p-2">{p.income_type ? incomeLabel(p.income_type).slice(0, 14) : '-'}</td><td className="p-2">{p.description}</td><td className="p-2">{p.invoice_no}</td><td className="p-2 text-right">{money(p.base_amount)}</td><td className="p-2 text-right">{p.rate_pct ?? '-'}</td><td className="p-2 text-right">{money(p.wht_amount)}</td><td className="p-2">{p.cert_no ?? <span className="text-amber-700">未発行</span>}</td></tr>)}
              {cur.src.payments.length === 0 && <tr><td colSpan={9} className="p-4 text-center text-slate-400">なし</td></tr>}</tbody></table></CardContent></Card>

        {/* 操作 */}
        <Card><CardContent className="pt-4 space-y-3">
          <div className="flex flex-wrap items-end gap-2">
            {!cur.filing && <>{L('確定メモ（任意）', <input value={note} onChange={ev => setNote(ev.target.value)} className={inp + ' w-56'} />)}
              <Button size="sm" onClick={finalize} disabled={busy || errs.length > 0 || cur.pv.totals.count === 0}>確定（スナップショット保存）</Button></>}
            {cur.filing && <Button size="sm" variant="outline" onClick={reopen} disabled={busy}>確定を取消して再集計</Button>}
            <Button size="sm" variant="outline" onClick={exportXlsx} disabled={!canExport || !data}>Excel出力（4シート）</Button>
            <Button size="sm" variant="outline" onClick={exportCsv} disabled={!canExport}>CSV出力（{FSHORT[sel]}）</Button>
          </div>
          {!cur.filing && (errs.length > 0 || cur.pv.totals.count === 0) && <p className="text-xs text-red-700">{errs.length > 0 ? 'エラーが残っているため確定・出力できません。台帳を修正してください。' : '対象の支払いがないため確定できません（対象なしの場合の申告要否は未確認です）。'}</p>}
          <p className="text-[11px] text-slate-400">CSVはe-Filingへの入力・転記用に項目を整理した汎用CSVです。歳入局（Revenue Department）の公式取込形式ではありません（公式のCSV取込仕様は未確認）。e-Filingへの送信・納付は担当者が手動で行います。</p>
        </CardContent></Card>

        {/* 申告・納付の記録 */}
        {cur.filing ? <Card><CardContent className="pt-4 space-y-3">
          <p className="text-sm font-semibold">申告・納付の記録 <span className="text-xs font-normal text-slate-500">　e-Filingで申告・納付した結果を入力してください　確定データのWHT総額: <b>{money(cur.filing.wht_total)}</b></span></p>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            {L('申告日', <input type="date" value={rf.filed_date} onChange={ev => setRf({ ...rf, filed_date: ev.target.value })} className={inp} />)}
            {L('申告受付番号', <input value={rf.receipt_no} onChange={ev => setRf({ ...rf, receipt_no: ev.target.value })} className={inp} />)}
            {L('申告金額', <input type="number" step="0.01" value={rf.filed_amount} onChange={ev => setRf({ ...rf, filed_amount: ev.target.value })} className={inp} />)}
            {L('納付日', <input type="date" value={rf.paid_date} onChange={ev => setRf({ ...rf, paid_date: ev.target.value })} className={inp} />)}
            {L('納付金額', <input type="number" step="0.01" value={rf.paid_amount} onChange={ev => setRf({ ...rf, paid_amount: ev.target.value })} className={inp} />)}
            {L('納付方法', <input value={rf.pay_method} onChange={ev => setRf({ ...rf, pay_method: ev.target.value })} placeholder="例: 電子納付 / 銀行窓口" className={inp} />)}
            {L('申告書PDF' + (cur.rec?.filing_pdf_path ? '（登録済み。追加で差し替える場合のみ選択）' : ''), <input type="file" accept="application/pdf,image/*" onChange={ev => setFiles({ ...files, filing: ev.target.files?.[0] ?? null })} className="text-xs w-full" />)}
            {L('納付領収書PDF' + (cur.rec?.receipt_pdf_path ? '（登録済み。追加で差し替える場合のみ選択）' : ''), <input type="file" accept="application/pdf,image/*" onChange={ev => setFiles({ ...files, receipt: ev.target.files?.[0] ?? null })} className="text-xs w-full" />)}
          </div>
          {L('備考', <input value={rf.note} onChange={ev => setRf({ ...rf, note: ev.target.value })} className={inp} />)}
          {cmp.map((m, i) => <p key={i} className="text-xs text-amber-800 bg-amber-50 rounded px-3 py-2">警告: {m}</p>)}
          <div className="flex flex-wrap items-center gap-3"><Button size="sm" onClick={saveRec} disabled={busy}>記録を保存</Button>
            {cur.rec?.filing_pdf_path && <button className="text-xs text-blue-600 underline" onClick={() => openFile(sb, cur.rec?.filing_pdf_path as string, flash)}>申告書PDFを開く</button>}
            {cur.rec?.receipt_pdf_path && <button className="text-xs text-blue-600 underline" onClick={() => openFile(sb, cur.rec?.receipt_pdf_path as string, flash)}>納付領収書を開く</button>}</div>
          <p className="text-[11px] text-slate-400">PDFは差し替えても過去のファイルは削除されません。記録の変更履歴はシステムの監査ログに残ります。このアプリはe-Filingの申告・納付を代行せず、コンプライアンスのタスクも自動では完了にしません（カレンダー側で担当者が完了にしてください）。</p>
        </CardContent></Card> : <p className="text-xs text-slate-500">申告・納付の記録は、申告データを確定すると入力できます。</p>}
      </>)}

      {/* 確定履歴 */}
      <Card><CardContent className="p-0 overflow-x-auto"><p className="text-sm font-semibold px-3 pt-3">確定・修正の履歴（{ym}）</p>
        <table className="w-full text-xs"><thead><tr className="border-b text-slate-500"><th className="p-2 text-left">区分</th><th className="p-2">版</th><th className="p-2 text-left">確定日時</th><th className="p-2 text-right">件数</th><th className="p-2 text-right">WHT総額</th><th className="p-2">状態</th><th className="p-2 text-left">申告・納付</th><th className="p-2 text-left">取消の理由</th></tr></thead>
          <tbody>{hist.map(({ f, r }) => <tr key={f.id} className={'border-b ' + (f.status === 'superseded' ? 'text-slate-400' : '')}><td className="p-2">{FSHORT[f.form]}</td><td className="p-2 text-center">v{f.version}</td><td className="p-2">{f.finalized_at.slice(0, 16).replace('T', ' ')}</td><td className="p-2 text-right">{f.payment_count}</td><td className="p-2 text-right">{money(f.wht_total)}</td>
            <td className="p-2 text-center">{f.status === 'finalized' ? '有効' : '取消済み（' + (f.superseded_at ?? '').slice(0, 10) + '）'}</td>
            <td className="p-2">{r?.filed_date ? '申告 ' + r.filed_date + ' ' + money(r.filed_amount) : '未申告'}{r?.paid_date ? ' / 納付 ' + r.paid_date + ' ' + money(r.paid_amount) : ''}</td><td className="p-2">{f.supersede_reason ?? ''}</td></tr>)}
            {hist.length === 0 && <tr><td colSpan={8} className="p-4 text-center text-slate-400">この月の確定履歴はありません</td></tr>}</tbody></table></CardContent></Card>

      <p className="text-[11px] text-slate-400">この画面は既存の台帳（WHT台帳・50 Tawi）を元に集計します。既存の「月次集計」タブの結果とは同じ台帳・同じ支払月で一致します。申告書の様式・入力項目・期限・加算金の取り扱いは、歳入局の最新の案内と会計士の確認に従ってください。</p>
    </div>)
}
