'use client'
// Compliance Center: 月次申告(PND1/SSO)・年間カレンダー・電子申告アカウント・書類。管理者のみ。
// パスワード・OTP等の認証情報は保存しない（有効期限・変更状況のみ管理）。
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import { createBrowserClient } from '@/lib/supabase/client'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Card, CardContent } from '@/components/ui/card'

type Task = {
  id: string; kind: string; period: string; title: string; due_date: string | null; status: 'todo' | 'filed' | 'done' | 'na'
  assignee: string | null; filing_type: string; filed_at: string | null; paid_at: string | null; ref_no: string | null; receipt_no: string | null
  headcount: number | null; base_amount: number | null; amount: number | null; steps: Record<string, boolean>; note: string | null; updated_at: string
}
type FileRow = { id: string; task_id: string; category: string; version: number; is_latest: boolean; file_path: string; file_name: string; created_at: string }
type Account = {
  id: string; account_name: string; website: string | null; phone_masked: string | null; otp_required: boolean; responsible: string | null
  password_expiry: string | null; last_password_change: string | null; next_password_change: string | null
  phone_change_status: string; handover_status: string; remarks: string | null
}
type Setting = { key: string; value: string; note: string | null }
type SB = ReturnType<typeof createBrowserClient>
type Flash = (t: 'ok' | 'err', s: string) => void
type Tab = 'dash' | 'tasks' | 'accounts' | 'files' | 'settings'
const TABS: [Tab, string][] = [['dash', 'ダッシュボード / Dashboard'], ['tasks', '年間・月次カレンダー / Calendar'], ['accounts', '電子申告アカウント / E-Filing'], ['files', '書類 / Documents'], ['settings', '設定 / Settings']]

