'use client'
// Reports: 試算表・総勘定元帳・損益計算書・貸借対照表（参照専用）。有効な仕訳のみ集計。管理者のみ。
import { Fragment, useCallback, useEffect, useMemo, useState } from 'react'
import { createBrowserClient } from '@/lib/supabase/client'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'

type SB = ReturnType<typeof createBrowserClient>
type Flash = (t: 'ok' | 'err', s: string) => void
type TBRow = { code: string; name_en: string; name_ja: string; type: string; normal_side: string; is_active: boolean; open_net: number; debit: number; credit: number; cdebit: number; ccredit: number; close_net: number }
type TB = { rows: TBRow[]; cum_debit: number; cum_credit: number; balanced: boolean }
type LRow = { journal_id: string; journal_no: string; entry_date: string; source_type: string; source_ref: string | null; description: string | null; memo: string | null; debit: number; credit: number; balance: number }
type Ledger = { code: string; name_en: string; name_ja: string; type: string; normal_side: string; opening_net: number; rows: LRow[] }
type Period = { fiscal_year: number; label: string | null; start_date: string; end_date: string; status: string }
type Sub = 'tb' | 'gl' | 'pl' | 'bs'
const SUBS: [Sub, string][] = [['tb', '試算表'], ['gl', '総勘定元帳'], ['pl', '損益計算書'], ['bs', '貸借対照表']]
const SRC: Record<string, string> = { expense_accrual: '経費計上', expense_payment: '経費支払', payroll: '給与', funding: '資金受入', bank_fee: '銀行手数料', salary_payment: '給与支払', manual: '手入力', adjustment: '決算整理' }
const inp = 'h-8 border rounded-md px-2 text-sm bg-white'
const num = (n: number | null | undefined) => Number(n ?? 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const ymd = (d: Date) => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0')
// 残高側に合わせた表示値（借方科目＝借方−貸方、貸方科目＝貸方−借方）
const bal = (net: number, side: string) => side === 'debit' ? net : -net
const csvEsc = (v: unknown) => '"' + String(v ?? '').replace(/"/g, '""') + '"'

export default function AccountingReports({ sb, flash }: { sb: SB; flash: Flash }) {
  const [sub, setSub] = useState<Sub>('tb')
  const [periods, setPeriods] = useState<Period[]>([])
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [tb, setTb] = useState<TB | null>(null)
  const [cum, setCum] = useState<TB | null>(null) // BS用：期首〜期末日までの累計（開始日を十分過去にして残高を累計に）
  const [code, setCode] = useState('')
  const [gl, setGl] = useState<Ledger | null>(null)
  const [hideZero, setHideZero] = useState(true)
  const [loading, setLoading] = useState(false)

  useEffect(() => {
    sb.from('acc_periods').select('fiscal_year,label,start_date,end_date,status').order('start_date').then(({ data }) => {
      const p = (data ?? []) as unknown as Period[]
      setPeriods(p)
      if (p.length && !from) {
        const today = ymd(new Date())
        const cur = p.find(x => today >= x.start_date && today <= x.end_date) ?? p[0]
        setFrom(cur.start_date); setTo(today < cur.end_date ? today : cur.end_date)
      }
    })
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sb])

  const load = useCallback(async () => {
    if (!from || !to) return
    setLoading(true)
    const [a, b] = await Promise.all([sb.rpc('acc_trial_balance', { p_from: from, p_to: to }), sb.rpc('acc_trial_balance', { p_from: '2000-01-01', p_to: to })])
    setLoading(false)
    if (a.error) { flash('err', a.error.message); return }
    if (b.error) { flash('err', b.error.message); return }
    setTb(a.data as unknown as TB); setCum(b.data as unknown as TB)
  }, [sb, from, to, flash])
  useEffect(() => { load() }, [load])

  async function openLedger(c: string) {
    setCode(c); setSub('gl')
    const { data, error } = await sb.rpc('acc_ledger', { p_code: c, p_from: from, p_to: to })
    if (error) { flash('err', error.message); return }
    setGl(data as unknown as Ledger)
  }
  useEffect(() => { if (sub === 'gl' && code) openLedger(code) /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [from, to])

  const rows = useMemo(() => (tb?.rows ?? []).filter(r => !hideZero || r.open_net !== 0 || r.debit !== 0 || r.credit !== 0), [tb, hideZero])
  const sum = (k: 'debit' | 'credit') => rows.reduce((s, r) => s + Number(r[k]), 0)
  // 試算表：期末残高を借方残・貸方残に分ける
  const closeD = (r: TBRow) => r.close_net > 0 ? r.close_net : 0
  const closeC = (r: TBRow) => r.close_net < 0 ? -r.close_net : 0
  const tbCloseD = rows.reduce((s, r) => s + closeD(r), 0)
  const tbCloseC = rows.reduce((s, r) => s + closeC(r), 0)

  // PL：期間内の収益・費用
  const plRows = (tb?.rows ?? []).filter(r => (r.type === 'revenue' || r.type === 'expense') && (r.debit - r.cdebit !== 0 || r.credit - r.ccredit !== 0))
  const rev = plRows.filter(r => r.type === 'revenue'), exp = plRows.filter(r => r.type === 'expense')
  const plAmt = (r: TBRow) => r.type === 'revenue' ? (r.credit - r.ccredit) - (r.debit - r.cdebit) : (r.debit - r.cdebit) - (r.credit - r.ccredit) // 決算振替仕訳は除く
  const revTot = rev.reduce((s, r) => s + plAmt(r), 0), expTot = exp.reduce((s, r) => s + plAmt(r), 0)

  // BS：to時点の累計残高。収益・費用の累計差額は「当期損益（未振替）」として純資産側に表示
  const cr = cum?.rows ?? []
  const bsOf = (t: string) => cr.filter(r => r.type === t && r.close_net !== 0)
  const assets = bsOf('asset'), liabs = bsOf('liability'), eqs = bsOf('equity')
  const sumBal = (a: TBRow[]) => a.reduce((s, r) => s + bal(r.close_net, r.normal_side), 0)
  const resultCum = cr.filter(r => r.type === 'revenue').reduce((s, r) => s - r.close_net, 0) - cr.filter(r => r.type === 'expense').reduce((s, r) => s + r.close_net, 0)
  const aT = assets.reduce((s, r) => s + r.close_net, 0) // 貸方残の資産（評価勘定）は自動的に控除される
  const lT = sumBal(liabs), eT = sumBal(eqs)
  const diff = Math.round((aT - (lT + eT + resultCum)) * 100) / 100

  function csv(name: string, header: string[], data: (string | number)[][]) {
    const t = [header, ...data].map(r => r.map(csvEsc).join(',')).join('\r\n')
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob(['﻿' + t], { type: 'text/csv;charset=utf-8' })); a.download = name + '_' + from + '_' + to + '.csv'; a.click()
  }
  function exportCur() {
    if (sub === 'tb') csv('trial_balance', ['code', 'account', '期首残(借-貸)', '借方', '貸方', '期末借方残', '期末貸方残'], rows.map(r => [r.code, r.name_en + ' / ' + r.name_ja, r.open_net, r.debit, r.credit, closeD(r), closeC(r)]))
    else if (sub === 'gl' && gl) csv('ledger_' + gl.code, ['date', 'journal', 'type', 'description', 'memo', 'debit', 'credit', 'balance(借-貸)'], gl.rows.map(r => [r.entry_date, r.journal_no, SRC[r.source_type] ?? r.source_type, r.description ?? '', r.memo ?? '', r.debit, r.credit, r.balance]))
    else if (sub === 'pl') csv('profit_loss', ['区分', 'code', 'account', '金額'], [...rev.map(r => ['収益', r.code, r.name_en + ' / ' + r.name_ja, plAmt(r)]), ...exp.map(r => ['費用', r.code, r.name_en + ' / ' + r.name_ja, plAmt(r)]), ['', '', '当期損益', revTot - expTot]])
    else if (sub === 'bs') csv('balance_sheet', ['区分', 'code', 'account', '金額'], [...assets.map(r => ['資産', r.code, r.name_en + ' / ' + r.name_ja, r.close_net]), ...liabs.map(r => ['負債', r.code, r.name_en + ' / ' + r.name_ja, bal(r.close_net, r.normal_side)]), ...eqs.map(r => ['純資産', r.code, r.name_en + ' / ' + r.name_ja, bal(r.close_net, r.normal_side)]), ['純資産', '', '当期損益（未振替）', resultCum], ['', '', '差額（資産−負債−純資産）', diff]])
  }
  const setFY = (fy: string) => { const p = periods.find(x => String(x.fiscal_year) === fy); if (p) { setFrom(p.start_date); setTo(p.end_date) } }
  const setMonth = (ym: string) => { if (!ym) return; const [y, m] = ym.split('-').map(Number); setFrom(ym + '-01'); setTo(ymd(new Date(y, m, 0))) }
  const tdr = 'px-2 py-1 text-right tabular-nums', tdl = 'px-2 py-1'
  const Link = ({ r }: { r: TBRow }) => <button className="text-blue-700 hover:underline" onClick={() => openLedger(r.code)}>{r.code}</button>

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        {SUBS.map(([k, l]) => <button key={k} onClick={() => setSub(k)} className={'px-3 py-1 text-sm rounded-md border ' + (sub === k ? 'bg-slate-800 text-white' : 'bg-white')}>{l}</button>)}
        <span className="mx-2 text-slate-300">|</span>
        <select className={inp} defaultValue="" onChange={e => { setFY(e.target.value); e.target.value = '' }}><option value="">会計年度で選択</option>{periods.map(p => <option key={p.fiscal_year} value={p.fiscal_year}>FY{p.fiscal_year}（{p.start_date}〜{p.end_date}）</option>)}</select>
        <input type="month" className={inp} onChange={e => setMonth(e.target.value)} title="月で選択" />
        <input type="date" className={inp} value={from} onChange={e => setFrom(e.target.value)} />〜<input type="date" className={inp} value={to} onChange={e => setTo(e.target.value)} />
        <Button variant="outline" size="sm" onClick={exportCur}>CSV出力</Button>
        {loading && <span className="text-xs text-slate-500">読み込み中…</span>}
      </div>
      <p className="text-xs text-slate-500">有効（無効でない）な仕訳のみ集計します。会計年度の期間内のみ仕訳できるため、期首残高は 0 から始まります。売上は計上しません。</p>
      {tb && !tb.balanced && <div className="p-2 rounded border border-red-300 bg-red-50 text-sm text-red-700">⚠ 仕訳全体の借方合計と貸方合計が一致していません（借方 {num(tb.cum_debit)} / 貸方 {num(tb.cum_credit)}）。</div>}

      {sub === 'tb' && (
        <Card><CardContent className="p-3">
          <label className="text-xs flex items-center gap-1 mb-2"><input type="checkbox" checked={hideZero} onChange={e => setHideZero(e.target.checked)} />動きのない科目を隠す</label>
          <table className="w-full text-sm"><thead><tr className="text-left border-b text-xs text-slate-500"><th className={tdl}>コード</th><th className={tdl}>勘定科目</th><th className={tdr}>期首残(借−貸)</th><th className={tdr}>借方</th><th className={tdr}>貸方</th><th className={tdr}>期末 借方残</th><th className={tdr}>期末 貸方残</th></tr></thead>
            <tbody>{rows.length === 0 && <tr><td colSpan={7} className="p-3 text-center text-slate-500">対象期間に仕訳がありません。</td></tr>}
              {rows.map(r => <tr key={r.code} className="border-b"><td className={tdl}><Link r={r} /></td><td className={tdl}>{r.name_ja} <span className="text-xs text-slate-400">{r.name_en}</span></td><td className={tdr}>{num(r.open_net)}</td><td className={tdr}>{num(r.debit)}</td><td className={tdr}>{num(r.credit)}</td><td className={tdr}>{num(closeD(r))}</td><td className={tdr}>{num(closeC(r))}</td></tr>)}
              <tr className="font-semibold bg-slate-50"><td className={tdl} colSpan={3}>合計</td><td className={tdr}>{num(sum('debit'))}</td><td className={tdr}>{num(sum('credit'))}</td><td className={tdr}>{num(tbCloseD)}</td><td className={tdr}>{num(tbCloseC)}</td></tr></tbody></table>
          <p className={'mt-2 text-sm ' + (Math.abs(sum('debit') - sum('credit')) < 0.005 && Math.abs(tbCloseD - tbCloseC) < 0.005 ? 'text-green-700' : 'text-red-700')}>
            {Math.abs(sum('debit') - sum('credit')) < 0.005 && Math.abs(tbCloseD - tbCloseC) < 0.005 ? '✓ 借方合計＝貸方合計（残高も一致）' : '⚠ 借方と貸方が一致していません'}</p>
          <p className="text-xs text-slate-500 mt-1">コードをクリックすると総勘定元帳を表示します。</p>
        </CardContent></Card>
      )}

      {sub === 'gl' && (
        <Card><CardContent className="p-3 space-y-2">
          <select className={inp} value={code} onChange={e => e.target.value && openLedger(e.target.value)}><option value="">勘定科目を選択</option>{(tb?.rows ?? []).map(r => <option key={r.code} value={r.code}>{r.code} {r.name_ja} / {r.name_en}</option>)}</select>
          {gl && (<>
            <div className="text-sm font-medium">{gl.code} {gl.name_ja}（{gl.name_en}）　期首残高: {num(bal(gl.opening_net, gl.normal_side))}（{gl.normal_side === 'debit' ? '借方' : '貸方'}残）</div>
            <table className="w-full text-sm"><thead><tr className="text-left border-b text-xs text-slate-500"><th className={tdl}>日付</th><th className={tdl}>仕訳番号</th><th className={tdl}>区分</th><th className={tdl}>摘要</th><th className={tdr}>借方</th><th className={tdr}>貸方</th><th className={tdr}>残高</th></tr></thead>
              <tbody>{gl.rows.length === 0 && <tr><td colSpan={7} className="p-3 text-center text-slate-500">期間内の取引がありません。</td></tr>}
                {gl.rows.map((r, i) => <Fragment key={i}><tr className="border-b"><td className={tdl}>{r.entry_date}</td><td className={tdl}>{r.journal_no}</td><td className={tdl}>{SRC[r.source_type] ?? r.source_type}</td><td className={tdl}>{r.description}{r.memo ? <span className="text-xs text-slate-400"> / {r.memo}</span> : null}</td><td className={tdr}>{r.debit ? num(r.debit) : ''}</td><td className={tdr}>{r.credit ? num(r.credit) : ''}</td><td className={tdr}>{num(bal(r.balance, gl.normal_side))}</td></tr></Fragment>)}</tbody></table>
            <p className="text-xs text-slate-500">仕訳番号は「仕訳帳」タブで検索すると、元の経費・領収書・修正履歴まで確認できます。</p>
          </>)}
        </CardContent></Card>
      )}

      {sub === 'pl' && (
        <Card><CardContent className="p-3">
          <div className="text-sm font-medium mb-2">損益計算書　{from} 〜 {to}</div>
          <table className="w-full text-sm"><tbody>
            <tr className="bg-slate-50 font-semibold"><td className={tdl} colSpan={3}>収益（親会社からの資金受入は含みません）</td></tr>
            {rev.length === 0 && <tr><td className={tdl + ' text-slate-500'} colSpan={3}>収益はありません</td></tr>}
            {rev.map(r => <tr key={r.code} className="border-b"><td className={tdl}><Link r={r} /></td><td className={tdl}>{r.name_ja}</td><td className={tdr}>{num(plAmt(r))}</td></tr>)}
            <tr className="font-semibold"><td className={tdl} colSpan={2}>収益合計</td><td className={tdr}>{num(revTot)}</td></tr>
            <tr className="bg-slate-50 font-semibold"><td className={tdl} colSpan={3}>費用</td></tr>
            {exp.map(r => <tr key={r.code} className="border-b"><td className={tdl}><Link r={r} /></td><td className={tdl}>{r.name_ja}</td><td className={tdr}>{num(plAmt(r))}</td></tr>)}
            <tr className="font-semibold"><td className={tdl} colSpan={2}>費用合計</td><td className={tdr}>{num(expTot)}</td></tr>
            <tr className="font-bold bg-slate-100"><td className={tdl} colSpan={2}>当期損益（収益−費用）</td><td className={tdr}>{num(revTot - expTot)}</td></tr>
          </tbody></table>
          <p className="text-xs text-slate-500 mt-2">会計基準・費用の区分は現地CPA確認前の暫定表示です。月次・四半期は上部の期間で切り替えてください。</p>
        </CardContent></Card>
      )}

      {sub === 'bs' && (
        <Card><CardContent className="p-3">
          <div className="text-sm font-medium mb-2">貸借対照表　{to} 時点（期首からの累計）</div>
          <div className="grid md:grid-cols-2 gap-4">
            <table className="w-full text-sm self-start"><tbody>
              <tr className="bg-slate-50 font-semibold"><td className={tdl} colSpan={3}>資産</td></tr>
              {assets.length === 0 && <tr><td className={tdl + ' text-slate-500'} colSpan={3}>残高なし</td></tr>}
              {assets.map(r => <tr key={r.code} className="border-b"><td className={tdl}><Link r={r} /></td><td className={tdl}>{r.name_ja}</td><td className={tdr}>{num(r.close_net)}</td></tr>)}
              <tr className="font-bold bg-slate-100"><td className={tdl} colSpan={2}>資産合計</td><td className={tdr}>{num(aT)}</td></tr>
            </tbody></table>
            <table className="w-full text-sm self-start"><tbody>
              <tr className="bg-slate-50 font-semibold"><td className={tdl} colSpan={3}>負債</td></tr>
              {liabs.map(r => <tr key={r.code} className="border-b"><td className={tdl}><Link r={r} /></td><td className={tdl}>{r.name_ja}</td><td className={tdr}>{num(bal(r.close_net, r.normal_side))}</td></tr>)}
              <tr className="font-semibold"><td className={tdl} colSpan={2}>負債合計</td><td className={tdr}>{num(lT)}</td></tr>
              <tr className="bg-slate-50 font-semibold"><td className={tdl} colSpan={3}>資金受入・純資産</td></tr>
              {eqs.map(r => <tr key={r.code} className="border-b"><td className={tdl}><Link r={r} /></td><td className={tdl}>{r.name_ja}</td><td className={tdr}>{num(bal(r.close_net, r.normal_side))}</td></tr>)}
              <tr className="border-b"><td className={tdl}></td><td className={tdl}>当期損益（未振替）</td><td className={tdr}>{num(resultCum)}</td></tr>
              <tr className="font-semibold"><td className={tdl} colSpan={2}>純資産合計</td><td className={tdr}>{num(eT + resultCum)}</td></tr>
              <tr className="font-bold bg-slate-100"><td className={tdl} colSpan={2}>負債・純資産合計</td><td className={tdr}>{num(lT + eT + resultCum)}</td></tr>
            </tbody></table>
          </div>
          <p className={'mt-3 text-sm font-medium ' + (diff === 0 ? 'text-green-700' : 'text-red-700')}>{diff === 0 ? '✓ 貸借一致（資産＝負債＋純資産）' : '⚠ 貸借が一致していません。差額 ' + num(diff) + '。仕訳を確認してください。'}</p>
          <p className="text-xs text-slate-500 mt-1">資金受入の勘定区分（資本金・負債・その他）は現地CPA確認前の暫定表示です。年度末の損益振替は決算処理で行います。</p>
        </CardContent></Card>
      )}
    </div>
  )
}
