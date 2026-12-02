'use client'
// Payroll Management: 従業員マスタ / 月次給与入力 / 書類作成・照合 / 設定。管理者のみ。
import { useCallback, useEffect, useMemo, useState } from 'react'
import { createBrowserClient } from '@/lib/supabase/client'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Card, CardContent } from '@/components/ui/card'
import { type Employee, type Pay, ZERO_PAY } from '@/lib/payroll/types'
import { type DocRow, type MonthRow, type RecordRow, type SettingRow, PAY_KEYS, loadRows, monthInfo, ssoParamsAt, toCompany, toPay, loadAssets } from '@/lib/payroll/data'
import { netIncome, ssoContribution, ssoWageBase, totalDeduction, totalIncome } from '@/lib/payroll/calc'
import type { Check } from '@/lib/payroll/recon'
import { PayslipView, type Slip } from '@/components/payroll/PayslipView'

type Tab = 'dash' | 'input' | 'docs' | 'slip' | 'emp' | 'set'
const TABS: [Tab, string][] = [['dash', 'ダッシュボード / Dashboard'], ['input', '月次給与入力 / Monthly Input'], ['docs', '書類作成・照合 / Documents'], ['slip', '給与明細 / Payslips'], ['emp', '従業員マスタ / Employees'], ['set', '設定 / Settings']]
const th = (n: number) => n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const FIELDS: { k: keyof Pay; label: string; group: 'in' | 'ded' | 'hrs' }[] = [
  { k: 'basic', label: 'Basic Salary', group: 'in' },
  { k: 'ot1_hrs', label: 'OT1.0 hrs', group: 'hrs' }, { k: 'ot1', label: 'Overtime 1.0', group: 'in' },
  { k: 'ot15_hrs', label: 'OT1.5 hrs', group: 'hrs' }, { k: 'ot15', label: 'Overtime 1.5', group: 'in' },
  { k: 'ot2_hrs', label: 'OT2.0 hrs', group: 'hrs' }, { k: 'ot2', label: 'Overtime 2.0', group: 'in' },
  { k: 'ot3_hrs', label: 'OT3.0 hrs', group: 'hrs' }, { k: 'ot3', label: 'Overtime 3.0', group: 'in' },
  { k: 'bonus', label: 'Bonus', group: 'in' }, { k: 'attendance', label: 'Attendance Incentive', group: 'in' }, { k: 'skill', label: 'Skill Allowance', group: 'in' },
  { k: 'food', label: 'Food Allowance', group: 'in' }, { k: 'gasoline', label: 'Gasoline Allowance', group: 'in' }, { k: 'telephone', label: 'Telephone Allowance', group: 'in' },
  { k: 'accommodation', label: 'Accommodation Allowance', group: 'in' }, { k: 'shift', label: 'Shift Allowance', group: 'in' }, { k: 'other_income', label: 'Other Income', group: 'in' },
  { k: 'income_tax', label: 'Income Tax', group: 'ded' }, { k: 'emp_sso', label: 'Employee Social Security', group: 'ded' }, { k: 'prov_fund', label: 'Provident Fund', group: 'ded' },
  { k: 'student_loan', label: 'Student Loan', group: 'ded' }, { k: 'late', label: 'Late Deduction', group: 'ded' }, { k: 'ewf', label: 'EWF', group: 'ded' }, { k: 'other_ded', label: 'Other Deduction', group: 'ded' },
]

type Flash = (t: 'ok' | 'err', s: string) => void
type SB = ReturnType<typeof createBrowserClient>
type MonthX = MonthRow & { checks?: Record<string, boolean>; completed_at?: string | null; finalized_at?: string | null }
type Chk = { id: string; label: string; ok: boolean; auto?: boolean }
function CheckRow({ c, onToggle, disabled }: { c: Chk; onToggle?: (v: boolean) => void; disabled?: boolean }) {
  return (
    <label className={'flex items-center gap-2 text-sm py-0.5 ' + (c.ok ? 'text-slate-900' : 'text-slate-500')}>
      <input type="checkbox" checked={c.ok} disabled={!onToggle || disabled} onChange={e => onToggle?.(e.target.checked)} />
      <span>{c.label}</span>{c.auto && <span className="text-[10px] bg-slate-100 text-slate-500 px-1.5 py-0.5 rounded">自動判定</span>}
    </label>)
}
const btnCls = (on: boolean) => 'h-9 px-4 rounded-md text-sm font-medium border transition-colors ' + (on ? 'bg-blue-700 text-white border-blue-700 hover:bg-blue-800 cursor-pointer' : 'bg-white text-slate-400 border-slate-300 cursor-not-allowed')

