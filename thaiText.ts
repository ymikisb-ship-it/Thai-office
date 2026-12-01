const D = ['', 'หนึ่ง', 'สอง', 'สาม', 'สี่', 'ห้า', 'หก', 'เจ็ด', 'แปด', 'เก้า']
const P = ['', 'สิบ', 'ร้อย', 'พัน', 'หมื่น', 'แสน']
function chunk(n: number): string {
  const s = String(n); let out = ''
  for (let i = 0; i < s.length; i++) {
    const d = Number(s[i]); const pos = s.length - i - 1
    if (d === 0) continue
    if (pos === 1) out += d === 1 ? 'สิบ' : d === 2 ? 'ยี่สิบ' : D[d] + 'สิบ'
    else if (pos === 0) out += (d === 1 && s.length > 1 && Number(s[i - 1]) !== 0) ? 'เอ็ด' : D[d]
    else out += D[d] + P[pos]
  }
  return out
}
export function thaiInt(n: number): string {
  if (n === 0) return 'ศูนย์'
  const parts: string[] = []
  let x = Math.floor(n)
  while (x > 0) { parts.unshift(chunk(x % 1_000_000)); x = Math.floor(x / 1_000_000) }
  return parts.join('ล้าน')
}
/** 金額のタイ語表記: 1750 → หนึ่งพันเจ็ดร้อยห้าสิบบาทถ้วน */
export function thaiBahtText(amount: number): string {
  const cents = Math.round(amount * 100); const b = Math.floor(cents / 100); const s = cents % 100
  return thaiInt(b) + 'บาท' + (s === 0 ? 'ถ้วน' : thaiInt(s) + 'สตางค์')
}
