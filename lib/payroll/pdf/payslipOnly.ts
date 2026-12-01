// 単票(1名分)のPay Slip PDF生成。従業員本人の画面からのダウンロードと、管理画面の個別表示で使用(ロゴ付き)。
import { newCtx, type FontBytes } from './draw'
import { drawPaySlip } from './payslip'
import type { Company, Employee, MonthInfo, Pay, PayRow } from '../types'

export interface SlipData {
  company: { name_th: string; name_en: string }
  month: MonthInfo
  emp: Pick<Employee, 'code' | 'title_th' | 'name_th' | 'name_en' | 'department' | 'position'>
  pay: Pay
  ytd: PayRow['ytd']
}

export async function makePayslipPdf(fonts: FontBytes, d: SlipData, logo?: Uint8Array): Promise<Uint8Array> {
  const ctx = await newCtx(fonts)
  const page = ctx.pdf.addPage([595.32, 841.92])
  const co = { name_th: d.company.name_th, name_en: d.company.name_en } as Company
  const emp = { id: '', ...d.emp, hire_date: null, national_id: '', tax_id: '', sso_no: '', bank_name: '', bank_account: '', sso_registered: true, base_salary: 0, user_email: null, status: 'active' } as Employee
  drawPaySlip(ctx, page, co, d.month, { emp, pay: d.pay, ytd: d.ytd })
  if (logo) {
    const img = await ctx.pdf.embedPng(logo)
    page.drawImage(img, { x: 38, y: 841.92 - 36, width: 26, height: 26 })
  }
  return ctx.pdf.save()
}
