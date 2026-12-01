// DB行 ⇔ 書類生成用モデルの変換と取得
import type { SupabaseClient } from '@supabase/supabase-js'
import { type Company, type Employee, type Pay, type PayRow, type SsoParams, ZERO_PAY, type MonthInfo } from './types'
import { totalIncome } from './calc'

export interface MonthRow { id: string; ym: string; period_start: string; period_end: string; pay_date: string; pnd_due: string | null; sso_due: string | null; is_sample: boolean; status: 'draft' | 'finalized' }
export interface RecordRow extends Pay { id: string; month_id: string; employee_id: string; note: string | null }
export interface SettingRow { id: number; key: string; value: number; effective_from: string; note: string | null; changed_at: string }
export interface DocRow { id: string; month_id: string; doc_type: string; employee_code: string | null; version: number; file_path: string; file_name: string; is_latest: boolean; review_status: string; filed_at: string | null; paid_at: string | null; note: string | null; created_at: string }

export const PAY_KEYS = Object.keys(ZERO_PAY) as (keyof Pay)[]
const num = (v: unknown) => Number(v) || 0
export const toPay = (r: Partial<Record<keyof Pay, unknown>>): Pay => { const p = { ...ZERO_PAY }; for (const k of PAY_KEYS) p[k] = num(r[k]); return p }
export const monthInfo = (m: MonthRow): MonthInfo => ({ ym: m.ym, pay_date: m.pay_date, period_start: m.period_start, period_end: m.period_end })

/** 基準日(給与支給日)時点で有効な社会保険パラメータ（設定値の履歴から選ぶ。固定値は持たない） */
export function ssoParamsAt(settings: SettingRow[], date: string): SsoParams {
  const pick = (key: string) => settings.filter(s => s.key === key && s.effective_from <= date).sort((a, b) => b.effective_from.localeCompare(a.effective_from) || b.id - a.id)[0]?.value
  return { rate_pct: pick('sso_rate_pct') ?? NaN, wage_min: pick('sso_wage_min') ?? NaN, wage_max: pick('sso_wage_max') ?? NaN }
}

export async function loadRows(sb: SupabaseClient, month: MonthRow): Promise<PayRow[]> {
  const year = month.ym.slice(0, 4)
  const [emps, recs, yrMonths] = await Promise.all([
    sb.from('payroll_employees').select('*'),
    sb.from('payroll_records').select('*').eq('month_id', month.id),
    sb.from('payroll_months').select('id,ym').gte('ym', `${year}-01`).lte('ym', month.ym),
  ])
  if (emps.error) throw new Error(emps.error.message)
  if (recs.error) throw new Error(recs.error.message)
  const ids = (yrMonths.data ?? []).map(m => m.id)
  const ytdRecs = ids.length ? await sb.from('payroll_records').select('*').in('month_id', ids) : { data: [] as RecordRow[], error: null }
  if (ytdRecs.error) throw new Error(ytdRecs.error.message)
  const empMap = new Map((emps.data ?? []).map(e => [e.id as string, e as unknown as Employee]))
  const rows: PayRow[] = []
  for (const r of recs.data ?? []) {
    const emp = empMap.get(r.employee_id); if (!emp) continue
    const mine = (ytdRecs.data ?? []).filter(x => x.employee_id === r.employee_id).map(x => toPay(x))
    const sum = (f: (p: Pay) => number) => Math.round(mine.reduce((s, p) => s + f(p), 0) * 100) / 100
    rows.push({ emp, pay: toPay(r), ytd: { income: sum(totalIncome), tax: sum(p => p.income_tax), sso: sum(p => p.emp_sso), prov: sum(p => p.prov_fund), ewf: sum(p => p.ewf) } })
  }
  return rows.sort((a, b) => a.emp.code.localeCompare(b.emp.code))
}

export function toCompany(r: Record<string, unknown>): Company & { addr_en: string } {
  const g = (k: string) => String(r[k] ?? '')
  return {
    name_th: g('name_th'), name_en: g('name_en'), addr_en: g('addr_en'), tax_id: g('tax_id'), branch_no: g('branch_no'),
    building: g('building'), room_no: g('room_no'), floor: g('floor'), village: g('village'), house_no: g('house_no'), moo: g('moo'), soi: g('soi'), road: g('road'),
    tambon: g('tambon'), amphoe: g('amphoe'), province: g('province'), postcode: g('postcode'), phone: g('phone'),
    sso_account_no: g('sso_account_no'), sso_branch_no: g('sso_branch_no'), sso_branch_name: g('sso_branch_name'), sso_rate_pct: 0,
  }
}

export async function loadAssets() {
  const get = async (u: string) => new Uint8Array(await (await fetch(u)).arrayBuffer())
  const [thai400, thai700, latin400, latin700, pndTemplate] = await Promise.all([
    get('/fonts/sarabun-thai-400-normal.ttf'), get('/fonts/sarabun-thai-700-normal.ttf'),
    get('/fonts/sarabun-latin-400-normal.ttf'), get('/fonts/sarabun-latin-700-normal.ttf'), get('/forms/pnd1-template.pdf'),
  ])
  return { fonts: { thai400, thai700, latin400, latin700 }, pndTemplate }
}
