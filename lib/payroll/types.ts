// 給与・税務・社会保険書類の入力モデル（DBの行を書類生成用に整形したもの）
export interface Company {
  name_th: string; name_en: string
  tax_id: string               // 13桁（ハイフン無し）
  branch_no: string            // 例: 00000
  building: string; room_no: string; floor: string; village: string  // 建物名・部屋番号・階・村名
  house_no: string; moo: string; soi: string; road: string
  tambon: string; amphoe: string; province: string; postcode: string; phone: string
  sso_account_no: string       // 社会保険 口座番号（10桁等）
  sso_branch_no: string        // 社会保険 支店番号
  sso_branch_name: string
  sso_rate_pct: number         // 参考表示用（実計算は payroll_settings の履歴値）
}

export interface Employee {
  id: string; code: string
  title_th: string             // นาย / นางสาว / นาง
  name_th: string; name_en: string
  department: string; position: string
  hire_date: string | null
  national_id: string          // 13桁 (機微)
  tax_id: string               // 13桁 (機微)
  sso_no: string               // 社会保険番号 (機微)
  bank_name: string; bank_account: string  // (機微)
  sso_registered: boolean
  user_email: string | null // 本人の給与明細閲覧用ログインメール
  base_salary: number // 月額基本給(満額)。初月日割り等で当月basicと異なる場合の翌月複製元
  status: 'active' | 'inactive'
}

export interface Pay {
  basic: number
  ot1_hrs: number; ot1: number; ot15_hrs: number; ot15: number; ot2_hrs: number; ot2: number; ot3_hrs: number; ot3: number
  bonus: number; attendance: number; skill: number; food: number; gasoline: number; telephone: number
  accommodation: number; shift: number; other_income: number
  income_tax: number; emp_sso: number; prov_fund: number; student_loan: number; late: number; ewf: number; other_ded: number
  er_sso: number              // 会社負担（従業員の給与控除とは別管理）
}

export interface PayRow { emp: Employee; pay: Pay; ytd: { income: number; tax: number; sso: number; prov: number; ewf: number } }

export interface MonthInfo {
  ym: string                  // YYYY-MM
  pay_date: string            // YYYY-MM-DD 給与支給日
  period_start: string; period_end: string
}

export interface SsoParams { rate_pct: number; wage_min: number; wage_max: number }

export const ZERO_PAY: Pay = {
  basic: 0, ot1_hrs: 0, ot1: 0, ot15_hrs: 0, ot15: 0, ot2_hrs: 0, ot2: 0, ot3_hrs: 0, ot3: 0,
  bonus: 0, attendance: 0, skill: 0, food: 0, gasoline: 0, telephone: 0, accommodation: 0, shift: 0, other_income: 0,
  income_tax: 0, emp_sso: 0, prov_fund: 0, student_loan: 0, late: 0, ewf: 0, other_ded: 0, er_sso: 0,
}

export const INCOME_KEYS = ['basic', 'ot1', 'ot15', 'ot2', 'ot3', 'bonus', 'attendance', 'skill', 'food', 'gasoline', 'telephone', 'accommodation', 'shift', 'other_income'] as const
export const DEDUCT_KEYS = ['income_tax', 'emp_sso', 'prov_fund', 'student_loan', 'late', 'ewf', 'other_ded'] as const
