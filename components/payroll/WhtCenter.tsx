'use client'
// WHT・源泉徴収証明書(50 Tawi)管理: 台帳 / 証明書 / 月次集計 / 設定。管理者のみ。
// 取引先への支払いに伴う源泉徴収。給与のPND1とは別管理。税率・区分は設定(ルール)に基づき、未確認の判断は「要確認」のままにする。
import { useCallback, useEffect, useMemo, useState } from 'react'
import { createBrowserClient } from '@/lib/supabase/client'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Card, CardContent } from '@/components/ui/card'
import WhtFiling from './WhtFiling'

type SB = ReturnType<typeof createBrowserClient>
type Flash = (t: 'ok' | 'err', s: string) => void
type Tab = 'ledger' | 'certs' | 'month' | 'filing' | 'settings'
const TABS: [Tab, string][] = [['ledger', '台帳 / Ledger'], ['certs', '証明書 / Certificates'], ['month', '月次集計 / Monthly'], ['filing', '月次申告 / Filing'], ['settings', '設定 / Settings']]

type Entry = {
  id: string; expense_id: string | null; applicable: 'yes' | 'no' | 'tbd'; form: string | null; payee_type: string | null
  payee_name: string | null; payee_tax_id: string | null; payee_address: string | null; vendor: string | null; invoice_no: string | null; invoice_date: string | null
  description: string | null; income_type: string | null; income_note: string | null; rule_id: string | null; rate_pct: number | null
  invoice_total: number | null; vat_amount: number; base_amount: number | null; wht_amount: number | null; net_payment: number | null
  payment_date: string | null; payer_mode: string; note: string | null
}
type Cert = {
  id: string; entry_id: string; cert_no: string; status: 'issued' | 'cancelled'; issued_at: string; snapshot: Snap; file_path: string | null
  replaces_id: string | null; reason: string | null; cancelled_at: string | null; cancel_reason: string | null
}
type Snap = { cert_no: string; book_no: string; issue_date: string; payer: { name_th: string; name_en: string; tax_id: string; address: string; signer_name: string; signer_title: string }; payee: { name: string; tax_id: string; address: string }; form: 'pnd3' | 'pnd53' | 'pnd54'; income_type: string; income_note: string; payment_date: string; base_amount: number; rate_pct: number; wht_amount: number; payer_mode: string; vendor?: string; description?: string }
type Rule = { id: string; label: string; payee_type: string; income_type: string; form: string; rate_pct: number; confirmed_by: string | null; note: string | null; active: boolean }
type Expense = { id: string; vendor: string | null; description: string | null; amount_thb: number | null; expense_date: string | null; payment_date: string | null }

