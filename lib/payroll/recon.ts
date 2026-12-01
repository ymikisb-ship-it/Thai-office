// 書類間の整合性チェック（8項目）。各書類に「実際に印字した値」を集計して照合する
export interface Figures {
  slip: { income: number; net: number; tax: number; empSso: number; byEmp: Record<string, { income: number; tax: number; empSso: number; net: number }> }
  salaryReport: { income: number; net: number; tax: number; empSso: number; byEmp: Record<string, { income: number; tax: number; empSso: number; net: number }> }
  pnd1p1: { income: number; tax: number }
  pnd1p2: { income: number; tax: number; byEmp: Record<string, { income: number; tax: number }> }
  sso1: { wages: number; employee: number; employer: number; total: number }
  sso2: { wages: number; employee: number; employer: number; byEmp: Record<string, { employee: number }> }
}
export interface Check { no: number; label: string; ok: boolean; left: number; right: number; detail?: string }
const eq = (a: number, b: number) => Math.abs(a - b) < 0.005

export function reconcile(f: Figures): Check[] {
  const c: Check[] = []
  const add = (no: number, label: string, a: number, b: number, detail?: string) => c.push({ no, label, ok: eq(a, b), left: a, right: b, detail })
  add(1, 'Pay Slip Total Income = Salary Report Total Income', f.slip.income, f.salaryReport.income)
  const ids = Object.keys(f.slip.byEmp)
  const bad2 = ids.filter(i => !eq(f.slip.byEmp[i].tax, f.pnd1p2.byEmp[i]?.tax ?? NaN))
  add(2, 'Pay Slip Income Tax = PND 1 (Part 2) 個人別源泉徴収税', f.slip.tax, f.pnd1p2.tax, bad2.length ? `不一致: ${bad2.join(', ')}` : undefined)
  add(3, 'PND 1 (Part 1) Total Income = Part 2 合計所得', f.pnd1p1.income, f.pnd1p2.income)
  add(4, 'PND 1 (Part 1) Total Tax = Part 2 合計税額', f.pnd1p1.tax, f.pnd1p2.tax)
  const bad5 = ids.filter(i => !eq(f.slip.byEmp[i].empSso, f.sso2.byEmp[i]?.employee ?? NaN))
  add(5, 'Pay Slip Employee Social Security = SSO 1-10 (Part 2) 本人負担額', f.slip.empSso, f.sso2.employee, bad5.length ? `不一致: ${bad5.join(', ')}` : undefined)
  add(6, 'SSO 1-10 (Part 1) 会社負担分 = Part 2 の会社負担合計（本人負担と同額）', f.sso1.employer, f.sso2.employer)
  add(7, 'SSO 1-10 (Part 1) Total Contribution = Part 2 合計（本人+会社）', f.sso1.total, f.sso2.employee + f.sso2.employer)
  add(8, 'Pay Slip Net Income = Salary Report Net Income', f.slip.net, f.salaryReport.net)
  return c
}
export const allOk = (c: Check[]) => c.every(x => x.ok)
