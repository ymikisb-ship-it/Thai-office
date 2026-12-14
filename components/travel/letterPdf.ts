// Invitation Letter（英文・A4）の下書き生成とPDF作成。登録された情報以外の事実は追加しない。不明な項目は [TO BE CONFIRMED] として残す。
import { PDFDocument, StandardFonts, rgb, degrees, type PDFFont, type PDFPage } from 'pdf-lib'
import { type Trip, type Traveler, type CompanySnap, type LetterContent, daysBetween, longDate, en, todayStr } from './common'

export const TBC = '[TO BE CONFIRMED]'
const dot = (x: string) => /[.!?]$/.test(x.trim()) ? x.trim() : x.trim() + '.'

export const durationText = (entry: string | null | undefined, exit: string | null | undefined) => { const n = daysBetween(entry ?? null, exit ?? null); return n ? n + (n === 1 ? ' day' : ' days') : '' }

/** 現在の入力内容から本文（段落）を組み立てる。未入力の項目は [TO BE CONFIRMED] */
export function composeBody(c: LetterContent, co: CompanySnap): string[] {
  const t = c.traveler, vs = c.visit
  const body: string[] = []
  body.push((en(co.name_en) || TBC) + ' is pleased to invite ' + (en(t.full_name) || TBC) + ' (nationality: ' + (en(t.nationality) || TBC) + '; passport number: ' + (en(t.passport_no) || TBC) + ') to visit Thailand for business purposes. The visitor is ' + (en(t.position) ? en(t.position) + ' of ' : 'with ') + dot(en(t.employer) || TBC))
  body.push('The purpose of the visit is as follows: ' + dot(en(vs.purpose) || TBC) + (en(vs.activities) ? ' Planned business activities: ' + dot(en(vs.activities)) : '') + (en(vs.location) ? ' The visit will take place at ' + dot(en(vs.location)) : ''))
  body.push('The planned stay in Thailand is from ' + (vs.arrival ? longDate(vs.arrival) : TBC) + ' to ' + (vs.departure ? longDate(vs.departure) : TBC) + ' (' + (en(vs.duration) || TBC) + ').' + (en(vs.accommodation) ? ' Accommodation during the stay: ' + dot(en(vs.accommodation)) : ''))
  body.push('Reason for invitation: ' + (en(vs.reason) || TBC))
  body.push('Responsibility for travel and accommodation expenses: ' + (en(vs.expenses) || TBC))
  return body
}
export function composeClosing(co: CompanySnap): string {
  const contact = [en(co.phone), en(co.email)].filter(Boolean).join(' / ')
  return 'We would be grateful if you would kindly consider the visa application of the above-named visitor. Should you require any further information, please do not hesitate to contact us' + (contact ? ' at ' + contact : '') + '.'
}

/** 登録内容から英文の下書きを組み立てる（担当者が編集・確認する前提）。登録されていない事実は追加しない */
export function buildDefaultContent(trip: Trip, tr: Traveler, co: CompanySnap, embassy: string): LetterContent {
  const entry = trip.entry_date ?? trip.arrival_date; const exit = trip.exit_date
  const purposes = (trip.purposes ?? []).map(p => p === 'Other' ? en(trip.purpose_other) : p).filter(Boolean).join(', ')
  const c: LetterContent = {
    issue_date: todayStr(), addressee: en(trip.application_office) || en(embassy) || TBC + ' (Embassy / Consulate General)',
    subject: 'Invitation Letter for Business Visit to Thailand',
    traveler: { full_name: en(tr.full_name), nationality: en(tr.nationality), passport_no: en(tr.passport_no), employer: en(tr.employer_name), position: en(tr.position) },
    visit: { arrival: entry ?? '', departure: exit ?? '', duration: durationText(entry, exit), purpose: purposes, activities: en(trip.activities), location: [en(trip.visiting_company), en(trip.visiting_location)].filter(Boolean).join(', '),
      accommodation: en(trip.accommodation), reason: en(trip.purpose_detail), expenses: en(trip.cost_responsibility) },
    body: [], closing: composeClosing(co), signer_name: en(co.signer_name), signer_title: en(co.signer_title),
  }
  c.body = composeBody(c, co)
  return c
}

/** [TO BE CONFIRMED] が残っている項目名を返す */
export function findPlaceholders(c: LetterContent): string[] {
  const out: string[] = []
  const chk = (label: string, s: string | undefined) => { if (!s || s.includes('[TO BE CONFIRMED') || !s.trim()) out.push(label) }
  chk('Addressee', c.addressee); chk('Visitor name', c.traveler.full_name); chk('Passport number', c.traveler.passport_no); chk('Nationality', c.traveler.nationality)
  chk('Signer name', c.signer_name); chk('Signer title', c.signer_title); chk('Subject', c.subject)
  c.body.forEach((p, i) => { if (p.includes('[TO BE CONFIRMED')) out.push('Paragraph ' + (i + 1)) })
  if (!c.visit.arrival) out.push('Planned arrival date'); if (!c.visit.departure) out.push('Planned departure date')
  return out
}

// 標準フォント(WinAnsi)で表せない文字は '?' にする（英文のみ対応）
const clean = (s: string) => s.replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/[–—]/g, '-').replace(/…/g, '...').replace(/[^\x20-\x7E\xA0-\xFF\n]/g, '?')
export const hasNonLatin = (s: string) => /[^\x20-\x7E\xA0-\xFF\n‘’“”–—…]/.test(s)

function wrap(text: string, font: PDFFont, size: number, maxW: number): string[] {
  const lines: string[] = []
  for (const para of clean(text).split('\n')) {
    let line = ''
    for (const w of para.split(/\s+/).filter(Boolean)) {
      const t = line ? line + ' ' + w : w
      if (font.widthOfTextAtSize(t, size) <= maxW) line = t
      else { if (line) lines.push(line); line = w }
    }
    lines.push(line)
  }
  return lines
}

