// SSO 1-10 (Part 1: 納付書 / Part 2: 個人別明細)。原本「11_SSO1-10」のレイアウトを再現
import { type Ctx, T, hline, money } from './draw'
import { fmtDate, fmtId13, THAI_MONTHS, reportHeader, pad2 } from './common'
import { thaiBahtText } from './thaiText'
import type { Company, MonthInfo, PayRow, SsoParams } from '../types'
import { totalIncome, ssoWageBase } from '../calc'

export interface SsoTotals { wages: number; employee: number; employer: number; count: number }
export function ssoTotals(rows: PayRow[]): SsoTotals {
  return {
    wages: Math.round(rows.reduce((s, r) => s + totalIncome(r.pay), 0) * 100) / 100,
    employee: Math.round(rows.reduce((s, r) => s + r.pay.emp_sso, 0) * 100) / 100,
    employer: Math.round(rows.reduce((s, r) => s + r.pay.er_sso, 0) * 100) / 100,
    count: rows.length,
  }
}

const nd = (s: string) => (s || '').replace(/\D/g, '')

export function drawSsoPart1(ctx: Ctx, co: Company, m: MonthInfo, tot: SsoTotals, p: SsoParams) {
  const page = ctx.pdf.addPage([595.32, 841.92]); const S = 9
  const [y, mm] = m.ym.split('-').map(Number)
  const t = (s: string, x: number, top: number, o: { align?: 'l' | 'r' | 'c'; bold?: boolean } = {}) => T(ctx, page, s, x, top, { size: S, ...o })
  const dash = (x1: number, x2: number, top: number) => hline(page, x1, x2, top + 6, { dash: [1.2, 1.2], w: 0.4 })
  t('แบบรายการแสดงการส่งเงินสมทบ', 228, 52.2); t('สปส.1-10 (ส่วนที่ 1)', 455, 52.2)
  t('ชื่อสถานประกอบการ', 48, 73.8); t(co.name_th, 130, 73.8)
  t('ชื่อสาขา (ถ้ามี)', 48, 91.8); t(co.sso_branch_name || '--', 90, 91.8)
  t('เลขที่บัญชี', 336, 91.8); t(co.sso_account_no, 380, 91.8)
  t('ที่ตั้งสำนักงานใหญ่/สาขา', 48, 109.8)
  t(`${co.house_no} หมู่ ${co.moo || '-'} อาคาร ${co.building}`, 150, 109.8)
  t('ลำดับที่สาขา', 336, 109.8); t(co.sso_branch_no, 392, 109.8)
  t(`ตำบล${co.tambon} อำเภอ${co.amphoe} จังหวัด${co.province}`, 48, 127.8)
  t('อัตราเงินสมทบร้อยละ', 336, 127.8); t(`${p.rate_pct} %`, 425, 127.8)
  t('รหัสไปรษณีย์', 48, 145.8); t(co.postcode, 98, 145.8); t('โทรศัพท์', 135, 145.8); t(nd(co.phone), 170, 145.8); t('โทรสาร', 232, 145.8)
  dash(48, 285, 163.8); dash(336, 504, 163.8)
  t(`การนำส่งเงินสมทบสำหรับค่าจ้างเดือน ${THAI_MONTHS[mm - 1]} พ.ศ. ${y + 543}`, 48, 181.8)
  t('สำหรับเจ้าหน้าที่สำนักงานประกันสังคม', 420, 181.8, { align: 'c' })
  t('รายการ', 123.6, 199.8); t('จำนวนเงิน', 240.8, 199.8); dash(336, 504, 199.8)
  dash(48, 285, 217.8)
  t('ชำระเงินวันที่.........................................................', 336, 217.8)
  const line = (n: number, lab: string, v: string, top: number) => { t(`${n}.`, 48, top); t(lab, 62, top); t(v, 300, top, { align: 'r' }) }
  line(1, 'เงินค่าจ้างทั้งสิ้น', money(tot.wages), 235.8)
  line(2, 'เงินสมทบผู้ประกันตน', money(tot.employee), 253.8)
  line(3, 'เงินสมทบนายจ้าง', money(tot.employer), 271.8)
  line(4, 'รวมเงินสมทบที่นำส่งทั้งสิ้น', money(tot.employee + tot.employer), 289.8)
  t(`(${thaiBahtText(tot.employee + tot.employer)})`, 79.8, 307.8)
  t('5.', 48, 325.8); t('จำนวนผู้ประกันตนที่ส่งเงินสมทบ', 62, 325.8); t('คน', 255, 325.8); t(String(tot.count), 300, 325.8, { align: 'r' })
  dash(48, 285, 343.8)
  t('เงินเพิ่ม (ถ้ามี)............................บาท...................สตางค์', 336, 235.8)
  t('ใบเสร็จรับเงินเลขที่..........................................................', 336, 253.8)
  t('ลงชื่อ..............................................................................', 336, 271.8)
  t('(...........................................................................)', 357.6, 289.8)
  dash(336, 504, 307.8)
  t('สำหรับเจ้าหน้าที่ธนาคาร', 420, 325.8, { align: 'c' }); dash(336, 504, 343.8)
  t('ชำระเงินวันที่...................................................................', 336, 361.8)
  t('ใบเสร็จรับเงินเลขที่..........................................................', 336, 379.8)
  t('ประทับตราธนาคาร', 336, 397.8)
  t('ลงชื่อ..............................................................................', 336, 433.8)
  t('(...........................................................................)', 357.6, 451.8)
  dash(336, 504, 469.8)
  t('ข้าพเจ้าขอรับรองว่ารายการที่แจ้งไว้เป็นรายการที่ถูกต้องครบถ้วน', 48, 361.8)
  t('และเป็นจริงทุกประการพร้อมนี้ได้แนบ', 48, 379.8)
  t('[   ] รายละเอียดการนำส่งเงินสมทบ  จำนวน...................แผ่น หรือ', 48, 397.8)
  t('[   ] แผ่นจานแม่เหล็ก                        จำนวน...................แผ่น', 48, 415.8)
  t('[   ] อินเตอร์เน็ท', 48, 433.8); t('[   ] อื่นๆ', 48, 451.8)
  t('ลงชื่อ..................................................นายจ้าง/ผู้รับมอบอำนาจ', 93, 558)
  t('(............................................................)', 111, 576)
  t('ตำแหน่ง.........................................................', 93, 594)
  t('ยื่นแบบวันที่...................................................', 93, 612)
}

