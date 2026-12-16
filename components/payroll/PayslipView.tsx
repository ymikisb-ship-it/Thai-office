'use client'
// 給与明細(Pay Slip)の画面表示。従業員本人は自分の確定済み明細のみ(DB関数 my_payslips)、管理者は管理画面から全員分を表示。
import { useCallback, useEffect, useMemo, useState } from 'react'
import { createBrowserClient } from '@/lib/supabase/client'
import { Button } from '@/components/ui/button'
import { type Pay, ZERO_PAY } from '@/lib/payroll/types'
import { netIncome, totalDeduction, totalIncome } from '@/lib/payroll/calc'

export interface Slip {
  company: { name_th: string; name_en: string }
  month: { ym: string; pay_date: string; period_start: string; period_end: string }
  emp: { code: string; title_th: string; name_th: string; name_en: string; department: string; position: string }
  pay: Pay
  ytd: { income: number; tax: number; sso: number; prov: number; ewf: number }
}

const n2 = (n: number) => (Number(n) || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const fmtDate = (d: string) => { const [y, m, dd] = d.split('-'); return `${dd}/${m}/${y}` }

export function PayslipView({ d }: { d: Slip }) {
  const p = d.pay
  const [busy, setBusy] = useState(false)
  const income: [string, string, number | null, number][] = [
    ['เงินเดือน', 'Salary', null, p.basic],
    ['ล่วงเวลา', 'O.T. 1.0', p.ot1_hrs, p.ot1], ['ล่วงเวลา', 'O.T. 1.5', p.ot15_hrs, p.ot15],
    ['ล่วงเวลา', 'O.T. 2.0', p.ot2_hrs, p.ot2], ['ล่วงเวลา', 'O.T. 3.0', p.ot3_hrs, p.ot3],
    ['โบนัส', 'Bonus', null, p.bonus], ['เบี้ยขยัน', 'Attendance Incentive', null, p.attendance], ['ค่าความชำนาญ', 'Skill Allowance', null, p.skill],
    ['ค่าอาหาร', 'Food Allowance', null, p.food], ['ค่าน้ำมัน', 'Gasoline Allowance', null, p.gasoline], ['ค่าโทรศัพท์', 'Telephone Allowance', null, p.telephone],
    ['ค่าที่พัก', 'Accommodation Allowance', null, p.accommodation], ['ค่ากะ', 'Shift Allowance', null, p.shift], ['อื่น ๆ', 'Other', null, p.other_income],
  ]
  const deduct: [string, string, number][] = [
    ['ภาษีเงินได้', 'Income Tax', p.income_tax], ['ประกันสังคม', 'Social Security', p.emp_sso], ['เงินสะสมกองทุน', 'Provident Fund', p.prov_fund],
    ['กยศ.', 'Student Loan', p.student_loan], ['หักมาสาย', 'Late', p.late], ['หัก สกล.', 'EWF', p.ewf], ['อื่น ๆ', 'Other', p.other_ded],
  ]
  const showIn = income.filter(([, , h, v], i) => i === 0 || !!v || !!h)
  const showDed = deduct.filter(([, , v], i) => i < 2 || !!v)

  async function download() {
    setBusy(true)
    try {
      const [{ makePayslipPdf }, { loadAssets }] = await Promise.all([import('@/lib/payroll/pdf/payslipOnly'), import('@/lib/payroll/data')])
      const a = await loadAssets()
      const logo = new Uint8Array(await (await fetch('/logo-mark.png')).arrayBuffer())
      const bytes = await makePayslipPdf(a.fonts, d, logo)
      const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type: 'application/pdf' }))
      const el = document.createElement('a'); el.href = url; el.download = `PaySlip_${d.month.ym}_${d.emp.code}.pdf`; el.click()
      setTimeout(() => URL.revokeObjectURL(url), 5000)
    } catch (e) { alert(`PDFの作成に失敗しました: ${(e as Error).message}`) } finally { setBusy(false) }
  }

  return (
    <div className="max-w-3xl">
      <div className="rounded-xl border bg-white shadow-sm overflow-hidden print:shadow-none">
        <div className="flex items-center gap-4 px-5 py-4 bg-slate-900 text-white">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/logo-mark.png" alt="" className="h-12 w-12 rounded-md bg-white/10 object-contain" />
          <div className="min-w-0 flex-1">
            <div className="text-base font-semibold leading-tight">{d.company.name_th}</div>
            <div className="text-xs text-slate-300 truncate">{d.company.name_en}</div>
          </div>
          <div className="text-right">
            <div className="text-sm font-semibold">ใบจ่ายเงินเดือน</div>
            <div className="text-xs text-slate-300">Pay Slip</div>
          </div>
        </div>

        <div className="grid grid-cols-2 md:grid-cols-4 gap-x-4 gap-y-3 px-5 py-4 text-sm border-b">
          <Info th="รหัสพนักงาน" en="Code" v={d.emp.code} />
          <Info th="ชื่อพนักงาน" en="Name" v={`${d.emp.name_th}`} sub={d.emp.name_en} />
          <Info th="แผนก" en="Dept." v={d.emp.department} sub={d.emp.position} />
          <Info th="วันที่จ่าย" en="Payroll Date" v={fmtDate(d.month.pay_date)} sub={`${fmtDate(d.month.period_start)} – ${fmtDate(d.month.period_end)}`} />
        </div>

        <div className="grid md:grid-cols-2 md:divide-x">
          <div className="px-5 py-4">
            <div className="mb-2 text-xs font-semibold text-slate-500">รายได้ Income</div>
            <table className="w-full text-sm"><tbody>
              {showIn.map(([th, en, h, v]) => (
                <tr key={en} className="border-b border-dashed border-slate-200 last:border-0">
                  <td className="py-1.5 pr-2"><span className="text-slate-800">{th}</span> <span className="text-xs text-slate-400">{en}</span></td>
                  <td className="py-1.5 w-12 text-right text-xs text-slate-400">{h ? n2(h) : ''}</td>
                  <td className="py-1.5 w-24 text-right tabular-nums">{n2(v)}</td>
                </tr>))}
            </tbody></table>
          </div>
          <div className="px-5 py-4 border-t md:border-t-0">
            <div className="mb-2 text-xs font-semibold text-slate-500">รายการหัก Deduction</div>
            <table className="w-full text-sm"><tbody>
              {showDed.map(([th, en, v]) => (
                <tr key={en} className="border-b border-dashed border-slate-200 last:border-0">
                  <td className="py-1.5 pr-2"><span className="text-slate-800">{th}</span> <span className="text-xs text-slate-400">{en}</span></td>
                  <td className="py-1.5 w-24 text-right tabular-nums">{n2(v)}</td>
                </tr>))}
            </tbody></table>
          </div>
        </div>

        <div className="grid grid-cols-3 border-t bg-slate-50 text-sm">
          <Total th="รวมรายได้" en="Total Income" v={totalIncome(p)} />
          <Total th="รวมรายการหัก" en="Total Deduction" v={totalDeduction(p)} />
          <div className="px-5 py-3 bg-blue-600 text-white text-right">
            <div className="text-[11px] opacity-90">รายได้สุทธิ Net Income</div>
            <div className="text-xl font-bold tabular-nums">{n2(netIncome(p))}</div>
          </div>
        </div>

        <div className="grid grid-cols-2 md:grid-cols-5 gap-3 px-5 py-3 text-xs border-t">
          <Acc th="รายได้สะสมต่อปี" en="Accu. Income/year" v={d.ytd.income} />
          <Acc th="ภาษีสะสมต่อปี" en="Accu. Tax/year" v={d.ytd.tax} />
          <Acc th="ประกันสังคมสะสม" en="Accu. Social Security" v={d.ytd.sso} />
          <Acc th="กองทุนสะสม" en="Accu. Provident Fund" v={d.ytd.prov} />
          <Acc th="สกล.สะสม" en="Accu. EWF" v={d.ytd.ewf} />
        </div>
      </div>
      <div className="mt-3 flex gap-2 print:hidden">
        <Button size="sm" onClick={download} disabled={busy}>{busy ? 'PDF作成中…' : 'PDFをダウンロード'}</Button>
        <Button size="sm" variant="outline" onClick={() => window.print()}>印刷</Button>
      </div>
    </div>
  )
}

