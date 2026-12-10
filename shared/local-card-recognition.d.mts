export interface LocalCardObservation {
  card_count: number
  readable: boolean
  card_name: string | null
  collector_number: string | null
  printed_total: string | null
  set_code: string | null
  set_name: string | null
  language: 'en' | 'ja' | 'unknown'
}
export interface LocalSlabHints {
  grader: 'PSA' | null
  grade: number | null
  certificate_number: string | null
}
export interface LocalTextResult {
  observation: LocalCardObservation | null
  slab: LocalSlabHints | null
  warnings: string[]
}
export function parsePsaCertificateBarcode(value: unknown): { certificate_number: string; grader: 'PSA' | null } | null
export function parseLocalSlabLabel(text: unknown, barcode?: string | null): { slab: LocalSlabHints; warnings: string[] }
export function parseLocalCardText(value: unknown, options?: {
  kind?: 'card' | 'slab'
  language?: 'en' | 'ja' | 'unknown'
  barcode?: string | null
  nameText?: string | null
  confidence?: number | null
}): LocalTextResult