export default function PayrollMgmtPage() {
  const sb = useMemo(() => createBrowserClient(), [])
  const [admin, setAdmin] = useState<boolean | null>(null)
  const [tab, setTab] = useState<Tab>('dash')
  const [months, setMonths] = useState<MonthRow[]>([])
  const [emps, setEmps] = useState<Employee[]>([])
  const [settings, setSettings] = useState<SettingRow[]>([])
  const [company, setCompany] = useState<Record<string, unknown> | null>(null)
  const [ym, setYm] = useState('')
  const [msg, setMsg] = useState<{ t: 'ok' | 'err'; s: string } | null>(null)
  const flash: Flash = useCallback((t, s) => { setMsg({ t, s }); setTimeout(() => setMsg(null), 7000) }, [])

  const reload = useCallback(async () => {
    const [m, e, s, c] = await Promise.all([
      sb.from('payroll_months').select('*').order('ym', { ascending: false }), sb.from('payroll_employees').select('*').order('code'),
      sb.from('payroll_settings').select('*').order('effective_from', { ascending: false }), sb.from('payroll_company').select('*').eq('id', 1).single(),
    ])
    if (m.error) { flash('err', m.error.message); return }
    setMonths((m.data ?? []) as unknown as MonthRow[]); setEmps((e.data ?? []) as unknown as Employee[]); setSettings((s.data ?? []) as unknown as SettingRow[]); setCompany(c.data as Record<string, unknown> | null)
    setYm(prev => prev || (m.data?.[0]?.ym ?? ''))
  }, [sb, flash])
  useEffect(() => {
    sb.auth.getUser().then(async ({ data: { user } }) => {
      if (!user) { setAdmin(false); return }
      const { data } = await sb.from('users').select('role').eq('id', user.id).single()
      const isAdmin = data?.role === 'admin'; setAdmin(isAdmin); if (isAdmin) reload()
    })
  }, [sb, reload])

  if (admin === null) return <div className="p-6 text-slate-400">読み込み中...</div>
  if (!admin) return <div className="p-6 text-sm text-slate-600">この機能は管理者のみ利用できます。 / Administrators only.</div>
  const month = months.find(m => m.ym === ym) ?? null

  return (
    <div className="p-4 md:p-6 space-y-4 max-w-[1400px]">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div><h1 className="text-xl font-bold text-slate-900">Payroll Management</h1>
          <p className="text-xs text-slate-500 mt-0.5">給与・税務・社会保険書類の月次作成（書類作成と進捗管理のみ。税務署・社会保険事務所への電子申告/納付は行いません）</p></div>
        <div className="flex items-center gap-2">
          <span className="text-xs text-slate-500">対象年月 / Month</span>
          <select value={ym} onChange={e => setYm(e.target.value)} className="h-8 border rounded-md px-2 text-sm bg-white">
            {months.map(m => <option key={m.id} value={m.ym}>{m.ym}{m.is_sample ? ' (sample)' : ''}{(m as MonthX).completed_at ? ' ✓完了' : m.status === 'finalized' ? ' 給与確定済' : ''}</option>)}
          </select>
        </div>
      </div>
      <div className="flex flex-wrap gap-1 border-b">
        {TABS.map(([k, l]) => <button key={k} onClick={() => setTab(k)} className={`px-3 py-2 text-sm border-b-2 -mb-px ${tab === k ? 'border-blue-600 text-blue-700 font-medium' : 'border-transparent text-slate-500 hover:text-slate-800'}`}>{l}</button>)}
      </div>
      {msg && <div className={`text-sm rounded-md px-3 py-2 ${msg.t === 'ok' ? 'bg-green-50 text-green-700' : 'bg-red-50 text-red-700'}`}>{msg.s}</div>}
      {tab === 'dash' && <DashTab months={months} onOpen={m => { setYm(m); setTab('docs') }} />}
      {tab === 'input' && <InputTab sb={sb} month={month} months={months} emps={emps} settings={settings} reload={reload} flash={flash} setYm={setYm} />}
      {tab === 'docs' && <DocsTab sb={sb} month={month} settings={settings} company={company} reload={reload} flash={flash} />}
      {tab === 'slip' && <SlipTab sb={sb} month={month} company={company} flash={flash} />}
      {tab === 'emp' && <EmpTab sb={sb} emps={emps} reload={reload} flash={flash} />}
      {tab === 'set' && <SetTab sb={sb} settings={settings} company={company} reload={reload} flash={flash} />}
    </div>
  )
}

// ───────── ダッシュボード ─────────
function DashTab({ months, onOpen }: { months: MonthRow[]; onOpen: (ym: string) => void }) {
  const today = new Date().toISOString().slice(0, 10)
  return (
    <Card><CardContent className="p-0 overflow-x-auto">
      <table className="w-full text-sm"><thead><tr className="border-b bg-slate-50 text-xs text-slate-500">
        <th className="text-left p-2.5">年月</th><th className="text-left p-2.5">状態</th><th className="text-left p-2.5">PND 1 申告期限</th><th className="text-left p-2.5">SSO 申告・納付期限</th><th className="p-2.5" /></tr></thead>
        <tbody>{months.map(m => {
          const od = (d: string | null) => !!d && d < today && !(m as MonthX).completed_at
          return <tr key={m.id} className="border-b hover:bg-slate-50">
            <td className="p-2.5 font-medium">{m.ym}{m.is_sample && <span className="ml-2 text-[10px] bg-amber-100 text-amber-800 px-1.5 py-0.5 rounded">sample</span>}</td>
            <td className="p-2.5">{(m as MonthX).completed_at ? '月次完了' : m.status === 'finalized' ? '給与確定済み（申告・納付待ち）' : '作業中'}</td>
            <td className={`p-2.5 ${od(m.pnd_due) ? 'text-red-600 font-semibold' : ''}`}>{m.pnd_due ?? '-'}{od(m.pnd_due) && ' 期限超過'}</td>
            <td className={`p-2.5 ${od(m.sso_due) ? 'text-red-600 font-semibold' : ''}`}>{m.sso_due ?? '-'}{od(m.sso_due) && ' 期限超過'}</td>
            <td className="p-2.5 text-right"><Button size="sm" variant="outline" onClick={() => onOpen(m.ym)}>書類を開く</Button></td></tr>
        })}{months.length === 0 && <tr><td colSpan={5} className="p-6 text-center text-slate-400">月が未登録です。「月次給与入力」から作成してください。</td></tr>}</tbody></table>
    </CardContent></Card>
  )
}

