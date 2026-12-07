'use client'
// Accounting Dashboard: 資金・会計の現状を一画面で把握する（参照のみ）。管理者のみ。
import { useCallback, useEffect, useState } from 'react'
import { Bar, CartesianGrid, ComposedChart, Legend, Line, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { createBrowserClient } from '@/lib/supabase/client'
import { Card, CardContent } from '@/components/ui/card'

type SB = ReturnType<typeof createBrowserClient>
type Flash = (t: 'ok' | 'err', s: string) => void
type D = { fiscal_year: number; fy_start: string; fy_end: string; fy_status: string; asof: string; cash: number; bank: number; ap: number; accrued: number; prepaid: number; wht_payable: number; sso_payable: number; other_payables: number
  exp_fy: number; rev_fy: number; result_fy: number; exp_month: number; rev_month: number; result_month: number; funding_gl: number; funding_transfers: number; funding_unposted: number; bank_book_balance: number
  months_closed: number; months_total: number; needs_review: number; stale: number; ungenerated: number; avg_monthly_expense: number; runway_months: number | null; months: { ym: string; funding_in: number; expense: number; cash_bank: number }[] }
const num = (n: number | null | undefined) => Number(n ?? 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const ymd = (d: Date) => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0')

export default function AccountingDashboard({ sb, flash }: { sb: SB; flash: Flash }) {
  const [asof, setAsof] = useState(ymd(new Date()))
  const [d, setD] = useState<D | null>(null)
  const load = useCallback(async () => {
    const { data, error } = await sb.rpc('acc_dashboard', { p_asof: asof })
    if (error) { flash('err', error.message); return }
    const r = data as unknown as D & { error?: string }
    if (r.error) { flash('err', r.error); return }
    setD(r)
  }, [sb, asof, flash])
  useEffect(() => { load() }, [load])
  if (!d) return <div className="text-sm text-slate-400">読み込み中...</div>
  const K = ({ t, v, sub, warn }: { t: string; v: string; sub?: string; warn?: boolean }) => (
    <Card><CardContent className="p-3"><div className="text-xs text-slate-500">{t}</div><div className={'text-lg font-semibold tabular-nums ' + (warn ? 'text-amber-700' : '')}>{v}</div>{sub && <div className="text-[11px] text-slate-400">{sub}</div>}</CardContent></Card>)
  const fundDiff = Math.round((d.funding_gl - d.funding_transfers) * 100) / 100
  const bankDiff = Math.round((d.bank + d.cash - d.bank_book_balance) * 100) / 100
  const chk: { ok: boolean; t: string }[] = [
    { ok: d.ungenerated === 0, t: d.ungenerated === 0 ? '未生成の仕訳はありません' : '未生成の仕訳が ' + d.ungenerated + ' 件あります（仕訳帳で生成）' },
    { ok: d.stale === 0, t: d.stale === 0 ? '元データが変更された仕訳はありません' : '元データが変更された仕訳が ' + d.stale + ' 件あります' },
    { ok: d.needs_review === 0, t: d.needs_review === 0 ? '要確認の仕訳はありません' : '要確認の仕訳が ' + d.needs_review + ' 件あります' },
    { ok: fundDiff === 0 && d.funding_unposted === 0, t: fundDiff === 0 && d.funding_unposted === 0 ? '資金受入：資金管理の入金累計と仕訳（3010・3020）が一致' : '資金受入：資金管理 ' + num(d.funding_transfers) + ' ／ 仕訳 ' + num(d.funding_gl) + '（差額 ' + num(fundDiff) + '、仕訳化されていない入金 ' + d.funding_unposted + ' 件）' },
    { ok: bankDiff === 0, t: bankDiff === 0 ? '預金・現金残高：仕訳（1010＋1020）と資金管理の口座帳簿残高が一致' : '預金・現金残高：仕訳(1010＋1020) ' + num(d.bank + d.cash) + ' ／ 資金管理の口座帳簿残高 ' + num(d.bank_book_balance) + '（差額 ' + num(bankDiff) + '。銀行取引（支払の出金など）の登録漏れがないか確認してください）' },
  ]
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-3">
        <div className="text-sm font-semibold">FY{d.fiscal_year}（{d.fy_start} 〜 {d.fy_end}）</div>
        <span className={'text-xs px-2 py-0.5 rounded ' + (d.fy_status === 'open' ? 'bg-green-100 text-green-800' : 'bg-slate-200 text-slate-700')}>{d.fy_status === 'open' ? '未確定' : '確定済（ロック）'}</span>
        <span className="text-xs text-slate-500">基準日</span><input type="date" value={asof} onChange={e => setAsof(e.target.value)} className="h-8 border rounded-md px-2 text-sm bg-white" />
      </div>
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <K t="累計資金受入額（仕訳）" v={num(d.funding_gl)} sub="親会社からの受入。売上ではありません" />
        <K t="年間累計経費" v={num(d.exp_fy)} sub={'年度開始〜' + d.asof} />
        <K t="当月経費" v={num(d.exp_month)} />
        <K t="銀行預金残高" v={num(d.bank)} sub="仕訳（1020）" />
        <K t="現金残高" v={num(d.cash)} sub="仕訳（1010）" />
        <K t="未払金" v={num(d.ap)} sub={'未払費用 ' + num(d.accrued) + ' ／ 前払費用 ' + num(d.prepaid)} warn={d.ap > 0} />
        <K t="当月損益" v={num(d.result_month)} sub="収益−費用（収益は通常ありません）" />
        <K t="年間損益" v={num(d.result_fy)} />
        <K t="源泉徴収税預り金" v={num(d.wht_payable)} sub="納付前の残高" />
        <K t="社会保険料未払金" v={num(d.sso_payable)} sub={'その他未払 ' + num(d.other_payables)} />
        <K t="決算処理の状況" v={d.months_closed + ' / ' + d.months_total + ' か月締め済み'} sub={d.fy_status === 'open' ? '年度は未確定' : '年度確定済み'} />
        <K t="運営可能な概算月数（参考）" v={d.runway_months === null ? '-' : d.runway_months + ' か月'} sub={'（預金＋現金−未払）÷ 月平均経費 ' + num(d.avg_monthly_expense) + '。実績に基づく参考値で、予測ではありません'} />
      </div>
      <Card><CardContent className="p-3">
        <div className="text-sm font-semibold mb-2">資金受入・経費・預金＋現金残高の推移（月別）</div>
        <div style={{ width: '100%', height: 260 }}>
          <ResponsiveContainer>
            <ComposedChart data={d.months}><CartesianGrid strokeDasharray="3 3" /><XAxis dataKey="ym" fontSize={11} /><YAxis fontSize={11} /><Tooltip formatter={(v) => num(Number(v))} /><Legend />
              <Bar dataKey="funding_in" name="資金受入" fill="#16a34a" /><Bar dataKey="expense" name="経費" fill="#ef4444" /><Line type="monotone" dataKey="cash_bank" name="預金＋現金残高" stroke="#2563eb" strokeWidth={2} /></ComposedChart>
          </ResponsiveContainer>
        </div>
      </CardContent></Card>
      <Card><CardContent className="p-3 space-y-1">
        <div className="text-sm font-semibold mb-1">資金管理と会計の整合チェック</div>
        {chk.map((c, i) => <div key={i} className={'text-sm ' + (c.ok ? 'text-green-700' : 'text-amber-700')}>{c.ok ? '✓ ' : '△ '}{c.t}</div>)}
        <p className="text-xs text-slate-500 pt-1">資金管理（Funding）の入金・銀行取引は、仕訳を生成すると会計に反映されます。月次・年度末の締めは「月次・年度末締め」タブで行います。</p>
      </CardContent></Card>
    </div>
  )
}
