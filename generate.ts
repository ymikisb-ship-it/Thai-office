// 6書類の一括生成（ブラウザ内で実行。個人情報はサーバーのログに出ない）
import { PDFDocument } from 'pdf-lib'
import { type FontBytes, newCtx } from './draw'
import { drawPaySlip } from './payslip'
import { drawPnd1Part2 } from './pnd1p2'
import { drawSalaryReport } from './salaryReport'
import { drawSsoPart1, drawSsoPart2, ssoTotals } from './sso'
import { fillPnd1Part1, pnd1Totals } from './pnd1p1'
import { drawPnd1English } from './pnd1en'
import { netIncome, totalDeduction, totalIncome } from '../calc'
import { type Figures, reconcile } from '../recon'
import type { Company, MonthInfo, PayRow, SsoParams } from '../types'

export type DocType = 'payslip' | 'pnd1p1' | 'pnd1p1_en' | 'pnd1p2' | 'salary_report' | 'sso1' | 'sso2'
export interface GeneratedFile { type: DocType; name: string; employee_code?: string; bytes: Uint8Array }
export interface Generated { files: GeneratedFile[]; figures: Figures; checks: ReturnType<typeof reconcile> }

export interface GenInput {
  company: Company & { addr_en?: string }; month: MonthInfo; rows: PayRow[]; sso: SsoParams
  fonts: FontBytes; pndTemplate: Uint8Array; now?: Date
}

const r2 = (n: number) => Math.round(n * 100) / 100
export async function generateAll(inp: GenInput): Promise<Generated> {
  const { company: co, month: m, rows, sso, fonts, pndTemplate } = inp
  const now = inp.now ?? new Date()
  const files: GeneratedFile[] = []
  const ym = m.ym
  const save = async (type: DocType, name: string, build: (ctx: Awaited<ReturnType<typeof newCtx>>) => Promise<void> | void, code?: string) => {
    const ctx = await newCtx(fonts); await build(ctx)
    files.push({ type, name, employee_code: code, bytes: await ctx.pdf.save() })
  }
  // 1) Pay Slip（従業員ごとに個別PDF）
  const slipBy: Figures['slip']['byEmp'] = {}
  for (const r of rows) {
    await save('payslip', `PaySlip_${ym}_${r.emp.code}.pdf`, ctx => { const page = ctx.pdf.addPage([595.32, 841.92]); drawPaySlip(ctx, page, co, m, r) }, r.emp.code)
    slipBy[r.emp.code] = { income: totalIncome(r.pay), tax: r.pay.income_tax, empSso: r.pay.emp_sso, net: netIncome(r.pay) }
  }
  const sum = (f: (v: Figures['slip']['byEmp'][string]) => number) => r2(Object.values(slipBy).reduce((s, v) => s + f(v), 0))
  // 2) PND1 Part1(+英語参考訳) / Part2
  const tot = pnd1Totals(rows)
  await save('pnd1p1', `PND1_${ym}_Part1.pdf`, ctx => fillPnd1Part1(ctx, co, m, tot, 1, pndTemplate))
  await save('pnd1p1_en', `PND1_${ym}_Part1_EN-reference.pdf`, ctx => { drawPnd1English(ctx, co, m, tot, 1) })
  let p2: ReturnType<typeof drawPnd1Part2> = { income: 0, tax: 0, count: 0 }
  await save('pnd1p2', `PND1_${ym}_Part2.pdf`, ctx => { p2 = drawPnd1Part2(ctx, co, m, rows, now) })
  const p2By: Figures['pnd1p2']['byEmp'] = {}; for (const r of rows) p2By[r.emp.code] = { income: totalIncome(r.pay), tax: r.pay.income_tax }
  // 3) Salary Report
  let sr: ReturnType<typeof drawSalaryReport> = { income: 0, net: 0, deduction: 0, count: 0 }
  await save('salary_report', `SalaryReport_${ym}.pdf`, ctx => { sr = drawSalaryReport(ctx, co, m, rows, now) })
  // 4) SSO 1-10
  const st = ssoTotals(rows)
  await save('sso1', `SSO1-10_${ym}_Part1.pdf`, ctx => { drawSsoPart1(ctx, co, m, st, sso) })
  let s2: ReturnType<typeof drawSsoPart2> = { wages: 0, employee: 0, count: 0 }
  await save('sso2', `SSO1-10_${ym}_Part2.pdf`, ctx => { s2 = drawSsoPart2(ctx, co, m, rows, sso, now) })
  const s2By: Figures['sso2']['byEmp'] = {}; for (const r of rows) s2By[r.emp.code] = { employee: r.pay.emp_sso }
  const figures: Figures = {
    slip: { income: sum(v => v.income), net: sum(v => v.net), tax: sum(v => v.tax), empSso: sum(v => v.empSso), byEmp: slipBy },
    salaryReport: { income: sr.income, net: sr.net, tax: 0, empSso: 0, byEmp: {} },
    pnd1p1: { income: tot.income, tax: tot.tax },
    pnd1p2: { income: p2.income, tax: p2.tax, byEmp: p2By },
    sso1: { wages: st.wages, employee: st.employee, employer: st.employer, total: r2(st.employee + st.employer) },
    sso2: { wages: s2.wages, employee: s2.employee, employer: r2(rows.reduce((s, r) => s + r.pay.er_sso, 0)), byEmp: s2By },
  }
  return { files, figures, checks: reconcile(figures) }
}
export { PDFDocument }