// ───────── 月次給与入力 ─────────
function lastDay(ym: string) { const [y, m] = ym.split('-').map(Number); return new Date(y, m, 0).getDate() }
function nextYm(ym: string) { const [y, m] = ym.split('-').map(Number); return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}` }

function InputTab({ sb, month, months, emps, settings, reload, flash, setYm }: { sb: SB; month: MonthRow | null; months: MonthRow[]; emps: Employee[]; settings: SettingRow[]; reload: () => Promise<void>; flash: Flash; setYm: (s: string) => void }) {
  const [recs, setRecs] = useState<(RecordRow & { dirty?: boolean })[]>([])
  const [busy, setBusy] = useState(false)
  const load = useCallback(async () => {
    if (!month) { setRecs([]); return }
    const { data, error } = await sb.from('payroll_records').select('*').eq('month_id', month.id)
    if (error) flash('err', error.message); else setRecs((data ?? []).map(r => ({ ...(r as unknown as RecordRow), ...toPay(r as never) })))
  }, [sb, month, flash])
  useEffect(() => { load() }, [load])
  const locked = month?.status === 'finalized'
  const empBy = new Map(emps.map(e => [e.id, e]))
  const sso = month ? ssoParamsAt(settings, month.pay_date) : null
  const ssoOk = !!sso && !isNaN(sso.rate_pct) && !isNaN(sso.wage_min) && !isNaN(sso.wage_max)

  const [dlg, setDlg] = useState<{ ym: string; sel: Record<string, boolean> } | null>(null)
  function openDlg() {
    const base = months[0]?.ym; const target = base ? nextYm(base) : new Date().toISOString().slice(0, 7)
    setDlg({ ym: target, sel: Object.fromEntries(emps.filter(e => e.status === 'active').map(e => [e.id, true])) })
  }
  async function createMonth() {
    if (!dlg) return
    const ym = dlg.ym; const ids = emps.filter(e => dlg.sel[e.id]).map(e => e.id)
    if (!/^\d{4}-\d{2}$/.test(ym)) { flash('err', '対象年月を入力してください'); return }
    if (!ids.length) { flash('err', '従業員を1名以上選択してください'); return }
    setBusy(true)
    const ld = lastDay(ym)
    const { data: nm, error } = await sb.from('payroll_months').insert({ ym, period_start: ym + '-01', period_end: ym + '-' + ld, pay_date: ym + '-' + ld }).select().single()
    if (error || !nm) { flash('err', error?.message ?? '作成に失敗しました'); setBusy(false); return }
    // 登録済みの基本給と、直前の月の固定手当・積立金等を引き継ぐ。残業・賞与・遅刻・税額などの変動項目は0
    const prev = months.filter(m => m.ym < ym)[0]
    const pr = prev ? ((await sb.from('payroll_records').select('*').eq('month_id', prev.id)).data ?? []) : []
    const p = ssoParamsAt(settings, ym + '-' + ld)
    const okp = !isNaN(p.rate_pct) && !isNaN(p.wage_min) && !isNaN(p.wage_max)
    const rows = ids.map(id => {
      const r = pr.find(x => x.employee_id === id)
      const bs = Number(emps.find(e => e.id === id)?.base_salary) || 0
      const pay: Pay = { ...ZERO_PAY, basic: bs > 0 ? bs : Number(r?.basic) || 0, skill: Number(r?.skill) || 0, food: Number(r?.food) || 0, gasoline: Number(r?.gasoline) || 0, telephone: Number(r?.telephone) || 0, accommodation: Number(r?.accommodation) || 0, shift: Number(r?.shift) || 0, prov_fund: Number(r?.prov_fund) || 0, student_loan: Number(r?.student_loan) || 0 }
      const c = okp ? ssoContribution(ssoWageBase(totalIncome(pay), p), p) : 0
      return { month_id: nm.id, employee_id: id, ...pay, emp_sso: c, er_sso: c }
    })
    const ins = await sb.from('payroll_records').insert(rows); if (ins.error) flash('err', ins.error.message)
    await reload(); setYm(ym); setDlg(null); setBusy(false)
    if (!ins.error) flash('ok', ym + ' を作成しました（' + rows.length + '名）。基本給・固定手当は登録済みの情報から入っています。残業・賞与・税額などを入力して保存してください')
  }
  const edit = (id: string, k: keyof Pay, v: string) => setRecs(rs => rs.map(r => r.id === id ? { ...r, [k]: v === '' ? 0 : Number(v), dirty: true } : r))
  async function save() {
    setBusy(true)
    for (const r of recs.filter(x => x.dirty)) {
      const body: Record<string, number> = {}; for (const k of PAY_KEYS) body[k] = Number(r[k]) || 0
      const { error } = await sb.from('payroll_records').update({ ...body, updated_at: new Date().toISOString() }).eq('id', r.id)
      if (error) { flash('err', error.message); setBusy(false); return }
    }
    await load(); setBusy(false); flash('ok', '保存しました')
  }
  function autoSso() {
    if (!sso || !ssoOk) { flash('err', '設定画面で社会保険の料率・上下限を登録してください'); return }
    setRecs(rs => rs.map(r => { const c = ssoContribution(ssoWageBase(totalIncome(r), sso), sso); return { ...r, emp_sso: c, er_sso: c, dirty: true } }))
    flash('ok', '設定値(料率・上下限)から社会保険を計算しました。保存してください')
  }
  async function addEmp(id: string) {
    if (!month) return
    const { error } = await sb.from('payroll_records').insert({ month_id: month.id, employee_id: id }); if (error) flash('err', error.message); else load()
  }
  async function importCsv(file: File | null) {
    if (!file || !month) return
    const text = (await file.text()).replace(/^﻿/, ''); const lines = text.split(/\r?\n/).filter(Boolean)
    const head = lines[0].split(',').map(s => s.trim()); const idx = head.indexOf('code'); if (idx < 0) { flash('err', '1行目に code 列（Employee Code）が必要です'); return }
    let n = 0; const miss: string[] = []
    for (const ln of lines.slice(1)) {
      const c = ln.split(','); const code = c[idx]?.trim(); const e = emps.find(x => x.code === code)
      if (!e) { miss.push(code); continue }
      const body: Record<string, number> = {}; head.forEach((h, i) => { if ((PAY_KEYS as string[]).includes(h)) body[h] = Number(c[i]) || 0 })
      const ex = recs.find(r => r.employee_id === e.id)
      const res = ex ? await sb.from('payroll_records').update(body).eq('id', ex.id) : await sb.from('payroll_records').insert({ month_id: month.id, employee_id: e.id, ...body })
      if (res.error) { flash('err', res.error.message); return } else n++
    }
    await load(); flash(miss.length ? 'err' : 'ok', `${n}件を取り込みました${miss.length ? `。未登録のコード: ${miss.join(', ')}` : ''}`)
  }
  const missingEmps = emps.filter(e => e.status === 'active' && !recs.some(r => r.employee_id === e.id))
  const sum = (f: (p: Pay) => number) => recs.reduce((s, r) => s + f(r), 0)

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" onClick={openDlg} disabled={busy}>新規月を作成</Button>
        {month && !locked && <>
          <Button size="sm" variant="outline" onClick={autoSso}>社会保険を自動計算</Button>
          <label className="text-xs text-slate-600 border rounded-md px-2.5 py-1.5 cursor-pointer hover:bg-slate-50">CSV取込<input type="file" accept=".csv" className="hidden" onChange={e => { importCsv(e.target.files?.[0] ?? null); e.target.value = '' }} /></label>
          <Button size="sm" onClick={save} disabled={busy || !recs.some(r => r.dirty)}>保存</Button></>}
        {month && <a className="text-xs text-blue-600 underline" href={'data:text/csv;charset=utf-8,﻿' + encodeURIComponent(['code', ...PAY_KEYS].join(',') + '\n')} download="payroll-template.csv">CSVひな形</a>}
        {locked && <span className="text-xs text-amber-700 bg-amber-50 px-2 py-1 rounded">確定済みの月は変更できません</span>}
      </div>
      {dlg && <Card><CardContent className="pt-4 space-y-3">
        <p className="text-sm font-semibold">新規月の作成</p>
        <label className="text-xs space-y-1 block"><span className="text-slate-500">対象年月</span>
          <input type="month" value={dlg.ym} onChange={e => setDlg({ ...dlg, ym: e.target.value })} className="h-8 border rounded-md px-2 text-sm bg-white block" /></label>
        <div className="text-xs text-slate-500">対象の従業員を選択してください。登録済みの基本給・固定手当が自動で入ります（作成後に修正できます）。</div>
        <div className="space-y-1">{emps.filter(e => e.status === 'active').map(e => (
          <label key={e.id} className="flex items-center gap-2 text-sm"><input type="checkbox" checked={!!dlg.sel[e.id]} onChange={ev => setDlg({ ...dlg, sel: { ...dlg.sel, [e.id]: ev.target.checked } })} />
            <span className="font-medium">{e.code} {e.name_en}</span><span className="text-xs text-slate-400">{e.name_th}</span><span className="ml-auto text-xs text-slate-500">基本給 {th(Number(e.base_salary) || 0)}</span></label>))}</div>
        <div className="flex gap-2"><Button size="sm" onClick={createMonth} disabled={busy}>作成</Button><Button size="sm" variant="outline" onClick={() => setDlg(null)}>キャンセル</Button></div>
      </CardContent></Card>}
      {month && <p className="text-xs text-slate-500">{month.ym}｜給与計算期間 {month.period_start} 〜 {month.period_end}｜給与支給日 {month.pay_date}｜社会保険: 料率 {sso && !isNaN(sso.rate_pct) ? `${sso.rate_pct}%` : '未設定'} / 賃金 {sso && !isNaN(sso.wage_min) && !isNaN(sso.wage_max) ? `${sso.wage_min}〜${sso.wage_max}` : '未設定'}</p>}
      {!month ? <p className="text-sm text-slate-400">月を作成してください。</p> : (
        <Card><CardContent className="p-0 overflow-x-auto">
          <table className="text-xs min-w-max"><thead><tr className="border-b bg-slate-50 text-slate-500">
            <th className="sticky left-0 bg-slate-50 text-left p-2 min-w-[150px]">Employee</th>
            {FIELDS.map(f => <th key={f.k} className={`p-1.5 text-right font-medium min-w-[84px] ${f.group === 'ded' ? 'bg-rose-50' : f.group === 'hrs' ? 'bg-slate-100' : ''}`}>{f.label}</th>)}
            <th className="p-2 text-right min-w-[92px]">Total Income</th><th className="p-2 text-right min-w-[92px]">Total Deduction</th><th className="p-2 text-right min-w-[92px]">Net Income</th><th className="p-2 text-right min-w-[84px]">Employer SS</th></tr></thead>
            <tbody>{recs.map(r => { const e = empBy.get(r.employee_id); return (
              <tr key={r.id} className={`border-b ${r.dirty ? 'bg-amber-50/50' : ''}`}>
                <td className="sticky left-0 bg-white p-2"><div className="font-medium">{e?.code} {e?.name_en}</div><div className="text-[10px] text-slate-400">{e?.name_th}</div>{!!e && Number(e.base_salary) > 0 && Number(r.basic) !== Number(e.base_salary) && <div className="text-[10px] text-amber-600">満額 {th(Number(e.base_salary))}（日割り等）</div>}</td>
                {FIELDS.map(f => <td key={f.k} className="p-0.5"><input type="number" step="0.01" disabled={locked} value={r[f.k] === 0 ? '' : String(r[f.k])} placeholder="0" onChange={ev => edit(r.id, f.k, ev.target.value)} className="w-full h-7 border rounded px-1.5 text-right text-xs disabled:bg-slate-50" /></td>)}
                <td className="p-2 text-right font-medium">{th(totalIncome(r))}</td><td className="p-2 text-right">{th(totalDeduction(r))}</td><td className="p-2 text-right font-bold text-blue-700">{th(netIncome(r))}</td>
                <td className="p-0.5"><input type="number" step="0.01" disabled={locked} value={r.er_sso === 0 ? '' : String(r.er_sso)} placeholder="0" onChange={ev => edit(r.id, 'er_sso', ev.target.value)} className="w-full h-7 border rounded px-1.5 text-right text-xs disabled:bg-slate-50" /></td></tr>) })}
              {recs.length > 0 && <tr className="bg-slate-50 font-semibold"><td className="sticky left-0 bg-slate-50 p-2">合計 Total ({recs.length})</td>{FIELDS.map(f => <td key={f.k} className="p-2 text-right">{th(sum(p => Number(p[f.k]) || 0))}</td>)}<td className="p-2 text-right">{th(sum(totalIncome))}</td><td className="p-2 text-right">{th(sum(totalDeduction))}</td><td className="p-2 text-right text-blue-700">{th(sum(netIncome))}</td><td className="p-2 text-right">{th(sum(p => p.er_sso))}</td></tr>}
              {recs.length === 0 && <tr><td colSpan={30} className="p-6 text-center text-slate-400">この月の給与データがありません</td></tr>}</tbody></table>
        </CardContent></Card>)}
      {month && !locked && missingEmps.length > 0 && <div className="flex flex-wrap items-center gap-2 text-xs"><span className="text-slate-500">この月に追加:</span>{missingEmps.map(e => <Button key={e.id} size="sm" variant="outline" onClick={() => addEmp(e.id)}>+ {e.code} {e.name_en}</Button>)}</div>}
      <p className="text-[11px] text-slate-400">Total Income = 収入項目の合計 / Total Deduction = 控除項目の合計 / Net Income = Total Income − Total Deduction。会社負担の社会保険（Employer SS）は従業員の給与控除に含めません。源泉徴収税は入力された税額をそのまま使います（自動計算しません）。</p>
    </div>
  )
}

// ───────── 書類作成・照合 ─────────
const DOC_LABEL: Record<string, string> = { payslip: 'Pay Slip', pnd1p1: 'PND 1 (Part 1)', pnd1p1_en: 'PND 1 (Part 1) 英語参考訳', pnd1p2: 'PND 1 (Part 2)', salary_report: 'Salary Report', sso1: 'SSO 1-10 (Part 1)', sso2: 'SSO 1-10 (Part 2)' }
type DraftFile = { type: string; name: string; employee_code?: string; bytes: Uint8Array; url: string }
function DocsTab({ sb, month, settings, company, reload, flash }: { sb: SB; month: MonthRow | null; settings: SettingRow[]; company: Record<string, unknown> | null; reload: () => Promise<void>; flash: Flash }) {
  const [docs, setDocs] = useState<DocRow[]>([])
  const [draft, setDraft] = useState<{ files: DraftFile[]; checks: Check[]; figures: unknown } | null>(null)
  const [busy, setBusy] = useState(false)
  const mid = month?.id
  const loadDocs = useCallback(async () => {
    if (!mid) return
    const { data } = await sb.from('payroll_documents').select('*').eq('month_id', mid).order('created_at', { ascending: false }); setDocs((data ?? []) as unknown as DocRow[])
  }, [sb, mid])
  useEffect(() => { loadDocs(); setDraft(null) }, [loadDocs])
  if (!month) return <p className="text-sm text-slate-400">月を作成してください。</p>
  const locked = month.status === 'finalized'

  async function generate() {
    if (!month || !company) return
    const sso = ssoParamsAt(settings, month.pay_date)
    if (isNaN(sso.rate_pct) || isNaN(sso.wage_min) || isNaN(sso.wage_max)) { flash('err', '設定画面で社会保険の料率・上下限を登録してください'); return }
    const co = toCompany(company as never)
    if (!co.tax_id || !co.name_th) { flash('err', '設定画面で会社情報（納税者番号・社名など）を登録してください'); return }
    setBusy(true)
    try {
      const rows = await loadRows(sb, month)
      if (!rows.length) { flash('err', 'この月の給与データがありません'); return }
      const [{ generateAll }, assets] = await Promise.all([import('@/lib/payroll/pdf/generate'), loadAssets()])
      const g = await generateAll({ company: co, month: monthInfo(month), rows, sso, ...assets } as never)
      draft?.files.forEach(f => URL.revokeObjectURL(f.url))
      const files = (g.files as unknown as Omit<DraftFile, 'url'>[]).map(f => ({ ...f, url: URL.createObjectURL(new Blob([f.bytes as BlobPart], { type: 'application/pdf' })) }))
      setDraft({ files, checks: g.checks, figures: g.figures })
      const ok = g.checks.every(c => c.ok)
      flash(ok ? 'ok' : 'err', ok ? '書類を作成しました。照合はすべて一致しています（まだ保存されていません）' : '書類間に不一致があります。修正するまで正式書類として保存できません')
    } catch (e) { flash('err', `作成に失敗しました: ${(e as Error).message}`) } finally { setBusy(false) }
  }
  async function saveOfficial() {
    if (!draft || !month || !draft.checks.every(c => c.ok)) return
    setBusy(true)
    try {
      const { data: prev } = await sb.from('payroll_documents').select('doc_type,employee_code,version').eq('month_id', month.id)
      for (const f of draft.files) {
        const same = (prev ?? []).filter(p => p.doc_type === f.type && (p.employee_code ?? '') === (f.employee_code ?? ''))
        const ver = Math.max(0, ...same.map(p => p.version)) + 1
        const path = `${month.ym}/v${ver}/${f.name}`
        const up = await sb.storage.from('payroll-docs').upload(path, new Blob([f.bytes as BlobPart], { type: 'application/pdf' }), { upsert: false })
        if (up.error) throw new Error(up.error.message)
        let q = sb.from('payroll_documents').update({ is_latest: false }).eq('month_id', month.id).eq('doc_type', f.type).eq('is_latest', true)
        q = f.employee_code ? q.eq('employee_code', f.employee_code) : q.is('employee_code', null)
        await q
        const ins = await sb.from('payroll_documents').insert({ month_id: month.id, doc_type: f.type, employee_code: f.employee_code ?? null, version: ver, file_path: path, file_name: f.name, is_latest: true, sign_required: f.type === 'salary_report', filing_required: ['pnd1p1', 'pnd1p2', 'sso1', 'sso2'].includes(f.type), figures: draft.figures as never })
        if (ins.error) throw new Error(ins.error.message)
      }
      await loadDocs(); flash('ok', '書類を保存しました（過去のバージョンは履歴として残ります）')
    } catch (e) { flash('err', `保存に失敗しました: ${(e as Error).message}`) } finally { setBusy(false) }
  }
  async function open(path: string, name: string, dl: boolean) {
    const { data, error } = await sb.storage.from('payroll-docs').createSignedUrl(path, 120, dl ? { download: name } : undefined)
    if (error || !data) { flash('err', error?.message ?? 'URLを取得できません'); return }
    window.open(data.signedUrl, '_blank')
  }
  async function updDoc(id: string, patch: Record<string, unknown>) { const { error } = await sb.from('payroll_documents').update(patch).eq('id', id); if (error) flash('err', error.message); else loadDocs() }
  const mx = month as MonthX
  const manual = mx.checks ?? {}
  const completed = !!mx.completed_at
  const latest = docs.filter(d => d.is_latest)
  const has = (t: string) => latest.some(d => d.doc_type === t)
  const filedOf = (t: string) => latest.some(d => d.doc_type === t && !!d.filed_at)
  const s1: Chk[] = [
    { id: 'saved', label: '6種類の書類（Pay Slip・PND1 Part1/2・Salary Report・SSO 1-10 Part1/2）を、照合一致のうえ正式版として保存した', ok: ['payslip', 'pnd1p1', 'pnd1p2', 'salary_report', 'sso1', 'sso2'].every(has), auto: true },
    { id: 'reviewed', label: '保存した書類の内容をすべて確認した（下の一覧の「確認」を確認済にする）', ok: latest.length > 0 && latest.every(d => d.review_status === 'reviewed'), auto: true },
    { id: 'data_checked', label: '給与データ（人数・金額・税額）を確認した', ok: !!manual.data_checked },
    { id: 'report_signed', label: 'Salary Report に署名し、返却を受けた', ok: !!manual.report_signed },
  ]
  const s2: Chk[] = [
    { id: 'pnd', label: 'PND 1 (Part 1/2) を申告した（下の一覧の「申告日」を入力）', ok: filedOf('pnd1p1') && filedOf('pnd1p2'), auto: true },
    { id: 'ssof', label: 'SSO 1-10 (Part 1/2) を申告した（「申告日」を入力）', ok: filedOf('sso1') && filedOf('sso2'), auto: true },
    { id: 'ssop', label: '社会保険料を納付した（「納付日」を入力）', ok: latest.some(d => (d.doc_type === 'sso1' || d.doc_type === 'sso2') && !!d.paid_at), auto: true },
  ]
  const s1ok = s1.every(c => c.ok); const s2ok = s2.every(c => c.ok)
  async function setCheck(k: string, val: boolean) {
    const { error } = await sb.from('payroll_months').update({ checks: { ...manual, [k]: val } } as never).eq('id', month!.id)
    if (error) flash('err', error.message); else await reload()
  }
  async function finalize() {
    if (!confirm(month!.ym + ' の給与を確定します。確定後は給与データを変更できず、従業員本人に給与明細が表示されます。よろしいですか？')) return
    const { error } = await sb.from('payroll_months').update({ status: 'finalized' } as never).eq('id', month!.id)
    if (error) flash('err', error.message); else { await reload(); flash('ok', '給与を確定しました。申告・納付が終わったら「月次を完了する」を押してください') }
  }
  async function complete() {
    if (!confirm(month!.ym + ' を月次完了にします。完了後はチェック内容を変更できません。よろしいですか？')) return
    const { error } = await sb.from('payroll_months').update({ completed_at: new Date().toISOString() } as never).eq('id', month!.id)
    if (error) flash('err', error.message); else { await reload(); flash('ok', '月次完了にしました') }
  }
  const allOk = !!draft?.checks.every(c => c.ok)
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" onClick={generate} disabled={busy}>{busy ? '処理中…' : '6書類を一括作成（プレビュー）'}</Button>
        {draft && <Button size="sm" variant="outline" onClick={saveOfficial} disabled={busy || !allOk || locked}>{allOk ? '正式版として保存' : '不一致のため保存不可'}</Button>}
        {month.is_sample && <span className="text-xs bg-amber-100 text-amber-800 px-2 py-1 rounded">サンプル月（動作確認用データ）</span>}
      </div>
      <Card><CardContent className="pt-4 space-y-4">
        <div>
          <p className="text-sm font-semibold mb-1">段階1　給与確定（給与データの固定・従業員への給与明細の表示）</p>
          {s1.map(c => <CheckRow key={c.id} c={c} onToggle={c.auto ? undefined : (val => setCheck(c.id, val))} disabled={locked} />)}
          <div className="mt-2 flex items-center gap-3">
            <button onClick={finalize} disabled={!s1ok || locked} className={btnCls(s1ok && !locked)}>{locked ? '給与確定済み' : '給与を確定する'}</button>
            {locked ? <span className="text-xs text-slate-500">確定日: {String(mx.finalized_at ?? '').slice(0, 10)}</span> : !s1ok && <span className="text-xs text-slate-400">すべてのチェックが入ると押せるようになります</span>}
          </div>
        </div>
        <div className={locked ? '' : 'opacity-60'}>
          <p className="text-sm font-semibold mb-1">段階2　月次完了（申告・納付の完了）</p>
          {s2.map(c => <CheckRow key={c.id} c={c} />)}
          <div className="mt-2 flex items-center gap-3">
            <button onClick={complete} disabled={!locked || completed || !s2ok} className={btnCls(locked && !completed && s2ok)}>{completed ? '月次完了済み' : '月次を完了する'}</button>
            {completed ? <span className="text-xs text-slate-500">完了日: {String(mx.completed_at ?? '').slice(0, 10)}</span> : !locked ? <span className="text-xs text-slate-400">先に給与確定が必要です</span> : !s2ok && <span className="text-xs text-slate-400">すべてのチェックが入ると押せるようになります</span>}
          </div>
        </div>
      </CardContent></Card>
      {draft && <>
        <Card><CardContent className="pt-4 space-y-1">
          <p className="text-sm font-semibold mb-1">書類間の整合性チェック</p>
          {draft.checks.map(c => <div key={c.no} className={`text-xs flex gap-2 ${c.ok ? 'text-green-700' : 'text-red-600 font-medium'}`}><span>{c.ok ? '✓' : '✗'}</span><span className="flex-1">{c.no}. {c.label}</span><span>{th(c.left)} / {th(c.right)}</span></div>)}
        </CardContent></Card>
        <Card><CardContent className="p-0"><table className="w-full text-sm"><tbody>{draft.files.map(f => (
          <tr key={f.name} className="border-b"><td className="p-2.5">{DOC_LABEL[f.type] ?? f.type}{f.employee_code ? ` (${f.employee_code})` : ''}<div className="text-[11px] text-slate-400">{f.name}</div></td>
            <td className="p-2.5 text-right whitespace-nowrap"><a className="text-blue-600 underline mr-3 text-xs" href={f.url} target="_blank" rel="noreferrer">プレビュー</a><a className="text-blue-600 underline text-xs" href={f.url} download={f.name}>ダウンロード</a></td></tr>))}</tbody></table></CardContent></Card></>}
      <div><p className="text-sm font-semibold mb-2">保存済み書類・バージョン履歴</p>
        <Card><CardContent className="p-0 overflow-x-auto"><table className="w-full text-xs"><thead><tr className="border-b bg-slate-50 text-slate-500"><th className="text-left p-2">書類</th><th className="p-2">ver</th><th className="p-2">作成日</th><th className="p-2">確認</th><th className="p-2">申告日</th><th className="p-2">納付日</th><th className="text-left p-2">備考</th><th className="p-2" /></tr></thead>
          <tbody>{docs.map(d => (
            <tr key={d.id} className={`border-b ${d.is_latest ? '' : 'text-slate-400'}`}>
              <td className="p-2">{DOC_LABEL[d.doc_type] ?? d.doc_type}{d.employee_code ? ` (${d.employee_code})` : ''}{d.is_latest && <span className="ml-1 text-[10px] bg-blue-100 text-blue-700 px-1 rounded">最新</span>}</td>
              <td className="p-2 text-center">v{d.version}</td><td className="p-2 text-center">{d.created_at.slice(0, 10)}</td>
              <td className="p-2 text-center"><select value={d.review_status} onChange={e => updDoc(d.id, { review_status: e.target.value })} className="border rounded text-xs h-6"><option value="unreviewed">未確認</option><option value="reviewed">確認済</option></select></td>
              <td className="p-2"><input type="date" value={d.filed_at ?? ''} onChange={e => updDoc(d.id, { filed_at: e.target.value || null })} className="border rounded h-6 text-xs" /></td>
              <td className="p-2"><input type="date" value={d.paid_at ?? ''} onChange={e => updDoc(d.id, { paid_at: e.target.value || null })} className="border rounded h-6 text-xs" /></td>
              <td className="p-2"><input defaultValue={d.note ?? ''} onBlur={e => e.target.value !== (d.note ?? '') && updDoc(d.id, { note: e.target.value })} className="border rounded h-6 text-xs w-full" /></td>
              <td className="p-2 whitespace-nowrap text-right"><button className="text-blue-600 underline mr-2" onClick={() => open(d.file_path, d.file_name, false)}>表示</button><button className="text-blue-600 underline" onClick={() => open(d.file_path, d.file_name, true)}>DL</button></td></tr>))}
            {docs.length === 0 && <tr><td colSpan={8} className="p-5 text-center text-slate-400">保存済みの書類はありません</td></tr>}</tbody></table></CardContent></Card></div>
      <p className="text-[11px] text-slate-400">PDF は管理者のみアクセスできる非公開ストレージに保存され、再作成しても過去バージョンは削除されません。このアプリは書類作成と進捗管理のみを行い、税務署・社会保険事務所への申告・納付は行いません。</p>
    </div>
  )
}

// ───────── 給与明細（管理者: 全員分） ─────────
function SlipTab({ sb, month, company, flash }: { sb: SB; month: MonthRow | null; company: Record<string, unknown> | null; flash: Flash }) {
  const [rows, setRows] = useState<Awaited<ReturnType<typeof loadRows>>>([])
  const [sel, setSel] = useState('')
  useEffect(() => {
    if (!month) { setRows([]); return }
    loadRows(sb, month).then(r => { setRows(r); setSel(r[0]?.emp.code ?? '') }).catch(e => flash('err', e.message))
  }, [sb, month, flash])
  if (!month) return <p className="text-sm text-slate-400">月を作成してください。</p>
  const r = rows.find(x => x.emp.code === sel)
  const d: Slip | null = r && company ? {
    company: { name_th: String(company.name_th ?? ''), name_en: String(company.name_en ?? '') },
    month: { ym: month.ym, pay_date: month.pay_date, period_start: month.period_start, period_end: month.period_end },
    emp: { code: r.emp.code, title_th: r.emp.title_th, name_th: r.emp.name_th, name_en: r.emp.name_en, department: r.emp.department, position: r.emp.position },
    pay: r.pay, ytd: r.ytd } : null
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-3 text-xs text-slate-500">
        <label className="flex items-center gap-2">従業員 / Employee
          <select value={sel} onChange={e => setSel(e.target.value)} className="h-8 border rounded-md px-2 text-sm bg-white text-slate-900">
            {rows.map(x => <option key={x.emp.code} value={x.emp.code}>{x.emp.code} {x.emp.name_en}</option>)}
          </select></label>
        <span>{month.status === 'finalized' ? '確定済み：本人にも表示されます' : '作業中：確定するまで本人には表示されません'}</span>
      </div>
      {d ? <PayslipView d={d} /> : <p className="text-sm text-slate-400">この月の給与データがありません。</p>}
    </div>
  )
}

// ───────── 従業員マスタ ─────────
const mask = (s: string) => s ? `${'•'.repeat(Math.max(0, s.length - 4))}${s.slice(-4)}` : '-'
function EmpTab({ sb, emps, reload, flash }: { sb: SB; emps: Employee[]; reload: () => Promise<void>; flash: Flash }) {
  const [edit, setEdit] = useState<Partial<Employee> | null>(null)
  async function save() {
    if (!edit?.code) { flash('err', 'Employee Code は必須です'); return }
    const { id, ...body0 } = edit as Employee & { id?: string }
    const body = { ...body0, user_email: body0.user_email ? String(body0.user_email).trim().toLowerCase() : null }
    const r = id ? await sb.from('payroll_employees').update({ ...body, updated_at: new Date().toISOString() } as never).eq('id', id) : await sb.from('payroll_employees').insert(body as never)
    if (r.error) flash('err', r.error.message); else { setEdit(null); await reload(); flash('ok', '保存しました') }
  }
  const F = (k: keyof Employee, label: string) => <label className="text-xs space-y-1"><span className="text-slate-500">{label}</span><Input value={String(edit?.[k] ?? '')} onChange={e => setEdit({ ...edit, [k]: e.target.value })} className="h-8 text-sm" /></label>
  return (
    <div className="space-y-3">
      <Button size="sm" onClick={() => setEdit({ status: 'active', sso_registered: true, title_th: 'นางสาว' })}>従業員を追加</Button>
      {edit && <Card><CardContent className="pt-4 space-y-3">
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3">{F('code', 'Employee Code')}{F('title_th', '敬称 (นาย/นางสาว/นาง)')}{F('name_th', '氏名（タイ語）')}{F('name_en', '氏名（英語）')}{F('department', 'Department')}{F('position', 'Position')}
          <label className="text-xs space-y-1"><span className="text-slate-500">入社日</span><Input type="date" value={edit.hire_date ?? ''} onChange={e => setEdit({ ...edit, hire_date: e.target.value || null })} className="h-8 text-sm" /></label>
          <label className="text-xs space-y-1"><span className="text-slate-500">在籍状況</span><select value={edit.status} onChange={e => setEdit({ ...edit, status: e.target.value as 'active' | 'inactive' })} className="h-8 border rounded-md px-2 text-sm w-full bg-white"><option value="active">在籍</option><option value="inactive">退職・休止</option></select></label>
          {F('user_email', '本人ログイン用メール（給与明細の閲覧）')}{F('base_salary', '月額基本給 THB（満額・翌月複製の元）')}{F('national_id', '個人識別番号 (13桁・機微)')}{F('tax_id', '税務識別番号 (13桁・機微)')}{F('sso_no', '社会保険番号 (機微)')}{F('bank_name', '銀行コード/名 (機微)')}{F('bank_account', '銀行口座番号 (機微)')}
          <label className="text-xs flex items-end gap-2 pb-2"><input type="checkbox" checked={!!edit.sso_registered} onChange={e => setEdit({ ...edit, sso_registered: e.target.checked })} />社会保険に登録済み</label></div>
        <div className="flex gap-2"><Button size="sm" onClick={save}>保存</Button><Button size="sm" variant="outline" onClick={() => setEdit(null)}>キャンセル</Button></div></CardContent></Card>}
      <Card><CardContent className="p-0 overflow-x-auto"><table className="w-full text-sm"><thead><tr className="border-b bg-slate-50 text-xs text-slate-500"><th className="text-left p-2.5">Code</th><th className="text-left p-2.5">Name</th><th className="text-left p-2.5">Department</th><th className="text-left p-2.5">識別番号</th><th className="text-left p-2.5">状況</th><th /></tr></thead>
        <tbody>{emps.map(e => <tr key={e.id} className="border-b"><td className="p-2.5">{e.code}</td><td className="p-2.5">{e.name_en}<div className="text-xs text-slate-400">{e.name_th}</div></td><td className="p-2.5">{e.department}</td><td className="p-2.5 font-mono text-xs">{mask(e.national_id)}</td><td className="p-2.5">{e.status === 'active' ? '在籍' : '退職・休止'}</td><td className="p-2.5 text-right"><Button size="sm" variant="outline" onClick={() => setEdit(e)}>編集</Button></td></tr>)}</tbody></table></CardContent></Card>
      <p className="text-[11px] text-slate-400">識別番号・口座は一覧では下4桁のみ表示します。従業員は削除できません（退職・休止に変更してください）。変更履歴は記録され、識別番号の値自体は履歴に残しません。</p>
    </div>
  )
}

// ───────── 設定（会社情報・社会保険パラメータ） ─────────
const CO_FIELDS: [string, string][] = [['name_th', '会社名（タイ語）'], ['name_en', 'Company name (EN)'], ['addr_en', 'Address (EN)'], ['tax_id', '納税者番号 (13桁)'], ['branch_no', '支店番号 (5桁)'], ['building', '建物名'], ['room_no', '部屋番号'], ['floor', '階'], ['village', '村名'], ['house_no', '番地'], ['moo', '村番号(หมู่)'], ['soi', 'ソイ/小路'], ['road', '道路'], ['tambon', 'ตำบล/แขวง'], ['amphoe', 'อำเภอ/เขต'], ['province', 'จังหวัด'], ['postcode', '郵便番号'], ['phone', '電話'], ['sso_account_no', '社会保険 口座番号'], ['sso_branch_no', '社会保険 支店番号 (6桁)'], ['sso_branch_name', '社会保険 支店名']]
function SetTab({ sb, settings, company, reload, flash }: { sb: SB; settings: SettingRow[]; company: Record<string, unknown> | null; reload: () => Promise<void>; flash: Flash }) {
  const [co, setCo] = useState<Record<string, string>>({})
  const [row, setRow] = useState({ key: 'sso_rate_pct', value: '', effective_from: new Date().toISOString().slice(0, 10), note: '' })
  useEffect(() => { if (company) setCo(Object.fromEntries(CO_FIELDS.map(([k]) => [k, String(company[k] ?? '')]))) }, [company])
  async function saveCo() { const { error } = await sb.from('payroll_company').update({ ...co, updated_at: new Date().toISOString() }).eq('id', 1); if (error) flash('err', error.message); else { await reload(); flash('ok', '会社情報を保存しました') } }
  async function addSetting() {
    if (row.value === '' || isNaN(Number(row.value))) { flash('err', '数値を入力してください'); return }
    const { error } = await sb.from('payroll_settings').insert({ key: row.key, value: Number(row.value), effective_from: row.effective_from, note: row.note || null })
    if (error) flash('err', error.message); else { setRow({ ...row, value: '', note: '' }); await reload(); flash('ok', '設定値を追加しました（履歴として残ります）') }
  }
  return (
    <div className="space-y-5">
      <Card><CardContent className="pt-4 space-y-3"><p className="text-sm font-semibold">会社情報（書類の差し込み元）</p>
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3">{CO_FIELDS.map(([k, l]) => <label key={k} className="text-xs space-y-1"><span className="text-slate-500">{l}</span><Input value={co[k] ?? ''} onChange={e => setCo({ ...co, [k]: e.target.value })} className="h-8 text-sm" /></label>)}</div>
        <Button size="sm" onClick={saveCo}>保存</Button></CardContent></Card>
      <Card><CardContent className="pt-4 space-y-3"><p className="text-sm font-semibold">社会保険の料率・賃金の下限/上限（履歴管理）</p>
        <div className="flex flex-wrap items-end gap-2">
          <label className="text-xs space-y-1"><span className="text-slate-500">項目</span><select value={row.key} onChange={e => setRow({ ...row, key: e.target.value })} className="h-8 border rounded-md px-2 text-sm bg-white block"><option value="sso_rate_pct">料率 (%)</option><option value="sso_wage_min">賃金下限 (THB)</option><option value="sso_wage_max">賃金上限 (THB)</option></select></label>
          <label className="text-xs space-y-1"><span className="text-slate-500">値</span><Input value={row.value} onChange={e => setRow({ ...row, value: e.target.value })} className="h-8 w-28 text-sm" /></label>
          <label className="text-xs space-y-1"><span className="text-slate-500">適用開始日</span><Input type="date" value={row.effective_from} onChange={e => setRow({ ...row, effective_from: e.target.value })} className="h-8 text-sm" /></label>
          <label className="text-xs space-y-1"><span className="text-slate-500">メモ（根拠など）</span><Input value={row.note} onChange={e => setRow({ ...row, note: e.target.value })} className="h-8 w-64 text-sm" /></label>
          <Button size="sm" onClick={addSetting}>追加</Button></div>
        <table className="w-full text-xs"><thead><tr className="border-b text-slate-500"><th className="text-left p-1.5">項目</th><th className="text-right p-1.5">値</th><th className="p-1.5">適用開始日</th><th className="text-left p-1.5">メモ</th><th className="p-1.5">登録日</th></tr></thead>
          <tbody>{settings.map(s => <tr key={s.id} className="border-b"><td className="p-1.5">{s.key}</td><td className="p-1.5 text-right">{s.value}</td><td className="p-1.5 text-center">{s.effective_from}</td><td className="p-1.5">{s.note}</td><td className="p-1.5 text-center">{String(s.changed_at ?? '').slice(0, 10)}</td></tr>)}</tbody></table>
        <p className="text-[11px] text-slate-400">設定値は追記のみで、過去の行は更新・削除できません。各月の書類は、給与支給日時点で有効な最新の値を使います。法令上の料率・上限額が変わった場合は、新しい適用開始日で追加してください。</p></CardContent></Card>
    </div>
  )
}
