'use client'
// Audit Documents: 監査対応資料17種のExcel/PDF出力。画面と同じ集計（RPC・仕訳）から作成する。管理者のみ。
// PDFは英語表記（日本語は表示できない文字として「?」になります）。Excelは日本語もそのまま出力します。
import { useCallback, useEffect, useState } from 'react'
import { createBrowserClient } from '@/lib/supabase/client'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'

type SB = ReturnType<typeof createBrowserClient>
type Flash = (t: 'ok' | 'err', s: string) => void
type Cell = string | number | null
type Rec = Record<string, unknown>
type Section = { title?: string; cols: string[]; rows: Cell[][]; num?: number[]; notes?: string[] }
type Doc = { no: number; title: string; file: string; sections: Section[] }
type Period = { fiscal_year: number; start_date: string; end_date: string; status: string }
type Meta = { fy: string; from: string; to: string; at: string }

const s = (v: unknown) => v === null || v === undefined ? '' : String(v)
const n = (v: unknown) => Number(v ?? 0)
const r2 = (v: number) => Math.round(v * 100) / 100
const ymd = (d: Date) => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0')
const nowStr = () => { const d = new Date(); return ymd(d) + ' ' + String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0') }
const fmt = (v: Cell) => typeof v === 'number' ? v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : s(v)
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const TYPE_EN: Record<string, string> = { expense_accrual: 'Expense accrual', expense_payment: 'Expense payment', payroll: 'Payroll', funding: 'Head office funding', bank_fee: 'Bank fee', salary_payment: 'Salary payment', manual: 'Manual', adjustment: 'Adjustment' }
const JP: [string, string][] = [['給与・手当（遅刻控除後）', 'Salaries (net of late deduction)'], ['SSO（従業員＋会社）', 'SSO (employee + employer)'], ['積立金・ローン・その他控除', 'Provident fund / loans / other deductions'], ['未払給与（手取り）', 'Net pay payable'],
  ['PND1 源泉所得税', 'PND1 withholding tax'], ['会社負担SSO', 'Employer SSO'], ['資金受入（売上ではない）', 'Head office funding (not revenue)'], ['送金手数料（途中控除分）', 'Remittance fee deducted'], ['親会社からの資金受入', 'Head office funding'], ['親会社からの入金', 'Receipt from head office'],
  ['当期損益を累積損益へ振替', 'Current result to accumulated balance'], ['決算整理', 'Adjustment'], ['決算振替（損益→累積損益）', 'Year-end closing entry (P&L to accumulated balance)'], ['決算振替', 'Closing entry'], ['源泉徴収税(WHT)', 'Withholding tax (WHT)'],
  ['経費計上', 'Expense accrual'], ['経費支払', 'Expense payment'], ['給与支払', 'Salary payment'], ['銀行手数料', 'Bank fee'], ['減価償却', 'Depreciation'], ['給与', 'Payroll'], ['手入力', 'Manual'], ['銀行振込', 'Bank transfer'], ['現金', 'Cash'], ['個人立替', 'Personal advance'], ['支払済', 'Paid'], ['未払', 'Unpaid']]
const en = (v: unknown) => { let t = s(v); for (const [a, b] of JP) t = t.split(a).join(b); return t }
const inRange = (d: unknown, from: string, to: string) => { const x = s(d).slice(0, 10); return x >= from && x <= to }

async function all(sb: SB, table: string): Promise<Rec[]> {
  const out: Rec[] = []
  for (let i = 0; ; i += 1000) {
    const { data, error } = await sb.from(table).select('*').order('id', { ascending: true }).range(i, i + 999)
    if (error) throw new Error(table + ': ' + error.message)
    const d = (data ?? []) as unknown as Rec[]
    out.push(...d)
    if (d.length < 1000) break
  }
  return out
}
// 任意テーブルの行から、読める列（UUID・オブジェクト・更新情報を除く）を自動で選ぶ
function dyn(rows: Rec[], skip: string[] = [], extra?: { head?: string; vals?: (r: Rec) => Cell }): Section {
  const keys: string[] = []
  rows.forEach(r => Object.keys(r).forEach(k => { if (!keys.includes(k)) keys.push(k) }))
  const use = keys.filter(k => !skip.includes(k) && !/^(created_at|updated_at|created_by|updated_by)$/.test(k) && rows.every(r => { const v = r[k]; return v === null || v === undefined || (typeof v !== 'object' && !(typeof v === 'string' && UUID.test(v))) }) && rows.some(r => r[k] !== null && r[k] !== undefined && r[k] !== ''))
  const numIdx: number[] = []
  const off = extra ? 1 : 0
  use.forEach((k, i) => { if (rows.some(r => typeof r[k] === 'number')) numIdx.push(i + off) })
  return { cols: (extra ? [extra.head ?? ''] : []).concat(use), rows: rows.map(r => (extra && extra.vals ? [extra.vals(r)] : []).concat(use.map(k => { const v = r[k]; return typeof v === 'number' ? v : typeof v === 'boolean' ? (v ? 'Y' : 'N') : en(v) }))), num: numIdx }
}

async function build(sb: SB, from: string, to: string): Promise<Doc[]> {
  const [J, L, A, EX, FT, BT, BA, BR, PM, PR, WE] = await Promise.all([all(sb, 'acc_journals'), all(sb, 'acc_lines'), all(sb, 'acc_accounts'), all(sb, 'expenses'), all(sb, 'fund_transfers'), all(sb, 'bank_transactions'), all(sb, 'bank_accounts'), all(sb, 'bank_reconciliations'), all(sb, 'payroll_months'), all(sb, 'payroll_records'), all(sb, 'wht_entries')])
  const [tbR, cumR, faR] = await Promise.all([sb.rpc('acc_trial_balance', { p_from: from, p_to: to }), sb.rpc('acc_trial_balance', { p_from: '2000-01-01', p_to: to }), sb.rpc('acc_fa_schedule', { p_from: from, p_to: to })])
  if (tbR.error) throw new Error(tbR.error.message)
  if (cumR.error) throw new Error(cumR.error.message)
  if (faR.error) throw new Error(faR.error.message)
  type TBR = { code: string; name_en: string; name_ja: string; type: string; normal_side: string; open_net: number; debit: number; credit: number; cdebit: number; ccredit: number; close_net: number }
  const tb = (tbR.data as unknown as { rows: TBR[] }).rows
  const cum = (cumR.data as unknown as { rows: TBR[] }).rows
  const fa = faR.data as unknown as { rows: Rec[]; gl_cost: number; gl_acc_dep: number }
  const acc = new Map<string, Rec>(A.map(a => [s(a.id), a] as [string, Rec]))
  const jm = new Map<string, Rec>(J.map(j => [s(j.id), j] as [string, Rec]))
  const bank = new Map<string, string>(BA.map(b => [s(b.id), s(b.name)] as [string, string]))
  const posted = J.filter(j => j.status === 'posted')
  // 仕訳明細（有効な仕訳のみ）を勘定科目ごとに集計用に展開
  const lines = L.map(l => ({ l, j: jm.get(s(l.journal_id)), a: acc.get(s(l.account_id)) })).filter(x => x.j && x.a) as { l: Rec; j: Rec; a: Rec }[]
  const jnoBy = new Map<string, string[]>()
  posted.forEach(j => { const k = s(j.source_ref); if (k) { const a = jnoBy.get(k) ?? []; a.push(s(j.journal_no)); jnoBy.set(k, a) } })

  const glSection = (codes?: string[]): Section => {
    const rows: Cell[][] = []
    const accs = A.filter(a => !codes || codes.includes(s(a.code))).sort((x, y) => s(x.code).localeCompare(s(y.code)))
    for (const a of accs) {
      const ls = lines.filter(x => s(x.a.id) === s(a.id) && x.j.status === 'posted' && s(x.j.entry_date) <= to).sort((p, q) => (s(p.j.entry_date) + s(p.j.journal_no) + String(1000 + n(p.l.line_no))).localeCompare(s(q.j.entry_date) + s(q.j.journal_no) + String(1000 + n(q.l.line_no))))
      const sign = a.normal_side === 'debit' ? 1 : -1
      let bal = ls.filter(x => s(x.j.entry_date) < from).reduce((t, x) => t + n(x.l.debit) - n(x.l.credit), 0)
      const inr = ls.filter(x => s(x.j.entry_date) >= from)
      if (bal === 0 && inr.length === 0) continue
      const acct = s(a.code) + ' ' + s(a.name_en)
      rows.push([acct, from, '', '', 'Opening balance', '', null, null, r2(bal * sign)])
      for (const x of inr) { bal += n(x.l.debit) - n(x.l.credit); rows.push([acct, s(x.j.entry_date), s(x.j.journal_no), TYPE_EN[s(x.j.source_type)] ?? s(x.j.source_type), en(x.j.description) + (x.l.memo ? ' / ' + en(x.l.memo) : ''), '', n(x.l.debit), n(x.l.credit), r2(bal * sign)]) }
      rows.push([acct, to, '', '', 'Closing balance', '', inr.reduce((t, x) => t + n(x.l.debit), 0), inr.reduce((t, x) => t + n(x.l.credit), 0), r2(bal * sign)])
    }
    return { cols: ['Account', 'Date', 'Journal No', 'Type', 'Description', '', 'Debit', 'Credit', 'Balance'], rows, num: [6, 7, 8], notes: ['Balance is shown on the normal balance side of each account.'] }
  }
  const docs: Doc[] = []
  const add = (no: number, title: string, sections: Section[]) => docs.push({ no, title, file: String(no).padStart(2, '0') + '_' + title.replace(/[^A-Za-z0-9]+/g, '_'), sections })

  add(1, 'General Ledger', [glSection()])
  // 2 Journal Entries
  const jl: Cell[][] = []
  J.filter(j => inRange(j.entry_date, from, to)).sort((a, b) => (s(a.entry_date) + s(a.journal_no)).localeCompare(s(b.entry_date) + s(b.journal_no))).forEach(j => {
    lines.filter(x => s(x.j.id) === s(j.id)).sort((p, q) => n(p.l.line_no) - n(q.l.line_no)).forEach(x => jl.push([s(j.journal_no), s(j.entry_date), TYPE_EN[s(j.source_type)] ?? s(j.source_type), en(j.description), s(x.a.code) + ' ' + s(x.a.name_en), n(x.l.debit), n(x.l.credit), en(x.l.memo), j.status === 'posted' ? 'Posted' : 'VOID', j.edited ? 'Edited' : '', j.needs_review ? 'Review' : '']))
  })
  add(2, 'Journal Entries', [{ cols: ['Journal No', 'Date', 'Type', 'Description', 'Account', 'Debit', 'Credit', 'Memo', 'Status', 'Edited', 'Review'], rows: jl, num: [5, 6], notes: ['Void journals are listed with status VOID and are excluded from all reports.'] }])
  // 3 TB
  const tbRows = tb.filter(r => r.open_net !== 0 || r.debit !== 0 || r.credit !== 0)
  const cd = (r: TBR) => r.close_net > 0 ? r.close_net : 0, cc = (r: TBR) => r.close_net < 0 ? -r.close_net : 0
  add(3, 'Trial Balance', [{ cols: ['Code', 'Account', 'Opening (Dr-Cr)', 'Debit', 'Credit', 'Closing Dr', 'Closing Cr'], rows: tbRows.map(r => [r.code, r.name_en, r.open_net, r.debit, r.credit, cd(r), cc(r)] as Cell[]).concat([['', 'Total', null, r2(tbRows.reduce((t, r) => t + r.debit, 0)), r2(tbRows.reduce((t, r) => t + r.credit, 0)), r2(tbRows.reduce((t, r) => t + cd(r), 0)), r2(tbRows.reduce((t, r) => t + cc(r), 0))]]), num: [2, 3, 4, 5, 6] }])
  // 4 PL
  const pa = (r: TBR) => r.type === 'revenue' ? (r.credit - r.ccredit) - (r.debit - r.cdebit) : (r.debit - r.cdebit) - (r.credit - r.ccredit)
  const rev = tb.filter(r => r.type === 'revenue' && pa(r) !== 0), exp = tb.filter(r => r.type === 'expense' && pa(r) !== 0)
  const rt = r2(rev.reduce((t, r) => t + pa(r), 0)), et = r2(exp.reduce((t, r) => t + pa(r), 0))
  add(4, 'Profit and Loss Statement', [{ cols: ['Section', 'Code', 'Account', 'Amount'], rows: ([] as Cell[][]).concat(rev.map(r => ['Revenue', r.code, r.name_en, pa(r)] as Cell[]), [['Revenue', '', 'Total revenue', rt]], exp.map(r => ['Expenses', r.code, r.name_en, pa(r)] as Cell[]), [['Expenses', '', 'Total expenses', et], ['Result', '', 'Net result for the period (revenue - expenses)', r2(rt - et)]]), num: [3], notes: ['Head office funding is not revenue. Year-end closing entries are excluded.'] }])
  // 5 BS
  const ass = cum.filter(r => r.type === 'asset' && r.close_net !== 0), lia = cum.filter(r => r.type === 'liability' && r.close_net !== 0), eqt = cum.filter(r => r.type === 'equity' && r.close_net !== 0)
  const bs = (r: TBR) => r.normal_side === 'debit' ? r.close_net : -r.close_net
  const res = r2(cum.filter(r => r.type === 'revenue').reduce((t, r) => t - r.close_net, 0) - cum.filter(r => r.type === 'expense').reduce((t, r) => t + r.close_net, 0))
  const aT = r2(ass.reduce((t, r) => t + r.close_net, 0)), lT = r2(lia.reduce((t, r) => t + bs(r), 0)), eT = r2(eqt.reduce((t, r) => t + bs(r), 0) + res)
  add(5, 'Balance Sheet', [{ cols: ['Section', 'Code', 'Account', 'Amount'], rows: ([] as Cell[][]).concat(ass.map(r => ['Assets', r.code, r.name_en, r.close_net] as Cell[]), [['Assets', '', 'Total assets', aT]], lia.map(r => ['Liabilities', r.code, r.name_en, bs(r)] as Cell[]), [['Liabilities', '', 'Total liabilities', lT]],
    eqt.map(r => ['Funding / equity', r.code, r.name_en, bs(r)] as Cell[]), [['Funding / equity', '', 'Current result (not yet closed)', res], ['Funding / equity', '', 'Total funding / equity', eT], ['Check', '', 'Assets - (Liabilities + Equity) [must be 0.00]', r2(aT - lT - eT)]]), num: [3], notes: ['As of ' + to + ' (cumulative from the start of records). Classification of head office funding is pending local CPA confirmation.'] }])
  // 6 Bank Reconciliation
  const brs = dyn(BR.filter(r => inRange(r.as_of, from, to)), [], { head: 'Account', vals: r => bank.get(s(r.bank_account_id)) ?? '' })
  add(6, 'Bank Reconciliation', [brs.rows.length ? brs : { cols: ['Account', 'As of', 'Statement balance', 'Book balance', 'Difference'], rows: [], notes: ['No reconciliation recorded in this period.'] }, { cols: ['Account', 'Kind', 'Book balance (per bank transactions)'], rows: BA.map(b => [s(b.name), s(b.kind), r2(BT.filter(t => s(t.bank_account_id) === s(b.id) && t.status === 'posted' && s(t.tx_date) <= to).reduce((t, x) => t + (x.direction === 'in' ? 1 : -1) * n(x.amount_thb), n(b.opening_balance)))] as Cell[]), num: [2] }])
  // 7 Expense details
  const ex = EX.filter(e => inRange(e.expense_date, from, to)).sort((a, b) => s(a.expense_date).localeCompare(s(b.expense_date)))
  const exs = dyn(ex, [], { head: 'Journal No', vals: e => (jnoBy.get(s(e.id)) ?? []).join(', ') })
  add(7, 'Expense Details', [{ ...exs, notes: ['Total: ' + fmt(r2(ex.reduce((t, e) => t + n(e.amount_thb), 0))) + ' THB (' + ex.length + ' items)'] }])
  // 8 Fixed Asset Register
  const far = fa.rows
  const fcols = ['Asset No', 'Name', 'Category', 'Acquired', 'Cost', 'Salvage', 'Life (months)', 'Method', 'Dep. start', 'Status', 'Opening acc. dep.', 'Period dep.', 'Closing acc. dep.', 'Book value']
  const tc = r2(far.reduce((t, r) => t + n(r.cost), 0)), ta = r2(far.reduce((t, r) => t + n(r.closing_acc_dep), 0))
  add(8, 'Fixed Asset Register', [{ cols: fcols, rows: far.map(r => [s(r.asset_no), s(r.name), s(r.category), s(r.acquired_date), n(r.cost), n(r.salvage), n(r.life_months), r.method === 'none' ? 'None' : 'Straight-line', s(r.dep_start_date), r.status === 'in_use' ? 'In use' : 'Disposed ' + s(r.disposed_date), n(r.opening_acc_dep), n(r.period_dep), n(r.closing_acc_dep), n(r.book_value)] as Cell[]), num: [4, 5, 6, 10, 11, 12, 13],
    notes: ['Register cost ' + fmt(tc) + ' vs GL 1100 ' + fmt(n(fa.gl_cost)) + ' (difference ' + fmt(r2(n(fa.gl_cost) - tc)) + ')', 'Register accumulated depreciation ' + fmt(ta) + ' vs GL 1110 ' + fmt(n(fa.gl_acc_dep)) + ' (difference ' + fmt(r2(n(fa.gl_acc_dep) - ta)) + ')', 'Capitalization threshold, useful life and method are pending local CPA confirmation.'] }])
  // 9 Depreciation schedule
  const dr: Cell[][] = []
  far.forEach(r => ((r.months ?? []) as { ym: string; dep: number }[]).forEach(m => dr.push([s(r.asset_no), s(r.name), m.ym, n(m.dep)])))
  add(9, 'Depreciation Schedule', [{ cols: ['Asset No', 'Name', 'Month', 'Depreciation'], rows: dr.concat([['', 'Total', '', r2(dr.reduce((t, r) => t + n(r[3]), 0))]]), num: [3] }])
  // 10 AP details
  const ap = EX.filter(e => s(e.expense_date) <= to && (s(e.payment_status) !== '支払済' || s(e.payment_date) > to) && n(e.amount_thb) > 0).sort((a, b) => s(a.expense_date).localeCompare(s(b.expense_date)))
  const apRows: Cell[][] = ap.map(e => [s(e.expense_date), s(e.vendor), en(e.description), s(e.item_code), n(e.amount_thb), s(e.payment_status) === '支払済' ? 'Paid ' + s(e.payment_date) : 'Unpaid', (jnoBy.get(s(e.id)) ?? []).join(', ')])
  const apGl = cum.find(r => r.code === '2010')
  add(10, 'Accounts Payable Details', [{ cols: ['Expense date', 'Vendor', 'Description', 'Item', 'Amount', 'Status at period end', 'Journal No'], rows: apRows.concat([['', '', 'Total unpaid (from expense records)', '', r2(ap.reduce((t, e) => t + n(e.amount_thb), 0)), '', '']]), num: [4], notes: ['GL 2010 Accounts Payable balance at ' + to + ': ' + fmt(apGl ? -apGl.close_net : 0)] }])
  // 11 Accrued / prepaid
  const gl11 = glSection(['1040', '2020', '2090'])
  add(11, 'Accrued Expenses Details', [{ ...gl11, notes: ['Prepaid expenses (1040), accrued expenses (2020) and other payables (2090).'] }])
  // 12 Funding
  add(12, 'Head Office Funding Details', [dyn(FT.filter(t => !s(t.receipt_date) || s(t.receipt_date) <= to).sort((a, b) => s(a.receipt_date).localeCompare(s(b.receipt_date))), [], { head: 'Journal No', vals: t => (jnoBy.get(s(t.id)) ?? []).join(', ') })])
  // 13-15 Payroll
  const pms = PM.filter(m => !m.is_sample && s(m.ym) >= from.slice(0, 7) && s(m.ym) <= to.slice(0, 7)).sort((a, b) => s(a.ym).localeCompare(s(b.ym)))
  const GROSS = ['basic', 'ot1', 'ot15', 'ot2', 'ot3', 'bonus', 'attendance', 'skill', 'food', 'gasoline', 'telephone', 'accommodation', 'shift', 'other_income']
  const agg = pms.map(m => {
    const rs = PR.filter(r => s(r.month_id) === s(m.id)); const sm = (ks: string[]) => r2(rs.reduce((t, r) => t + ks.reduce((u, k) => u + n(r[k]), 0), 0))
    const gross = sm(GROSS), late = sm(['late']), tax = sm(['income_tax']), es = sm(['emp_sso']), rsso = sm(['er_sso']), oth = sm(['prov_fund', 'student_loan', 'ewf', 'other_ded'])
    return { m, count: rs.length, gross, late, tax, es, rsso, oth, net: r2(gross - late - tax - es - oth) }
  })
  add(13, 'Payroll Summary', [{ cols: ['Month', 'Status', 'Headcount', 'Gross pay', 'Late deduction', 'Income tax', 'Employee SSO', 'Employer SSO', 'Other deductions', 'Net pay'], rows: agg.map(a => [s(a.m.ym), s(a.m.status) === 'finalized' ? 'Finalized' : 'Not finalized', a.count, a.gross, a.late, a.tax, a.es, a.rsso, a.oth, a.net] as Cell[]), num: [2, 3, 4, 5, 6, 7, 8, 9], notes: ['Only finalized months are posted to the journal. Payroll accounting policy is pending local CPA confirmation.'] }])
  add(14, 'Social Security Summary', [{ cols: ['Month', 'Status', 'Employee SSO', 'Employer SSO', 'Total', 'Due date'], rows: agg.map(a => [s(a.m.ym), s(a.m.status) === 'finalized' ? 'Finalized' : 'Not finalized', a.es, a.rsso, r2(a.es + a.rsso), s(a.m.sso_due)] as Cell[]), num: [2, 3, 4] }])
  const wes = WE.filter(w => w.applicable === 'yes')
  add(15, 'Withholding Tax Summary', [{ title: 'PND1 (payroll income tax)', cols: ['Month', 'Status', 'Income tax withheld', 'Due date'], rows: agg.map(a => [s(a.m.ym), s(a.m.status) === 'finalized' ? 'Finalized' : 'Not finalized', a.tax, s(a.m.pnd_due)] as Cell[]), num: [2] }, { title: 'WHT ledger (payments to vendors)', ...dyn(wes) }])
  // 16 Bank transactions
  const bts = BT.filter(t => inRange(t.tx_date, from, to)).sort((a, b) => s(a.tx_date).localeCompare(s(b.tx_date)))
  add(16, 'Bank Transaction Details', [dyn(bts, [], { head: 'Account', vals: t => bank.get(s(t.bank_account_id)) ?? '' })])
  // 17 Supporting documents index
  const sd: Cell[][] = []
  ex.forEach(e => { if (s(e.receipt_path)) sd.push(['Expense receipt', s(e.expense_date), s(e.vendor), n(e.amount_thb), s(e.receipt_no), 'receipts/' + s(e.receipt_path), (jnoBy.get(s(e.id)) ?? []).join(', ')]) })
  FT.filter(t => s(t.evidence_path) && (!s(t.receipt_date) || inRange(t.receipt_date, from, to))).forEach(t => sd.push(['Remittance evidence', s(t.receipt_date), s(t.source_name), n(t.amount_received_thb), '', 'funding-docs/' + s(t.evidence_path), (jnoBy.get(s(t.id)) ?? []).join(', ')]))
  const missing = ex.filter(e => !s(e.receipt_path)).length
  add(17, 'Supporting Documents Index', [{ cols: ['Document type', 'Date', 'Vendor / source', 'Amount', 'Receipt no', 'File (bucket/path)', 'Journal No'], rows: sd, num: [3], notes: [missing + ' expense(s) in this period have no receipt file attached.', 'Files are stored in the application storage and can be opened from the Journal screen (linked evidence).'] }])
  return docs
}

// ---- Excel ----
async function makeXlsx(doc: Doc, m: Meta): Promise<ArrayBuffer> {
  const ExcelJS = (await import('exceljs')).default
  const wb = new ExcelJS.Workbook(); const ws = wb.addWorksheet(doc.title.slice(0, 31))
  ws.addRow([doc.no + '. ' + doc.title]).font = { bold: true, size: 14 }
  ws.addRow(['Fiscal year: ' + m.fy + '   Period: ' + m.from + ' to ' + m.to + '   Generated: ' + m.at])
  ws.addRow(['Representative Office - prepared from system records. Accounting treatment is pending local CPA confirmation.']).font = { italic: true, size: 9 }
  ws.addRow([])
  let maxc = 0
  for (const sec of doc.sections) {
    if (sec.title) ws.addRow([sec.title]).font = { bold: true }
    const h = ws.addRow(sec.cols); h.font = { bold: true }; h.eachCell(c => { c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE2E8F0' } } })
    sec.rows.forEach(r => { const row = ws.addRow(r); (sec.num ?? []).forEach(i => { const c = row.getCell(i + 1); if (typeof c.value === 'number') c.numFmt = '#,##0.00' }) })
    ;(sec.notes ?? []).forEach(t => { ws.addRow([t]).font = { italic: true, size: 9 } })
    ws.addRow([]); maxc = Math.max(maxc, sec.cols.length)
  }
  for (let i = 1; i <= maxc; i++) { let w = 10; ws.getColumn(i).eachCell({ includeEmpty: false }, (c, rn) => { if (rn > 4) w = Math.max(w, Math.min(50, s(c.value).length + 2)) }); ws.getColumn(i).width = w }
  return (await wb.xlsx.writeBuffer()) as unknown as ArrayBuffer
}

// ---- PDF ----
const fontCache: Record<string, Uint8Array> = {}
async function fbytes(u: string) { if (!fontCache[u]) fontCache[u] = new Uint8Array(await (await fetch(u)).arrayBuffer()); return fontCache[u] }
async function makePdf(doc: Doc, m: Meta): Promise<Uint8Array> {
  const { PDFDocument, rgb } = await import('pdf-lib')
  const fontkit = (await import('@pdf-lib/fontkit')).default
  const pdf = await PDFDocument.create(); pdf.registerFontkit(fontkit)
  // 配備済みのSarabunフォント（/fonts/SARABU~1〜4.TTF）から、ラテン通常・ラテン太字・タイ文字を自動判別して使う
  type FK = { hasGlyphForCodePoint(n: number): boolean; postscriptName: string }
  const infos: { bytes: Uint8Array; latin: boolean; thai: boolean; bold: boolean }[] = []
  for (const nm of ['SARABU~1.TTF', 'SARABU~2.TTF', 'SARABU~3.TTF', 'SARABU~4.TTF']) {
    const bytes = await fbytes('/fonts/' + nm); const k = (fontkit as unknown as { create: (b: Uint8Array) => FK }).create(bytes)
    infos.push({ bytes, latin: k.hasGlyphForCodePoint(0x41), thai: k.hasGlyphForCodePoint(0x0E01), bold: /bold/i.test(k.postscriptName) })
  }
  const pick = (f: (i: typeof infos[number]) => boolean) => infos.find(f) ?? infos[0]
  const fl = await pdf.embedFont(pick(i => i.latin && !i.bold).bytes, { subset: true })
  const fb = await pdf.embedFont((infos.find(i => i.latin && i.bold) ?? infos.find(i => i.latin) ?? infos[0]).bytes, { subset: true })
  const ft = await pdf.embedFont(pick(i => i.thai && !i.bold).bytes, { subset: true })
  type F = typeof fl
  const clean = (t: string) => { let o = ''; for (const ch of t) { const c = ch.codePointAt(0) ?? 63; o += (c >= 32 && c < 0x180) || (c >= 0x0E00 && c <= 0x0E7F) ? ch : (c === 0x2013 || c === 0x2014 ? '-' : '?') } return o }
  const runs = (t: string, base: F) => { const out: [F, string][] = []; for (const ch of clean(t)) { const th = (ch.codePointAt(0) ?? 0) >= 0x0E00; const f = th ? ft : base; if (out.length && out[out.length - 1][0] === f) out[out.length - 1][1] += ch; else out.push([f, ch]) } return out }
  const width = (t: string, size: number, base: F) => runs(t, base).reduce((a, [f, x]) => a + f.widthOfTextAtSize(x, size), 0)
  const draw = (pg: ReturnType<typeof pdf.addPage>, t: string, x: number, y: number, size: number, base: F, color = rgb(0, 0, 0)) => { let cx = x; for (const [f, x2] of runs(t, base)) { pg.drawText(x2, { x: cx, y, size, font: f, color }); cx += f.widthOfTextAtSize(x2, size) } }
  const fit = (t: string, w: number, size: number, base: F) => { if (width(t, size, base) <= w) return t; let o = t; while (o.length > 1 && width(o + '...', size, base) > w) o = o.slice(0, -1); return o + '...' }
  const PW = 842, PH = 595, MX = 28, SZ = 7
  let page = pdf.addPage([PW, PH]); let y = PH - 30; let pageNo = 1
  const footer = (pg: typeof page, no: number) => { draw(pg, doc.no + '. ' + doc.title + '   |   FY: ' + m.fy + '   Period: ' + m.from + ' to ' + m.to + '   Generated: ' + m.at + '   |   Page ' + no, MX, 14, 6.5, fl, rgb(0.4, 0.4, 0.4)) }
  const head = () => { draw(page, doc.no + '. ' + doc.title, MX, PH - 28, 13, fb); draw(page, 'Fiscal year: ' + m.fy + '    Period: ' + m.from + ' to ' + m.to + '    Generated: ' + m.at, MX, PH - 42, 8, fl); draw(page, 'Representative Office - prepared from system records. Accounting treatment is pending local CPA confirmation.', MX, PH - 53, 6.5, fl, rgb(0.4, 0.4, 0.4)); y = PH - 70 }
  head()
  const newPage = () => { footer(page, pageNo); page = pdf.addPage([PW, PH]); pageNo++; y = PH - 30 }
  for (const sec of doc.sections) {
    if (sec.title) { if (y < 60) newPage(); draw(page, sec.title, MX, y, 9, fb); y -= 14 }
    const nc = sec.cols.length; const avail = PW - MX * 2
    const w0 = sec.cols.map((c, i) => Math.min(190, Math.max(width(c, SZ, fb), ...sec.rows.slice(0, 200).map(r => width(fmt(r[i] ?? ''), SZ, fl))) + 8))
    const sum = w0.reduce((a, b) => a + b, 0); const k = sum > avail ? avail / sum : 1; const w = w0.map(x => x * k)
    const rowDraw = (cells: Cell[], bold: boolean, shade: boolean) => {
      if (y < 34) { newPage(); }
      if (shade) page.drawRectangle({ x: MX, y: y - 2.5, width: avail, height: 10.5, color: rgb(0.89, 0.91, 0.94) })
      let x = MX
      for (let i = 0; i < nc; i++) {
        const t = fit(fmt(cells[i] ?? ''), w[i] - 4, SZ, bold ? fb : fl)
        const isn = (sec.num ?? []).includes(i) && !bold
        draw(page, t, isn ? x + w[i] - 3 - width(t, SZ, fl) : x + 2, y, SZ, bold ? fb : fl); x += w[i]
      }
      y -= 10.5
    }
    rowDraw(sec.cols, true, true)
    if (sec.rows.length === 0) { draw(page, '(no records)', MX + 2, y, SZ, fl); y -= 11 }
    for (const r of sec.rows) { if (y < 34) { newPage(); rowDraw(sec.cols, true, true) } rowDraw(r, false, false) }
    for (const t of sec.notes ?? []) { if (y < 34) newPage(); draw(page, t, MX, y - 2, 6.5, fl, rgb(0.35, 0.35, 0.35)); y -= 10 }
    y -= 8
  }
  footer(page, pageNo)
  return await pdf.save()
}

function dl(data: BlobPart, name: string, type: string) { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([data], { type })); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000) }

export default function AuditDocs({ sb, flash }: { sb: SB; flash: Flash }) {
  const [periods, setPeriods] = useState<Period[]>([])
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [docs, setDocs] = useState<Doc[] | null>(null)
  const [meta, setMeta] = useState<Meta | null>(null)
  const [busy, setBusy] = useState('')
  const [pv, setPv] = useState<number | null>(null)
  useEffect(() => {
    sb.from('acc_periods').select('fiscal_year,start_date,end_date,status').order('start_date').then(({ data }) => {
      const p = (data ?? []) as unknown as Period[]; setPeriods(p)
      if (p.length) { const t = ymd(new Date()); const c = p.find(x => t >= x.start_date && t <= x.end_date) ?? p[0]; setFrom(c.start_date); setTo(t < c.end_date ? t : c.end_date) }
    })
  }, [sb])
  const fyLabel = useCallback((f: string) => { const p = periods.find(x => f >= x.start_date && f <= x.end_date); return p ? 'FY' + p.fiscal_year : '-' }, [periods])
  async function load() {
    if (!from || !to) return
    setBusy('load'); setPv(null)
    try { const d = await build(sb, from, to); setDocs(d); setMeta({ fy: fyLabel(from), from, to, at: nowStr() }) } catch (e) { flash('err', e instanceof Error ? e.message : String(e)) }
    setBusy('')
  }
  async function one(d: Doc, kind: 'xlsx' | 'pdf') {
    if (!meta) return
    setBusy(d.no + kind)
    try {
      if (kind === 'xlsx') dl(await makeXlsx(d, meta), d.file + '_' + meta.fy + '.xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
      else dl(await makePdf(d, meta) as unknown as BlobPart, d.file + '_' + meta.fy + '.pdf', 'application/pdf')
    } catch (e) { flash('err', e instanceof Error ? e.message : String(e)) }
    setBusy('')
  }
  async function bulk() {
    if (!docs || !meta) return
    setBusy('bulk')
    try {
      const JSZip = (await import('jszip')).default; const z = new JSZip()
      for (const d of docs) { z.file('Excel/' + d.file + '.xlsx', await makeXlsx(d, meta)); z.file('PDF/' + d.file + '.pdf', await makePdf(d, meta)) }
      const blob = await z.generateAsync({ type: 'blob' })
      dl(blob, 'AuditPackage_' + meta.fy + '_' + meta.from + '_' + meta.to + '.zip', 'application/zip')
      flash('ok', '監査資料一式（Excel・PDF）を出力しました')
    } catch (e) { flash('err', e instanceof Error ? e.message : String(e)) }
    setBusy('')
  }
  const inp = 'h-8 border rounded-md px-2 text-sm bg-white'
  return (
    <div className="space-y-3">
      <p className="text-xs text-slate-500">外部会計事務所・監査人向けの資料17種を、Excelと PDF で出力します。各資料に対象年度・対象期間・出力日時を記載します。数値は画面（帳票・仕訳帳）と同じデータから作成します。PDF は英語表記で、日本語の文字は「?」になります（Excel は日本語もそのまま出力）。法定様式の提出を行う機能ではありません。</p>
      <div className="flex flex-wrap items-center gap-2">
        <select className={inp} defaultValue="" onChange={e => { const p = periods.find(x => String(x.fiscal_year) === e.target.value); if (p) { setFrom(p.start_date); setTo(p.end_date); setDocs(null) } e.target.value = '' }}><option value="">会計年度で選択</option>{periods.map(p => <option key={p.fiscal_year} value={p.fiscal_year}>FY{p.fiscal_year}（{p.start_date}〜{p.end_date}）</option>)}</select>
        <input type="date" className={inp} value={from} onChange={e => { setFrom(e.target.value); setDocs(null) }} />〜<input type="date" className={inp} value={to} onChange={e => { setTo(e.target.value); setDocs(null) }} />
        <Button size="sm" onClick={load} disabled={busy !== ''}>{busy === 'load' ? '作成中…' : '資料を作成（読み込み）'}</Button>
        {docs && <Button size="sm" variant="outline" onClick={bulk} disabled={busy !== ''}>{busy === 'bulk' ? '出力中…' : '一括出力（ZIP：Excel＋PDF）'}</Button>}
      </div>
      {docs && meta && (
        <Card><CardContent className="p-3">
          <div className="text-xs text-slate-500 mb-2">対象年度 {meta.fy} ／ 対象期間 {meta.from} 〜 {meta.to} ／ 作成日時 {meta.at}</div>
          <table className="w-full text-sm"><thead><tr className="text-left border-b text-xs text-slate-500"><th className="px-2 py-1">No</th><th className="px-2 py-1">資料</th><th className="px-2 py-1 text-right">行数</th><th className="px-2 py-1"></th></tr></thead>
            <tbody>{docs.map(d => <tr key={d.no} className="border-b"><td className="px-2 py-1">{d.no}</td><td className="px-2 py-1">{d.title}</td><td className="px-2 py-1 text-right">{d.sections.reduce((t, x) => t + x.rows.length, 0)}</td>
              <td className="px-2 py-1 text-right whitespace-nowrap"><button className="text-blue-700 underline text-xs mr-3" onClick={() => setPv(pv === d.no ? null : d.no)}>画面で確認</button>
                <button className="text-blue-700 underline text-xs mr-3 disabled:opacity-50" disabled={busy !== ''} onClick={() => one(d, 'xlsx')}>{busy === d.no + 'xlsx' ? '…' : 'Excel'}</button>
                <button className="text-blue-700 underline text-xs disabled:opacity-50" disabled={busy !== ''} onClick={() => one(d, 'pdf')}>{busy === d.no + 'pdf' ? '…' : 'PDF'}</button></td></tr>)}</tbody></table>
        </CardContent></Card>
      )}
      {docs && pv !== null && (() => { const d = docs.find(x => x.no === pv); if (!d) return null; return (
        <Card><CardContent className="p-3 overflow-x-auto space-y-3">
          <div className="font-semibold text-sm">{d.no}. {d.title}（先頭100行まで表示）</div>
          {d.sections.map((sec, si) => <div key={si}>
            {sec.title && <div className="text-xs font-semibold mb-1">{sec.title}</div>}
            <table className="w-full text-xs"><thead><tr className="text-left border-b text-slate-500">{sec.cols.map((c, i) => <th key={i} className="px-2 py-1 whitespace-nowrap">{c}</th>)}</tr></thead>
              <tbody>{sec.rows.slice(0, 100).map((r, ri) => <tr key={ri} className="border-b">{sec.cols.map((_, i) => <td key={i} className={'px-2 py-1 ' + ((sec.num ?? []).includes(i) ? 'text-right tabular-nums' : '')}>{fmt(r[i] ?? '')}</td>)}</tr>)}</tbody></table>
            {sec.rows.length > 100 && <div className="text-xs text-slate-500">…ほか {sec.rows.length - 100} 行（出力ファイルには全行を含みます）</div>}
            {(sec.notes ?? []).map((t, i) => <div key={i} className="text-xs text-slate-500">{t}</div>)}
          </div>)}
        </CardContent></Card>) })()}
    </div>
  )
}
