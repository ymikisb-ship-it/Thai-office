// PND 1 英語参考訳（社内確認用。正式な提出書類ではない）
import { type Ctx, T, hline, box, money } from './draw'
import { EN_MONTHS } from './common'
import type { Company, MonthInfo } from '../types'
import type { Pnd1Totals } from './pnd1p1'

export function drawPnd1English(ctx: Ctx, co: Company & { addr_en?: string }, m: MonthInfo, tot: Pnd1Totals, sheets: number) {
  const page = ctx.pdf.addPage([595.32, 841.92])
  const [y, mm] = m.ym.split('-').map(Number)
  const L = 72; let top = 66
  const h2 = (s: string) => { top += 14; T(ctx, page, s, L, top, { bold: true, size: 13 }); top += 24 }
  const bullet = (label: string, val: string) => { T(ctx, page, '•', L + 14, top, { size: 9 }); T(ctx, page, label, L + 28, top, { bold: true, size: 9 }); T(ctx, page, val, L + 28 + Math.max(0, 0), top, { size: 9 }) ; top += 15 }
  T(ctx, page, 'P.N.D.1 Withholding Tax Return', L, top, { bold: true, size: 17 }); top += 38
  T(ctx, page, 'Return for Withholding Tax under Section 59 of the Revenue Code', L, top, { bold: true, size: 9 }); top += 26
  T(ctx, page, 'For withholding tax under Section 50(1), in respect of assessable income under Sections 40(1) and 40(2)', L, top, { size: 9 }); top += 13
  T(ctx, page, 'of the Revenue Code.', L, top, { size: 9 }); top += 8
  h2('Withholding Tax Agent')
  const kv = (k: string, v: string) => { T(ctx, page, '•', L + 14, top, { size: 9 }); const w = T; void w; T(ctx, page, `${k}: `, L + 28, top, { bold: true, size: 9 }); const kw = ctxWidth(ctx, `${k}: `); T(ctx, page, v, L + 28 + kw, top, { size: 9 }); top += 14 }
  kv('Tax Identification Number', co.tax_id.replace(/\D/g, ''))
  kv('Branch Number', co.branch_no)
  kv('Name', co.name_en)
  const addr = co.addr_en ?? ''
  const parts = addr.length > 80 ? [addr.slice(0, addr.lastIndexOf(' ', 80)), addr.slice(addr.lastIndexOf(' ', 80) + 1)] : [addr]
  kv('Address', parts[0]); if (parts[1]) { T(ctx, page, parts[1], L + 28, top, { size: 9 }); top += 14 }
  kv('Telephone', co.phone)
  h2('Filing Information')
  kv('Type of filing', 'Regular filing'); kv('Year', `B.E. ${y + 543}, corresponding to ${y}`); kv('Month', EN_MONTHS[mm - 1]); kv('P.N.D.1 attachment', `${sheets} sheet${sheets === 1 ? '' : 's'}`)
  h2('Summary of Tax Remittance')
  const colW = [200, 70, 90, 91]; const X = [L, L + 200, L + 270, L + 360]
  const heads = ['Description', 'Number of taxpayers', 'Total income', 'Total tax remitted']
  const rowH = 34; let ty = top
  heads.forEach((h, i) => { box(page, X[i], ty, colW[i], 32, { lw: 0.4, fill: [0.96, 0.96, 0.96] }); const ls = h === 'Number of taxpayers' ? ['Number of', 'taxpayers'] : h === 'Total tax remitted' ? ['Total tax', 'remitted'] : [h]; ls.forEach((l, k) => T(ctx, page, l, X[i] + colW[i] / 2, ty + (ls.length > 1 ? 5 + k * 11 : 11), { bold: true, size: 8.5, align: 'c' })) })
  ty += 32
  const rows: [string, string, string, string][] = [
    ['Income under Section 40(1): salary, wages, etc., general case', String(tot.count), `THB ${money(tot.income)}`, `THB ${money(tot.tax)}`],
    ['Total', String(tot.count), `THB ${money(tot.income)}`, `THB ${money(tot.tax)}`],
    ['Surcharge, if any', '', '', `THB ${money(tot.surcharge)}`],
    ['Total tax and surcharge remitted', '', '', `THB ${money(tot.tax + tot.surcharge)}`],
  ]
  rows.forEach((r, ri) => {
    const bold = ri === 1 || ri === 3
    r.forEach((c, i) => { box(page, X[i], ty, colW[i], rowH - 6, { lw: 0.4 }); const lines = i === 0 && c.length > 34 ? [c.slice(0, c.lastIndexOf(' ', 34)), c.slice(c.lastIndexOf(' ', 34) + 1)] : [c]; lines.forEach((ln, k) => T(ctx, page, ln, i === 0 ? (bold ? X[i] + colW[i] / 2 : X[i] + 3) : X[i] + 4, ty + (lines.length > 1 ? 3 + k * 10 : 7), { size: 8, bold, align: i === 0 && bold ? 'c' : 'l' })) })
    ty += rowH - 6
  })
  top = ty
  h2('Certification')
  T(ctx, page, 'I hereby certify that the information stated above is correct and complete in all respects.', L + 28, top, { size: 9 }); top += 28
  for (const s of ['Signature of the payer', 'Name', 'Position', 'Filing date', 'Company seal, if any']) { T(ctx, page, '•', L + 14, top, { size: 9 }); T(ctx, page, s, L + 28, top, { size: 9 }); top += 15 }
  T(ctx, page, 'This English text is a reference translation for internal review only. It is not an official filing document.', L, 780, { size: 7.5, color: [0.4, 0.4, 0.4] })
}
import { textWidth } from './draw'
const ctxWidth = (ctx: Ctx, s: string) => textWidth(ctx, s, 9, true)
