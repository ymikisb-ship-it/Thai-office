'use client'
// Invitation Letter: 下書き作成 → 編集 → プレビュー → 発行(番号・版管理) → 再ダウンロード・再発行。発行済みは上書きしない。
import { useEffect, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { type SB, type Flash, type Trip, type Traveler, type Letter, type CompanySnap, type LetterContent, openFile, uploadBytes, todayStr } from './common'
import { buildDefaultContent, composeBody, composeClosing, durationText, findPlaceholders, makeLetterPdf, hasNonLatin, type LetterImages } from './letterPdf'

async function loadImages(sb: SB, co: CompanySnap): Promise<LetterImages> {
  const get = async (p: string | null) => { if (!p) return null; const r = await sb.storage.from('compliance-docs').download(p); return r.error || !r.data ? null : new Uint8Array(await r.data.arrayBuffer()) }
  return { logo: await get(co.logo_path), stamp: await get(co.stamp_path), signature: await get(co.signature_path) }
}
const allText = (c: LetterContent) => [c.addressee, c.subject, c.closing, c.signer_name, c.signer_title, ...c.body, ...Object.values(c.traveler), ...Object.values(c.visit)].join('\n')

export default function InvitationLetter({ sb, flash, trip, traveler, company, embassy, letters, reload }: { sb: SB; flash: Flash; trip: Trip; traveler: Traveler; company: CompanySnap | null; embassy: string; letters: Letter[]; reload: () => Promise<void> }) {
  const [c, setC] = useState<LetterContent | null>(null)
  const [replaces, setReplaces] = useState<Letter | null>(null)
  const [reason, setReason] = useState('')
  const [url, setUrl] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const mine = letters.filter(l => l.trip_id === trip.id).sort((a, b) => b.version - a.version)
  const active = mine.find(l => l.status === 'issued') ?? null
  useEffect(() => { setC(null); setReplaces(null); setReason(''); setUrl(null) }, [trip.id])
  useEffect(() => () => { if (url) URL.revokeObjectURL(url) }, [url])

  const inp = 'h-8 border rounded-md px-2 text-sm bg-white w-full'
  const L = (label: string, node: React.ReactNode) => <label className="text-xs space-y-1 block"><span className="text-slate-500">{label}</span>{node}</label>
  const setT = (k: keyof LetterContent['traveler'], v: string) => c && setC({ ...c, traveler: { ...c.traveler, [k]: v } })
  const setV = (k: keyof LetterContent['visit'], v: string) => { if (!c) return; const visit = { ...c.visit, [k]: v }; if (k === 'arrival' || k === 'departure') visit.duration = durationText(visit.arrival, visit.departure); setC({ ...c, visit }) }

  function startNew() { if (!company) { flash('err', '会社情報が未設定です（設定タブ）'); return } setReplaces(null); setReason(''); setUrl(null); setC(buildDefaultContent(trip, traveler, company, embassy)) }
  function startReissue() { if (!active) return; setReplaces(active); setReason(''); setUrl(null); setC({ ...active.content, issue_date: todayStr() }) }
  function regen() { if (!c || !company) return; setC({ ...c, body: composeBody(c, company), closing: composeClosing(company) }); flash('ok', '入力欄の内容から本文を作り直しました') }

  async function preview() {
    if (!c || !company) return
    setBusy(true)
    try { const b = await makeLetterPdf(c, company, await loadImages(sb, company), true); setUrl(URL.createObjectURL(new Blob([b as BlobPart], { type: 'application/pdf' }))) } catch (e) { flash('err', 'プレビューに失敗しました: ' + (e as Error).message) } finally { setBusy(false) }
  }
  async function issue() {
    if (!c || !company) return
    const miss = findPlaceholders(c); if (miss.length) { flash('err', '未入力・要確認の項目があります: ' + miss.join(' / ')); return }
    if (hasNonLatin(allText(c))) { flash('err', '英文のみ対応です。日本語・中国語・タイ語などの文字が含まれています（英字に直してください）'); return }
    if (replaces && !reason.trim()) { flash('err', '再発行の理由を入力してください'); return }
    if (!confirm((replaces ? '再発行します。旧版は「置換済み」として残ります。' : 'Invitation Letterを発行します。') + '発行後は内容を変更できません（再発行で新しい版を作ります）。よろしいですか？')) return
    setBusy(true)
    try {
      const { letter_no: _n, ...content } = c; void _n
      const { data, error } = await sb.rpc('visa_letter_issue', { p_trip: trip.id, p_content: content, p_company: company, p_replaces: replaces?.id ?? null, p_reason: reason || null })
      if (error) throw new Error(error.message)
      const row = data as unknown as Letter
      try { await buildAndAttach(row, company) } catch (e) { flash('err', 'レター番号 ' + row.letter_no + ' は発行済みですが、PDFの作成に失敗しました: ' + (e as Error).message + '（履歴から「PDF作成」を再実行できます）') }
      setC(null); setReplaces(null); setUrl(null); await reload(); flash('ok', row.letter_no + ' v' + row.version + ' を発行しました')
    } catch (e) { flash('err', (e as Error).message) } finally { setBusy(false) }
  }
  async function buildAndAttach(row: Letter, co: CompanySnap) {
    const bytes = await makeLetterPdf(row.content, co, await loadImages(sb, co), false)
    const path = await uploadBytes(sb, bytes, 'visa/letters/' + row.letter_no, row.letter_no + '_v' + row.version + '.pdf', 'application/pdf')
    const at = await sb.rpc('visa_letter_attach', { p_letter: row.id, p_path: path }); if (at.error) throw new Error(at.error.message)
  }
  async function rebuild(l: Letter) { setBusy(true); try { await buildAndAttach(l, l.company_snapshot); await reload(); flash('ok', 'PDFを作成しました') } catch (e) { flash('err', (e as Error).message) } finally { setBusy(false) } }
  async function download(l: Letter) { if (!l.file_path) return; await sb.rpc('visa_log', { p_action: 'download_letter', p_type: 'visa_letter', p_id: l.id, p_note: l.letter_no + ' v' + l.version }); await openFile(sb, l.file_path, flash, l.letter_no + '_v' + l.version + '.pdf') }

  const miss = c ? findPlaceholders(c) : []
  return (
    <Card><CardContent className="pt-4 space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <p className="text-sm font-semibold">Invitation Letter</p>
        {!c && !active && <Button size="sm" onClick={startNew}>下書きを作成</Button>}
        {!c && active && <Button size="sm" variant="outline" onClick={startReissue}>再発行（内容を編集）</Button>}
        <span className="text-[11px] text-slate-400">英文・A4・PDF。登録された情報以外の事実は追加しません。未入力は [TO BE CONFIRMED] と表示され、解消するまで発行できません。署名・押印は印刷後（または登録した署名・印影画像）。</span>
      </div>
      {c && company && <div className="space-y-3 border rounded-lg p-3 bg-slate-50/50">
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
          {L('発行日', <input type="date" value={c.issue_date} onChange={ev => setC({ ...c, issue_date: ev.target.value })} className={inp} />)}
          {L('件名（Subject）', <input value={c.subject} onChange={ev => setC({ ...c, subject: ev.target.value })} className={inp} />)}
          {L('署名者（Host company representative）', <input value={c.signer_name} onChange={ev => setC({ ...c, signer_name: ev.target.value })} className={inp} />)}
          {L('署名者の役職', <input value={c.signer_title} onChange={ev => setC({ ...c, signer_title: ev.target.value })} className={inp} />)}
        </div>
        {L('宛先（Addressee）', <textarea rows={2} value={c.addressee} onChange={ev => setC({ ...c, addressee: ev.target.value })} className="border rounded-md px-2 py-1 text-sm bg-white w-full" />)}
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
          {L('氏名（パスポート表記）', <input value={c.traveler.full_name} onChange={ev => setT('full_name', ev.target.value)} className={inp} />)}
          {L('国籍', <input value={c.traveler.nationality} onChange={ev => setT('nationality', ev.target.value)} className={inp} />)}
          {L('パスポート番号', <input value={c.traveler.passport_no} onChange={ev => setT('passport_no', ev.target.value)} className={inp} />)}
          {L('所属会社', <input value={c.traveler.employer} onChange={ev => setT('employer', ev.target.value)} className={inp} />)}
          {L('役職', <input value={c.traveler.position} onChange={ev => setT('position', ev.target.value)} className={inp} />)}
          {L('入国予定日', <input type="date" value={c.visit.arrival} onChange={ev => setV('arrival', ev.target.value)} className={inp} />)}
          {L('出国予定日', <input type="date" value={c.visit.departure} onChange={ev => setV('departure', ev.target.value)} className={inp} />)}
          {L('滞在期間（自動計算）', <input value={c.visit.duration} onChange={ev => setV('duration', ev.target.value)} className={inp} />)}
        </div>
        <div className="grid md:grid-cols-2 gap-3">
          {L('渡航目的（Purpose of visit）', <input value={c.visit.purpose} onChange={ev => setV('purpose', ev.target.value)} className={inp} />)}
          {L('訪問先（会社・場所）', <input value={c.visit.location} onChange={ev => setV('location', ev.target.value)} className={inp} />)}
          {L('業務内容（Business activities）', <textarea rows={2} value={c.visit.activities} onChange={ev => setV('activities', ev.target.value)} className="border rounded-md px-2 py-1 text-sm bg-white w-full" />)}
          {L('滞在先（Accommodation）', <textarea rows={2} value={c.visit.accommodation} onChange={ev => setV('accommodation', ev.target.value)} className="border rounded-md px-2 py-1 text-sm bg-white w-full" />)}
          {L('招聘の理由（Reason for invitation）', <textarea rows={2} value={c.visit.reason} onChange={ev => setV('reason', ev.target.value)} className="border rounded-md px-2 py-1 text-sm bg-white w-full" />)}
          {L('渡航・滞在費用の負担（Responsibility for expenses）', <textarea rows={2} value={c.visit.expenses} onChange={ev => setV('expenses', ev.target.value)} className="border rounded-md px-2 py-1 text-sm bg-white w-full" />)}
        </div>
        <div className="flex items-center gap-2"><p className="text-xs font-medium text-slate-600">本文（直接編集できます）</p><Button size="sm" variant="outline" onClick={regen}>上の入力欄から本文を作り直す</Button></div>
        {c.body.map((p, i) => <textarea key={i} rows={3} value={p} onChange={ev => setC({ ...c, body: c.body.map((x, j) => j === i ? ev.target.value : x) })} className="border rounded-md px-2 py-1 text-sm bg-white w-full" />)}
        <textarea rows={3} value={c.closing} onChange={ev => setC({ ...c, closing: ev.target.value })} className="border rounded-md px-2 py-1 text-sm bg-white w-full" />
        {replaces && <div className="max-w-md">{L('再発行の理由（必須・履歴に残ります）', <input value={reason} onChange={ev => setReason(ev.target.value)} className={inp} />)}</div>}
        {miss.length > 0 && <p className="text-xs text-amber-800 bg-amber-50 rounded px-3 py-2">未入力・要確認: {miss.join(' / ')}</p>}
        <div className="flex flex-wrap gap-2"><Button size="sm" variant="outline" onClick={preview} disabled={busy}>プレビュー</Button><Button size="sm" onClick={issue} disabled={busy}>{replaces ? '再発行する' : '発行する'}</Button><Button size="sm" variant="outline" onClick={() => { setC(null); setReplaces(null); setUrl(null) }}>閉じる</Button></div>
        {url && <iframe src={url} className="w-full h-[640px] border rounded-md bg-white" title="Invitation Letter preview" />}
      </div>}
      {mine.length > 0 && <table className="w-full text-xs"><thead><tr className="border-b text-slate-500"><th className="p-1.5 text-left">レター番号</th><th className="p-1.5">版</th><th className="p-1.5">状態</th><th className="p-1.5 text-left">発行日時</th><th className="p-1.5 text-left">理由</th><th className="p-1.5" /></tr></thead>
        <tbody>{mine.map(l => <tr key={l.id} className={'border-b ' + (l.status === 'superseded' ? 'text-slate-400' : '')}><td className="p-1.5">{l.letter_no}</td><td className="p-1.5 text-center">v{l.version}</td><td className="p-1.5 text-center">{l.status === 'issued' ? '有効' : '置換済み'}</td><td className="p-1.5">{l.issued_at.slice(0, 16).replace('T', ' ')}</td><td className="p-1.5">{l.reason ?? ''}</td>
          <td className="p-1.5 text-right">{l.file_path ? <button className="text-blue-600 underline" onClick={() => download(l)}>PDF</button> : <button className="text-blue-600 underline" disabled={busy} onClick={() => rebuild(l)}>PDF作成</button>}</td></tr>)}</tbody></table>}
    </CardContent></Card>
  )
}
