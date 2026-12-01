// Salary Report: 会社全体の給与・手当・控除の一覧（A3横）。原本「11_Salary report」の列構成を再現
import { type Ctx, T, hline, money } from './draw'
import { EN_MONTHS, stamp } from './common'
import type { Company, MonthInfo, Pay, PayRow } from '../types'
import { netIncome, totalDeduction, totalIncome } from '../calc'

interface Col { th: string; en?: string; en2?: string; right: number; get?: (p: Pay) => number | null; hrs?: boolean }
const O = 14 // 左余白
const cols: Col[] = [
  { th: 'เงินเดือน', en: 'Salary', right: 126, get: p => p.basic },
  { th: 'O.T.', en: 'hrs.', right: 151, get: p => p.ot1_hrs, hrs: true }, { th: '1.0', en: 'Baht', right: 176, get: p => p.ot1 },
  { th: 'O.T.', en: 'hrs.', right: 201, get: p => p.ot15_hrs, hrs: true }, { th: '1.5', en: 'Baht', right: 226, get: p => p.ot15 },
  { th: 'O.T.', en: 'hrs.', right: 251, get: p => p.ot2_hrs, hrs: true }, { th: '2.0', en: 'Baht', right: 276, get: p => p.ot2 },
  { th: 'O.T.', en: 'hrs.', right: 301, get: p => p.ot3_hrs, hrs: true }, { th: '3.0', en: 'Baht', right: 326, get: p => p.ot3 },
  { th: 'ตำแหน่ง', en: 'Position', right: 355 },
  { th: 'Bonus', right: 380, get: p => p.bonus }, { th: 'เบี้ยขยัน', en: 'Diligent', right: 409, get: p => p.attendance },
  { th: 'ค่า Skill', right: 438, get: p => p.skill }, { th: 'อาหาร', en: 'Food', right: 467, get: p => p.food },
  { th: 'ค่าน้ำมัน', en: 'Gasoline', right: 496, get: p => p.gasoline }, { th: 'ภาษีนายจ้าง', en: 'ออกให้', right: 537 },
  { th: 'โทรศัพท์', en: 'Tel.', right: 566, get: p => p.telephone }, { th: 'สวัสดิการ', en: 'Accomm.', right: 603, get: p => p.accommodation },
  { th: 'ค่ากะ', en: 'Shift', right: 632, get: p => p.shift }, { th: 'ปก.สังคม', en: 'Social', right: 665 }, { th: 'ค่าอาหาร', en: 'OT', right: 694 },
  { th: 'อื่นๆ', en: 'Other', right: 723, get: p => p.other_income },
  { th: 'รวมรับ Total', en: 'Inc.', right: 768, get: p => totalIncome(p) },
  { th: 'ภาษี', en: 'Inc.Tax', right: 805, get: p => p.income_tax },
  { th: 'ปกส.Social', right: 842, get: p => p.emp_sso },
  { th: 'เช่าบ้าน', en: 'Housing', right: 871 },
  { th: 'สำรองฯ', en: 'PF', right: 908, get: p => p.prov_fund },
  { th: 'กยศ.Std.', en: 'Loan', right: 937, get: p => p.student_loan },
  { th: 'Late', right: 970, get: p => p.late },
  { th: 'สกล Ewf', right: 1003, get: p => p.ewf },
  { th: 'อื่นๆ', en: 'Other', right: 1036, get: p => p.other_ded },
  { th: 'รวมหัก Total', en: 'De.', right: 1073, get: p => totalDeduction(p) },
  { th: 'รับสุทธิ', en: 'Net Inc.', right: 1126, get: p => netIncome(p) },
  { th: 'Emp', right: 1151 },
]
const S = 7.5
const HS = 6.6

function sumPay(rows: PayRow[]): Pay {
  const z = { ...rows[0]?.pay }; for (const k of Object.keys(z) as (keyof Pay)[]) z[k] = rows.reduce((s, r) => s + (Number(r.pay[k]) || 0), 0)
  return z as Pay
}

