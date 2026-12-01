// PND 1 (Part 1): 国税局公式フォーム(ภ.ง.ด.1)を雛形PDFにし、各欄の位置に値を重ね書きする。
// 雛形(public/forms/pnd1-template.pdf)は入力欄・個人/会社データを除去した白紙様式。
import { PDFDocument } from 'pdf-lib'
import { type Ctx, T, check, money } from './draw'
import type { Company, MonthInfo, PayRow } from '../types'

const FS = 9.5
// 欄の矩形 [x0, top, w, h]（原本AcroFormのRectから取得）
const R = {
  taxId: [160.5, 93.8, 172.5, 15], branch: [273.5, 124.4, 57, 14.3], name: [39.8, 135.7, 296.2, 18.8],
  building: [80.5, 154.5, 73.5, 13.5], room: [184, 155.2, 29.3, 14.3], floor: [226.8, 155.2, 18, 13.5], village: [268, 153.7, 69, 15],
  houseNo: [57.3, 168.7, 79.5, 14.3], moo: [150.3, 168.7, 23.2, 15], soi: [206.5, 168.7, 126.8, 14.3],
  road: [54.3, 184.5, 120, 15], tambon: [213.3, 184.5, 120, 14.2], amphoe: [75.3, 199.5, 114.7, 14.2], province: [215.5, 199.5, 117, 13.5],
  postcode: [82, 217.5, 57, 14.2], phone: [174.3, 216, 159.7, 15], year: [519.8, 113.2, 58.5, 14.3],
  sheets: [488.4, 304.2, 42, 12.6],
} as const
const MONTH_CHK = (m: number): [number, number] => {
  const col = Math.floor((m - 1) / 3), row = (m - 1) % 3
  return [[338.5, 396, 452.3, 508.5][col] + 0.5, [144.8, 167.3, 189.8][row] - 0.3]
}
// サマリ表の行(top)と列(x0,w)
const COL = { n: [318, 53.4], inc: [373.8, 82.8], tax: [462, 82.2] } as const
const ROW_TOP = { r1: 386.4, r6: 526.2, r7: 546.0, r8: 564.6 } as const

const digits = (ctx: Ctx, page: Parameters<typeof T>[1], s: string, x0: number, top: number, pitch: number, size = FS) => {
  ;[...s].forEach((ch, i) => T(ctx, page, ch, x0 + i * pitch, top, { size, align: 'c' }))
}

export interface Pnd1Totals { count: number; income: number; tax: number; surcharge: number }
export function pnd1Totals(rows: PayRow[], surcharge = 0): Pnd1Totals {
  const inc = rows.filter(r => r.pay.basic > 0 || true)
  const income = inc.reduce((s, r) => s + r.pay.basic + r.pay.ot1 + r.pay.ot15 + r.pay.ot2 + r.pay.ot3 + r.pay.bonus + r.pay.attendance + r.pay.skill + r.pay.food + r.pay.gasoline + r.pay.telephone + r.pay.accommodation + r.pay.shift + r.pay.other_income, 0)
  return { count: rows.length, income: Math.round(income * 100) / 100, tax: Math.round(rows.reduce((s, r) => s + r.pay.income_tax, 0) * 100) / 100, surcharge }
}

export async function fillPnd1Part1(ctx: Ctx, co: Company, m: MonthInfo, tot: Pnd1Totals, sheets: number, template: Uint8Array) {
  const tpl = await PDFDocument.load(template)
  const [p1, p2] = await ctx.pdf.copyPages(tpl, [0, 1])
  ctx.pdf.addPage(p1); ctx.pdf.addPage(p2)
  const page = ctx.pdf.getPage(ctx.pdf.getPageCount() - 2)
  const mid = (r: readonly number[], size = FS) => r[1] + (r[3] - size * 1.1) / 2
  const txt = (r: readonly number[], s: string, o: { align?: 'l' | 'r' | 'c'; size?: number } = {}) => {
    const size = o.size ?? FS
    const x = o.align === 'r' ? r[0] + r[2] - 2 : o.align === 'c' ? r[0] + r[2] / 2 : r[0] + 2
    T(ctx, page, s, x, mid(r, size), { size, align: o.align })
  }
  // 納税者番号 13桁: 1-4-5-2-1
  const id = co.tax_id.replace(/\D/g, '').padEnd(13, ' ')
  const groups = [[0, 1, 164.5], [1, 4, 195.5], [5, 5, 243.5], [10, 2, 303], [12, 1, 327]] as const
  for (const [s, n, x] of groups) digits(ctx, page, id.slice(s, s + n), x + 4.5, mid(R.taxId), 9.2)
  digits(ctx, page, co.branch_no.replace(/\D/g, '').padStart(5, '0'), R.branch[0] + 6, mid(R.branch), 11.4)
  txt(R.name, co.name_th, { size: 11 })
  txt(R.building, co.building); txt(R.room, co.room_no || '-'); txt(R.floor, co.floor || '-'); txt(R.village, co.village || '-')
  txt(R.houseNo, co.house_no); txt(R.moo, co.moo || '-'); txt(R.soi, co.soi || '-')
  txt(R.road, co.road || '-'); txt(R.tambon, co.tambon)
  txt(R.amphoe, co.amphoe); txt(R.province, co.province)
  digits(ctx, page, co.postcode.replace(/\D/g, ''), R.postcode[0] + 6, mid(R.postcode), 11.4)
  txt(R.phone, co.phone)
  // 納付月・年(仏暦)
  const [y, mm] = m.ym.split('-').map(Number)
  txt(R.year, String(y + 543), { align: 'c' })
  const [cx, cy] = MONTH_CHK(mm); check(page, cx, cy, 9)
  // 通常申告
  check(page, 85.4, 265.7, 11)
  // ภ.ง.ด.1 別紙の添付
  check(page, 265.2, 307.8, 9); txt(R.sheets, String(sheets), { align: 'c' })
  // 集計表
  const cell = (col: readonly number[], top: number, v: string, o: { align?: 'r' } = { align: 'r' }) => T(ctx, page, v, o.align === 'r' ? col[0] + col[1] - 2 : col[0] + 2, top + 2.5, { size: FS, align: o.align })
  const baht = (n: number) => Math.floor(Math.round(n * 100) / 100).toLocaleString('en-US')
  const sat = (n: number) => String(Math.round((Math.round(n * 100) / 100 - Math.floor(Math.round(n * 100) / 100)) * 100)).padStart(2, '0')
  const money2 = (col: readonly number[], top: number, n: number) => {
    const sx = col[0] + col[1] - 17          // 小数部の区切り位置
    T(ctx, page, baht(n), sx - 2, top + 2.5, { size: FS, align: 'r' })
    T(ctx, page, sat(n), col[0] + col[1] - 8, top + 2.5, { size: FS, align: 'c' })
  }
  const line = (top: number, withCount: boolean, income: number, tax: number) => {
    if (withCount) cell(COL.n, top, String(tot.count))
    money2(COL.inc, top, income); money2(COL.tax, top, tax)
  }
  line(ROW_TOP.r1, true, tot.income, tot.tax)
  line(ROW_TOP.r6, true, tot.income, tot.tax)
  money2(COL.tax, ROW_TOP.r7, tot.surcharge)
  money2(COL.tax, ROW_TOP.r8, tot.tax + tot.surcharge)
}