const NOTES = (p: SsoParams) => [
  '** คำชี้แจง **',
  '1. กรณีลูกจ้างเข้าใหม่ ให้ยื่นแบบ สปส.1-03 หรือ สปส.1-03/1 ก่อน',
  'โดยยื่นแบบทางไปรษณีย์ หรือสำนักงานประกันสังคมในท้องที่ที่',
  'สถานประกอบการตั้งอยู่',
  '2. สำหรับผู้ประกันตนที่เป็นคนต่างด้าว ให้กรอกเลขที่บัตรประกัน',
  'สังคมลงในช่องเลขประจำตัวประชาชน',
  `3. ในช่อง 4 ให้กรอกจำนวนค่าจ้างที่จ่ายจริง ในช่อง 5 การคำนวณเงินสมทบ`,
  `สำหรับผู้ที่ได้รับค่าจ้างต่ำกว่า ${p.wage_min.toLocaleString('en-US')} บาท ให้คำนวณจาก ${p.wage_min.toLocaleString('en-US')} บาท และผู้ที่ได้รับค่าจ้างเกินกว่า ${p.wage_max.toLocaleString('en-US')} บาท ให้คำนวณจาก ${p.wage_max.toLocaleString('en-US')} บาท`,
  '4. เงินสมทบแต่ละคน หากมีเศษสตางค์ตั้งแต่ 50 สตางค์ขึ้นไป ให้ปัดเป็น 1 บาท ถ้าน้อยกว่า 50 สตางค์ ให้ปัดทิ้ง และให้นายจ้างนำส่งเงินสมทบ',
  'ในส่วนของนายจ้างเท่ากับจำนวนเงินสมทบของผู้ประกันตนที่มีการปัดเศษสตางค์แล้ว',
  '5. เพื่อประโยชน์ในการใช้สิทธิขอรับประโยชน์ทดแทนของผู้ประกันตน ทุกครั้งที่นำส่งเงินสมทบ กรุณากรอกรายการให้ครบถ้วนถูกต้อง',
  'และชัดเจนด้วยเครื่องพิมพ์ หรือลายมือตัวบรรจง',
  '6. สำหรับผู้ประกันตนที่ไม่มีค่าจ้าง ให้กรอกในช่อง 1-5 ด้วย',
  '** คำเตือน **',
  '1. การจ่ายค่าจ้างต่ำกว่าค่าจ้างขั้นต่ำรายวันตามที่กฎหมายกำหนด มีความผิดตาม พ.ร.บ.คุ้มครองแรงงาน',
  '2. การกรอกข้อความเป็นเท็จมีความผิดตามประมวลกฎหมายอาญา',
]