function Info({ th, en, v, sub }: { th: string; en: string; v: string; sub?: string }) {
  return <div><div className="text-[11px] text-slate-400">{th} {en}</div><div className="font-medium text-slate-900">{v || '-'}</div>{sub && <div className="text-xs text-slate-500">{sub}</div>}</div>
}
function Total({ th, en, v }: { th: string; en: string; v: number }) {
  return <div className="px-5 py-3 text-right"><div className="text-[11px] text-slate-500">{th} {en}</div><div className="text-lg font-semibold tabular-nums">{n2(v)}</div></div>
}
function Acc({ th, en, v }: { th: string; en: string; v: number }) {
  return <div><div className="text-[11px] text-slate-400">{th}</div><div className="text-[10px] text-slate-400">{en}</div><div className="tabular-nums text-slate-800">{n2(v)}</div></div>
}

// 従業員本人向け: 自分の確定済み給与明細の一覧と表示
export default function MyPayslips() {
  const sb = useMemo(() => createBrowserClient(), [])
  const [slips, setSlips] = useState<Slip[] | null>(null)
  const [sel, setSel] = useState('')
  const [err, setErr] = useState('')
  const [needLogin, setNeedLogin] = useState(false)
  const load = useCallback(async () => {
    const { data: au } = await sb.auth.getUser()
    if (!au.user) { setNeedLogin(true); setSlips([]); return }
    const { data, error } = await sb.rpc('my_payslips')
    if (error) { if (/permission denied|JWT|401/i.test(error.message)) setNeedLogin(true); else setErr(error.message); setSlips([]); return }
    const list = ((data ?? []) as Slip[]).map(s => ({ ...s, pay: { ...ZERO_PAY, ...s.pay } }))
    setSlips(list); setSel(list[0]?.month.ym ?? '')
  }, [sb])
  useEffect(() => { load() }, [load])

  if (slips === null) return <div className="p-6 text-slate-400">読み込み中... / Loading...</div>
  const cur = slips.find(s => s.month.ym === sel)
  return (
    <div className="p-4 md:p-6 space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div><h1 className="text-xl font-bold text-slate-900">給与明細 / Pay Slip</h1>
          <p className="text-xs text-slate-500 mt-0.5">ご本人の確定済みの給与明細のみ表示されます。</p></div>
        {slips.length > 0 && (
          <label className="flex items-center gap-2 text-xs text-slate-500">対象月 / Month
            <select value={sel} onChange={e => setSel(e.target.value)} className="h-8 border rounded-md px-2 text-sm bg-white text-slate-900">
              {slips.map(s => <option key={s.month.ym} value={s.month.ym}>{s.month.ym}</option>)}
            </select></label>)}
      </div>
      {err && <div className="text-sm rounded-md px-3 py-2 bg-red-50 text-red-700">{err}</div>}
      {needLogin && <div className="text-sm rounded-md px-3 py-2 bg-amber-50 text-amber-800">ログインしていないため、給与明細を表示できません。<a href="/login" className="underline font-medium">ログイン / Sign in</a> してから、もう一度開いてください。 / You are not signed in. Please sign in and open this page again.</div>}
      {cur ? <PayslipView d={cur} /> : !err && !needLogin && <p className="text-sm text-slate-500">表示できる給与明細はまだありません。（確定された月の明細が、ここに表示されます）</p>}
    </div>
  )
}
