'use client'
// Funding & Finance: 資金概況 / 資金拠出履歴 / 口座・現金 / キャッシュフロー / 基本情報。管理者のみ。
// 登録資本金・許可上の必要資金・初期運営資金予定・実送金額・実入金額・会計上の勘定は別項目として扱い、自動で同一視しない。
// 親会社からの送金は売上ではない。勘定区分は現地CPA確認後に確定（未確定のまま運用可）。
import { useCallback, useEffect, useMemo, useState } from 'react'
import { createBrowserClient } from '@/lib/supabase/client'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'

type SB = ReturnType<typeof createBrowserClient>
type Flash = (t: 'ok' | 'err', s: string) => void
type Tab = 'overview' | 'history' | 'bank' | 'flow' | 'settings'
const TABS: [Tab, string][] = [['overview', '資金概況 / Overview'], ['history', '資金拠出履歴 / Funding History'], ['bank', '口座・現金 / Bank & Cash'], ['flow', 'キャッシュフロー / Cash Flow'], ['settings', '基本情報 / Settings']]
type Settings = { id: string; registered_capital: number | null; registered_capital_ccy: string | null; required_investment: number | null; required_investment_ccy: string | null; planned_initial_funds: number | null; planned_initial_funds_ccy: string | null; parent_name: string | null; parent_country: string | null; parent_address: string | null; required_transfer_amount: number | null; required_transfer_deadline: string | null; first_planned_date: string | null; note: string | null }
type Transfer = { id: string; status: 'planned' | 'sent' | 'received' | 'cancelled'; planned_date: string | null; planned_amount: number | null; planned_ccy: string | null; transfer_date: string | null; source_name: string | null; amount_sent: number | null; currency_sent: string | null; fx_rate: number | null; thb_equivalent: number | null; receipt_date: string | null; bank_account_id: string | null; amount_received_thb: number | null; remittance_fee_thb: number; fx_diff_thb: number | null; evidence_path: string | null; evidence_name: string | null; acc_account_id: string | null; cancel_reason: string | null; note: string | null }
type Account = { id: string; name: string; kind: 'bank' | 'cash'; bank_name: string | null; branch: string | null; account_no_masked: string | null; opening_date: string | null; opening_balance: number; is_active: boolean; note: string | null }
type Bal = { id: string; name: string; kind: string; book_balance: number; total_in: number; total_out: number }
type Tx = { id: string; bank_account_id: string; tx_date: string; direction: 'in' | 'out'; amount_thb: number; tx_type: string; description: string | null; counterparty: string | null; ref_no: string | null; fund_transfer_id: string | null; recon_status: 'unmatched' | 'matched'; status: 'posted' | 'void'; void_reason: string | null }
type Recon = { id: string; bank_account_id: string; as_of: string; statement_balance: number; book_balance: number; difference: number; note: string | null; created_at: string }
type Exp = { expense_date: string; amount_thb: number; payment_status: string | null; payment_date: string | null }
type Acc = { id: string; code: string; name_en: string; name_ja: string; type: string; is_active: boolean }
type Bud = { month: string; amount_thb: number }

