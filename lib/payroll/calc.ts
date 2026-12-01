import { DEDUCT_KEYS, INCOME_KEYS, type Pay, type SsoParams } from './types'

const r2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100
export const sumKeys = (p: Pay, keys: readonly (keyof Pay)[]) => r2(keys.reduce((s, k) => s + (Number(p[k]) || 0), 0))
export const totalIncome = (p: Pay) => sumKeys(p, INCOME_KEYS)
export const totalDeduction = (p: Pay) => sumKeys(p, DEDUCT_KEYS)
export const netIncome = (p: Pay) => r2(totalIncome(p) - totalDeduction(p))
/** 時間外労働の手当 OT は金額で入力（hrs は表示用） */

/** 社会保険の対象賃金: 実支給額を下限〜上限でクリップ。料率・上下限は設定画面の履歴値を使う（固定値を埋め込まない） */
export function ssoWageBase(totalWage: number, s: SsoParams) {
  if (totalWage <= 0) return 0
  return Math.min(Math.max(totalWage, s.wage_min), s.wage_max)
}
/** 端数処理: 50サタン以上は1バーツに切り上げ、50サタン未満は切り捨て（SSO 1-10 注記4） */
export function ssoContribution(wageBase: number, s: SsoParams) {
  const raw = wageBase * s.rate_pct / 100
  const baht = Math.floor(raw); const satang = Math.round((raw - baht) * 100)
  return satang >= 50 ? baht + 1 : baht
}