async function embed(doc: PDFDocument, b: Uint8Array | null) {
  if (!b || b.length < 8) return null
  try { return b[0] === 0x89 && b[1] === 0x50 ? await doc.embedPng(b) : await doc.embedJpg(b) } catch { return null }
}

export type LetterImages = { logo: Uint8Array | null; stamp: Uint8Array | null; signature: Uint8Array | null }

export async function makeLetterPdf(c: LetterContent, co: CompanySnap, imgs: LetterImages, draft = false): Promise<Uint8Array> {
  const doc = await PDFDocument.create()
  const F = await doc.embedFont(StandardFonts.Helvetica); const B = await doc.embedFont(StandardFonts.HelveticaBold)
  const logo = await embed(doc, imgs.logo); const stamp = await embed(doc, imgs.stamp); const sig = await embed(doc, imgs.signature)
  const W = 595.28, H = 841.89, M = 56, CW = W - 2 * M
  let page: PDFPage = doc.addPage([W, H]); let y = H - M
  const gray = rgb(0.4, 0.4, 0.4), black = rgb(0.08, 0.08, 0.08)
  const ensure = (h: number) => { if (y - h < M + 20) { page = doc.addPage([W, H]); y = H - M } }
  const text = (s: string, x: number, size: number, font: PDFFont = F, color = black) => { page.drawText(clean(s), { x, y, size, font, color }) }
  const para = (s: string, size = 10.5, font: PDFFont = F, gap = 8, x = M, w = CW) => { const ls = wrap(s, font, size, w); for (const l of ls) { ensure(size + 4); text(l, x, size, font); y -= size + 3.5 } y -= gap }

  // Letterhead
  const hx = logo ? M + 62 : M
  if (logo) { const d = logo.scale(Math.min(52 / logo.height, 56 / logo.width)); page.drawImage(logo, { x: M, y: y - d.height + 4, width: d.width, height: d.height }) }
  text(en(co.name_en), hx, 13, B); y -= 15
  for (const l of wrap(en(co.addr_en), F, 9, W - M - hx)) { text(l, hx, 9, F, gray); y -= 11 }
  const cl = [en(co.phone) && 'Tel: ' + en(co.phone), en(co.email) && 'Email: ' + en(co.email)].filter(Boolean).join('   ')
  if (cl) { text(cl, hx, 9, F, gray); y -= 11 }
  y -= 4; page.drawLine({ start: { x: M, y }, end: { x: W - M, y }, thickness: 0.8, color: rgb(0.6, 0.6, 0.6) }); y -= 20
  if (draft) page.drawText('DRAFT - NOT ISSUED', { x: 150, y: H / 2, size: 44, font: B, color: rgb(0.85, 0.85, 0.85), rotate: degrees(35) })

  // Ref / Date
  text('Ref. No.: ' + (c.letter_no || '(assigned on issue)'), M, 10.5, B)
  const dt = 'Date: ' + longDate(c.issue_date); page.drawText(clean(dt), { x: W - M - F.widthOfTextAtSize(clean(dt), 10.5), y, size: 10.5, font: F, color: black }); y -= 22
  para(c.addressee, 10.5, F, 12)
  para('Subject: ' + c.subject, 11, B, 10)
  para('Dear Sir / Madam,', 10.5, F, 8)

  // Visitor details
  const rows: [string, string][] = [['Visitor\'s full name', c.traveler.full_name], ['Nationality', c.traveler.nationality], ['Passport number', c.traveler.passport_no], ['Employer / company', c.traveler.employer], ['Position', c.traveler.position],
    ['Planned arrival date', c.visit.arrival ? longDate(c.visit.arrival) : ''], ['Planned departure date', c.visit.departure ? longDate(c.visit.departure) : ''], ['Duration of stay', c.visit.duration], ['Purpose of visit', c.visit.purpose], ['Visiting company / location', c.visit.location]]
  for (const [k, val] of rows) {
    if (!val) continue
    const ls = wrap(val, F, 10, CW - 150); ensure(ls.length * 13 + 4)
    text(k, M, 10, B, gray); for (const l of ls) { text(l, M + 150, 10); y -= 13 }
    y -= 2
  }
  y -= 8
  for (const p of c.body) para(p)
  para(c.closing, 10.5, F, 14)

  // Signature block
  ensure(150)
  para('Yours faithfully,', 10.5, F, 4)
  const top = y
  if (sig) { const d = sig.scale(Math.min(44 / sig.height, 150 / sig.width)); page.drawImage(sig, { x: M, y: top - d.height - 4, width: d.width, height: d.height }) }
  if (stamp) { const d = stamp.scale(Math.min(72 / stamp.height, 72 / stamp.width)); page.drawImage(stamp, { x: M + 170, y: top - d.height + 6, width: d.width, height: d.height, opacity: 0.9 }) }
  y -= 62
  page.drawLine({ start: { x: M, y: y + 16 }, end: { x: M + 160, y: y + 16 }, thickness: 0.6, color: gray })
  text(en(c.signer_name), M, 10.5, B); y -= 13
  text(en(c.signer_title), M, 10); y -= 13
  text(en(co.name_en), M, 10); y -= 13

  const pages = doc.getPages()
  pages.forEach((p, i) => {
    const s = clean((c.letter_no ? c.letter_no + '   ' : '') + 'Page ' + (i + 1) + ' of ' + pages.length)
    p.drawText(s, { x: W / 2 - F.widthOfTextAtSize(s, 8) / 2, y: 28, size: 8, font: F, color: gray })
  })
  return await doc.save()
}