const KIND: Record<string, string> = { pnd1: 'PND 1（給与）', sso: 'SSO 1-10', wht: '源泉(取引先)', closing: '決算', audit: '会計監査', fs_registration: '財務諸表登録', cit: '法人税申告', other: 'その他' }
const MONTHLY = ['pnd1', 'sso', 'wht']
const STATUS: Record<string, string> = { todo: '未対応', filed: '申告済み', done: '完了', na: '対象外' }
const CAT: Record<string, string> = { filed_doc: '申告済み書類', ack: '受付結果', receipt: '領収書・納付証憑', submitted_to_tttp: 'TTTP提出資料', received_from_tttp: 'TTTP受領資料', other: 'その他' }
const PROG: Record<string, string> = { not_started: '未着手', in_progress: '対応中', done: '完了', na: '対象外' }
const STEPS: [string, string][] = [['s1', '1. General Information'], ['s2', '2. Tax Calculation'], ['s3', '3. Tax Summary'], ['s4', '4. Filing Confirmation']]
const money = (n: number | null) => n === null || n === undefined ? '-' : Number(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const today = () => { const d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0') }
const left = (due: string | null) => due ? Math.round((Date.parse(due) - Date.parse(today())) / 86400000) : null

function Pill({ due, done, na }: { due: string | null; done?: boolean; na?: boolean }) {
  if (na) return <span className="text-[10px] px-1.5 py-0.5 rounded bg-slate-100 text-slate-500 whitespace-nowrap">対象外</span>
  if (done) return <span className="text-[10px] px-1.5 py-0.5 rounded bg-green-100 text-green-700 whitespace-nowrap">完了</span>
  const d = left(due); if (d === null) return null
  const [cls, txt]: [string, string] = d < 0 ? ['bg-red-100 text-red-700 font-semibold', '期限超過 ' + (-d) + '日'] : d === 0 ? ['bg-red-100 text-red-700 font-semibold', '本日期限'] : d <= 3 ? ['bg-red-50 text-red-600', 'あと' + d + '日'] : d <= 7 ? ['bg-orange-100 text-orange-700', 'あと' + d + '日'] : d <= 14 ? ['bg-amber-100 text-amber-800', 'あと' + d + '日'] : d <= 30 ? ['bg-yellow-50 text-yellow-800', 'あと' + d + '日'] : ['bg-slate-100 text-slate-500', 'あと' + d + '日']
  return <span className={'text-[10px] px-1.5 py-0.5 rounded whitespace-nowrap ' + cls}>{txt}</span>
}

export default function ComplianceCenter() {
  const sb = useMemo(() => createBrowserClient(), [])
  const [admin, setAdmin] = useState<boolean | null>(null)
  const [tab, setTab] = useState<Tab>('dash')
  const [tasks, setTasks] = useState<Task[]>([])
  const [files, setFiles] = useState<FileRow[]>([])
  const [accounts, setAccounts] = useState<Account[]>([])
  const [settings, setSettings] = useState<Setting[]>([])
  const [sel, setSel] = useState('')
  const [year, setYear] = useState(new Date().getFullYear())
  const [msg, setMsg] = useState<{ t: 'ok' | 'err'; s: string } | null>(null)
  const flash: Flash = useCallback((t, s) => { setMsg({ t, s }); setTimeout(() => setMsg(null), 7000) }, [])
  const reload = useCallback(async () => {
    const [t, f, a, s] = await Promise.all([
      sb.from('compliance_tasks').select('*').order('due_date'), sb.from('compliance_files').select('*').order('created_at', { ascending: false }),
      sb.from('compliance_accounts').select('*').order('account_name'), sb.from('compliance_settings').select('*').order('key')])
    if (t.error) { flash('err', t.error.message); return }
    setTasks((t.data ?? []) as unknown as Task[]); setFiles((f.data ?? []) as unknown as FileRow[]); setAccounts((a.data ?? []) as unknown as Account[]); setSettings((s.data ?? []) as unknown as Setting[])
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
  const open = (id: string) => { const t = tasks.find(x => x.id === id); if (t) setYear(Number(t.period.slice(0, 4))); setSel(id); setTab('tasks') }

  return (
    <div className="p-4 md:p-6 space-y-4 max-w-[1400px]">
      <div><h1 className="text-xl font-bold text-slate-900">Accounting & Compliance</h1>
        <p className="text-xs text-slate-500 mt-0.5">申告・納付の期限管理（PND 1 / SSO 1-10 / 決算・監査・法人税申告）。実際の電子申告・納付は各サイトで行い、ここでは進捗・受付番号・証憑を記録します。</p></div>
      <div className="flex flex-wrap gap-1 border-b">
        {TABS.map(([k, l]) => <button key={k} onClick={() => setTab(k)} className={'px-3 py-2 text-sm border-b-2 -mb-px ' + (tab === k ? 'border-blue-600 text-blue-700 font-medium' : 'border-transparent text-slate-500 hover:text-slate-800')}>{l}</button>)}
      </div>
      {msg && <div className={'text-sm rounded-md px-3 py-2 ' + (msg.t === 'ok' ? 'bg-green-50 text-green-700' : 'bg-red-50 text-red-700')}>{msg.s}</div>}
      {tab === 'dash' && <Dash tasks={tasks} accounts={accounts} open={open} go={setTab} />}
      {tab === 'tasks' && <TasksTab sb={sb} tasks={tasks} files={files} year={year} setYear={setYear} sel={sel} setSel={setSel} reload={reload} flash={flash} />}
      {tab === 'accounts' && <AccountsTab sb={sb} accounts={accounts} reload={reload} flash={flash} />}
      {tab === 'files' && <FilesTab sb={sb} files={files} tasks={tasks} open={open} flash={flash} />}
      {tab === 'settings' && <SettingsTab sb={sb} settings={settings} reload={reload} flash={flash} />}
    </div>
  )
}

function Row({ t, onClick }: { t: Task; onClick: () => void }) {
  return (
    <button onClick={onClick} className="w-full text-left flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2 border-b last:border-0 hover:bg-slate-50 text-sm">
      <span className="w-24 tabular-nums text-slate-700">{t.due_date ?? '-'}</span>
      <span className="w-28 text-xs text-slate-500">{KIND[t.kind] ?? t.kind}</span>
      <span className="flex-1 min-w-[200px]">{t.title}</span>
      <span className="text-xs text-slate-500 w-20">{STATUS[t.status]}</span>
      <Pill due={t.due_date} done={t.status === 'done'} na={t.status === 'na'} />
    </button>)
}

function Dash({ tasks, accounts, open, go }: { tasks: Task[]; accounts: Account[]; open: (id: string) => void; go: (t: Tab) => void }) {
  const op = tasks.filter(t => t.status !== 'done' && t.status !== 'na')
  const days = (t: Task) => left(t.due_date)
  const over = op.filter(t => (days(t) ?? 1) < 0)
  const w = (a: number, b: number) => op.filter(t => { const d = days(t); return d !== null && d >= a && d <= b })
  const b7 = w(0, 7), b14 = w(8, 14), b30 = w(15, 30)
  const ym = today().slice(0, 7)
  const thisMonth = tasks.filter(t => (t.due_date ?? '').slice(0, 7) === ym)
  const annual = op.filter(t => !MONTHLY.includes(t.kind))
  const accAlert = accounts.filter(a => (a.password_expiry && (left(a.password_expiry) ?? 99) <= 30) || a.phone_change_status === 'not_started' || a.phone_change_status === 'in_progress' || a.handover_status === 'not_started' || a.handover_status === 'in_progress')
  const Box = ({ label, n, cls }: { label: string; n: number; cls: string }) => <div className={'rounded-lg border px-4 py-3 ' + cls}><div className="text-xs">{label}</div><div className="text-2xl font-bold tabular-nums">{n}</div></div>
  const List = ({ title, rows, empty }: { title: string; rows: Task[]; empty: string }) => (
    <Card><CardContent className="p-0"><p className="text-sm font-semibold px-3 pt-3 pb-1">{title}</p>
      {rows.length === 0 ? <p className="px-3 pb-3 text-xs text-slate-400">{empty}</p> : rows.map(t => <Row key={t.id} t={t} onClick={() => open(t.id)} />)}</CardContent></Card>)
  return (
    <div className="space-y-4">
      {tasks.length === 0 && <div className="text-sm rounded-md px-3 py-2 bg-amber-50 text-amber-800">タスクがまだありません。「年間・月次カレンダー」タブで、年度のタスクを生成してください。</div>}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <Box label="期限超過" n={over.length} cls={over.length ? 'bg-red-50 border-red-200 text-red-700' : 'bg-white text-slate-500'} />
        <Box label="7日以内" n={b7.length} cls={b7.length ? 'bg-orange-50 border-orange-200 text-orange-700' : 'bg-white text-slate-500'} />
        <Box label="14日以内" n={b14.length} cls={b14.length ? 'bg-amber-50 border-amber-200 text-amber-800' : 'bg-white text-slate-500'} />
        <Box label="30日以内" n={b30.length} cls="bg-white text-slate-700" />
      </div>
      <List title="期限超過・7日以内の対応事項" rows={[...over, ...b7]} empty="該当なし" />
      <List title="今月の対応事項（今月が期限）" rows={thisMonth} empty="今月が期限のタスクはありません" />
      <List title="今後の期限（8〜30日以内）" rows={[...b14, ...b30]} empty="該当なし" />
      <List title="年間対応事項（決算・監査・財務諸表登録・法人税申告）" rows={annual} empty="未完了の年間タスクはありません" />
      <Card><CardContent className="p-0"><p className="text-sm font-semibold px-3 pt-3 pb-1">アカウント管理</p>
        {accAlert.length === 0 ? <p className="px-3 pb-3 text-xs text-slate-400">対応が必要なアカウントはありません</p> : accAlert.map(a => (
          <button key={a.id} onClick={() => go('accounts')} className="w-full text-left flex flex-wrap items-center gap-x-3 px-3 py-2 border-b last:border-0 hover:bg-slate-50 text-sm">
            <span className="font-medium min-w-[160px]">{a.account_name}</span>
            <span className="text-xs text-slate-500">PW期限 {a.password_expiry ?? '-'}</span><Pill due={a.password_expiry} />
            <span className="text-xs text-slate-500">電話番号変更: {PROG[a.phone_change_status]}</span>
            <span className="text-xs text-slate-500">引継ぎ: {PROG[a.handover_status]}</span></button>))}</CardContent></Card>
    </div>)
}

function TasksTab({ sb, tasks, files, year, setYear, sel, setSel, reload, flash }: { sb: SB; tasks: Task[]; files: FileRow[]; year: number; setYear: (n: number) => void; sel: string; setSel: (s: string) => void; reload: () => Promise<void>; flash: Flash }) {
  const [flt, setFlt] = useState<'all' | 'open' | 'monthly' | 'annual'>('all')
  const list = tasks.filter(t => t.period.startsWith(String(year)) && (flt === 'all' || (flt === 'open' ? (t.status !== 'done' && t.status !== 'na') : flt === 'monthly' ? MONTHLY.includes(t.kind) : !MONTHLY.includes(t.kind))))
  const groups = new Map<string, Task[]>(); list.forEach(t => { const k = (t.due_date ?? '-').slice(0, 7); groups.set(k, [...(groups.get(k) ?? []), t]) })
  const cur = tasks.find(t => t.id === sel)
  async function gen() { const { data, error } = await sb.rpc('compliance_generate', { p_year: year }); if (error) flash('err', error.message); else { await reload(); flash('ok', year + '年: ' + data + '件のタスクを生成しました（既存分は変更しません）') } }
  async function sync() { const { error } = await sb.rpc('compliance_sync_payroll'); if (error) flash('err', error.message); else { await reload(); flash('ok', '給与データから従業員数・金額を反映しました') } }
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" variant="outline" onClick={() => setYear(year - 1)}>←</Button><span className="text-sm font-semibold w-14 text-center">{year}</span><Button size="sm" variant="outline" onClick={() => setYear(year + 1)}>→</Button>
        <select value={flt} onChange={e => setFlt(e.target.value as typeof flt)} className="h-8 border rounded-md px-2 text-sm bg-white"><option value="all">すべて</option><option value="open">未完了のみ</option><option value="monthly">月次のみ</option><option value="annual">年次のみ</option></select>
        <Button size="sm" onClick={gen}>{year}年のタスクを生成</Button>
        <Button size="sm" variant="outline" onClick={sync}>給与データから金額を反映</Button>
      </div>
      <Card><CardContent className="p-0">
        {list.length === 0 && <p className="p-6 text-center text-sm text-slate-400">この年のタスクはありません。「{year}年のタスクを生成」を押してください。</p>}
        {[...groups.entries()].map(([k, rows]) => <div key={k}><div className="px-3 py-1.5 text-xs font-semibold bg-slate-50 border-b text-slate-600">{k} 期限</div>{rows.map(t => <Row key={t.id} t={t} onClick={() => setSel(t.id)} />)}</div>)}
      </CardContent></Card>
      {cur && <TaskDetail key={cur.id + cur.updated_at} sb={sb} t={cur} files={files.filter(f => f.task_id === cur.id)} reload={reload} flash={flash} close={() => setSel('')} />}
    </div>)
}

function TaskDetail({ sb, t, files, reload, flash, close }: { sb: SB; t: Task; files: FileRow[]; reload: () => Promise<void>; flash: Flash; close: () => void }) {
  const [f, setF] = useState<Task>(t)
  const [cat, setCat] = useState('receipt')
  const [busy, setBusy] = useState(false)
  const done = t.status === 'done' || t.status === 'na'
  const pay = t.kind === 'pnd1' || t.kind === 'sso'
  const dirty = JSON.stringify({ ...f, status: 0 }) !== JSON.stringify({ ...t, status: 0 })
  const ready = !!f.filed_at && !dirty && (!pay || (!!f.receipt_no && (!!f.paid_at || (f.amount !== null && Number(f.amount) === 0))))
  const set = (k: keyof Task, v: unknown) => setF({ ...f, [k]: v } as Task)
  async function save(complete?: boolean) {
    setBusy(true)
    const status = complete ? 'done' : f.filed_at ? 'filed' : 'todo'
    const { error } = await sb.from('compliance_tasks').update({ assignee: f.assignee || null, filing_type: f.filing_type, filed_at: f.filed_at || null, paid_at: f.paid_at || null, ref_no: f.ref_no || null, receipt_no: f.receipt_no || null, steps: f.steps, note: f.note || null, due_date: f.due_date || null, status } as never).eq('id', t.id)
    setBusy(false); if (error) flash('err', error.message); else { await reload(); flash('ok', complete ? '完了にしました' : '保存しました') }
  }
  async function markNa() {
    if (!(f.note ?? '').trim()) { flash('err', '対象外にする理由を備考に入力して保存してください'); return }
    if (!confirm('この手続きを対象外にします。以後変更できません。よろしいですか？')) return
    setBusy(true)
    const { error } = await sb.from('compliance_tasks').update({ note: f.note, status: 'na' } as never).eq('id', t.id)
    setBusy(false); if (error) flash('err', error.message); else { await reload(); flash('ok', '対象外にしました') }
  }
  async function upload(file: File | null) {
    if (!file) return
    setBusy(true)
    try {
      const same = files.filter(x => x.category === cat); const ver = Math.max(0, ...same.map(x => x.version)) + 1
      const path = t.kind + '/' + t.period + '/' + cat + '_v' + ver + '_' + file.name.replace(/[^\w.\-]/g, '_')
      const up = await sb.storage.from('compliance-docs').upload(path, file, { upsert: false, contentType: file.type || undefined })
      if (up.error) throw new Error(up.error.message)
      if (same.length) await sb.from('compliance_files').update({ is_latest: false } as never).eq('task_id', t.id).eq('category', cat)
      const ins = await sb.from('compliance_files').insert({ task_id: t.id, category: cat, version: ver, file_path: path, file_name: file.name } as never)
      if (ins.error) throw new Error(ins.error.message)
      await reload(); flash('ok', '書類を登録しました（旧版は履歴として残ります）')
    } catch (e) { flash('err', '登録に失敗しました: ' + (e as Error).message) } finally { setBusy(false) }
  }
  const L = (label: string, node: ReactNode) => <label className="text-xs space-y-1 block"><span className="text-slate-500">{label}</span>{node}</label>
  const inp = 'h-8 border rounded-md px-2 text-sm bg-white w-full disabled:bg-slate-50'
  return (
    <Card><CardContent className="pt-4 space-y-4">
      <div className="flex flex-wrap items-center gap-3"><p className="text-sm font-semibold">{t.title}</p><Pill due={t.due_date} done={t.status === 'done'} na={t.status === 'na'} /><span className="text-xs text-slate-500">{STATUS[t.status]}</span><button className="ml-auto text-xs text-slate-500 underline" onClick={close}>閉じる</button></div>
      {pay && <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-sm">
        <div><div className="text-xs text-slate-500">対象従業員数</div>{t.headcount ?? '-'}</div>
        <div><div className="text-xs text-slate-500">{t.kind === 'pnd1' ? '課税対象給与' : 'Total Wages'}</div>{money(t.base_amount)}</div>
        <div><div className="text-xs text-slate-500">{t.kind === 'pnd1' ? '源泉徴収税額' : '社会保険料合計（本人＋会社）'}</div>{money(t.amount)}</div>
        <div className="text-xs text-slate-400">給与データから反映（「給与データから金額を反映」ボタン）</div></div>}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        {L('期限', <input type="date" disabled={done} value={f.due_date ?? ''} onChange={e => set('due_date', e.target.value || null)} className={inp} />)}
        {L('担当者', <input disabled={done} value={f.assignee ?? ''} onChange={e => set('assignee', e.target.value)} className={inp} />)}
        {t.kind === 'pnd1' && L('申告区分', <select disabled={done} value={f.filing_type} onChange={e => set('filing_type', e.target.value)} className={inp}><option value="normal">通常申告</option><option value="additional">追加申告</option></select>)}
        {L('申告日', <input type="date" disabled={done} value={f.filed_at ?? ''} onChange={e => set('filed_at', e.target.value || null)} className={inp} />)}
        {L('納付日', <input type="date" disabled={done} value={f.paid_at ?? ''} onChange={e => set('paid_at', e.target.value || null)} className={inp} />)}
        {pay && L(t.kind === 'pnd1' ? '申告受付番号（参照番号）' : '申告受付番号', <input disabled={done} value={f.ref_no ?? ''} onChange={e => set('ref_no', e.target.value)} className={inp} />)}
        {pay && L('領収書番号', <input disabled={done} value={f.receipt_no ?? ''} onChange={e => set('receipt_no', e.target.value)} className={inp} />)}
      </div>
      {t.kind === 'pnd1' && <div><p className="text-xs text-slate-500 mb-1">電子申告の進捗（Revenue Departmentサイトでの4段階）</p>
        <div className="flex flex-wrap gap-4">{STEPS.map(([k, l]) => <label key={k} className="flex items-center gap-1.5 text-sm"><input type="checkbox" disabled={done} checked={!!f.steps?.[k]} onChange={e => set('steps', { ...f.steps, [k]: e.target.checked })} />{l}</label>)}</div></div>}
      {L('備考', <input disabled={done} value={f.note ?? ''} onChange={e => set('note', e.target.value)} className={inp} />)}
      {!done && <div className="flex flex-wrap items-center gap-3">
        <Button size="sm" onClick={() => save()} disabled={busy || !dirty}>保存</Button>
        <button onClick={() => save(true)} disabled={busy || !ready} className={'h-9 px-4 rounded-md text-sm font-medium border transition-colors ' + (ready ? 'bg-blue-700 text-white border-blue-700 hover:bg-blue-800' : 'bg-white text-slate-400 border-slate-300 cursor-not-allowed')}>完了にする</button>
        <button onClick={markNa} disabled={busy} className="h-9 px-3 rounded-md text-xs border border-slate-300 text-slate-600 hover:bg-slate-50">対象外にする（理由を備考に）</button>
        {!ready && <span className="text-xs text-slate-400">{dirty ? '先に保存してください' : pay ? '申告日・受付番号・領収書番号と、納付日（税額・保険料が0の場合は不要）が入ると押せます' : '申告日が入ると押せます'}</span>}</div>}
      {done && <p className="text-xs text-slate-500">{t.status === 'na' ? '対象外のため変更できません。' : '完了済みのため変更できません（履歴保護）。'}</p>}
      <div><p className="text-xs text-slate-500 mb-1">書類（申告済み書類・受付結果・領収書・TTTP提出/受領資料）</p>
        <div className="flex flex-wrap items-center gap-2 mb-2">
          <select value={cat} onChange={e => setCat(e.target.value)} className="h-8 border rounded-md px-2 text-sm bg-white">{Object.entries(CAT).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
          <label className="text-xs text-slate-600 border rounded-md px-2.5 py-1.5 cursor-pointer hover:bg-slate-50">ファイルを選択して登録<input type="file" className="hidden" disabled={busy} onChange={e => { upload(e.target.files?.[0] ?? null); e.target.value = '' }} /></label></div>
        <FileList sb={sb} files={files} flash={flash} /></div>
    </CardContent></Card>)
}

async function openFile(sb: SB, path: string, name: string, dl: boolean, flash: Flash) {
  const { data, error } = await sb.storage.from('compliance-docs').createSignedUrl(path, 120, dl ? { download: name } : undefined)
  if (error || !data) flash('err', error?.message ?? 'URLを取得できません'); else window.open(data.signedUrl, '_blank')
}
function FileList({ sb, files, flash }: { sb: SB; files: FileRow[]; flash: Flash }) {
  if (!files.length) return <p className="text-xs text-slate-400">登録された書類はありません</p>
  return <table className="w-full text-xs"><tbody>{files.map(f => (
    <tr key={f.id} className={'border-b ' + (f.is_latest ? '' : 'text-slate-400')}><td className="p-1.5">{CAT[f.category] ?? f.category}{f.is_latest && <span className="ml-1 text-[10px] bg-blue-100 text-blue-700 px-1 rounded">最新</span>}</td>
      <td className="p-1.5">v{f.version}</td><td className="p-1.5">{f.file_name}</td><td className="p-1.5">{f.created_at.slice(0, 10)}</td>
      <td className="p-1.5 text-right whitespace-nowrap"><button className="text-blue-600 underline mr-2" onClick={() => openFile(sb, f.file_path, f.file_name, false, flash)}>表示</button><button className="text-blue-600 underline" onClick={() => openFile(sb, f.file_path, f.file_name, true, flash)}>DL</button></td></tr>))}</tbody></table>
}

function FilesTab({ sb, files, tasks, open, flash }: { sb: SB; files: FileRow[]; tasks: Task[]; open: (id: string) => void; flash: Flash }) {
  const by = new Map(tasks.map(t => [t.id, t]))
  return (
    <Card><CardContent className="p-0 overflow-x-auto"><table className="w-full text-xs"><thead><tr className="border-b bg-slate-50 text-slate-500"><th className="text-left p-2">手続き</th><th className="text-left p-2">種類</th><th className="p-2">ver</th><th className="text-left p-2">ファイル名</th><th className="p-2">登録日</th><th className="p-2" /></tr></thead>
      <tbody>{files.map(f => { const t = by.get(f.task_id); return (
        <tr key={f.id} className={'border-b ' + (f.is_latest ? '' : 'text-slate-400')}><td className="p-2">{t ? <button className="text-blue-600 underline text-left" onClick={() => open(t.id)}>{t.title}</button> : '-'}</td>
          <td className="p-2">{CAT[f.category] ?? f.category}{f.is_latest && <span className="ml-1 text-[10px] bg-blue-100 text-blue-700 px-1 rounded">最新</span>}</td><td className="p-2 text-center">v{f.version}</td><td className="p-2">{f.file_name}</td><td className="p-2 text-center">{f.created_at.slice(0, 10)}</td>
          <td className="p-2 text-right whitespace-nowrap"><button className="text-blue-600 underline mr-2" onClick={() => openFile(sb, f.file_path, f.file_name, false, flash)}>表示</button><button className="text-blue-600 underline" onClick={() => openFile(sb, f.file_path, f.file_name, true, flash)}>DL</button></td></tr>) })}
        {files.length === 0 && <tr><td colSpan={6} className="p-6 text-center text-slate-400">書類はまだありません。カレンダーのタスク詳細から登録します。旧版は削除されず履歴として残ります。</td></tr>}</tbody></table></CardContent></Card>)
}

function AccountsTab({ sb, accounts, reload, flash }: { sb: SB; accounts: Account[]; reload: () => Promise<void>; flash: Flash }) {
  const [e, setE] = useState<Partial<Account> | null>(null)
  async function save() {
    if (!e?.account_name) { flash('err', 'アカウント名は必須です'); return }
    const { id, ...body } = e as Account
    const b = { ...body, updated_at: new Date().toISOString() } as never
    const r = id ? await sb.from('compliance_accounts').update(b).eq('id', id) : await sb.from('compliance_accounts').insert(b)
    if (r.error) flash('err', r.error.message); else { setE(null); await reload(); flash('ok', '保存しました') }
  }
  const T = (k: keyof Account, label: string, type = 'text') => <label className="text-xs space-y-1 block"><span className="text-slate-500">{label}</span><Input type={type} value={String(e?.[k] ?? '')} onChange={ev => setE({ ...e, [k]: ev.target.value || null })} className="h-8 text-sm" /></label>
  const P = (k: 'phone_change_status' | 'handover_status', label: string) => <label className="text-xs space-y-1 block"><span className="text-slate-500">{label}</span><select value={String(e?.[k] ?? 'not_started')} onChange={ev => setE({ ...e, [k]: ev.target.value })} className="h-8 border rounded-md px-2 text-sm w-full bg-white">{Object.entries(PROG).map(([a, b]) => <option key={a} value={a}>{b}</option>)}</select></label>
  return (
    <div className="space-y-3">
      <p className="text-xs text-slate-500">パスワード・OTP・ユーザー名は保存しません。有効期限・変更日・対応状況のみ管理します。</p>
      <Button size="sm" onClick={() => setE({ otp_required: false, phone_change_status: 'not_started', handover_status: 'not_started' })}>アカウントを追加</Button>
      {e && <Card><CardContent className="pt-4 space-y-3">
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3">{T('account_name', 'Account Name')}{T('website', 'Filing Website')}{T('phone_masked', '登録電話番号（下4桁のみ）')}{T('responsible', 'Responsible Person')}
          {T('password_expiry', 'Password Expiry Date', 'date')}{T('last_password_change', 'Last Password Change', 'date')}{T('next_password_change', 'Next Password Change', 'date')}{P('phone_change_status', '電話番号変更の状況')}{P('handover_status', 'アカウント引継ぎの状況')}
          <label className="text-xs flex items-end gap-2 pb-2"><input type="checkbox" checked={!!e.otp_required} onChange={ev => setE({ ...e, otp_required: ev.target.checked })} />OTP認証あり</label>{T('remarks', 'Remarks')}</div>
        <div className="flex gap-2"><Button size="sm" onClick={save}>保存</Button><Button size="sm" variant="outline" onClick={() => setE(null)}>キャンセル</Button></div></CardContent></Card>}
      <Card><CardContent className="p-0 overflow-x-auto"><table className="w-full text-sm"><thead><tr className="border-b bg-slate-50 text-xs text-slate-500"><th className="text-left p-2.5">アカウント</th><th className="text-left p-2.5">サイト</th><th className="text-left p-2.5">PW有効期限</th><th className="text-left p-2.5">次回変更予定</th><th className="text-left p-2.5">電話番号変更</th><th className="text-left p-2.5">引継ぎ</th><th className="text-left p-2.5">担当</th><th /></tr></thead>
        <tbody>{accounts.map(a => <tr key={a.id} className="border-b"><td className="p-2.5 font-medium">{a.account_name}{a.otp_required && <span className="ml-1 text-[10px] bg-slate-100 px-1 rounded">OTP</span>}</td><td className="p-2.5 text-xs">{a.website ?? '-'}</td>
          <td className="p-2.5">{a.password_expiry ?? '-'} <Pill due={a.password_expiry} /></td><td className="p-2.5">{a.next_password_change ?? '-'}</td><td className="p-2.5">{PROG[a.phone_change_status]}</td><td className="p-2.5">{PROG[a.handover_status]}</td><td className="p-2.5">{a.responsible ?? '-'}</td>
          <td className="p-2.5 text-right"><Button size="sm" variant="outline" onClick={() => setE(a)}>編集</Button></td></tr>)}
          {accounts.length === 0 && <tr><td colSpan={8} className="p-6 text-center text-slate-400">アカウントが未登録です</td></tr>}</tbody></table></CardContent></Card>
    </div>)
}

function SettingsTab({ sb, settings, reload, flash }: { sb: SB; settings: Setting[]; reload: () => Promise<void>; flash: Flash }) {
  const [v, setV] = useState<Record<string, string>>({})
  useEffect(() => { setV(Object.fromEntries(settings.map(s => [s.key, s.value]))) }, [settings])
  async function save(k: string) {
    const { error } = await sb.from('compliance_settings').update({ value: v[k], updated_at: new Date().toISOString() } as never).eq('key', k)
    if (error) flash('err', error.message); else { await reload(); flash('ok', '保存しました') }
  }
  return (
    <div className="space-y-3">
      <Card><CardContent className="p-0 overflow-x-auto"><table className="w-full text-sm"><thead><tr className="border-b bg-slate-50 text-xs text-slate-500"><th className="text-left p-2.5">項目</th><th className="text-left p-2.5">値</th><th className="text-left p-2.5">説明（出典）</th><th /></tr></thead>
        <tbody>{settings.map(s => <tr key={s.key} className="border-b"><td className="p-2.5 font-mono text-xs">{s.key}</td><td className="p-2.5"><Input value={v[s.key] ?? ''} onChange={ev => setV({ ...v, [s.key]: ev.target.value })} className="h-8 w-32 text-sm" /></td><td className="p-2.5 text-xs text-slate-500">{s.note}</td>
          <td className="p-2.5 text-right"><Button size="sm" variant="outline" onClick={() => save(s.key)} disabled={v[s.key] === s.value}>保存</Button></td></tr>)}</tbody></table></CardContent></Card>
      <p className="text-[11px] text-slate-400">既定値はTTTPの案内によるものです。変更は、これから生成するタスクに適用されます（生成済みタスクの期限は、各タスク詳細で変更してください）。休日の扱いなど、実際の適用期限は最新の制度とTTTPの案内を確認してください。</p>
    </div>)
}
