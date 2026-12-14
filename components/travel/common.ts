// Business Travel & Visa 共通の型・定数・ヘルパー。管理者のみ。
import type { createBrowserClient } from '@/lib/supabase/client'

export type SB = ReturnType<typeof createBrowserClient>
export type Flash = (t: 'ok' | 'err', s: string) => void

export const COUNTRIES = ['Japan', 'China', 'Malaysia', 'Thailand', 'Singapore', 'Indonesia', 'Vietnam', 'Philippines', 'India', 'Korea', 'Taiwan', 'Hong Kong', 'United States', 'United Kingdom', 'Germany']
export const PURPOSES = ['Business Meeting', 'Business Negotiation', 'Consultation', 'Factory Visit', 'Technical Support', 'Technical Training', 'Software Training', 'Equipment Inspection', 'Seminar', 'Other']
export const REQ: Record<string, string> = { required: 'Required', conditional: 'Conditional', optional: 'Optional', not_required: 'Not Required', pending: 'Pending Confirmation' }
export const CK: Record<string, string> = { not_started: 'Not Started', preparing: 'Preparing', completed: 'Completed', not_required: 'Not Required', pending: 'Pending Confirmation' }
export const APPST: Record<string, string> = { planning: 'Planning', document_preparation: 'Document Preparation', documents_completed: 'Documents Completed', submitted: 'Application Submitted', approved: 'Visa Approved', rejected: 'Rejected', cancelled: 'Cancelled' }
export const SIDE: Record<string, string> = { traveler: 'Traveler', thai: 'Thai side' }

export type OriginCo = { id: string; name: string; name_local: string | null; country: string | null; address: string | null; contact_name: string | null; contact_email: string | null; note: string | null; active: boolean }
export type Traveler = {
  id: string; full_name: string; name_local: string | null; nationality: string; origin_company_id: string | null; employer_name: string | null; department: string | null; position: string | null; email: string | null; phone: string | null
  passport_no: string | null; passport_country: string | null; passport_issue: string | null; passport_expiry: string | null; residence_country: string | null; residence_status: string | null; residence_expiry: string | null
  abtc_holder: boolean; abtc_note: string | null; retention_until: string | null; purged_at: string | null; note: string | null
}
export type Trip = {
  id: string; traveler_id: string; destination_country: string; departure_country: string | null; departure_date: string | null; arrival_date: string | null; entry_date: string | null; exit_date: string | null
  purposes: string[]; purpose_other: string | null; visa_type: string; entry_type: 'single' | 'multiple'; visiting_company: string | null; visiting_location: string | null; activities: string | null; purpose_detail: string | null
  accommodation: string | null; cost_responsibility: string | null; remarks: string | null; application_country: string | null; application_office: string | null; profile_id: string | null
  profile_snapshot: { profile: Profile; docs: ProfileDoc[]; applied_at?: string } | null; abtc_exempt: boolean; app_status: string
  application_date: string | null; application_ref: string | null; visa_issue_date: string | null; visa_expiry_date: string | null; visa_entry_type: string | null; visa_file_path: string | null; app_remarks: string | null
}
export type Profile = {
  id: string; name: string; visa_type: string; nationality: string | null; residence_country: string | null; departure_country: string | null; application_country: string | null; application_office: string | null
  embassy_name: string | null; official_url: string | null; doc_language: string | null; validity_note: string | null; lead_time_note: string | null; additional_requirements: string | null
  verification_status: 'pending_confirmation' | 'verified'; last_verified_date: string | null; notes: string | null; active: boolean; version: number
}
export type ProfileDoc = { doc_key: string; name_en: string; name_zh: string | null; side: 'traveler' | 'thai'; requirement: string; note: string | null; sort_order: number }
export type Item = { id: string; trip_id: string; doc_key: string; name_en: string; name_zh: string | null; side: 'traveler' | 'thai'; requirement: string; status: string; file_path: string | null; note: string | null; sort_order: number }
export type Letter = { id: string; trip_id: string; letter_no: string; version: number; status: 'issued' | 'superseded'; content: LetterContent; company_snapshot: CompanySnap; file_path: string | null; issued_at: string; reason: string | null; replaces_id: string | null }
export type CompanySnap = { name_en: string; name_th: string; addr_en: string; addr_th: string; phone: string; email: string; signer_name: string; signer_title: string; logo_path: string | null; stamp_path: string | null; signature_path: string | null }
export type LetterContent = {
  letter_no?: string; issue_date: string; addressee: string; subject: string
  traveler: { full_name: string; nationality: string; passport_no: string; employer: string; position: string }
  visit: { arrival: string; departure: string; duration: string; purpose: string; activities: string; location: string; accommodation: string; reason: string; expenses: string }
  body: string[]; closing: string; signer_name: string; signer_title: string
}

export const maskPassport = (s: string | null) => s ? '••••' + s.slice(-4) : '-'
export const todayStr = () => { const d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0') }
export const daysBetween = (a: string | null, b: string | null) => a && b ? Math.round((new Date(b).getTime() - new Date(a).getTime()) / 86400000) + 1 : null
export const safeName = (s: string) => s.replace(/[^\w.-]+/g, '_').slice(0, 60)
export const en = (v: string | null | undefined) => (v ?? '').trim()
export const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
export const longDate = (d: string | null | undefined) => { if (!d) return ''; const [y, m, dd] = d.split('-').map(Number); return dd + ' ' + MONTHS[m - 1] + ' ' + y }

export async function openFile(sb: SB, path: string, flash: Flash, name?: string) {
  const { data, error } = await sb.storage.from('compliance-docs').createSignedUrl(path, 120, name ? { download: name } : undefined)
  if (error || !data) flash('err', error?.message ?? 'URLを取得できません'); else window.open(data.signedUrl, '_blank')
}
export async function uploadBytes(sb: SB, bytes: Uint8Array, dir: string, name: string, type: string): Promise<string> {
  const blob = new Blob([bytes as BlobPart], { type })
  let path = dir + '/' + name
  let r = await sb.storage.from('compliance-docs').upload(path, blob, { upsert: false, contentType: type })
  if (r.error && /exist|duplicate/i.test(r.error.message)) { path = dir + '/' + Date.now() + '_' + name; r = await sb.storage.from('compliance-docs').upload(path, blob, { upsert: false, contentType: type }) }
  if (r.error) throw new Error(r.error.message)
  return path
}
export async function uploadFile(sb: SB, file: File, dir: string): Promise<string> {
  const path = dir + '/' + Date.now() + '_' + safeName(file.name)
  const r = await sb.storage.from('compliance-docs').upload(path, file, { upsert: false, contentType: file.type || 'application/octet-stream' })
  if (r.error) throw new Error(r.error.message)
  return path
}
