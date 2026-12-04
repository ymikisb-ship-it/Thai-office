// 源泉徴収証明書(50 Tawi / Withholding Tax Certificate, Section 50 Bis)の生成。
// 下地: 歳入局の公式様式 frm_WTC.pdf（public/forms/frm_WTC.pdf）に、値を重ね書きする。3部(copy 1/2/3)を1つのPDFにまとめる。
import { PDFDocument } from 'pdf-lib'
import { newCtx, T, check, textWidth, type FontBytes, type Ctx } from './draw'

export interface WhtSnap {
  cert_no: string; book_no: string; issue_date: string // yyyy-mm-dd
  payer: { name_th: string; name_en: string; tax_id: string; address: string; signer_name: string; signer_title: string }
  payee: { name: string; tax_id: string; address: string }
  form: 'pnd3' | 'pnd53' | 'pnd54'
  income_type: '1' | '2' | '3' | '4a' | '4b' | '5' | '6'
  income_note: string
  payment_date: string // yyyy-mm-dd
  base_amount: number; rate_pct: number; wht_amount: number
  payer_mode: 'withhold' | 'every_time' | 'one_time' | 'other'
  seq_no?: string
}

const fmt = (n: number) => (Math.round((n + Number.EPSILON) * 100) / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
/** 仏暦(B.E.)の dd/mm/yyyy。タイ歳入局の書類と同じ表記 */
export const beDate = (d: string) => { const [y, m, dd] = d.split('-'); return dd + '/' + m + '/' + (Number(y) + 543) }

// ── 金額の文字表記（タイ語・英語）
const TH_D = ['ศูนย์', 'หนึ่ง', 'สอง', 'สาม', 'สี่', 'ห้า', 'หก', 'เจ็ด', 'แปด', 'เก้า']
const TH_U = ['', 'สิบ', 'ร้อย', 'พัน', 'หมื่น', 'แสน']
function thInt(n: number): string {
  if (n <= 0) return ''
  if (n >= 1000000) return thInt(Math.floor(n / 1000000)) + 'ล้าน' + thInt(n % 1000000)
  const s = String(n); const L = s.length; let out = ''
  for (let i = 0; i < L; i++) {
    const d = Number(s[i]); const p = L - i - 1
    if (d === 0) continue
    if (p === 1) out += d === 1 ? 'สิบ' : d === 2 ? 'ยี่สิบ' : TH_D[d] + 'สิบ'
    else if (p === 0) out += d === 1 && L > 1 ? 'เอ็ด' : TH_D[d]
    else out += TH_D[d] + TH_U[p]
  }
  return out
}
export function bahtTh(v: number) {
  const t = Math.round(v * 100); const b = Math.floor(t / 100); const s = t % 100
  if (t === 0) return 'ศูนย์บาทถ้วน'
  return (b ? thInt(b) + 'บาท' : '') + (s ? thInt(s) + 'สตางค์' : 'ถ้วน')
}
const ONES = ['', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen']
const TENS = ['', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety']
function enInt(n: number): string {
  if (n < 20) return ONES[n]
  if (n < 100) return TENS[Math.floor(n / 10)] + (n % 10 ? '-' + ONES[n % 10] : '')
  if (n < 1000) return ONES[Math.floor(n / 100)] + ' hundred' + (n % 100 ? ' ' + enInt(n % 100) : '')
  if (n < 1000000) return enInt(Math.floor(n / 1000)) + ' thousand' + (n % 1000 ? ' ' + enInt(n % 1000) : '')
  return enInt(Math.floor(n / 1000000)) + ' million' + (n % 1000000 ? ' ' + enInt(n % 1000000) : '')
}
export function bahtEn(v: number) {
  const t = Math.round(v * 100); const b = Math.floor(t / 100); const s = t % 100
  if (t === 0) return 'Zero baht only'
  const w = (b ? enInt(b) + ' baht' : '') + (s ? (b ? ' and ' : '') + enInt(s) + ' satang' : ' only')
  return w.charAt(0).toUpperCase() + w.slice(1)
}

// ── 様式上の位置（frm_WTC.pdf の座標。ページ左上原点・pt）
const ROW_BASE: Record<string, number> = { '1': 217.5, '2': 229.5, '3': 241.5, '4a': 254.5, '5': 612.5, '6': 627.5 }
// 13桁の識別番号欄の各桁の中心x（1-4-5-2-1の区切り）
const ID_PAYER = [342.7, 359.4, 369.2, 379.3, 389.5, 407.1, 416.0, 425.6, 435.4, 444.3, 462.5, 471.8, 488.9]
const ID_PAYEE = [343.2, 361.0, 371.0, 381.1, 391.0, 409.0, 417.8, 427.1, 436.6, 445.8, 463.9, 473.2, 491.1]
const BOX = {
  copy: [[72.0, 18.5, 79.4, 25.4], [71.9, 26.3, 79.4, 33.3], [72.3, 34.4, 79.4, 41.6]],
  pnd3: [453.3, 167.3, 462.4, 176.7], pnd53: [381.9, 178.2, 392.4, 188.0],
  mode: { withhold: [115.8, 722.2, 128.3, 734.7], every_time: [215.4, 722.2, 227.9, 734.7], one_time: [299.7, 722.7, 312.3, 735.3], other: [385.8, 721.6, 398.3, 734.2] },
} as const

function fit(ctx: Ctx, text: string, maxW: number, size: number, min = 6) {
  let s = size
  while (s > min && textWidth(ctx, text, s) > maxW) s -= 0.25
  return s
}
const tick = (page: import('pdf-lib').PDFPage, b: readonly number[]) => check(page, b[0] + 0.8, b[1] + 0.8, b[2] - b[0])

export async function makeWhtPdf(fonts: FontBytes, template: Uint8Array, s: WhtSnap): Promise<Uint8Array> {
  const ctx = await newCtx(fonts)
  const tpl = await PDFDocument.load(template)
  const pages = await ctx.pdf.copyPages(tpl, [0, 0, 0])
  pages.forEach((page, i) => {
    ctx.pdf.addPage(page)
    const sz = 9
    // 部数の区分（copy 1: 受取者が申告書に添付 / copy 2: 受取者の控え / copy 3: 支払者の控え）
    tick(page, BOX.copy[i])
    // 番号
    T(ctx, page, s.book_no, 508, 45.5, { size: 8 })
    T(ctx, page, s.cert_no, 487, 57, { size: 7 })
    // 源泉徴収義務者（Payer）
    const nm = s.payer.name_th + (s.payer.name_en ? ' / ' + s.payer.name_en : '')
    T(ctx, page, nm, 104, 82.5, { size: fit(ctx, nm, 182, sz) })
    T(ctx, page, s.payer.address, 196, 99.5, { size: fit(ctx, s.payer.address, 308, sz) })
    ;[...s.payer.tax_id.replace(/\D/g, '')].slice(0, 13).forEach((d, k) => T(ctx, page, d, ID_PAYER[k], 74.8, { size: 9, align: 'c' }))
    // 源泉徴収を受ける者（Payee）
    T(ctx, page, s.payee.name, 104, 130.5, { size: fit(ctx, s.payee.name, 182, sz) })
    T(ctx, page, s.payee.address, 196, 147.5, { size: fit(ctx, s.payee.address, 290, sz) })
    ;[...s.payee.tax_id.replace(/\D/g, '')].slice(0, 13).forEach((d, k) => T(ctx, page, d, ID_PAYEE[k], 117.3, { size: 9, align: 'c' }))
    // 申告書の種類・連番
    if (s.form === 'pnd3') tick(page, BOX.pnd3)
    if (s.form === 'pnd53') tick(page, BOX.pnd53)
    if (s.seq_no) T(ctx, page, s.seq_no, 149.4, 168, { size: 9, align: 'c' })
    // 所得
    const base = ROW_BASE[s.income_type]
    if (base) {
      const top = base - 8 * 0.8 - 1
      T(ctx, page, beDate(s.payment_date), 376, top, { size: 8, align: 'c' })
      T(ctx, page, fmt(s.base_amount), 460, top, { size: 8.5, align: 'r' })
      T(ctx, page, fmt(s.wht_amount), 528, top, { size: 8.5, align: 'r' })
    }
    if (s.income_type === '6' && s.income_note) T(ctx, page, s.income_note, 160, ROW_BASE['6'] - 8 * 0.8 - 1, { size: fit(ctx, s.income_note, 150, 8) })
    if (s.income_type === '5' && s.income_note) T(ctx, page, '(' + s.income_note + ')', 205, ROW_BASE['5'] - 8 * 0.8 - 1, { size: fit(ctx, '(' + s.income_note + ')', 140, 7.5, 5.5) })
    // 合計
    T(ctx, page, fmt(s.base_amount), 460, 647, { size: 8.5, align: 'r', bold: true })
    T(ctx, page, fmt(s.wht_amount), 528, 647, { size: 8.5, align: 'r', bold: true })
    const words = bahtTh(s.wht_amount) + ' / ' + bahtEn(s.wht_amount)
    T(ctx, page, words, 200, 665.5, { size: fit(ctx, words, 296, 8.5, 5.5) })
    // 支払の方法
    tick(page, BOX.mode[s.payer_mode])
    // 証明・発行日
    const [y, m, d] = s.issue_date.split('-')
    T(ctx, page, d, 358, 783.5, { size: 8.5, align: 'c' })
    T(ctx, page, m, 389, 783.5, { size: 8.5, align: 'c' })
    T(ctx, page, String(Number(y) + 543), 428, 783.5, { size: 8.5, align: 'c' })
    const sg = [s.payer.signer_name, s.payer.signer_title].filter(Boolean).join('  ')
    if (sg) T(ctx, page, sg, 392, 811.5, { size: fit(ctx, sg, 200, 7.5, 5.5), align: 'c' })
  })
  return ctx.pdf.save()
}