const FORM: Record<string, string> = { pnd3: 'PND.3', pnd53: 'PND.53', pnd54: 'PND.54' }
const PAYEE: Record<string, string> = { individual: '個人', domestic_corp: 'タイ国内法人', foreign_corp: '海外法人' }
const INCOME: Record<string, string> = { '1': '1. 40(1) 給与・賃金等', '2': '2. 40(2) 手数料等', '3': '3. 40(3) ロイヤルティ等', '4a': '4(a). 40(4)(a) 利子等', '5': '5. Section 3 Tredecim（賞金・広告料・賃料・運送費・サービス料・保険料等）', '6': '6. その他（内容を記入）' }
const MODE: Record<string, string> = { withhold: '(1) 支払時に源泉徴収', every_time: '(2) 毎回支払', one_time: '(3) 1回のみ支払', other: '(4) その他' }
const APPL: Record<string, string> = { yes: '対象', no: '対象外', tbd: '要確認' }
const suggestForm = (p: string | null) => p === 'individual' ? 'pnd3' : p === 'domestic_corp' ? 'pnd53' : p === 'foreign_corp' ? 'pnd54' : ''
const money = (n: number | null | undefined) => n === null || n === undefined ? '-' : Number(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const r2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100
const num = (s: string) => s === '' ? null : Number(s)
const todayStr = () => { const d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0') }
const ymOf = (d: string | null) => d ? d.slice(0, 7) : ''

export default function WhtCenter() {
  const sb = useMemo(() => createBrowserClient(), [])
  const [admin, setAdmin] = useState<boolean | null>(null)
  const [tab, setTab] = useState<Tab>('ledger')
  const [entries, setEntries] = useState<Entry[]>([])
  const [certs, setCerts] = useState<Cert[]>([])
  const [rules, setRules] = useState<Rule[]>([])
  const [expenses, setExpenses] = useState<Expense[]>([])
  const [company, setCompany] = useState<Record<string, string> | null>(null)
  const [msg, setMsg] = useState<{ t: 'ok' | 'err'; s: string } | null>(null)
  const flash: Flash = useCallback((t, s) => { setMsg({ t, s }); setTimeout(() => setMsg(null), 9000) }, [])
  const reload = useCallback(async () => {
    const [e, c, r, x, co] = await Promise.all([
      sb.from('wht_entries').select('*').order('payment_date', { ascending: false }), sb.from('wht_certificates').select('*').order('issued_at', { ascending: false }),
      sb.from('wht_rules').select('*').order('label'), sb.from('expenses').select('id,vendor,description,amount_thb,expense_date,payment_date').order('expense_date', { ascending: false }).limit(300),
      sb.from('payroll_company').select('*').eq('id', 1).single()])
    if (e.error) { flash('err', e.error.message); return }
    setEntries((e.data ?? []) as unknown as Entry[]); setCerts((c.data ?? []) as unknown as Cert[]); setRules((r.data ?? []) as unknown as Rule[])
    setExpenses((x.data ?? []) as unknown as Expense[]); setCompany((co.data ?? null) as unknown as Record<string, string> | null)
  }, [sb, flash])
  useEffect(() => {
    sb.auth.getUser().then(async ({ data: { user } }) => {
      if (!user) { setAdmin(false); return }
      const { data } = await sb.from('users').select('role').eq('id', user.id).single()
      const ok = data?.role === 'admin'; setAdmin(ok); if (ok) reload()
    })
  }, [sb, reload])
  if (admin === null) return <div className="p-6 text-slate-400">読み込み中...</div>
  if (!admin) return <div className="p-6 text-sm text-slate-600">この機能は管理者のみ利用できます。 / Administrators only.</div>
  return (
    <div className="p-4 md:p-6 space-y-4 max-w-[1400px]">
      <div><h1 className="text-xl font-bold text-slate-900">WHT・源泉徴収証明書 / Withholding Tax Certificates (50 Tawi)</h1>
        <p className="text-xs text-slate-500 mt-0.5">取引先への支払いに伴う源泉徴収の台帳、50 Tawi（Section 50 Bis）の発行、月次集計・CSV出力。給与のPND1とは別管理です。e-Filingへの自動送信は行いません。</p></div>
      <div className="flex flex-wrap gap-1 border-b">
        {TABS.map(([k, l]) => <button key={k} onClick={() => setTab(k)} className={'px-3 py-2 text-sm border-b-2 -mb-px ' + (tab === k ? 'border-blue-600 text-blue-700 font-medium' : 'border-transparent text-slate-500 hover:text-slate-800')}>{l}</button>)}
      </div>
      {msg && <div className={'text-sm rounded-md px-3 py-2 ' + (msg.t === 'ok' ? 'bg-green-50 text-green-700' : 'bg-red-50 text-red-700')}>{msg.s}</div>}
      {tab === 'ledger' && <Ledger sb={sb} entries={entries} certs={certs} rules={rules} expenses={expenses} company={company} reload={reload} flash={flash} />}
      {tab === 'certs' && <Certs sb={sb} certs={certs} reload={reload} flash={flash} />}
      {tab === 'month' && <Monthly sb={sb} entries={entries} certs={certs} flash={flash} />}
      {tab === 'filing' && <WhtFiling sb={sb} flash={flash} goLedger={() => setTab('ledger')} />}
      {tab === 'settings' && <Settings sb={sb} rules={rules} company={company} reload={reload} flash={flash} />}
    </div>
  )
}

function activeCert(certs: Cert[], entryId: string) { return certs.find(c => c.entry_id === entryId && c.status === 'issued') }
function safeName(s: string) { return s.replace(/[^\w฀-๿.-]+/g, '_').slice(0, 40) }

async function openPdf(sb: SB, path: string, name: string, flash: Flash) {
  const { data, error } = await sb.storage.from('compliance-docs').createSignedUrl(path, 120, { download: name })
  if (error || !data) flash('err', error?.message ?? 'URLを取得できません'); else window.open(data.signedUrl, '_blank')
}

async function buildAndAttach(sb: SB, cert: Cert, flash: Flash): Promise<boolean> {
  try {
    const [{ makeWhtPdf }, { loadAssets }] = await Promise.all([import('@/lib/payroll/pdf/wht50'), import('@/lib/payroll/data')])
    const a = await loadAssets()
    const r = await fetch('/forms/frm_WTC.pdf'); if (!r.ok) throw new Error('様式ファイル(public/forms/frm_WTC.pdf)がありません')
    const tpl = new Uint8Array(await r.arrayBuffer())
    const s = cert.snapshot
    const bytes = await makeWhtPdf(a.fonts, tpl, s as never)
    const name = cert.cert_no + '_' + safeName(s.vendor || s.payee.name) + '.pdf'
    const path = 'wht/' + cert.cert_no + '/' + name
    const up = await sb.storage.from('compliance-docs').upload(path, new Blob([bytes as BlobPart], { type: 'application/pdf' }), { upsert: false, contentType: 'application/pdf' })
    if (up.error) throw new Error(up.error.message)
    const at = await sb.rpc('wht_attach_file', { p_cert: cert.id, p_path: path }); if (at.error) throw new Error(at.error.message)
    return true
  } catch (e) { flash('err', 'PDFの作成に失敗しました: ' + (e as Error).message + '（証明書番号は発行済みです。「証明書」タブからPDFを再作成できます）'); return false }
}

function addrOf(c: Record<string, string> | null) {
  if (!c) return ''
  const v = (k: string) => { const s = String(c[k] ?? '').trim(); return s && s !== '-' ? s : '' }
  return [v('house_no'), v('building'), v('room_no') && 'ห้อง ' + v('room_no'), v('floor') && 'ชั้น ' + v('floor'), v('moo') && 'หมู่ที่ ' + v('moo'), v('soi') && 'ซอย ' + v('soi'), v('road') && 'ถนน' + v('road'), v('tambon') && 'ต.' + v('tambon'), v('amphoe') && 'อ.' + v('amphoe'), v('province') && 'จ.' + v('province'), v('postcode')].filter(Boolean).join(' ')
}

// ───────── 台帳 ─────────
function Ledger({ sb, entries, certs, rules, expenses, company, reload, flash }: { sb: SB; entries: Entry[]; certs: Cert[]; rules: Rule[]; expenses: Expense[]; company: Record<string, string> | null; reload: () => Promise<void>; flash: Flash }) {
  const [ym, setYm] = useState('')
  const [q, setQ] = useState('')
  const [fform, setFform] = useState('')
  const [fcert, setFcert] = useState('')
  const [e, setE] = useState<Partial<Entry> | null>(null)
  const [busy, setBusy] = useState(false)
  const list = entries.filter(x => (!ym || ymOf(x.payment_date) === ym) && (!q || ((x.vendor ?? '') + (x.payee_name ?? '')).toLowerCase().includes(q.toLowerCase())) && (!fform || x.form === fform)
    && (!fcert || (fcert === 'issued' ? !!activeCert(certs, x.id) : x.applicable === 'yes' && !activeCert(certs, x.id))))
  const set = (k: keyof Entry, v: unknown) => setE(prev => ({ ...prev, [k]: v }))
  const base = e ? (e.base_amount ?? (e.invoice_total !== null && e.invoice_total !== undefined ? r2(e.invoice_total - (e.vat_amount ?? 0)) : null)) : null
  const wht = base !== null && e?.rate_pct !== null && e?.rate_pct !== undefined ? r2(base * e.rate_pct / 100) : null
  const pickRule = (id: string) => { const r = rules.find(x => x.id === id); if (!r) { set('rule_id', null); return }; setE(prev => ({ ...prev, rule_id: id, form: r.form, income_type: r.income_type, rate_pct: r.rate_pct, payee_type: prev?.payee_type ?? r.payee_type })) }
  const fromExpense = (id: string) => { const x = expenses.find(y => y.id === id); if (!x) return; setE({ applicable: 'tbd', payer_mode: 'withhold', vat_amount: 0, expense_id: x.id, vendor: x.vendor, payee_name: x.vendor, description: x.description, invoice_total: x.amount_thb, payment_date: x.payment_date ?? x.expense_date }) }
  async function save() {
    if (!e) return
    const b = { expense_id: e.expense_id ?? null, applicable: e.applicable ?? 'tbd', form: e.applicable === 'no' ? null : (e.form || null), payee_type: e.payee_type || null, payee_name: e.payee_name || null, payee_tax_id: (e.payee_tax_id ?? '').replace(/\D/g, '') || null, payee_address: e.payee_address || null,
      vendor: e.vendor || null, invoice_no: e.invoice_no || null, invoice_date: e.invoice_date || null, description: e.description || null, income_type: e.income_type || null, income_note: e.income_note || null, rule_id: e.rule_id || null,
      rate_pct: e.rate_pct ?? null, invoice_total: e.invoice_total ?? null, vat_amount: e.vat_amount ?? 0, base_amount: base, payment_date: e.payment_date || null, payer_mode: e.payer_mode ?? 'withhold', note: e.note || null }
    if (b.payee_tax_id && b.payee_tax_id.length !== 13) { flash('err', 'Tax IDは13桁で入力してください'); return }
    setBusy(true)
    const r = e.id ? await sb.from('wht_entries').update(b as never).eq('id', e.id) : await sb.from('wht_entries').insert(b as never)
    setBusy(false)
    if (r.error) flash('err', r.error.message); else { setE(null); await reload(); flash('ok', '保存しました（金額はDB側で再計算されます）') }
  }
  async function issue(x: Entry, replaces?: Cert) {
    let reason: string | null = null
    if (replaces) { reason = prompt('再発行の理由を入力してください'); if (!reason) return }
    if (!confirm((replaces ? '再発行します。' : '証明書を発行します。') + '発行すると証明書番号が確定し、この支払いは取消するまで変更できません。よろしいですか？')) return
    setBusy(true)
    try {
      const c = company ?? {}
      const snap = { cert_no: '', book_no: '', issue_date: todayStr(),
        payer: { name_th: c.name_th ?? '', name_en: c.name_en ?? '', tax_id: c.tax_id ?? '', address: addrOf(company), signer_name: c.signer_name ?? '', signer_title: c.signer_title ?? '' },
        payee: { name: x.payee_name ?? '', tax_id: x.payee_tax_id ?? '', address: x.payee_address ?? '' }, form: x.form, income_type: x.income_type, income_note: x.income_note ?? x.description ?? '',
        payment_date: x.payment_date, base_amount: x.base_amount, rate_pct: x.rate_pct, wht_amount: x.wht_amount, payer_mode: x.payer_mode, vendor: x.vendor ?? x.payee_name ?? '', description: x.description ?? '' }
      if (!snap.payer.name_th || !snap.payer.tax_id) throw new Error('会社情報（社名・Tax ID）が未登録です。Payroll Managementの設定で登録してください')
      const { data, error } = await sb.rpc('wht_issue', { p_entry: x.id, p_snapshot: snap, p_replaces: replaces?.id ?? null, p_reason: reason })
      if (error) throw new Error(error.message)
      const cert = data as unknown as Cert
      const ok = await buildAndAttach(sb, cert, flash)
      await reload()
      if (ok) flash('ok', '証明書 ' + cert.cert_no + ' を発行しました。「証明書」タブからPDFをダウンロードできます')
    } catch (er) { flash('err', (er as Error).message) } finally { setBusy(false) }
  }
  const ruleOpts = rules.filter(r => r.active && (!e?.payee_type || r.payee_type === e.payee_type))
  const L = (label: string, node: React.ReactNode) => <label className="text-xs space-y-1 block"><span className="text-slate-500">{label}</span>{node}</label>
  const inp = 'h-8 border rounded-md px-2 text-sm bg-white w-full'
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" onClick={() => setE({ applicable: 'tbd', payer_mode: 'withhold', vat_amount: 0 })}>新規登録</Button>
        <select value="" onChange={ev => { if (ev.target.value) fromExpense(ev.target.value) }} className="h-8 border rounded-md px-2 text-sm bg-white max-w-[260px]"><option value="">経費データから作成…</option>{expenses.map(x => <option key={x.id} value={x.id}>{(x.payment_date ?? x.expense_date ?? '-') + ' ' + (x.vendor ?? '') + ' ' + money(x.amount_thb)}</option>)}</select>
        <input type="month" value={ym} onChange={ev => setYm(ev.target.value)} className="h-8 border rounded-md px-2 text-sm bg-white" title="支払月" />
        <input placeholder="取引先名" value={q} onChange={ev => setQ(ev.target.value)} className="h-8 border rounded-md px-2 text-sm bg-white w-36" />
        <select value={fform} onChange={ev => setFform(ev.target.value)} className="h-8 border rounded-md px-2 text-sm bg-white"><option value="">申告区分:すべて</option>{Object.entries(FORM).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
        <select value={fcert} onChange={ev => setFcert(ev.target.value)} className="h-8 border rounded-md px-2 text-sm bg-white"><option value="">発行:すべて</option><option value="issued">発行済</option><option value="none">未発行（対象のみ）</option></select>
        <a href="/expenses" className="text-xs text-blue-600 underline">経費管理へ</a>
      </div>
      {e && <Card><CardContent className="pt-4 space-y-3">
        <p className="text-sm font-semibold">{e.id ? '台帳の編集' : '台帳の登録'}</p>
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
          {L('WHT対象', <select value={e.applicable ?? 'tbd'} onChange={ev => set('applicable', ev.target.value)} className={inp}><option value="yes">対象</option><option value="no">対象外</option><option value="tbd">要確認</option></select>)}
          {L('支払先区分', <select value={e.payee_type ?? ''} onChange={ev => { set('payee_type', ev.target.value || null); if (!e.form && ev.target.value) set('form', suggestForm(ev.target.value)) }} className={inp}><option value="">未選択</option>{Object.entries(PAYEE).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>)}
          {L('ルール（設定の税率表）', <select value={e.rule_id ?? ''} onChange={ev => pickRule(ev.target.value)} className={inp}><option value="">手入力</option>{ruleOpts.map(r => <option key={r.id} value={r.id}>{r.label + ' ' + r.rate_pct + '%'}</option>)}</select>)}
          {L('申告区分', <select value={e.form ?? ''} onChange={ev => set('form', ev.target.value || null)} className={inp}><option value="">未選択</option>{Object.entries(FORM).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>)}
          {L('取引先（表示名）', <input value={e.vendor ?? ''} onChange={ev => set('vendor', ev.target.value)} className={inp} />)}
          {L('支払先 正式名称（証明書に記載）', <input value={e.payee_name ?? ''} onChange={ev => set('payee_name', ev.target.value)} className={inp} />)}
          {L('支払先 Tax ID（13桁）', <input value={e.payee_tax_id ?? ''} onChange={ev => set('payee_tax_id', ev.target.value)} className={inp} />)}
          {L('支払先 住所（証明書に記載）', <input value={e.payee_address ?? ''} onChange={ev => set('payee_address', ev.target.value)} className={inp} />)}
          {L('請求書番号', <input value={e.invoice_no ?? ''} onChange={ev => set('invoice_no', ev.target.value)} className={inp} />)}
          {L('請求書日付', <input type="date" value={e.invoice_date ?? ''} onChange={ev => set('invoice_date', ev.target.value || null)} className={inp} />)}
          {L('支払日（実際の支払日）', <input type="date" value={e.payment_date ?? ''} onChange={ev => set('payment_date', ev.target.value || null)} className={inp} />)}
          {L('支払内容', <input value={e.description ?? ''} onChange={ev => set('description', ev.target.value)} className={inp} />)}
          {L('所得区分', <select value={e.income_type ?? ''} onChange={ev => set('income_type', ev.target.value || null)} className={inp}><option value="">未選択</option>{Object.entries(INCOME).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>)}
          {L('所得区分の補足（区分5/6に記載）', <input value={e.income_note ?? ''} onChange={ev => set('income_note', ev.target.value)} className={inp} />)}
          {L('請求額（VAT込み）', <input type="number" step="0.01" value={e.invoice_total ?? ''} onChange={ev => set('invoice_total', num(ev.target.value))} className={inp} />)}
          {L('VAT額', <input type="number" step="0.01" value={e.vat_amount ?? 0} onChange={ev => set('vat_amount', num(ev.target.value) ?? 0)} className={inp} />)}
          {L('WHT対象金額（空欄＝請求額−VAT）', <input type="number" step="0.01" value={e.base_amount ?? ''} onChange={ev => set('base_amount', num(ev.target.value))} className={inp} />)}
          {L('WHT税率 %', <input type="number" step="0.01" value={e.rate_pct ?? ''} onChange={ev => set('rate_pct', num(ev.target.value))} className={inp} />)}
          {L('支払方法（様式のPayer欄）', <select value={e.payer_mode ?? 'withhold'} onChange={ev => set('payer_mode', ev.target.value)} className={inp}>{Object.entries(MODE).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>)}
          {L('備考', <input value={e.note ?? ''} onChange={ev => set('note', ev.target.value)} className={inp} />)}
        </div>
        <div className="text-sm bg-slate-50 rounded-md px-3 py-2">対象金額 <b>{money(base)}</b> × {e.rate_pct ?? '-'}% ＝ WHT <b>{money(wht)}</b>　実際の支払額 <b>{money(wht === null ? null : (e.invoice_total ?? ((base ?? 0) + (e.vat_amount ?? 0))) - wht)}</b></div>
        {e.payee_type === 'foreign_corp' && <p className="text-xs text-amber-700 bg-amber-50 rounded px-2 py-1">海外法人への支払いは国内法人と別処理です（PND.54）。使用した様式にはPND.54のチェック欄がなく、様式の扱いはTTTPへの確認が必要です。</p>}
        {e.payee_type && e.form && suggestForm(e.payee_type) !== e.form && <p className="text-xs text-amber-700 bg-amber-50 rounded px-2 py-1">支払先区分から通常想定される申告区分（{FORM[suggestForm(e.payee_type)]}）と異なります。意図したものか確認してください。</p>}
        <div className="flex gap-2"><Button size="sm" onClick={save} disabled={busy}>保存</Button><Button size="sm" variant="outline" onClick={() => setE(null)}>キャンセル</Button></div>
      </CardContent></Card>}
      <Card><CardContent className="p-0 overflow-x-auto"><table className="w-full text-xs"><thead><tr className="border-b bg-slate-50 text-slate-500">
        <th className="text-left p-2">支払日</th><th className="text-left p-2">取引先</th><th className="text-left p-2">支払内容</th><th className="p-2 text-right">請求額</th><th className="p-2 text-right">WHT対象額</th><th className="p-2 text-right">税率</th><th className="p-2 text-right">WHT額</th><th className="p-2">申告区分</th><th className="p-2">WHT</th><th className="p-2">証明書</th><th className="p-2" /></tr></thead>
        <tbody>{list.map(x => { const ac = activeCert(certs, x.id); const last = certs.find(c => c.entry_id === x.id && c.status === 'cancelled'); return (
          <tr key={x.id} className="border-b"><td className="p-2">{x.payment_date ?? '-'}</td><td className="p-2">{x.vendor ?? x.payee_name ?? '-'}</td><td className="p-2">{x.description ?? ''}</td>
            <td className="p-2 text-right">{money(x.invoice_total)}</td><td className="p-2 text-right">{money(x.base_amount)}</td><td className="p-2 text-right">{x.rate_pct ?? '-'}</td><td className="p-2 text-right font-medium">{money(x.wht_amount)}</td>
            <td className="p-2 text-center">{x.form ? FORM[x.form] : '-'}</td><td className="p-2 text-center">{APPL[x.applicable]}</td>
            <td className="p-2 text-center">{ac ? ac.cert_no : x.applicable === 'yes' ? '未発行' : '-'}</td>
            <td className="p-2 text-right whitespace-nowrap"><button className="text-blue-600 underline mr-2 disabled:text-slate-300" disabled={!!ac} onClick={() => setE(x)}>編集</button>
              {x.applicable === 'yes' && !ac && <button className="text-blue-600 underline" disabled={busy} onClick={() => issue(x, last)}>{last ? '再発行' : '証明書発行'}</button>}</td></tr>) })}
          {list.length === 0 && <tr><td colSpan={11} className="p-6 text-center text-slate-400">台帳が空です。「新規登録」または経費データから作成してください。</td></tr>}</tbody></table></CardContent></Card>
      <p className="text-[11px] text-slate-400">金額（WHT額・実際の支払額）はDB側で計算します。VATはWHT対象金額に含めません。証明書を発行した支払いは、取消するまで変更できません。WHT対象外の支払いには証明書を発行できません。税率・区分の判断はルール（設定）に基づき、確認が必要なものは「要確認」のままにしてください。</p>
    </div>)
}

// ───────── 証明書 ─────────
function Certs({ sb, certs, reload, flash }: { sb: SB; certs: Cert[]; reload: () => Promise<void>; flash: Flash }) {
  const [ym, setYm] = useState('')
  const [q, setQ] = useState('')
  const [fform, setFform] = useState('')
  const [fst, setFst] = useState('')
  const list = certs.filter(c => (!ym || ymOf(c.snapshot.payment_date) === ym) && (!q || (c.snapshot.vendor ?? c.snapshot.payee.name).toLowerCase().includes(q.toLowerCase())) && (!fform || c.snapshot.form === fform) && (!fst || c.status === fst))
  const [busy, setBusy] = useState(false)
  async function cancel(c: Cert) {
    const reason = prompt('取消の理由を入力してください（履歴に残ります）'); if (!reason) return
    if (!confirm(c.cert_no + ' を取消します。取消後は元に戻せません（再発行は可能）。よろしいですか？')) return
    const { error } = await sb.rpc('wht_cancel', { p_cert: c.id, p_reason: reason })
    if (error) flash('err', error.message); else { await reload(); flash('ok', '取消しました') }
  }
  async function rebuild(c: Cert) { setBusy(true); const ok = await buildAndAttach(sb, c, flash); await reload(); setBusy(false); if (ok) flash('ok', 'PDFを作成しました') }
  const total = list.filter(c => c.status === 'issued').reduce((s, c) => s + Number(c.snapshot.wht_amount), 0)
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <input type="month" value={ym} onChange={ev => setYm(ev.target.value)} className="h-8 border rounded-md px-2 text-sm bg-white" title="支払月" />
        <input placeholder="取引先名" value={q} onChange={ev => setQ(ev.target.value)} className="h-8 border rounded-md px-2 text-sm bg-white w-36" />
        <select value={fform} onChange={ev => setFform(ev.target.value)} className="h-8 border rounded-md px-2 text-sm bg-white"><option value="">申告区分:すべて</option>{Object.entries(FORM).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
        <select value={fst} onChange={ev => setFst(ev.target.value)} className="h-8 border rounded-md px-2 text-sm bg-white"><option value="">状態:すべて</option><option value="issued">発行済</option><option value="cancelled">取消</option></select>
        <span className="text-xs text-slate-500">発行済のWHT合計 <b>{money(total)}</b></span>
      </div>
      <Card><CardContent className="p-0 overflow-x-auto"><table className="w-full text-xs"><thead><tr className="border-b bg-slate-50 text-slate-500">
        <th className="text-left p-2">証明書番号</th><th className="text-left p-2">発行日時</th><th className="text-left p-2">支払日</th><th className="text-left p-2">取引先</th><th className="text-left p-2">支払内容</th><th className="p-2 text-right">支払金額</th><th className="p-2 text-right">税率</th><th className="p-2 text-right">WHT額</th><th className="p-2">申告区分</th><th className="p-2">状態</th><th className="text-left p-2">履歴</th><th className="p-2" /></tr></thead>
        <tbody>{list.map(c => { const s = c.snapshot; const old = c.replaces_id ? certs.find(x => x.id === c.replaces_id) : null; return (
          <tr key={c.id} className={'border-b ' + (c.status === 'cancelled' ? 'text-slate-400' : '')}><td className="p-2 font-medium">{c.cert_no}</td><td className="p-2">{c.issued_at.slice(0, 16).replace('T', ' ')}</td><td className="p-2">{s.payment_date}</td>
            <td className="p-2">{s.vendor || s.payee.name}</td><td className="p-2">{s.description || s.income_note}</td><td className="p-2 text-right">{money(s.base_amount)}</td><td className="p-2 text-right">{s.rate_pct}</td><td className="p-2 text-right">{money(s.wht_amount)}</td>
            <td className="p-2 text-center">{FORM[s.form]}</td><td className="p-2 text-center">{c.status === 'issued' ? '発行済' : '取消'}</td>
            <td className="p-2">{old ? '再発行（元: ' + old.cert_no + '・' + (c.reason ?? '') + '）' : ''}{c.status === 'cancelled' ? '取消 ' + (c.cancelled_at ?? '').slice(0, 10) + '：' + (c.cancel_reason ?? '') : ''}</td>
            <td className="p-2 text-right whitespace-nowrap">
              {c.file_path ? <button className="text-blue-600 underline mr-2" onClick={() => openPdf(sb, c.file_path as string, c.cert_no + '_' + safeName(s.vendor || s.payee.name) + '.pdf', flash)}>PDF</button> : c.status === 'issued' ? <button className="text-blue-600 underline mr-2" disabled={busy} onClick={() => rebuild(c)}>PDF作成</button> : null}
              {c.status === 'issued' && <button className="text-red-600 underline" onClick={() => cancel(c)}>取消</button>}</td></tr>) })}
          {list.length === 0 && <tr><td colSpan={12} className="p-6 text-center text-slate-400">証明書はありません</td></tr>}</tbody></table></CardContent></Card>
      <p className="text-[11px] text-slate-400">発行済みの証明書は上書きできません。誤りがある場合は、理由を記録して「取消」し、台帳を修正のうえ「再発行」してください（新しい証明書番号になります。同一番号での訂正再発行の要否は未確認です）。PDFは1ファイルに3部（copy 1: 受取者が申告書に添付 / copy 2: 受取者の控え / copy 3: 支払者の控え）を含みます。</p>
    </div>)
}

// ───────── 月次集計 ─────────
function Monthly({ sb, entries, certs, flash }: { sb: SB; entries: Entry[]; certs: Cert[]; flash: Flash }) {
  const [ym, setYm] = useState(todayStr().slice(0, 7))
  const rows = entries.filter(x => ymOf(x.payment_date) === ym)
  const yes = rows.filter(x => x.applicable === 'yes')
  const tbd = rows.filter(x => x.applicable === 'tbd')
  const sum = (a: Entry[], f: (x: Entry) => number | null) => a.reduce((s, x) => s + Number(f(x) ?? 0), 0)
  const grp = (key: (x: Entry) => string) => { const m = new Map<string, { n: number; base: number; wht: number }>(); yes.forEach(x => { const k = key(x); const g = m.get(k) ?? { n: 0, base: 0, wht: 0 }; g.n++; g.base += Number(x.base_amount ?? 0); g.wht += Number(x.wht_amount ?? 0); m.set(k, g) }); return [...m.entries()].sort() }
  const issued = yes.filter(x => activeCert(certs, x.id)).length
  const missing = yes.filter(x => !x.form || !x.payee_tax_id || !x.payee_name || !x.payee_address || !x.income_type || x.rate_pct === null)
  async function prepare() { const { error } = await sb.rpc('wht_ensure_task', { p_ym: ym }); if (error) flash('err', error.message); else flash('ok', ym + '支払分のWHT申告タスクを用意しました（Accounting & Complianceのカレンダーに表示されます）') }
  function csv() {
    const esc = (s: unknown) => '"' + String(s ?? '').replace(/"/g, '""') + '"'
    const head = ['支払月', '申告区分', '支払日', '取引先', '支払先正式名称', 'Tax ID', '住所', '所得区分', '支払内容', '税率%', 'WHT対象金額(VAT除く)', 'WHT額', '実際の支払額', '請求書番号', '証明書番号', '証明書状態']
    const body = yes.slice().sort((a, b) => (a.form ?? '').localeCompare(b.form ?? '') || (a.payment_date ?? '').localeCompare(b.payment_date ?? '')).map(x => { const c = activeCert(certs, x.id); return [ym, x.form ? FORM[x.form] : '', x.payment_date, x.vendor, x.payee_name, x.payee_tax_id, x.payee_address, x.income_type, x.description, x.rate_pct, x.base_amount, x.wht_amount, x.net_payment, x.invoice_no, c?.cert_no ?? '', c ? '発行済' : '未発行'] })
    const text = '﻿' + [head, ...body].map(r => r.map(esc).join(',')).join('\r\n')
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], { type: 'text/csv;charset=utf-8' })); a.download = 'WHT_' + ym + '.csv'; a.click()
  }
  const T = ({ title, data }: { title: string; data: [string, { n: number; base: number; wht: number }][] }) => (
    <Card><CardContent className="p-0 overflow-x-auto"><p className="text-sm font-semibold px-3 pt-3">{title}</p><table className="w-full text-xs"><thead><tr className="border-b text-slate-500"><th className="text-left p-2">項目</th><th className="p-2 text-right">件数</th><th className="p-2 text-right">支払金額（VAT除く）</th><th className="p-2 text-right">WHT額</th></tr></thead>
      <tbody>{data.map(([k, g]) => <tr key={k} className="border-b"><td className="p-2">{k}</td><td className="p-2 text-right">{g.n}</td><td className="p-2 text-right">{money(g.base)}</td><td className="p-2 text-right font-medium">{money(g.wht)}</td></tr>)}{data.length === 0 && <tr><td colSpan={4} className="p-3 text-center text-slate-400">該当なし</td></tr>}</tbody></table></CardContent></Card>)
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <input type="month" value={ym} onChange={ev => setYm(ev.target.value)} className="h-8 border rounded-md px-2 text-sm bg-white" /><span className="text-xs text-slate-500">対象月＝実際の支払月（請求書の発行月ではありません）</span>
        <Button size="sm" onClick={csv} disabled={yes.length === 0}>CSV出力</Button><Button size="sm" variant="outline" onClick={prepare}>申告タスクを用意</Button>
      </div>
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <div className="rounded-lg border px-4 py-3"><div className="text-xs text-slate-500">WHT合計</div><div className="text-2xl font-bold tabular-nums">{money(sum(yes, x => x.wht_amount))}</div></div>
        <div className="rounded-lg border px-4 py-3"><div className="text-xs text-slate-500">対象の支払い</div><div className="text-2xl font-bold">{yes.length}件</div></div>
        <div className={'rounded-lg border px-4 py-3 ' + (yes.length - issued > 0 ? 'bg-amber-50 border-amber-200' : '')}><div className="text-xs text-slate-500">50 Tawi 未発行</div><div className="text-2xl font-bold">{yes.length - issued}件</div><div className="text-xs text-slate-500">発行済 {issued}件</div></div>
        <div className={'rounded-lg border px-4 py-3 ' + (tbd.length > 0 ? 'bg-red-50 border-red-200' : '')}><div className="text-xs text-slate-500">要確認（判定未了）</div><div className="text-2xl font-bold">{tbd.length}件</div></div>
      </div>
      {missing.length > 0 && <p className="text-xs text-red-700 bg-red-50 rounded px-3 py-2">申告に必要な項目が未入力の対象支払いが {missing.length} 件あります（申告区分・Tax ID・名称・住所・所得区分・税率）。台帳で補ってください。</p>}
      <div className="grid md:grid-cols-2 gap-3">
        <T title="申告区分別（PND.3 / PND.53 / PND.54）" data={grp(x => x.form ? FORM[x.form] : '(未選択)')} />
        <T title="所得区分別" data={grp(x => x.income_type ? INCOME[x.income_type] ?? x.income_type : '(未選択)')} />
      </div>
      <T title="取引先別" data={grp(x => x.vendor ?? x.payee_name ?? '(不明)')} />
      <p className="text-[11px] text-slate-400">給与のPND1は含みません。CSVは台帳の内容を整理した一覧で、Revenue Department e-Filingの取込形式そのものではありません（取込形式は未確認）。50 Tawiの発行義務とPND.3/53/54の申告義務は別に管理します（上の「50 Tawi 未発行」は発行状況、申告の進捗はカレンダーのタスクで管理）。</p>
    </div>)
}

// ───────── 設定 ─────────
function Settings({ sb, rules, company, reload, flash }: { sb: SB; rules: Rule[]; company: Record<string, string> | null; reload: () => Promise<void>; flash: Flash }) {
  const [r, setR] = useState<Partial<Rule>>({ payee_type: 'domestic_corp', income_type: '5', form: 'pnd53', active: true })
  const [sg, setSg] = useState({ signer_name: '', signer_title: '' })
  useEffect(() => { if (company) setSg({ signer_name: String(company.signer_name ?? ''), signer_title: String(company.signer_title ?? '') }) }, [company])
  async function addRule() {
    if (!r.label || r.rate_pct === undefined || r.rate_pct === null) { flash('err', '名称と税率を入力してください'); return }
    const { error } = await sb.from('wht_rules').insert({ label: r.label, payee_type: r.payee_type, income_type: r.income_type, form: r.form, rate_pct: r.rate_pct, confirmed_by: r.confirmed_by || null, note: r.note || null, active: true } as never)
    if (error) flash('err', error.message); else { setR({ ...r, label: '', rate_pct: undefined, note: '' }); await reload(); flash('ok', 'ルールを追加しました') }
  }
  async function toggle(x: Rule) { const { error } = await sb.from('wht_rules').update({ active: !x.active } as never).eq('id', x.id); if (error) flash('err', error.message); else reload() }
  async function saveSigner() { const { error } = await sb.from('payroll_company').update({ ...sg, updated_at: new Date().toISOString() } as never).eq('id', 1); if (error) flash('err', error.message); else { await reload(); flash('ok', '署名者を保存しました') } }
  const inp = 'h-8 border rounded-md px-2 text-sm bg-white'
  return (
    <div className="space-y-4">
      <Card><CardContent className="pt-4 space-y-2"><p className="text-sm font-semibold">会社情報・署名者（証明書に自動反映）</p>
        <p className="text-xs text-slate-500">社名・Tax ID・住所・電話は、Payroll Management の「設定」で登録した会社情報を使います（現在: {company ? String(company.name_th ?? '') + ' / ' + String(company.tax_id ?? '') : '未登録'}）。ここでは署名者を設定します。</p>
        <div className="flex flex-wrap items-end gap-2"><label className="text-xs space-y-1 block"><span className="text-slate-500">署名者氏名</span><Input value={sg.signer_name} onChange={ev => setSg({ ...sg, signer_name: ev.target.value })} className="h-8 w-56 text-sm" /></label>
          <label className="text-xs space-y-1 block"><span className="text-slate-500">役職</span><Input value={sg.signer_title} onChange={ev => setSg({ ...sg, signer_title: ev.target.value })} className="h-8 w-40 text-sm" /></label><Button size="sm" onClick={saveSigner}>保存</Button></div>
        <p className="text-[11px] text-slate-400">署名欄は、印刷後に手書きで署名してください（様式のsign欄は空欄のままです）。会社ロゴ・法人印は、様式に所定の欄がないため印字しません。</p></CardContent></Card>
      <Card><CardContent className="pt-4 space-y-3"><p className="text-sm font-semibold">WHTルール（税率表）</p>
        <p className="text-xs text-slate-500">税率・申告区分・所得区分は、TTTPまたは会社で確認した内容だけを登録してください。このシステムは税率を固定していません。未登録の取引は「要確認」として手入力します。</p>
        <div className="flex flex-wrap items-end gap-2">
          <label className="text-xs space-y-1 block"><span className="text-slate-500">名称</span><input value={r.label ?? ''} onChange={ev => setR({ ...r, label: ev.target.value })} className={inp + ' w-48'} /></label>
          <label className="text-xs space-y-1 block"><span className="text-slate-500">支払先区分</span><select value={r.payee_type} onChange={ev => setR({ ...r, payee_type: ev.target.value, form: suggestForm(ev.target.value) })} className={inp}>{Object.entries(PAYEE).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
          <label className="text-xs space-y-1 block"><span className="text-slate-500">所得区分</span><select value={r.income_type} onChange={ev => setR({ ...r, income_type: ev.target.value })} className={inp}>{Object.entries(INCOME).map(([k, v]) => <option key={k} value={k}>{v.slice(0, 18)}</option>)}</select></label>
          <label className="text-xs space-y-1 block"><span className="text-slate-500">申告区分</span><select value={r.form} onChange={ev => setR({ ...r, form: ev.target.value })} className={inp}>{Object.entries(FORM).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
          <label className="text-xs space-y-1 block"><span className="text-slate-500">税率 %</span><input type="number" step="0.01" value={r.rate_pct ?? ''} onChange={ev => setR({ ...r, rate_pct: ev.target.value === '' ? undefined : Number(ev.target.value) })} className={inp + ' w-20'} /></label>
          <label className="text-xs space-y-1 block"><span className="text-slate-500">確認者（TTTP等）</span><input value={r.confirmed_by ?? ''} onChange={ev => setR({ ...r, confirmed_by: ev.target.value })} className={inp + ' w-32'} /></label>
          <label className="text-xs space-y-1 block"><span className="text-slate-500">根拠メモ</span><input value={r.note ?? ''} onChange={ev => setR({ ...r, note: ev.target.value })} className={inp + ' w-48'} /></label>
          <Button size="sm" onClick={addRule}>追加</Button></div>
        <table className="w-full text-xs"><thead><tr className="border-b text-slate-500"><th className="text-left p-1.5">名称</th><th className="p-1.5">支払先</th><th className="p-1.5">所得区分</th><th className="p-1.5">申告区分</th><th className="p-1.5 text-right">税率</th><th className="text-left p-1.5">確認者</th><th className="text-left p-1.5">根拠</th><th className="p-1.5" /></tr></thead>
          <tbody>{rules.map(x => <tr key={x.id} className={'border-b ' + (x.active ? '' : 'text-slate-400')}><td className="p-1.5">{x.label}</td><td className="p-1.5 text-center">{PAYEE[x.payee_type]}</td><td className="p-1.5 text-center">{x.income_type}</td><td className="p-1.5 text-center">{FORM[x.form]}</td><td className="p-1.5 text-right">{x.rate_pct}%</td><td className="p-1.5">{x.confirmed_by}</td><td className="p-1.5">{x.note}</td><td className="p-1.5 text-right"><button className="text-blue-600 underline" onClick={() => toggle(x)}>{x.active ? '無効にする' : '有効にする'}</button></td></tr>)}
            {rules.length === 0 && <tr><td colSpan={8} className="p-4 text-center text-slate-400">ルールは未登録です（TTTP確認後に登録してください）</td></tr>}</tbody></table></CardContent></Card>
    </div>)
}
