'use client'
// Closing: 月次締め・年度末締め・期間ロック。管理者のみ。書き込みは専用RPCのみ。
import { useCallback, useEffect, useState } from 'react'
import { createBrowserClient } from '@/lib/supabase/client'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'

type SB = ReturnType<typeof createBrowserClient>
type Flash = (t: 'ok' | 'err', s: string) => void
type Period = { fiscal_year: number; label: string | null; start_date: string; end_date: string; status: string; closed_at: string | null }
type MC = { ym: string; status: string; closed_at: string | null; note: string | null }
type Item = { key: string; label: string; level: 'ok' | 'warn' | 'ng' | 'info'; detail: string }
type Check = { ym: string; items: Item[]; ng: number; warn: number; closed: boolean }
type Hist = { id: string; scope: string; scope_key: string; action: string; reason: string | null; at: string }
const LV: Record<string, string> = { ok: '✓', warn: '△', ng: '✕', info: 'ⓘ' }
const LVC: Record<string, string> = { ok: 'text-green-700', warn: 'text-amber-700', ng: 'text-red-700', info: 'text-slate-500' }
const months = (s: string, e: string) => { const r: string[] = []; const d = new Date(s + 'T00:00:00'); d.setDate(1); const end = new Date(e + 'T00:00:00'); while (d <= end) { r.push(d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0')); d.setMonth(d.getMonth() + 1) } return r }
const today = () => { const d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0') }

export default function AccountingClosing({ sb, flash }: { sb: SB; flash: Flash }) {
  const [periods, setPeriods] = useState<Period[]>([])
  const [mcs, setMcs] = useState<MC[]>([])
  const [hist, setHist] = useState<Hist[]>([])
  const [chk, setChk] = useState<Check | null>(null)
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const reload = useCallback(async () => {
    const [a, b, c] = await Promise.all([sb.from('acc_periods').select('fiscal_year,label,start_date,end_date,status,closed_at').order('start_date'),
      sb.from('acc_month_closes').select('ym,status,closed_at,note'), sb.from('acc_close_history').select('id,scope,scope_key,action,reason,at').order('at', { ascending: false }).limit(100)])
    if (a.error) { flash('err', a.error.message); return }
    setPeriods((a.data ?? []) as unknown as Period[]); setMcs((b.data ?? []) as unknown as MC[]); setHist((c.data ?? []) as unknown as Hist[])
  }, [sb, flash])
  useEffect(() => { reload() }, [reload])
  const mc = (ym: string) => mcs.find(m => m.ym === ym && m.status === 'closed')

  async function check(ym: string) {
    setBusy(true); setNote('')
    const { data, error } = await sb.rpc('acc_month_checklist', { p_ym: ym })
    setBusy(false)
    if (error) { flash('err', error.message); return }
    setChk(data as unknown as Check)
  }
  async function closeM() {
    if (!chk) return
    setBusy(true)
    const { error } = await sb.rpc('acc_close_month', { p_ym: chk.ym, p_note: note || null })
    setBusy(false)
    if (error) { flash('err', error.message); return }
    flash('ok', chk.ym + ' を締めました（この月の仕訳は変更できません）'); setChk(null); await reload()
  }
  async function reopenM(ym: string) {
    const r = prompt(ym + ' の月次締めを解除します。理由を入力してください（履歴に残ります）'); if (!r) return
    const { error } = await sb.rpc('acc_reopen_month', { p_ym: ym, p_reason: r })
    if (error) flash('err', error.message); else { flash('ok', '解除しました'); setChk(null); await reload() }
  }
  async function closeY(fy: number) {
    const n = prompt('FY' + fy + ' を確定します。損益を累積損益(3030)へ振替え、以後の変更をロックします。\n確定メモ（会計事務所の確認内容など）を入力してください')
    if (!n) return
    setBusy(true)
    const { data, error } = await sb.rpc('acc_close_year', { p_fy: fy, p_note: n })
    setBusy(false)
    if (error) { flash('err', error.message); return }
    flash('ok', 'FY' + fy + ' を確定しました（当期損益 ' + Number((data as { result: number }).result).toLocaleString() + '）'); await reload()
  }
  async function reopenY(fy: number) {
    const r = prompt('FY' + fy + ' を再オープンします。決算振替の仕訳は無効になり履歴に残ります。理由を入力してください'); if (!r) return
    const { error } = await sb.rpc('acc_reopen_year', { p_fy: fy, p_reason: r })
    if (error) flash('err', error.message); else { flash('ok', '再オープンしました'); await reload() }
  }

  return (
    <div className="space-y-4">
      <p className="text-xs text-slate-500">月を締めると、その月の仕訳の追加・修正・無効ができなくなります（修正が必要な場合は、後の月から順に締めを解除してください。解除は履歴に残ります）。年度を確定すると損益を累積損益へ振替え、年度全体をロックします。</p>
      {periods.map(p => {
        const ms = months(p.start_date, p.end_date)
        const allClosed = ms.every(m => mc(m))
        return (
          <Card key={p.fiscal_year}><CardContent className="p-3 space-y-3">
            <div className="flex flex-wrap items-center gap-3">
              <div className="font-semibold">FY{p.fiscal_year}　{p.start_date} 〜 {p.end_date}</div>
              <span className={'text-xs px-2 py-0.5 rounded ' + (p.status === 'open' ? 'bg-green-100 text-green-800' : 'bg-slate-200 text-slate-700')}>{p.status === 'open' ? '未確定（入力可）' : '確定済（ロック）'}</span>
              {p.status === 'open'
                ? <Button size="sm" variant="outline" disabled={busy || !allClosed || p.end_date > today()} onClick={() => closeY(p.fiscal_year)}>年度を確定する</Button>
                : <Button size="sm" variant="outline" disabled={busy} onClick={() => reopenY(p.fiscal_year)}>年度を再オープン</Button>}
              {p.status === 'open' && <span className="text-xs text-slate-500">{p.end_date > today() ? '会計年度の末日（' + p.end_date + '）を過ぎてから確定できます。' : !allClosed ? 'すべての月を締めると確定できます。' : ''}</span>}
            </div>
            <table className="w-full text-sm"><thead><tr className="text-left border-b text-xs text-slate-500"><th className="px-2 py-1">月</th><th className="px-2 py-1">状態</th><th className="px-2 py-1">締め日時</th><th className="px-2 py-1">メモ</th><th className="px-2 py-1"></th></tr></thead>
              <tbody>{ms.map(m => { const c = mc(m); return (
                <tr key={m} className="border-b"><td className="px-2 py-1">{m}</td>
                  <td className="px-2 py-1">{c ? <span className="text-slate-700">締め済み</span> : <span className="text-green-700">未締め</span>}</td>
                  <td className="px-2 py-1 text-xs">{c?.closed_at ? new Date(c.closed_at).toLocaleString('ja-JP') : ''}</td>
                  <td className="px-2 py-1 text-xs">{c?.note}</td>
                  <td className="px-2 py-1 text-right">{p.status === 'open' && (c ? <button className="text-blue-700 underline text-xs" onClick={() => reopenM(m)}>締めを解除</button> : <button className="text-blue-700 underline text-xs" onClick={() => check(m)}>チェックして締める</button>)}</td></tr>) })}</tbody></table>
          </CardContent></Card>
        )
      })}

      {chk && (
        <Card><CardContent className="p-3 space-y-2">
          <div className="font-semibold">{chk.ym} の月次チェックリスト</div>
          <ul className="text-sm space-y-1">{chk.items.map(i => <li key={i.key} className="flex gap-2"><span className={'w-5 text-center font-bold ' + LVC[i.level]}>{LV[i.level]}</span><span className="w-72">{i.label}</span><span className="text-slate-600">{i.detail}</span></li>)}</ul>
          <p className="text-xs text-slate-500">✕ がある月は締められません。△ は内容を確認し、メモに記録すれば締められます。ⓘ は参考情報です。</p>
          {chk.ng === 0 && <div className="flex flex-wrap gap-2 items-center">
            <input value={note} onChange={e => setNote(e.target.value)} placeholder={chk.warn > 0 ? '確認内容のメモ（必須）' : 'メモ（任意）'} className="h-8 border rounded-md px-2 text-sm bg-white w-96" />
            <Button size="sm" disabled={busy || (chk.warn > 0 && !note.trim())} onClick={closeM}>{chk.ym} を締める</Button>
          </div>}
          <Button size="sm" variant="outline" onClick={() => setChk(null)}>閉じる</Button>
        </CardContent></Card>
      )}

      <Card><CardContent className="p-3">
        <div className="font-semibold mb-1">決算整理の確認事項（年度末前に会計事務所と確認）</div>
        <ul className="text-xs text-slate-600 list-disc pl-5 space-y-0.5">
          <li>前払費用・未払費用の計上（「仕訳帳」で区分「決算整理」の手入力仕訳を登録）</li>
          <li>固定資産の資産計上基準・減価償却（手順6で固定資産台帳を追加予定）</li>
          <li>為替差損益・預金残高の銀行照合・未払金の残高確認</li>
          <li>資金受入の勘定区分（資本金・負債・その他）と損益振替の処理は現地CPA確認事項</li>
          <li>PND 50（法人所得税）・DBD/RD への提出要否は現地CPAに確認（本システムは提出を行いません）</li>
        </ul>
      </CardContent></Card>

      <Card><CardContent className="p-3">
        <div className="font-semibold mb-1">締め・解除の履歴</div>
        <table className="w-full text-sm"><thead><tr className="text-left border-b text-xs text-slate-500"><th className="px-2 py-1">日時</th><th className="px-2 py-1">対象</th><th className="px-2 py-1">操作</th><th className="px-2 py-1">理由・メモ</th></tr></thead>
          <tbody>{hist.length === 0 && <tr><td colSpan={4} className="p-3 text-center text-slate-500">履歴はありません</td></tr>}
            {hist.map(h => <tr key={h.id} className="border-b"><td className="px-2 py-1 text-xs">{new Date(h.at).toLocaleString('ja-JP')}</td><td className="px-2 py-1">{h.scope === 'year' ? 'FY' + h.scope_key : h.scope_key}</td><td className="px-2 py-1">{h.action === 'close' ? '締め' : '解除'}</td><td className="px-2 py-1 text-xs">{h.reason}</td></tr>)}</tbody></table>
      </CardContent></Card>
    </div>
  )
}