const ST: Record<string, string> = { planned: '送金予定', sent: '送金済（入金待ち）', received: '入金済', cancelled: '取消' }
const TXT: Record<string, string> = { funding_in: '資金受入', expense_payment: '経費支払', salary: '給与支払', tax_payment: '税・社保の納付', bank_fee: '銀行手数料', transfer: '口座間移動', other: 'その他' }
const CCY = ['JPY', 'USD', 'THB', 'EUR']
const inp = 'h-8 border rounded-md px-2 text-sm bg-white'
const money = (n: number | null | undefined) => n === null || n === undefined ? '-' : Number(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const num = (s: string) => s === '' ? null : Number(s)
const ymd = (d: Date) => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0')
const ym = (s: string | null) => (s ?? '').slice(0, 7)
const sum = <T,>(a: T[], f: (x: T) => number) => a.reduce((s, x) => s + f(x), 0)

export default function FundingCenter() {
  const sb = useMemo(() => createBrowserClient(), [])
  const [admin, setAdmin] = useState<boolean | null>(null)
  const [tab, setTab] = useState<Tab>('overview')
  const [st, setSt] = useState<Settings | null>(null)
  const [trs, setTrs] = useState<Transfer[]>([])
  const [accts, setAccts] = useState<Account[]>([])
  const [bals, setBals] = useState<Bal[]>([])
  const [txs, setTxs] = useState<Tx[]>([])
  const [recs, setRecs] = useState<Recon[]>([])
  const [exps, setExps] = useState<Exp[]>([])
  const [accs, setAccs] = useState<Acc[]>([])
  const [buds, setBuds] = useState<Bud[]>([])
  const [msg, setMsg] = useState<{ t: 'ok' | 'err'; s: string } | null>(null)
  const flash: Flash = useCallback((t, s) => { setMsg({ t, s }); setTimeout(() => setMsg(null), 9000) }, [])
  const reload = useCallback(async () => {
    const [a, b, c, d, e, f, g, h, i] = await Promise.all([
      sb.from('fund_settings').select('*').limit(1).maybeSingle(), sb.from('fund_transfers').select('*').order('created_at', { ascending: false }),
      sb.from('bank_accounts').select('*').order('created_at'), sb.from('bank_balances').select('*'),
      sb.from('bank_transactions').select('*').order('tx_date', { ascending: false }).limit(2000), sb.from('bank_reconciliations').select('*').order('as_of', { ascending: false }),
      sb.from('expenses').select('expense_date,amount_thb,payment_status,payment_date').limit(10000), sb.from('acc_accounts').select('id,code,name_en,name_ja,type,is_active').order('sort_order'),
      sb.from('budget_amounts').select('month,amount_thb').limit(5000)])
    if (b.error) { flash('err', b.error.message); return }
    setSt((a.data ?? null) as unknown as Settings | null); setTrs((b.data ?? []) as unknown as Transfer[]); setAccts((c.data ?? []) as unknown as Account[]); setBals((d.data ?? []) as unknown as Bal[])
    setTxs((e.data ?? []) as unknown as Tx[]); setRecs((f.data ?? []) as unknown as Recon[]); setExps((g.data ?? []) as unknown as Exp[]); setAccs((h.data ?? []) as unknown as Acc[]); setBuds((i.data ?? []) as unknown as Bud[])
  }, [sb, flash])
  useEffect(() => {
    sb.auth.getUser().then(async (res) => {
      const user = res.data.user
      if (!user) { setAdmin(false); return }
      const { data } = await sb.from('users').select('role').eq('id', user.id).single()
      const ok = data?.role === 'admin'; setAdmin(ok); if (ok) reload()
    })
  }, [sb, reload])
  if (admin === null) return <div className="p-6 text-slate-400">読み込み中...</div>
  if (!admin) return <div className="p-6 text-sm text-slate-600">この機能は管理者のみ利用できます。 / Administrators only.</div>
  const P = { sb, flash, reload }
  return (
    <div className="p-4 md:p-6 space-y-4 max-w-[1400px]">
      <div><h1 className="text-xl font-bold text-slate-900">Funding & Finance / 資金管理</h1>
        <p className="text-xs text-slate-500 mt-0.5">親会社からの資金拠出、銀行口座・現金、資金繰りを管理します。親会社からの送金は売上ではありません。登録資本金・許可上の必要資金・実送金額・会計上の勘定は別々に管理し、勘定区分は現地CPAの確認後に確定します。</p></div>
      <div className="flex flex-wrap gap-1 border-b">
        {TABS.map(([k, l]) => <button key={k} onClick={() => setTab(k)} className={'px-3 py-2 text-sm border-b-2 -mb-px ' + (tab === k ? 'border-blue-600 text-blue-700 font-medium' : 'border-transparent text-slate-500 hover:text-slate-800')}>{l}</button>)}
      </div>
      {msg && <div className={'text-sm rounded-md px-3 py-2 ' + (msg.t === 'ok' ? 'bg-green-50 text-green-700' : 'bg-red-50 text-red-700')}>{msg.s}</div>}
      {tab === 'overview' && <Overview st={st} trs={trs} bals={bals} txs={txs} exps={exps} setTab={setTab} />}
      {tab === 'history' && <History {...P} trs={trs} accts={accts} accs={accs} />}
      {tab === 'bank' && <Bank {...P} accts={accts} bals={bals} txs={txs} recs={recs} />}
      {tab === 'flow' && <Flow bals={bals} exps={exps} buds={buds} />}
      {tab === 'settings' && <SettingsTab {...P} st={st} />}
    </div>)
}

type PP = { sb: SB; flash: Flash; reload: () => Promise<void> }

function Card2({ label, value, sub, warn }: { label: string; value: string; sub?: string; warn?: boolean }) {
  return <div className={'rounded-lg border px-4 py-3 ' + (warn ? 'bg-amber-50 border-amber-200' : '')}><div className="text-xs text-slate-500">{label}</div><div className="text-xl font-bold tabular-nums">{value}</div>{sub && <div className="text-[11px] text-slate-500">{sub}</div>}</div>
}

function Overview({ st, trs, bals, txs, exps, setTab }: { st: Settings | null; trs: Transfer[]; bals: Bal[]; txs: Tx[]; exps: Exp[]; setTab: (t: Tab) => void }) {
  const now = new Date(); const thisM = ymd(now).slice(0, 7); const thisY = String(now.getFullYear())
  const recv = trs.filter(t => t.status === 'received')
  const recvThb = sum(recv, t => Number(t.amount_received_thb ?? 0))
  const ccy = st?.required_investment_ccy ?? 'THB'
  const target = st?.required_investment ?? null
  const recvCcy = sum(recv.filter(t => ccy === 'THB' || t.currency_sent === ccy), t => ccy === 'THB' ? Number(t.amount_received_thb ?? 0) : Number(t.amount_sent ?? 0))
  const other = recv.filter(t => ccy !== 'THB' && t.currency_sent !== ccy).length
  const pct = target ? Math.min(100, (recvCcy / target) * 100) : null
  const paid = (e: Exp) => e.payment_status === '支払済'
  const accrM = sum(exps.filter(e => ym(e.expense_date) === thisM), e => Number(e.amount_thb))
  const paidM = sum(exps.filter(e => paid(e) && ym(e.payment_date) === thisM), e => Number(e.amount_thb))
  const ytd = sum(exps.filter(e => e.expense_date.slice(0, 4) === thisY), e => Number(e.amount_thb))
  const unpaid = sum(exps.filter(e => !paid(e)), e => Number(e.amount_thb))
  const bank = sum(bals.filter(b => b.kind === 'bank'), b => Number(b.book_balance))
  const cash = sum(bals.filter(b => b.kind === 'cash'), b => Number(b.book_balance))
  const planned = trs.filter(t => t.status === 'planned' || t.status === 'sent')
  // 月次の推移（入金・支払・残高）
  const months: string[] = []; for (let i = 5; i >= 0; i--) { const d = new Date(now.getFullYear(), now.getMonth() - i, 1); months.push(ymd(d).slice(0, 7)) }
  const live = txs.filter(t => t.status === 'posted')
  const data = months.map(m => ({ m, inn: sum(live.filter(t => t.direction === 'in' && ym(t.tx_date) === m), t => Number(t.amount_thb)), out: sum(live.filter(t => t.direction === 'out' && ym(t.tx_date) === m), t => Number(t.amount_thb)) }))
  const totalNow = bank + cash
  let run = totalNow - sum(data, d => d.inn - d.out)
  const series = data.map(d => { run += d.inn - d.out; return { ...d, bal: run } })
  const mx = Math.max(1, ...series.map(s => Math.max(s.inn, s.out, Math.abs(s.bal))))
  return (
    <div className="space-y-3">
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <Card2 label={'許可上の必要資金（' + ccy + '）'} value={target === null ? '未設定' : money(target)} sub={'登録資本金: ' + (st?.registered_capital == null ? '未設定' : money(st.registered_capital) + ' ' + (st.registered_capital_ccy ?? ''))} />
        <Card2 label="親会社からの累計資金受入（THB）" value={money(recvThb)} sub={'入金済 ' + recv.length + '件'} />
        <Card2 label={'未送金額（' + ccy + '）'} value={target === null ? '-' : money(Math.max(0, target - recvCcy))} sub={pct === null ? '' : '進捗 ' + pct.toFixed(1) + '%'} warn={target !== null && target - recvCcy > 0} />
        <Card2 label="送金予定（未入金）" value={String(planned.length) + '件'} sub={planned.length ? planned.map(p => (p.planned_date ?? p.transfer_date ?? '') + ' ' + money(p.planned_amount ?? p.amount_sent) + ' ' + (p.planned_ccy ?? p.currency_sent ?? '')).join(' / ') : ''} />
      </div>
      {pct !== null && <div><div className="h-2 rounded bg-slate-100 overflow-hidden"><div className="h-2 bg-blue-600" style={{ width: pct + '%' }} /></div>{other > 0 && <p className="text-[11px] text-amber-700 mt-1">通貨が{ccy}と異なる入金済み{other}件は進捗に含めていません（THB入金額は累計に含みます）。</p>}</div>}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <Card2 label="銀行預金残高（帳簿）" value={money(bank)} />
        <Card2 label="現金残高（帳簿）" value={money(cash)} />
        <Card2 label="当月 経費発生額" value={money(accrM)} sub={'支払済 ' + money(paidM)} />
        <Card2 label="年間累計 経費" value={money(ytd)} />
        <Card2 label="未払経費（支払済以外）" value={money(unpaid)} />
        <Card2 label="前払費用" value="未対応" sub="会計仕訳の実装後に表示" />
        <Card2 label="資金残高（銀行＋現金）" value={money(totalNow)} />
        <Card2 label="口座数" value={String(bals.length)} sub={bals.length === 0 ? '口座開設後に「口座・現金」で登録' : ''} />
      </div>
      <Card><CardContent className="pt-4"><p className="text-sm font-semibold mb-2">資金受入・支出・残高の推移（直近6か月・帳簿ベース）</p>
        <svg viewBox="0 0 600 180" className="w-full max-w-3xl">
          {series.map((s, i) => { const x = 20 + i * 95; const h = (v: number) => (v / mx) * 120; return <g key={s.m}>
            <rect x={x} y={140 - h(s.inn)} width={24} height={h(s.inn)} fill="#2563eb" /><rect x={x + 28} y={140 - h(s.out)} width={24} height={h(s.out)} fill="#f59e0b" />
            <text x={x + 26} y={158} fontSize="9" textAnchor="middle" fill="#64748b">{s.m}</text><text x={x + 26} y={170} fontSize="8" textAnchor="middle" fill="#0f172a">{money(s.bal)}</text></g> })}
          <line x1="10" x2="590" y1="140" y2="140" stroke="#cbd5e1" /></svg>
        <p className="text-[11px] text-slate-500">青: 入金 / 橙: 出金 / 下段の数値: 月末の帳簿残高。銀行・現金の取引が登録されると表示されます。</p></CardContent></Card>
      <div className="text-xs text-slate-500">会計との連携（仕訳・試算表・BS）は次の手順で追加します。 <button className="text-blue-600 underline" onClick={() => setTab('history')}>資金拠出履歴へ</button></div>
    </div>)
}

function History({ sb, flash, reload, trs, accts, accs }: PP & { trs: Transfer[]; accts: Account[]; accs: Acc[] }) {
  const [e, setE] = useState<Partial<Transfer> | null>(null)
  const [file, setFile] = useState<File | null>(null)
  const [busy, setBusy] = useState(false)
  const set = (k: keyof Transfer, v: unknown) => setE(p => ({ ...p, [k]: v }))
  const thbEq = e && e.amount_sent != null && e.fx_rate != null ? Math.round(e.amount_sent * e.fx_rate * 100) / 100 : null
  const diff = e && e.status === 'received' && thbEq !== null && e.amount_received_thb != null ? Math.round((e.amount_received_thb + (e.remittance_fee_thb ?? 0) - thbEq) * 100) / 100 : null
  async function save() {
    if (!e) return
    setBusy(true)
    try {
      let evidence_path = e.evidence_path ?? null; let evidence_name = e.evidence_name ?? null
      if (file) {
        const path = 'transfers/' + Date.now() + '_' + file.name.replace(/[^\w.-]+/g, '_')
        const up = await sb.storage.from('funding-docs').upload(path, file, { upsert: false }); if (up.error) throw new Error(up.error.message)
        evidence_path = path; evidence_name = file.name
      }
      const b = { status: e.status ?? 'planned', planned_date: e.planned_date || null, planned_amount: e.planned_amount ?? null, planned_ccy: e.planned_ccy || null, transfer_date: e.transfer_date || null, source_name: e.source_name || null,
        amount_sent: e.amount_sent ?? null, currency_sent: e.currency_sent || null, fx_rate: e.fx_rate ?? null, receipt_date: e.receipt_date || null, bank_account_id: e.bank_account_id || null, amount_received_thb: e.amount_received_thb ?? null,
        remittance_fee_thb: e.remittance_fee_thb ?? 0, evidence_path, evidence_name, acc_account_id: e.acc_account_id || null, cancel_reason: e.cancel_reason || null, note: e.note || null }
      const r = e.id ? await sb.from('fund_transfers').update(b as never).eq('id', e.id) : await sb.from('fund_transfers').insert(b as never)
      if (r.error) throw new Error(r.error.message)
      setE(null); setFile(null); await reload(); flash('ok', '保存しました（入金済みは口座の入金取引に自動反映されます）')
    } catch (er) { flash('err', (er as Error).message) } finally { setBusy(false) }
  }
  async function open(t: Transfer) { const { data, error } = await sb.storage.from('funding-docs').createSignedUrl(t.evidence_path as string, 120); if (error || !data) flash('err', error?.message ?? 'URLを取得できません'); else window.open(data.signedUrl, '_blank') }
  async function cancel(t: Transfer) {
    const r = prompt('取消の理由を入力してください（入金済みの場合は口座の入金取引も無効になります）'); if (!r) return
    const { error } = await sb.from('fund_transfers').update({ status: 'cancelled', cancel_reason: r } as never).eq('id', t.id)
    if (error) flash('err', error.message); else { await reload(); flash('ok', '取消しました') }
  }
  const eqAcc = accs.filter(a => a.is_active && (a.type === 'equity' || a.type === 'liability'))
  const L = (label: string, node: React.ReactNode) => <label className="text-xs space-y-1 block"><span className="text-slate-500">{label}</span>{node}</label>
  const recvTot = sum(trs.filter(t => t.status === 'received'), t => Number(t.amount_received_thb ?? 0))
  return (
    <div className="space-y-3">
      <div className="flex items-center gap-3"><Button size="sm" onClick={() => setE({ status: 'planned', remittance_fee_thb: 0, currency_sent: 'JPY' })}>送金を登録</Button><span className="text-xs text-slate-500">入金済の累計: <b>{money(recvTot)}</b> THB</span></div>
      {e && <Card><CardContent className="pt-4 space-y-3"><p className="text-sm font-semibold">{e.id ? '資金拠出の編集' : '資金拠出の登録'}</p>
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
          {L('状態', <select value={e.status} onChange={ev => set('status', ev.target.value)} className={inp + ' w-full'}><option value="planned">送金予定</option><option value="sent">送金済（入金待ち）</option><option value="received">入金済</option></select>)}
          {e.status === 'planned' && <>{L('送金予定日', <input type="date" value={e.planned_date ?? ''} onChange={ev => set('planned_date', ev.target.value)} className={inp + ' w-full'} />)}{L('予定額', <input type="number" step="0.01" value={e.planned_amount ?? ''} onChange={ev => set('planned_amount', num(ev.target.value))} className={inp + ' w-full'} />)}{L('予定通貨', <select value={e.planned_ccy ?? ''} onChange={ev => set('planned_ccy', ev.target.value)} className={inp + ' w-full'}><option value="">-</option>{CCY.map(c => <option key={c}>{c}</option>)}</select>)}</>}
          {e.status !== 'planned' && <>
            {L('送金日', <input type="date" value={e.transfer_date ?? ''} onChange={ev => set('transfer_date', ev.target.value)} className={inp + ' w-full'} />)}
            {L('送金元', <input value={e.source_name ?? ''} onChange={ev => set('source_name', ev.target.value)} className={inp + ' w-full'} />)}
            {L('送金額', <input type="number" step="0.01" value={e.amount_sent ?? ''} onChange={ev => set('amount_sent', num(ev.target.value))} className={inp + ' w-full'} />)}
            {L('送金通貨', <select value={e.currency_sent ?? ''} onChange={ev => { set('currency_sent', ev.target.value); if (ev.target.value === 'THB') set('fx_rate', 1) }} className={inp + ' w-full'}><option value="">-</option>{CCY.map(c => <option key={c}>{c}</option>)}</select>)}
            {L('為替レート（1単位あたりTHB）', <input type="number" step="0.0001" value={e.fx_rate ?? ''} onChange={ev => set('fx_rate', num(ev.target.value))} className={inp + ' w-full'} />)}
            <div className="text-xs space-y-1"><span className="text-slate-500">THB換算額</span><div className="h-8 flex items-center font-medium">{money(thbEq)}</div></div></>}
          {e.status === 'received' && <>
            {L('タイ側の入金日', <input type="date" value={e.receipt_date ?? ''} onChange={ev => set('receipt_date', ev.target.value)} className={inp + ' w-full'} />)}
            {L('入金先口座', <select value={e.bank_account_id ?? ''} onChange={ev => set('bank_account_id', ev.target.value)} className={inp + ' w-full'}><option value="">選択</option>{accts.filter(a => a.is_active).map(a => <option key={a.id} value={a.id}>{a.name}</option>)}</select>)}
            {L('実際の入金額（THB）', <input type="number" step="0.01" value={e.amount_received_thb ?? ''} onChange={ev => set('amount_received_thb', num(ev.target.value))} className={inp + ' w-full'} />)}
            {L('送金手数料（途中控除分・THB）', <input type="number" step="0.01" value={e.remittance_fee_thb ?? 0} onChange={ev => set('remittance_fee_thb', num(ev.target.value) ?? 0)} className={inp + ' w-full'} />)}</>}
          {L('会計上の勘定（未確定でも可）', <select value={e.acc_account_id ?? ''} onChange={ev => set('acc_account_id', ev.target.value)} className={inp + ' w-full'}><option value="">未確定（現地CPA確認待ち）</option>{eqAcc.map(a => <option key={a.id} value={a.id}>{a.code + ' ' + a.name_en}</option>)}</select>)}
          {L('送金証憑（PDF・画像）', <input type="file" accept=".pdf,image/*" onChange={ev => setFile(ev.target.files?.[0] ?? null)} className="text-xs" />)}
          {L('備考', <input value={e.note ?? ''} onChange={ev => set('note', ev.target.value)} className={inp + ' w-full'} />)}
        </div>
        {diff !== null && <div className="text-sm bg-slate-50 rounded px-3 py-2">THB換算額 {money(thbEq)} ／ 入金額 {money(e.amount_received_thb)} ／ 手数料 {money(e.remittance_fee_thb)} → 為替差額（残差） <b>{money(diff)}</b></div>}
        <div className="flex gap-2"><Button size="sm" onClick={save} disabled={busy}>保存</Button><Button size="sm" variant="outline" onClick={() => { setE(null); setFile(null) }}>キャンセル</Button></div></CardContent></Card>}
      <Card><CardContent className="p-0 overflow-x-auto"><table className="w-full text-xs"><thead><tr className="border-b bg-slate-50 text-slate-500">
        <th className="text-left p-2">状態</th><th className="text-left p-2">送金日/予定日</th><th className="text-left p-2">入金日</th><th className="text-left p-2">送金元</th><th className="p-2 text-right">送金額</th><th className="p-2 text-right">レート</th><th className="p-2 text-right">THB換算</th><th className="p-2 text-right">入金額</th><th className="p-2 text-right">手数料</th><th className="p-2 text-right">為替差額</th><th className="text-left p-2">入金先</th><th className="p-2" /></tr></thead>
        <tbody>{trs.map(t => <tr key={t.id} className={'border-b ' + (t.status === 'cancelled' ? 'text-slate-400' : '')}>
          <td className="p-2">{ST[t.status]}{t.status === 'cancelled' && <div className="text-[10px]">{t.cancel_reason}</div>}</td><td className="p-2">{t.transfer_date ?? t.planned_date ?? '-'}</td><td className="p-2">{t.receipt_date ?? '-'}</td><td className="p-2">{t.source_name ?? ''}</td>
          <td className="p-2 text-right">{money(t.amount_sent ?? t.planned_amount)} {t.currency_sent ?? t.planned_ccy ?? ''}</td><td className="p-2 text-right">{t.fx_rate ?? '-'}</td><td className="p-2 text-right">{money(t.thb_equivalent)}</td>
          <td className="p-2 text-right font-medium">{money(t.amount_received_thb)}</td><td className="p-2 text-right">{money(t.remittance_fee_thb)}</td><td className="p-2 text-right">{money(t.fx_diff_thb)}</td><td className="p-2">{accts.find(a => a.id === t.bank_account_id)?.name ?? '-'}</td>
          <td className="p-2 text-right whitespace-nowrap">{t.evidence_path && <button className="text-blue-600 underline mr-2" onClick={() => open(t)}>証憑</button>}{t.status !== 'cancelled' && <><button className="text-blue-600 underline mr-2" onClick={() => setE(t)}>編集</button><button className="text-red-600 underline" onClick={() => cancel(t)}>取消</button></>}</td></tr>)}
          {trs.length === 0 && <tr><td colSpan={12} className="p-6 text-center text-slate-400">資金拠出の記録はありません。送金予定から登録できます。</td></tr>}</tbody></table></CardContent></Card>
      <p className="text-[11px] text-slate-400">為替差額（残差）＝入金額＋手数料−THB換算額。送金記録は削除できず、取消のみです（理由が履歴に残ります）。親会社からの送金は売上に計上しません。</p>
    </div>)
}

function Bank({ sb, flash, reload, accts, bals, txs, recs }: PP & { accts: Account[]; bals: Bal[]; txs: Tx[]; recs: Recon[] }) {
  const [sel, setSel] = useState('')
  const [a, setA] = useState<Partial<Account> | null>(null)
  const [t, setT] = useState<Partial<Tx> | null>(null)
  const [stmt, setStmt] = useState({ as_of: ymd(new Date()), bal: '', note: '' })
  const cur = sel || accts[0]?.id || ''
  const acct = accts.find(x => x.id === cur)
  const list = txs.filter(x => x.bank_account_id === cur)
  const bookAt = acct ? Number(acct.opening_balance) + sum(list.filter(x => x.status === 'posted' && x.tx_date <= stmt.as_of), x => x.direction === 'in' ? Number(x.amount_thb) : -Number(x.amount_thb)) : 0
  const stmtN = stmt.bal === '' ? null : Number(stmt.bal)
  const unm = list.filter(x => x.status === 'posted' && x.recon_status === 'unmatched').length
  async function saveAcct() {
    if (!a?.name) { flash('err', '口座名を入力してください'); return }
    const b = { name: a.name, kind: a.kind ?? 'bank', bank_name: a.bank_name || null, branch: a.branch || null, account_no_masked: a.account_no_masked || null, opening_date: a.opening_date || null, opening_balance: a.opening_balance ?? 0, is_active: a.is_active ?? true, note: a.note || null }
    const r = a.id ? await sb.from('bank_accounts').update(b as never).eq('id', a.id) : await sb.from('bank_accounts').insert(b as never)
    if (r.error) flash('err', r.error.message); else { setA(null); await reload(); flash('ok', '保存しました') }
  }
  async function saveTx() {
    if (!t || !cur || !t.tx_date || !t.amount_thb) { flash('err', '日付と金額を入力してください'); return }
    const { error } = await sb.from('bank_transactions').insert({ bank_account_id: cur, tx_date: t.tx_date, direction: t.direction ?? 'out', amount_thb: t.amount_thb, tx_type: t.tx_type ?? 'other', description: t.description || null, counterparty: t.counterparty || null, ref_no: t.ref_no || null } as never)
    if (error) flash('err', error.message); else { setT(null); await reload(); flash('ok', '取引を登録しました') }
  }
  async function toggle(x: Tx) { const { error } = await sb.from('bank_transactions').update({ recon_status: x.recon_status === 'matched' ? 'unmatched' : 'matched' } as never).eq('id', x.id); if (error) flash('err', error.message); else reload() }
  async function voidTx(x: Tx) { const r = prompt('無効にする理由を入力してください'); if (!r) return; const { error } = await sb.from('bank_transactions').update({ status: 'void', void_reason: r } as never).eq('id', x.id); if (error) flash('err', error.message); else { await reload(); flash('ok', '無効にしました') } }
  async function saveRecon() {
    if (!cur || stmtN === null) { flash('err', '明細（実査）残高を入力してください'); return }
    const { error } = await sb.from('bank_reconciliations').insert({ bank_account_id: cur, as_of: stmt.as_of, statement_balance: stmtN, book_balance: bookAt, difference: Math.round((stmtN - bookAt) * 100) / 100, note: stmt.note || null } as never)
    if (error) flash('err', error.message); else { setStmt({ ...stmt, bal: '', note: '' }); await reload(); flash('ok', '照合結果を記録しました') }
  }
  const L = (label: string, node: React.ReactNode) => <label className="text-xs space-y-1 block"><span className="text-slate-500">{label}</span>{node}</label>
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2"><Button size="sm" onClick={() => setA({ kind: 'bank', opening_balance: 0, is_active: true })}>口座・現金を追加</Button>
        {accts.length > 0 && <select value={cur} onChange={ev => setSel(ev.target.value)} className={inp}>{accts.map(x => <option key={x.id} value={x.id}>{(x.kind === 'cash' ? '[現金] ' : '[銀行] ') + x.name}</option>)}</select>}</div>
      {a && <Card><CardContent className="pt-4 space-y-3"><p className="text-sm font-semibold">{a.id ? '口座の編集' : '口座・現金の追加'}</p>
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
          {L('種別', <select value={a.kind} onChange={ev => setA({ ...a, kind: ev.target.value as 'bank' | 'cash' })} className={inp + ' w-full'}><option value="bank">銀行口座</option><option value="cash">現金</option></select>)}
          {L('名称', <input value={a.name ?? ''} onChange={ev => setA({ ...a, name: ev.target.value })} className={inp + ' w-full'} />)}
          {L('銀行名', <input value={a.bank_name ?? ''} onChange={ev => setA({ ...a, bank_name: ev.target.value })} className={inp + ' w-full'} />)}
          {L('支店', <input value={a.branch ?? ''} onChange={ev => setA({ ...a, branch: ev.target.value })} className={inp + ' w-full'} />)}
          {L('口座番号（下4桁のみ）', <input value={a.account_no_masked ?? ''} maxLength={8} onChange={ev => setA({ ...a, account_no_masked: ev.target.value })} className={inp + ' w-full'} />)}
          {L('開設日・開始日', <input type="date" value={a.opening_date ?? ''} onChange={ev => setA({ ...a, opening_date: ev.target.value })} className={inp + ' w-full'} />)}
          {L('期首残高（THB）', <input type="number" step="0.01" value={a.opening_balance ?? 0} onChange={ev => setA({ ...a, opening_balance: num(ev.target.value) ?? 0 })} className={inp + ' w-full'} />)}
          <label className="text-xs flex items-end gap-1 pb-2"><input type="checkbox" checked={a.is_active ?? true} onChange={ev => setA({ ...a, is_active: ev.target.checked })} />有効</label></div>
        <div className="flex gap-2"><Button size="sm" onClick={saveAcct}>保存</Button><Button size="sm" variant="outline" onClick={() => setA(null)}>キャンセル</Button></div></CardContent></Card>}
      {accts.length === 0 && <p className="text-sm text-slate-500">口座が未登録です（現在、銀行口座は未開設）。開設後に追加してください。現金は「現金」として追加できます。</p>}
      {accts.length > 0 && <div className="grid grid-cols-2 md:grid-cols-4 gap-3">{bals.map(b => <button key={b.id} onClick={() => setSel(b.id)} className={'text-left rounded-lg border px-4 py-3 ' + (b.id === cur ? 'border-blue-500 bg-blue-50' : '')}><div className="text-xs text-slate-500">{b.kind === 'cash' ? '現金' : '銀行'}: {b.name}</div><div className="text-lg font-bold tabular-nums">{money(b.book_balance)}</div><div className="text-[11px] text-slate-500">入金 {money(b.total_in)} / 出金 {money(b.total_out)}</div></button>)}</div>}
      {acct && <>
        <div className="flex items-center gap-3 text-sm"><b>{acct.name}</b><button className="text-blue-600 underline text-xs" onClick={() => setA(acct)}>口座を編集</button><Button size="sm" onClick={() => setT({ direction: 'out', tx_type: 'other', tx_date: ymd(new Date()) })}>取引を登録</Button><span className="text-xs text-slate-500">未照合 {unm}件</span></div>
        {t && <Card><CardContent className="pt-4 space-y-3"><p className="text-sm font-semibold">取引の登録（手入力）</p>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            {L('日付', <input type="date" value={t.tx_date ?? ''} onChange={ev => setT({ ...t, tx_date: ev.target.value })} className={inp + ' w-full'} />)}
            {L('入出金', <select value={t.direction} onChange={ev => setT({ ...t, direction: ev.target.value as 'in' | 'out' })} className={inp + ' w-full'}><option value="out">出金</option><option value="in">入金</option></select>)}
            {L('金額（THB）', <input type="number" step="0.01" value={t.amount_thb ?? ''} onChange={ev => setT({ ...t, amount_thb: num(ev.target.value) ?? undefined })} className={inp + ' w-full'} />)}
            {L('区分', <select value={t.tx_type} onChange={ev => setT({ ...t, tx_type: ev.target.value })} className={inp + ' w-full'}>{Object.entries(TXT).filter(([k]) => k !== 'funding_in').map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>)}
            {L('内容', <input value={t.description ?? ''} onChange={ev => setT({ ...t, description: ev.target.value })} className={inp + ' w-full'} />)}
            {L('相手先', <input value={t.counterparty ?? ''} onChange={ev => setT({ ...t, counterparty: ev.target.value })} className={inp + ' w-full'} />)}
            {L('参照番号', <input value={t.ref_no ?? ''} onChange={ev => setT({ ...t, ref_no: ev.target.value })} className={inp + ' w-full'} />)}</div>
          <p className="text-[11px] text-slate-500">資金受入は「資金拠出履歴」から登録してください（入金取引が自動で作られます）。</p>
          <div className="flex gap-2"><Button size="sm" onClick={saveTx}>登録</Button><Button size="sm" variant="outline" onClick={() => setT(null)}>キャンセル</Button></div></CardContent></Card>}
        <Card><CardContent className="p-0 overflow-x-auto"><table className="w-full text-xs"><thead><tr className="border-b bg-slate-50 text-slate-500"><th className="text-left p-2">日付</th><th className="text-left p-2">区分</th><th className="text-left p-2">内容・相手先</th><th className="p-2 text-right">入金</th><th className="p-2 text-right">出金</th><th className="p-2">照合</th><th className="p-2" /></tr></thead>
          <tbody>{list.map(x => <tr key={x.id} className={'border-b ' + (x.status === 'void' ? 'text-slate-400 line-through' : '')}><td className="p-2">{x.tx_date}</td><td className="p-2">{TXT[x.tx_type]}</td><td className="p-2">{[x.description, x.counterparty, x.ref_no].filter(Boolean).join(' / ')}{x.status === 'void' && <span> （無効: {x.void_reason}）</span>}</td>
            <td className="p-2 text-right">{x.direction === 'in' ? money(x.amount_thb) : ''}</td><td className="p-2 text-right">{x.direction === 'out' ? money(x.amount_thb) : ''}</td>
            <td className="p-2 text-center">{x.status === 'posted' && <input type="checkbox" checked={x.recon_status === 'matched'} onChange={() => toggle(x)} />}</td>
            <td className="p-2 text-right">{x.status === 'posted' && !x.fund_transfer_id && <button className="text-red-600 underline" onClick={() => voidTx(x)}>無効</button>}</td></tr>)}
            {list.length === 0 && <tr><td colSpan={7} className="p-6 text-center text-slate-400">取引はありません</td></tr>}</tbody></table></CardContent></Card>
        <Card><CardContent className="pt-4 space-y-3"><p className="text-sm font-semibold">残高照合（銀行明細・現金実査 ⇔ 帳簿）</p>
          <div className="flex flex-wrap items-end gap-2">
            {L('基準日', <input type="date" value={stmt.as_of} onChange={ev => setStmt({ ...stmt, as_of: ev.target.value })} className={inp} />)}
            {L('明細・実査の残高（THB）', <input type="number" step="0.01" value={stmt.bal} onChange={ev => setStmt({ ...stmt, bal: ev.target.value })} className={inp + ' w-40'} />)}
            {L('備考', <input value={stmt.note} onChange={ev => setStmt({ ...stmt, note: ev.target.value })} className={inp + ' w-48'} />)}
            <Button size="sm" onClick={saveRecon}>照合結果を記録</Button></div>
          <div className="text-sm bg-slate-50 rounded px-3 py-2">帳簿残高（{stmt.as_of}時点） <b>{money(bookAt)}</b>　差異 <b className={stmtN !== null && Math.abs(stmtN - bookAt) >= 0.005 ? 'text-red-600' : ''}>{stmtN === null ? '-' : money(stmtN - bookAt)}</b></div>
          <table className="w-full text-xs"><thead><tr className="border-b text-slate-500"><th className="text-left p-1.5">基準日</th><th className="p-1.5 text-right">明細残高</th><th className="p-1.5 text-right">帳簿残高</th><th className="p-1.5 text-right">差異</th><th className="text-left p-1.5">備考</th></tr></thead>
            <tbody>{recs.filter(r => r.bank_account_id === cur).map(r => <tr key={r.id} className="border-b"><td className="p-1.5">{r.as_of}</td><td className="p-1.5 text-right">{money(r.statement_balance)}</td><td className="p-1.5 text-right">{money(r.book_balance)}</td><td className="p-1.5 text-right">{money(r.difference)}</td><td className="p-1.5">{r.note}</td></tr>)}</tbody></table>
          <p className="text-[11px] text-slate-400">照合記録は変更・削除できません。銀行明細ファイルの取り込みは今後の拡張です（現在は手入力と照合チェック）。</p></CardContent></Card></>}
    </div>)
}

function Flow({ bals, exps, buds }: { bals: Bal[]; exps: Exp[]; buds: Bud[] }) {
  const now = new Date()
  const balance = sum(bals, b => Number(b.book_balance))
  const past: { m: string; v: number }[] = []
  for (let i = 3; i >= 1; i--) { const d = new Date(now.getFullYear(), now.getMonth() - i, 1); const m = ymd(d).slice(0, 7); const v = sum(exps.filter(e => ym(e.expense_date) === m), e => Number(e.amount_thb)); past.push({ m, v }) }
  const withData = past.filter(p => p.v > 0)
  const avg = withData.length ? sum(withData, p => p.v) / withData.length : null
  const thisM = ymd(now).slice(0, 7)
  const fut = buds.filter(b => ym(b.month) >= thisM).sort((a, b) => a.month.localeCompare(b.month))
  const unpaid = sum(exps.filter(e => e.payment_status !== '支払済'), e => Number(e.amount_thb))
  const runway = avg && avg > 0 ? balance / avg : null
  return (
    <div className="space-y-3">
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <Card2 label="現在の資金残高（銀行＋現金）" value={money(balance)} />
        <Card2 label="月間平均経費（直近3か月・実績あり月）" value={avg === null ? '実績なし' : money(avg)} sub={withData.length ? withData.length + 'か月分の平均' : ''} />
        <Card2 label="運営可能な概算月数" value={runway === null ? '-' : runway.toFixed(1) + 'か月'} sub="現在残高 ÷ 月間平均経費（参考値）" warn={runway !== null && runway < 3} />
        <Card2 label="未払経費（支払予定）" value={money(unpaid)} />
      </div>
      <Card><CardContent className="pt-4"><p className="text-sm font-semibold mb-2">登録済みの予算（今月以降）</p>
        {fut.length === 0 ? <p className="text-sm text-slate-500">予算が登録されていません。予算管理に登録すると、ここに表示されます。</p> :
          <table className="w-full text-xs max-w-md"><thead><tr className="border-b text-slate-500"><th className="text-left p-1.5">月</th><th className="p-1.5 text-right">予算合計</th></tr></thead>
            <tbody>{[...new Set(fut.map(f => ym(f.month)))].map(m => <tr key={m} className="border-b"><td className="p-1.5">{m}</td><td className="p-1.5 text-right">{money(sum(fut.filter(f => ym(f.month) === m), f => Number(f.amount_thb)))}</td></tr>)}</tbody></table>}
      </CardContent></Card>
      <p className="text-[11px] text-slate-400">将来予測は、実績と登録済みの予算・未払経費に基づく参考値です。収入の予測は行いません。追加送金が必要となる時期は、残高と月間平均経費から上記の月数を目安に判断してください。</p>
    </div>)
}

function SettingsTab({ sb, flash, reload, st }: PP & { st: Settings | null }) {
  const [e, setE] = useState<Partial<Settings>>({})
  const [hist, setHist] = useState<{ changed_at: string; old_data: Record<string, unknown> | null; new_data: Record<string, unknown> | null }[]>([])
  useEffect(() => { if (st) setE(st) }, [st])
  useEffect(() => { sb.from('payroll_audit').select('changed_at,old_data,new_data').eq('table_name', 'fund_settings').order('changed_at', { ascending: false }).limit(30).then(r => setHist((r.data ?? []) as never)) }, [sb, st])
  const set = (k: keyof Settings, v: unknown) => setE(p => ({ ...p, [k]: v }))
  async function save() {
    if (!st) return
    const b = { registered_capital: e.registered_capital ?? null, registered_capital_ccy: e.registered_capital_ccy || null, required_investment: e.required_investment ?? null, required_investment_ccy: e.required_investment_ccy || null, planned_initial_funds: e.planned_initial_funds ?? null, planned_initial_funds_ccy: e.planned_initial_funds_ccy || null,
      parent_name: e.parent_name || null, parent_country: e.parent_country || null, parent_address: e.parent_address || null, required_transfer_amount: e.required_transfer_amount ?? null, required_transfer_deadline: e.required_transfer_deadline || null, first_planned_date: e.first_planned_date || null, note: e.note || null }
    const { error } = await sb.from('fund_settings').update(b as never).eq('id', st.id)
    if (error) flash('err', error.message); else { await reload(); flash('ok', '保存しました（変更履歴に記録されます）') }
  }
  const money_ = (k: keyof Settings, kc: keyof Settings, label: string) => (
    <div className="text-xs space-y-1"><span className="text-slate-500">{label}</span><div className="flex gap-1"><input type="number" step="0.01" value={(e[k] as number | null) ?? ''} onChange={ev => set(k, num(ev.target.value))} className={inp + ' w-full'} />
      <select value={(e[kc] as string | null) ?? 'THB'} onChange={ev => set(kc, ev.target.value)} className={inp}>{CCY.map(c => <option key={c}>{c}</option>)}</select></div></div>)
  const L = (label: string, node: React.ReactNode) => <label className="text-xs space-y-1 block"><span className="text-slate-500">{label}</span>{node}</label>
  return (
    <div className="space-y-3">
      <Card><CardContent className="pt-4 space-y-3"><p className="text-sm font-semibold">資本金・必要資金・親会社情報</p>
        <p className="text-xs text-slate-500">以下は別々の項目です。互いに自動では連動せず、会計上の勘定区分（資本金・負債・その他）も現地CPAの確認後に確定します。</p>
        <div className="grid grid-cols-2 md:grid-cols-3 gap-3">
          {money_('registered_capital', 'registered_capital_ccy', '登録資本金（登録上）')}
          {money_('required_investment', 'required_investment_ccy', '許可上の最低投資資金・必要資金')}
          {money_('planned_initial_funds', 'planned_initial_funds_ccy', '初期運営資金の予定額')}
          {L('必要送金額（目標）', <input type="number" step="0.01" value={e.required_transfer_amount ?? ''} onChange={ev => set('required_transfer_amount', num(ev.target.value))} className={inp + ' w-full'} />)}
          {L('必要送金期限', <input type="date" value={e.required_transfer_deadline ?? ''} onChange={ev => set('required_transfer_deadline', ev.target.value)} className={inp + ' w-full'} />)}
          {L('初回送金予定日', <input type="date" value={e.first_planned_date ?? ''} onChange={ev => set('first_planned_date', ev.target.value)} className={inp + ' w-full'} />)}
          {L('親会社名', <input value={e.parent_name ?? ''} onChange={ev => set('parent_name', ev.target.value)} className={inp + ' w-full'} />)}
          {L('親会社の国', <input value={e.parent_country ?? ''} onChange={ev => set('parent_country', ev.target.value)} className={inp + ' w-full'} />)}
          {L('親会社の所在地', <input value={e.parent_address ?? ''} onChange={ev => set('parent_address', ev.target.value)} className={inp + ' w-full'} />)}
          {L('備考', <input value={e.note ?? ''} onChange={ev => set('note', ev.target.value)} className={inp + ' w-full'} />)}</div>
        <Button size="sm" onClick={save}>保存</Button>
        <p className="text-[11px] text-slate-400">初回の実際の送金額・入金日は、資金拠出履歴の最初の入金済み記録から確認できます。通貨はそれぞれ指定できます（金額の比較は同一通貨のみ）。</p></CardContent></Card>
      <Card><CardContent className="p-0 overflow-x-auto"><p className="text-sm font-semibold px-3 pt-3">変更履歴</p>
        <table className="w-full text-xs"><thead><tr className="border-b text-slate-500"><th className="text-left p-2">日時</th><th className="text-left p-2">変更内容</th></tr></thead>
          <tbody>{hist.map((h, i) => { const o = h.old_data ?? {}; const n = h.new_data ?? {}; const ch = Object.keys(n).filter(k => !['updated_at', 'updated_by'].includes(k) && JSON.stringify(o[k]) !== JSON.stringify(n[k])).map(k => k + ': ' + String(o[k] ?? '-') + ' → ' + String(n[k] ?? '-')); return <tr key={i} className="border-b"><td className="p-2 whitespace-nowrap">{h.changed_at.slice(0, 16).replace('T', ' ')}</td><td className="p-2">{ch.join(' / ') || '(変更なし)'}</td></tr> })}
            {hist.length === 0 && <tr><td colSpan={2} className="p-4 text-center text-slate-400">履歴はありません</td></tr>}</tbody></table></CardContent></Card>
    </div>)
}
