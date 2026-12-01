import { type Ctx, T } from './draw'
export const pad2 = (n: number) => String(n).padStart(2, '0')
export const fmtDate = (d: string) => { const [y, m, dd] = d.split('-'); return `${dd}/${m}/${y}` }
export const fmtId13 = (s: string) => { const d = (s || '').replace(/\D/g, ''); return d.length === 13 ? `${d[0]}-${d.slice(1, 5)}-${d.slice(5, 10)}-${d.slice(10, 12)}-${d[12]}` : (s || '') }
export const fmtTax = (s: string) => { const d = (s || '').replace(/\D/g, ''); return d.length === 13 ? `${d[0]} ${d.slice(1, 5)} ${d.slice(5, 10)} ${d.slice(10, 12)} ${d[12]}` : (s || '') }
export const THAI_MONTHS = ['มกราคม', 'กุมภาพันธ์', 'มีนาคม', 'เมษายน', 'พฤษภาคม', 'มิถุนายน', 'กรกฎาคม', 'สิงหาคม', 'กันยายน', 'ตุลาคม', 'พฤศจิกายน', 'ธันวาคม']
export const EN_MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
/** 作成日時（レポート右上の「วันที่/เวลา」） */
export function stamp(now = new Date()) {
  return { date: `${pad2(now.getDate())}/${pad2(now.getMonth() + 1)}/${now.getFullYear()}`, time: `${pad2(now.getHours())}:${pad2(now.getMinutes())}` }
}
export function reportHeader(ctx: Ctx, page: import('pdf-lib').PDFPage, o: { company: string; title: string; sub?: string; pageNo: number; right: number; center: number; now?: Date; size?: number }) {
  const st = stamp(o.now); const s = o.size ?? 9
  T(ctx, page, o.company, o.center, 18, { align: 'c', bold: true, size: s + 1 })
  T(ctx, page, `วันที่ ${st.date}`, 12, 32.4, { size: s })
  T(ctx, page, o.title, o.center, 32.4, { align: 'c', bold: true, size: s + 0.5 })
  T(ctx, page, `หน้า ${o.pageNo}`, o.right, 32.4, { align: 'r', size: s })
  T(ctx, page, `เวลา ${st.time}`, 12, 48.1, { size: s })
  if (o.sub) T(ctx, page, o.sub, o.center, 48.1, { align: 'c', bold: true, size: s + 0.5 })
}