export function drawSalaryReport(ctx: Ctx, co: Company, m: MonthInfo, rows: PayRow[], now = new Date()): { income: number; net: number; deduction: number; count: number } {
  const W = 1190.52, H = 841.92
  const [y, mm] = m.ym.split('-').map(Number)
  const lastDay = m.period_end ? Number(m.period_end.split('-')[2]) : new Date(y, mm, 0).getDate()
  const st = stamp(now)
  const depts = [...new Set(rows.map(r => r.emp.department))]
  let page = ctx.pdf.addPage([W, H]); let pageNo = 1; let top = 0
  const newPage = () => {
    if (top > 0) { page = ctx.pdf.addPage([W, H]); pageNo++ }
    T(ctx, page, co.name_th, 578 + O, 3, { align: 'c', bold: true, size: 9 })
    T(ctx, page, `วันที่ ${st.date}`, O, 20, { size: S }); T(ctx, page, 'Salary and Wage Report', 578 + O, 20, { align: 'c', bold: true, size: 9 })
    T(ctx, page, `หน้า ${pageNo}`, 1156 + O, 20, { align: 'r', size: S })
    T(ctx, page, `เวลา ${st.time}`, O, 36, { size: S }); T(ctx, page, `Monthly ${EN_MONTHS[mm - 1]} ${lastDay},${y}`, 578 + O, 36, { align: 'c', bold: true, size: 9 })
    T(ctx, page, 'แผนก', O, 54, { size: S })
    hline(page, O, 1156 + O, 50, { w: 0.5 })
    T(ctx, page, 'รหัส', O, 69, { size: S }); T(ctx, page, 'พนักงาน', 29 + O, 69, { size: S })
    for (const c of cols) {
      T(ctx, page, c.th, c.right + O, 69, { size: HS, align: 'r' }); if (c.en) T(ctx, page, c.en, c.right + O, 80, { size: HS, align: 'r' })
    }
    hline(page, O, 1156 + O, 103, { w: 0.5 })
    top = 108
  }
  const rowLine = (p: Pay, y0: number, bold: boolean, count: number | string) => {
    for (const c of cols) if (c.get) {
      const v = c.get(p); if (v == null) continue
      T(ctx, page, money(v), c.right + O, y0, { size: S, align: 'r', bold })
    }
    T(ctx, page, typeof count === 'number' ? money(count) : count, 1151 + O, y0, { size: S, align: 'r', bold })
  }
  newPage()
  for (const d of depts) {
    const list = rows.filter(r => r.emp.department === d)
    if (top > H - 110) newPage()
    T(ctx, page, d, O, top, { bold: true, size: 13 }); top += 26
    for (const r of list) {
      if (top > H - 90) newPage()
      T(ctx, page, r.emp.code, O, top, { size: S }); T(ctx, page, r.emp.name_th, 29 + O, top, { size: 6.4 })
      rowLine(r.pay, top, false, 1)
      { const w = r.emp.name_en.split(' '); const l1 = w.slice(0, 1).join(' '), l2 = w.slice(1).join(' '); T(ctx, page, l1, 29 + O, top + 11, { size: 7 }); if (l2) T(ctx, page, l2, 29 + O, top + 21, { size: 7 }) }
      top += 36
    }
    if (top > H - 70) newPage()
    top += 4; T(ctx, page, '* รวม', O, top, { bold: true, size: S }); rowLine(sumPay(list), top, true, list.length); top += 22
  }
  if (top > H - 60) newPage()
  T(ctx, page, 'ยอดรวมทั้งสิ้น', O, top, { bold: true, size: S }); rowLine(sumPay(rows), top, true, rows.length)
  T(ctx, page, '****** จบรายงาน *****', 578 + O, top + 20, { align: 'c', size: S })
  // 確認署名欄（内容確認後に署名して返送）
  const sy = Math.min(top + 70, H - 90)
  T(ctx, page, 'ผู้จัดทำ / Prepared by ........................................', 40 + O, sy, { size: S })
  T(ctx, page, 'ผู้ตรวจสอบและอนุมัติ / Reviewed & approved by ........................................', 420 + O, sy, { size: S })
  T(ctx, page, 'วันที่ / Date ......................', 900 + O, sy, { size: S })
  const all = sumPay(rows)
  return { income: totalIncome(all), net: netIncome(all), deduction: totalDeduction(all), count: rows.length }
}
