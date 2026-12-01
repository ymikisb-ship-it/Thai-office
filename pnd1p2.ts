// PND 1 (Part 2): 個人別源泉徴収税明細（A4横）。原本「11_PND1 (Part 2)」のレイアウトを再現
import { type Ctx, T, hline, money } from './draw'
import { fmtDate, fmtId13, fmtTax, reportHeader } from './common'
import type { Company, MonthInfo, PayRow } from '../types'
import { totalIncome } from '../calc'

const ROWS_PER_PAGE = 20
export function drawPnd1Part2(ctx: Ctx, co: Company, m: MonthInfo, rows: PayRow[], now = new Date()): { income: number; tax: number; count: number } {
  const W = 841.92, H = 595.32
  const pages = Math.max(1, Math.ceil(rows.length / ROWS_PER_PAGE))
  let totI = 0, totT = 0
  for (let pi = 0; pi < pages; pi++) {
    const page = ctx.pdf.addPage([W, H])
    reportHeader(ctx, page, { company: co.name_th, title: 'ใบแนบ ภ.ง.ด.1', sub: `เลขประจำตัวผู้เสียภาษีอากร: ${fmtTax(co.tax_id)}`, pageNo: pi + 1, right: 677.5, center: 345, now })
    T(ctx, page, 'ประเภท', 12, 66.7, { size: 8.5 })
    T(ctx, page, '[  ] 1. เงินได้ตามมาตรา 40(1) เงินเดือน ค่าจ้าง ฯลฯ กรณีทั่วไป', 42, 66.7, { size: 8.5 })
    T(ctx, page, '[  ] 3. เงินได้ตามมาตรา 40(1)(2) กรณีนายจ้างจ่ายให้ครั้งเดียวเพราะเหตุออกจากงาน', 274.6, 66.7, { size: 8.5 })
    T(ctx, page, 'สาขาที่: ' + (co.branch_no || '...'), 590, 66.7, { size: 8.5 })
    T(ctx, page, 'เงินได้', 12, 81.7, { size: 8.5 })
    T(ctx, page, '[  ] 2. เงินได้ตามมาตรา 40(1) เงินเดือน ค่าจ้าง ฯลฯ', 42, 81.7, { size: 8.5 })
    T(ctx, page, '[  ] 4. เงินได้ตามมาตรา 40(2) กรณีผู้รับเงินได้เป็นผู้อยู่ในประเทศไทย', 330, 81.7, { size: 8.5 })
    T(ctx, page, 'กรณีได้รับอนุมัติจากกรมสรรพากรให้หักอัตราร้อยละ 3', 70, 96.6, { size: 8.5 })
    T(ctx, page, '[  ] 5. เงินได้ตามมาตรา 40(2) กรณีผู้รับเงินได้มิได้เป็นผู้อยู่ในประเทศไทย', 330, 96.6, { size: 8.5 })
    hline(page, 12, 677.5, 114.5, { dash: [2, 1], w: 0.4 })
    // 表見出し
    const hd = (a: string, x: number, top: number, al: 'l' | 'r' | 'c' = 'l') => T(ctx, page, a, x, top, { size: 8.5, align: al })
    hd('ลำดับที่', 26.4, 126.5); hd('ชื่อผู้มีเงินได้', 70.6, 126.5)
    hd('เลขประจำตัวประชาชน', 193, 126.5); hd('(ของผู้มีเงินได้)', 193, 141.3)
    hd('เลขประจำตัวผู้เสียภาษีอากร', 283.6, 126.5); hd('(ของผู้มีเงินได้)', 283.6, 141.3)
    hd('วัน เดือน ปี ที่จ่าย', 383, 126.5)
    hd('จำนวนเงินได้ที่จ่าย ในครั้งนี้', 541, 126.5, 'r')
    hd('จำนวนเงินภาษีที่หัก', 630, 126.5, 'r'); hd('และนำส่งในครั้งนี้', 630, 141.3, 'r'); hd('เงื่อนไข', 677.5, 126.5, 'r')
    hline(page, 12, 677.5, 154.5, { w: 0.4 })
    let y = 158
    const slice = rows.slice(pi * ROWS_PER_PAGE, (pi + 1) * ROWS_PER_PAGE)
    slice.forEach((r, i) => {
      const n = pi * ROWS_PER_PAGE + i + 1
      const inc = totalIncome(r.pay); totI += inc; totT += r.pay.income_tax
      T(ctx, page, String(n), 48, y, { size: 8.5, align: 'r' })
      T(ctx, page, `${r.emp.title_th} ${r.emp.name_th}`.trim(), 53, y, { size: 8.5 })
      T(ctx, page, fmtId13(r.emp.national_id), 193, y, { size: 8.5 }); T(ctx, page, fmtId13(r.emp.tax_id || r.emp.national_id), 283.6, y, { size: 8.5 })
      T(ctx, page, fmtDate(m.pay_date), 383, y, { size: 8.5 })
      T(ctx, page, money(inc), 541, y, { size: 8.5, align: 'r' }); T(ctx, page, money(r.pay.income_tax), 636.1, y, { size: 8.5, align: 'r' })
      T(ctx, page, '1', 655.4, y, { size: 8.5, align: 'r' })
      y += 15
    })
    if (pi === pages - 1) {
      y += 6
      T(ctx, page, 'ยอดรวมทั้งสิ้น', 12, y, { size: 8.5, bold: true })
      T(ctx, page, money(totI), 541, y, { size: 8.5, bold: true, align: 'r' }); T(ctx, page, money(totT), 636, y, { size: 8.5, bold: true, align: 'r' })
      T(ctx, page, '****** จบรายงาน *****', 345, y + 24, { size: 8.5, align: 'c' })
    }
    hline(page, 12, 551.9, 497.6, { dash: [2, 1], w: 0.4 })
    T(ctx, page, 'หมายเหตุ * เงื่อนไขการหักภาษี ให้กรอกดังนี้', 12, 512.5, { size: 8.5 })
    T(ctx, page, '- หัก ณ ที่จ่าย      กรอก 1', 12, 527.4, { size: 8.5 })
    T(ctx, page, '- ออกให้ตลอดไป  กรอก 2', 12, 542.4, { size: 8.5 })
    T(ctx, page, '- ออกให้ครั้งเดียว   กรอก 3', 12, 557.3, { size: 8.5 })
    T(ctx, page, 'ลงชื่อ.............................................ผู้จ่ายเงิน', 363, 527.4, { size: 8.5 })
    T(ctx, page, '(.............................................)', 380, 542.4, { size: 8.5 })
    T(ctx, page, 'ตำแหน่ง ..........................................', 356, 557.3, { size: 8.5 })
    T(ctx, page, 'ยื่นวันที่ ........................................................', 356, 572, { size: 8.5 })
  }
  return { income: Math.round(totI * 100) / 100, tax: Math.round(totT * 100) / 100, count: rows.length }
}
