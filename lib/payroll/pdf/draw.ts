// PDF描画ヘルパ: Sarabun(タイ文字/ラテン)を同梱し、fontkitのシェーピング結果(GPOS/GSUB)で1グリフずつ配置する。
// pdf-lib標準のdrawTextはGPOSのマーク位置を無視してタイ語の声調符号が崩れるため、独自に描画する。
import { PDFDocument, PDFFont, PDFName, PDFHexString, PDFPage, rgb, StandardFonts, beginText, endText, setFontAndSize, setTextMatrix, showText, setFillingColor, pushGraphicsState, popGraphicsState, setLineWidth, setStrokingColor, setDashPattern, moveTo, lineTo, stroke, setLineCap } from 'pdf-lib'
import fontkit from '@pdf-lib/fontkit'
import * as fk from '@pdf-lib/fontkit'

type Fk = ReturnType<typeof fk.create>
interface Face { font: PDFFont; fk: Fk; upm: number }
export interface Faces { thai: Face; latin: Face }
export interface FontBytes { thai400: ArrayBuffer | Uint8Array; thai700: ArrayBuffer | Uint8Array; latin400: ArrayBuffer | Uint8Array; latin700: ArrayBuffer | Uint8Array }
export interface Ctx { pdf: PDFDocument; r: Faces; b: Faces }

const isThai = (ch: string) => { const c = ch.codePointAt(0)!; return c >= 0x0e00 && c <= 0x0e7f }

export async function newCtx(fonts: FontBytes, existing?: PDFDocument): Promise<Ctx> {
  const pdf = existing ?? await PDFDocument.create()
  pdf.registerFontkit(fontkit as never)
  const mk = async (bytes: ArrayBuffer | Uint8Array): Promise<Face> => {
    const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes)
    const font = await pdf.embedFont(u8, { subset: false })
    const f = (fontkit as unknown as { create: (b: Uint8Array) => Fk }).create(u8)
    return { font, fk: f, upm: (f as unknown as { unitsPerEm: number }).unitsPerEm }
  }
  return {
    pdf,
    r: { thai: await mk(fonts.thai400), latin: await mk(fonts.latin400) },
    b: { thai: await mk(fonts.thai700), latin: await mk(fonts.latin700) },
  }
}

interface Run { face: Face; text: string }
function split(faces: Faces, text: string): Run[] {
  const runs: Run[] = []
  for (const ch of text) {
    // 結合文字(声調符号など)は直前のランに付ける。スペース・数字は直前のランに合わせる
    const th = isThai(ch)
    const face = th ? faces.thai : faces.latin
    const last = runs[runs.length - 1]
    if (last && (last.face === face || (!th && (ch === ' ' ) && last.face === faces.thai) )) last.text += ch
    else runs.push({ face, text: ch })
  }
  return runs
}

interface G { id: number; x: number; y: number; face: Face; adv: number }
function shape(faces: Faces, text: string, size: number): { glyphs: G[]; width: number } {
  const glyphs: G[] = []
  let x = 0
  for (const run of split(faces, text)) {
    const f = run.face
    const gr = (f.fk as unknown as { layout: (s: string) => { glyphs: { id: number }[]; positions: { xAdvance: number; xOffset: number; yOffset: number }[] } }).layout(run.text)
    const k = size / f.upm
    gr.glyphs.forEach((g, i) => {
      const p = gr.positions[i]
      glyphs.push({ id: g.id, x: x + p.xOffset * k, y: p.yOffset * k, face: f, adv: p.xAdvance * k })
      x += p.xAdvance * k
    })
  }
  return { glyphs, width: x }
}

export function textWidth(ctx: Ctx, text: string, size: number, bold = false) {
  return shape(bold ? ctx.b : ctx.r, text, size).width
}

export interface TOpts { size?: number; bold?: boolean; align?: 'l' | 'r' | 'c'; color?: [number, number, number]; w?: number }

/** (x, top) は原本(pdfplumber)の座標系＝ページ左上原点・文字ボックス上端。baseline は top + size*0.80 とする */
export function T(ctx: Ctx, page: PDFPage, text: string, x: number, top: number, o: TOpts = {}) {
  if (text == null || text === '') return
  const size = o.size ?? 9
  const faces = o.bold ? ctx.b : ctx.r
  const { glyphs, width } = shape(faces, text, size)
  let x0 = x
  if (o.align === 'r') x0 = x - width
  else if (o.align === 'c') x0 = x - width / 2
  const H = page.getHeight()
  const base = H - (top + size * 0.8)
  const col = o.color ?? [0, 0, 0]
  const keyOf = new Map<PDFFont, PDFName>()
  const ops = [pushGraphicsState(), setFillingColor(rgb(col[0], col[1], col[2]))]
  for (const g of glyphs) {
    let key = keyOf.get(g.face.font)
    if (!key) { key = page.node.newFontDictionary(g.face.font.name, g.face.font.ref); keyOf.set(g.face.font, key) }
    ops.push(beginText(), setFontAndSize(key, size), setTextMatrix(1, 0, 0, 1, x0 + g.x, base + g.y), showText(PDFHexString.of(g.id.toString(16).padStart(4, '0'))), endText())
  }
  ops.push(popGraphicsState())
  page.pushOperators(...ops)
}

export function hline(page: PDFPage, x1: number, x2: number, top: number, o: { w?: number; dash?: number[]; color?: [number, number, number] } = {}) {
  const H = page.getHeight(); const y = H - top
  const c = o.color ?? [0, 0, 0]
  page.pushOperators(pushGraphicsState(), setStrokingColor(rgb(c[0], c[1], c[2])), setLineWidth(o.w ?? 0.5), ...(o.dash ? [setDashPattern(o.dash, 0)] : []), moveTo(x1, y), lineTo(x2, y), stroke(), popGraphicsState())
}
export function vline(page: PDFPage, x: number, top1: number, top2: number, o: { w?: number; dash?: number[] } = {}) {
  const H = page.getHeight()
  page.pushOperators(pushGraphicsState(), setLineWidth(o.w ?? 0.5), ...(o.dash ? [setDashPattern(o.dash, 0)] : []), moveTo(x, H - top1), lineTo(x, H - top2), stroke(), popGraphicsState())
}
export function box(page: PDFPage, x: number, top: number, w: number, h: number, o: { lw?: number; fill?: [number, number, number] } = {}) {
  const H = page.getHeight()
  page.drawRectangle({ x, y: H - top - h, width: w, height: h, borderWidth: o.lw ?? 0.6, borderColor: rgb(0, 0, 0), color: o.fill ? rgb(...o.fill) : undefined })
}
export function check(page: PDFPage, x: number, top: number, s = 8) {
  const H = page.getHeight()
  page.pushOperators(pushGraphicsState(), setLineWidth(1), setLineCap(1), moveTo(x + s * 0.15, H - top - s * 0.55), lineTo(x + s * 0.4, H - top - s * 0.85), lineTo(x + s * 0.9, H - top - s * 0.1), stroke(), popGraphicsState())
}

export const money = (n: number, d = 2) => (Math.round((n + Number.EPSILON) * 10 ** d) / 10 ** d).toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d })
export { StandardFonts }