const ROWS = 18
export function drawSsoPart2(ctx: Ctx, co: Company, m: MonthInfo, rows: PayRow[], p: SsoParams, now = new Date()): { wages: number; employee: number; count: number } {
  const [y, mm] = m.ym.split('-').map(Number)
  const pages = Math.max(1, Math.ceil(rows.length / ROWS))
  let totW = 0, totC = 0
  for (let pi = 0; pi < pages; pi++) {
    const page = ctx.pdf.addPage([595.32, 841.92]); const S = 8.5
    reportHeader(ctx, page, { company: co.name_th, title: 'รายละเอียดการนำส่งเงินสมทบ สปส.1-10 (ส่วนที่ 2)', sub: `สำหรับค่าจ้างเดือน ${THAI_MONTHS[mm - 1]} ${y + 543}`, pageNo: pi + 1, right: 583, center: 297, now, size: 9 })
    T(ctx, page, `เลขที่บัญชี ${co.sso_account_no}     ลำดับที่สาขา ${co.sso_branch_no}`, 12, 66, { size: S })
    hline(page, 12, 583, 78, { w: 0.5 })
    T(ctx, page, 'ลำดับ', 22, 82, { size: S }); T(ctx, page, 'เลขประจำตัวประชาชน', 55, 82, { size: S })
    T(ctx, page, '(สำหรับคนต่างด้าวให้กรอก', 55, 94, { size: S }); T(ctx, page, 'เลขที่บัตรประกันสังคม)', 55, 106, { size: S })
    T(ctx, page, 'คำนำหน้านาม-ชื่อ-ชื่อสกุล', 175, 82, { size: S }); T(ctx, page, 'ค่าจ้างที่จ่ายจริง', 385, 82, { size: S, align: 'r' })
    T(ctx, page, 'ค่าจ้างที่ใช้คำนวณ', 455, 82, { size: S, align: 'r' })
    T(ctx, page, 'เงินสมทบผู้ประกันตน', 583, 82, { size: S, align: 'r' })
    T(ctx, page, `(ค่าจ้างที่ใช้ในการคำนวณ ไม่ต่ำกว่า ${p.wage_min.toLocaleString('en-US')}`, 583, 94, { size: 7.5, align: 'r' })
    T(ctx, page, `บาท และไม่เกิน ${p.wage_max.toLocaleString('en-US')} บาท)`, 583, 106, { size: 7.5, align: 'r' })
    hline(page, 12, 583, 120, { w: 0.5 })
    let yy = 126
    rows.slice(pi * ROWS, (pi + 1) * ROWS).forEach((r, i) => {
      const w = totalIncome(r.pay); totW += w; totC += r.pay.emp_sso
      const d = nd(r.emp.sso_no || r.emp.national_id)
      T(ctx, page, String(pi * ROWS + i + 1), 38, yy, { size: S, align: 'r' })
      T(ctx, page, d.length === 13 ? `${d[0]} ${d.slice(1, 5)} ${d.slice(5, 10)} ${d.slice(10, 12)} ${d[12]}` : d, 55, yy, { size: S })
      T(ctx, page, `${r.emp.title_th} ${r.emp.name_th}`.trim(), 175, yy, { size: S })
      T(ctx, page, money(w), 385, yy, { size: S, align: 'r' }); T(ctx, page, money(ssoWageBase(w, p)), 455, yy, { size: S, align: 'r' })
      T(ctx, page, money(r.pay.emp_sso), 583, yy, { size: S, align: 'r' })
      yy += 15
    })
    if (pi === pages - 1) {
      yy += 8
      T(ctx, page, 'ยอดรวมทั้งสิ้น', 12, yy, { size: S, bold: true })
      T(ctx, page, money(totW), 385, yy, { size: S, bold: true, align: 'r' }); T(ctx, page, money(totC), 583, yy, { size: S, bold: true, align: 'r' })
      T(ctx, page, '****** จบรายงาน *****', 297, yy + 24, { size: S, align: 'c' })
    }
    hline(page, 12, 583, 600, { dash: [1.5, 1.5], w: 0.4 })
    let ny = 606
    NOTES(p).forEach(s => { T(ctx, page, s, 12, ny, { size: 7.3 }); ny += 10.4 })
    T(ctx, page, 'ลงชื่อ..............................................นายจ้าง/ผู้รับมอบอำนาจ', 350, 648, { size: 7.5 })
    T(ctx, page, 'ยื่นแบบวันที่.............เดือน...........................พ.ศ..............', 350, 668, { size: 7.5 })
  }
  return { wages: Math.round(totW * 100) / 100, employee: Math.round(totC * 100) / 100, count: rows.length }
}
