// Pay Slip（給与明細）: 原本「11_Pay Slip」(A4縦, 1名1ページ)のレイアウトを座標で再現
import { PDFPage } from 'pdf-lib'
import { type Ctx, T, hline, money } from './draw'
import { netIncome, totalDeduction, totalIncome } from '../calc'
import type { Company, MonthInfo, PayRow } from '../types'

const fmtDate = (d: string) => { const [y, m, dd] = d.split('-'); return `${dd}/${m}/${y}` }

export function drawPaySlip(ctx: Ctx, page: PDFPage, co: Company, m: MonthInfo, row: PayRow) {
  const p = row.pay, e = row.emp
  const S = 9
  T(ctx, page, 'ใบจ่ายเงินเดือน (Pay Slip)', 272.5, 16.2, { align: 'c', size: S })
  T(ctx, page, co.name_th, 287, 30.6, { align: 'c', size: S })
  T(ctx, page, fmtDate(m.pay_date), 476.8, 30.6)
  // 従業員情報
  T(ctx, page, 'รหัสพนักงาน', 44.8, 45.0); T(ctx, page, 'Code', 44.8, 53.0)
  T(ctx, page, e.code, 104, 48.6, { size: 8 })
  T(ctx, page, 'ชื่อพนักงาน', 197, 45.0); T(ctx, page, 'Name', 205, 53.0)
  T(ctx, page, `${e.title_th ? '' : ''}${e.name_th}`, 247, 45.0); T(ctx, page, e.name_en, 251, 53.0)
  T(ctx, page, e.department, 582.8, 45.0, { align: 'r' }); T(ctx, page, 'Dept.', 520, 53.0)
  hline(page, 37.6, 529.6, 73.8, { dash: [1.5, 1.5], w: 0.4 })
  // 見出し
  T(ctx, page, 'รายได้', 44.8, 73.8); T(ctx, page, 'Income', 44.8, 82.0)
  T(ctx, page, 'จำนวน', 172, 73.8, { align: 'c' }); T(ctx, page, 'Number', 172, 82.0, { align: 'c' })
  T(ctx, page, 'จำนวนเงิน', 232, 73.8, { align: 'c' }); T(ctx, page, 'Amount', 232, 82.0, { align: 'c' })
  T(ctx, page, 'รายการหัก', 260.8, 73.8); T(ctx, page, 'Deduction', 260.8, 82.0)
  T(ctx, page, 'จำนวนเงิน', 405, 73.8, { align: 'c' }); T(ctx, page, 'Amount', 405, 82.0, { align: 'c' })
  T(ctx, page, 'วันเดือนปี', 520, 73.8, { align: 'r' }); T(ctx, page, 'Payroll Date', 520, 82.0, { align: 'r' })
  hline(page, 37.6, 529.6, 95.5, { dash: [1.5, 1.5], w: 0.4 })

  // 収入（左）: 原本は Salary + 4行(OT)。以降は金額がある項目のみ追加
  const AMT = 241.5, NUM = 176.7, PITCH = 10.8
  let y = 99.0
  const inc = (th: string, en: string, hrs: number | null, amt: number) => {
    T(ctx, page, th, 44.8, y)
    if (hrs != null) T(ctx, page, money(hrs), NUM, y, { align: 'r' })
    T(ctx, page, money(amt), AMT, y, { align: 'r' })
    y += PITCH
  }
  const lbl = (th: string, en: string) => `${th} ${en}`
  inc(lbl('เงินเดือน', 'Salary'), '', null, p.basic)
  inc(lbl('ล่วงเวลา', 'O.T. 1.0'), '', p.ot1_hrs, p.ot1)
  inc(lbl('ล่วงเวลา', 'O.T. 1.5'), '', p.ot15_hrs, p.ot15)
  inc(lbl('ล่วงเวลา', 'O.T. 2.0'), '', p.ot2_hrs, p.ot2)
  inc(lbl('ล่วงเวลา', 'O.T. 3.0'), '', p.ot3_hrs, p.ot3)
  const extra: [string, string, number][] = [
    ['โบนัส', 'Bonus', p.bonus], ['เบี้ยขยัน', 'Attendance Incentive', p.attendance], ['ค่าความชำนาญ', 'Skill Allowance', p.skill],
    ['ค่าอาหาร', 'Food Allowance', p.food], ['ค่าน้ำมัน', 'Gasoline Allowance', p.gasoline], ['ค่าโทรศัพท์', 'Telephone Allowance', p.telephone],
    ['ค่าที่พัก', 'Accommodation Allowance', p.accommodation], ['ค่ากะ', 'Shift Allowance', p.shift],
  ]
  for (const [th, en, v] of extra) if (v) inc(lbl(th, en), '', null, v)
  T(ctx, page, lbl('รับอื่น ๆ', 'Other2'), 44.8, 207.0)
  T(ctx, page, lbl('อื่น ๆ', 'Other'), 44.8, 293.4); T(ctx, page, money(p.other_income), AMT, 293.4, { align: 'r' })

  // 控除（右）
  const DAMT = 414.3
  y = 99.0
  const ded = (th: string, en: string, v: number) => { T(ctx, page, lbl(th, en), 260.8, y); T(ctx, page, money(v), DAMT, y, { align: 'r' }); y += PITCH }
  ded('ภาษีเงินได้', 'Income Tax', p.income_tax)
  ded('ประกันสังคม', 'Social Security', p.emp_sso)
  ded('เงินสะสมกองทุน', 'Provident Fund', p.prov_fund)
  ded('กยศ.', 'Student Loan', p.student_loan)
  ded('หักมาสาย', 'Late', p.late)
  ded('หัก สกล.', 'EWF', p.ewf)
  ded('อื่น ๆ', 'Other', p.other_ded)
  // Payroll Date 列
  T(ctx, page, fmtDate(m.pay_date), 476.8, 99.0)

  hline(page, 37.6, 529.6, 304.6, { dash: [1.5, 1.5], w: 0.4 })
  T(ctx, page, 'รายได้สุทธิ', 484, 286.2, { align: 'c' }); T(ctx, page, 'Net Income', 484, 293.4, { align: 'c' })
  T(ctx, page, 'รวมรายได้', 80.8, 307.8); T(ctx, page, 'Total Income', 80.8, 316.0)
  T(ctx, page, 'รวมรายการหัก', 293.5, 307.8); T(ctx, page, 'Total Deduction', 293.5, 316.0)
  T(ctx, page, money(totalIncome(p)), AMT, 311.4, { align: 'r' })
  T(ctx, page, money(totalDeduction(p)), DAMT, 311.4, { align: 'r' })
  T(ctx, page, money(netIncome(p)), 500.7, 311.4, { align: 'r' })
  hline(page, 37.6, 529.6, 326.2, { dash: [1.5, 1.5], w: 0.4 })
  // 累計
  const cols: [string, string, number, number][] = [
    ['รายได้สะสมต่อปี', 'Accu. Income/year', 44.8, row.ytd.income],
    ['ภาษีสะสมต่อปี', 'Accu. Tax / year', 135, row.ytd.tax],
    ['เงินสะสมกองทุนต่อปี', 'Accu. Provident Fund/year', 215, row.ytd.prov],
    ['เงินประกันสังคมต่อปี', 'Social Security/year', 330, row.ytd.sso],
    ['สงเคราะห์ลูกจ้างต่อปี', 'EWF/year', 430, row.ytd.ewf],
  ]
  for (const [th, en, x, v] of cols) {
    T(ctx, page, th, x, 333.0, { size: 8.5 }); T(ctx, page, en, x, 341.4, { size: 8.5 })
    T(ctx, page, money(v), x + 52, 354.6, { align: 'r' })
  }
  hline(page, 37.6, 529.6, 365.8, { dash: [1.5, 1.5], w: 0.4 })
}
