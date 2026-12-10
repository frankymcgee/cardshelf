import type { Worker as OcrWorker, PSM } from 'tesseract.js'
import { parseLocalCardText, type LocalCardObservation, type LocalSlabHints } from '../../shared/local-card-recognition.mjs'

export type LocalScanLanguage = 'en' | 'ja'
export type LocalScanKind = 'card' | 'slab'
export interface LocalRecognitionResult {
  observation: LocalCardObservation | null
  slab: LocalSlabHints | null
  status: 'ready' | 'unreadable' | 'unavailable'
  duration_ms: number
  warnings: string[]
}
interface RecognizerOptions {
  assetBase?: string
  timeoutMs?: number
  onProgress?: (message: string) => void
}

const now = () => typeof performance === 'undefined' ? Date.now() : performance.now()
const canRecognize = () => typeof document !== 'undefined' && typeof window !== 'undefined' && typeof Worker !== 'undefined'

function withTimeout<T>(promise: Promise<T>, milliseconds: number, onTimeout?: () => void): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      onTimeout?.()
      reject(new Error('Local recognition timed out.'))
    }, milliseconds)
    promise.then(value => { clearTimeout(timer); resolve(value) }, error => { clearTimeout(timer); reject(error) })
  })
}

async function photoCanvas(image: string): Promise<HTMLCanvasElement> {
  if (typeof image !== 'string' || image.length > 5_300_000 || !/^data:image\/(?:jpeg|png|webp);base64,[A-Za-z0-9+/]+=*$/.test(image)) throw new Error('Use a prepared card photo.')
  const photo = new Image()
  const loaded = new Promise<void>((resolve, reject) => {
    photo.onload = () => resolve()
    photo.onerror = () => reject(new Error('Could not read this photo.'))
    photo.src = image
  })
  try { await withTimeout(loaded, 5000, () => { photo.src = '' }) }
  finally { photo.onload = null; photo.onerror = null }
  if (photo.naturalWidth < 80 || photo.naturalHeight < 80 || photo.naturalWidth * photo.naturalHeight > 16_000_000) throw new Error('Use a clear card photo.')
  const scale = Math.min(1, 1600 / Math.max(photo.naturalWidth, photo.naturalHeight))
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(photo.naturalWidth * scale))
  canvas.height = Math.max(1, Math.round(photo.naturalHeight * scale))
  const context = canvas.getContext('2d')
  if (!context) throw new Error('Local photo reading is unavailable.')
  context.fillStyle = '#fff'
  context.fillRect(0, 0, canvas.width, canvas.height)
  context.drawImage(photo, 0, 0, canvas.width, canvas.height)
  photo.src = ''
  return canvas
}

function crop(canvas: HTMLCanvasElement, top: number, height: number, maxWidth = 1200) {
  const sourceTop = Math.floor(canvas.height * top)
  const sourceHeight = Math.max(1, Math.min(canvas.height - sourceTop, Math.ceil(canvas.height * height)))
  const scale = Math.min(1, maxWidth / canvas.width)
  const result = document.createElement('canvas')
  result.width = Math.max(1, Math.round(canvas.width * scale))
  result.height = Math.max(1, Math.round(sourceHeight * scale))
  const context = result.getContext('2d')
  if (!context) throw new Error('Local photo reading is unavailable.')
  context.drawImage(canvas, 0, sourceTop, canvas.width, sourceHeight, 0, 0, result.width, result.height)
  return result
}

async function readBarcode(canvas: HTMLCanvasElement): Promise<string | null> {
  const [{ BrowserMultiFormatReader }, { BarcodeFormat, DecodeHintType }] = await Promise.all([import('@zxing/browser'), import('@zxing/library')])
  const hints = new Map()
  hints.set(DecodeHintType.POSSIBLE_FORMATS, [BarcodeFormat.QR_CODE, BarcodeFormat.CODE_128, BarcodeFormat.CODE_39, BarcodeFormat.ITF])
  const reader = new BrowserMultiFormatReader(hints)
  // Bound the image size and attempts. No camera stream or user-scanned URL is opened.
  for (const region of [[0, 0.4], [0, 1]]) {
    const picture = crop(canvas, region[0]!, region[1]!, 1000)
    try { return reader.decodeFromCanvas(picture).getText().slice(0, 512) }
    catch { /* An absent barcode is normal; the printed label is still useful. */ }
    finally { picture.width = 0; picture.height = 0 }
  }
  return null
}

/** One reusable OCR worker per scan screen; photos stay in the browser. */
export function createLocalCardRecognizer(options: RecognizerOptions = {}) {
  const timeoutMs = Math.max(1000, Math.min(Number.isFinite(options.timeoutMs) ? options.timeoutMs! : 15000, 45000))
  let worker: OcrWorker | null = null
  let pendingWorker: Promise<OcrWorker> | null = null
  let initialization: Promise<OcrWorker> | null = null
  let rejectWorkerFailure: ((error: Error) => void) | null = null
  let workerLanguages = ''
  let stopped = false
  let failed = false
  let work = Promise.resolve()

  function report(message: string) { options.onProgress?.(message) }
  function unavailable() { return stopped || failed || !canRecognize() }
  function stopWorker() {
    failed = true
    const previous = worker
    worker = null
    if (previous) void previous.terminate().catch(() => {})
    // Retain initialization's promise. If it finishes after a timeout/disposal,
    // its continuation terminates that worker instead of leaking another one.
  }
  function serial<T>(operation: () => Promise<T>): Promise<T> {
    const result = work.then(operation)
    work = result.then(() => {}, () => {})
    return result
  }
  function assets() {
    const base = new URL(`${(options.assetBase ?? '/ocr/v1').replace(/\/$/, '')}/`, window.location.href)
    if (base.origin !== window.location.origin) throw new Error('Scanner files must be hosted by CardShelf.')
    return {
      workerPath: new URL('worker.min.js', base).href,
      corePath: new URL('core/', base).href,
      langPath: new URL('lang', base).href,
      cachePath: 'cardshelf-ocr-v1',
      cacheMethod: 'write' as const,
      workerBlobURL: false,
      // Tesseract otherwise rethrows worker errors in the browser's message
      // handler. Report failure through our fallback result instead.
      errorHandler: () => {
        stopWorker()
        rejectWorkerFailure?.(new Error('Local recognition is unavailable.'))
      }
    }
  }
  async function getWorker(language: LocalScanLanguage): Promise<OcrWorker> {
    if (unavailable()) throw new Error('Local recognition is unavailable.')
    const languages = language === 'ja' ? 'eng+jpn' : 'eng'
    if (!pendingWorker) {
      report('Loading scanner…')
      const workerFailure = new Promise<never>((_resolve, reject) => { rejectWorkerFailure = reject })
      initialization = import('tesseract.js').then(({ createWorker }) => createWorker(languages, 1, assets())).then(created => {
        if (unavailable()) { void created.terminate().catch(() => {}); throw new Error('Local recognition stopped.') }
        worker = created
        workerLanguages = languages
        return created
      })
      pendingWorker = Promise.race([initialization, workerFailure])
    }
    const ready = await withTimeout(pendingWorker, timeoutMs, stopWorker)
    if (unavailable()) throw new Error('Local recognition stopped.')
    if (workerLanguages !== languages) {
      report('Loading card language…')
      await withTimeout(ready.reinitialize(languages, 1), timeoutMs, stopWorker)
      workerLanguages = languages
    }
    return ready
  }

  return {
    warmup(language: LocalScanLanguage = 'en'): Promise<boolean> {
      return serial(async () => {
        try { await getWorker(language); return true }
        catch { stopWorker(); return false }
      })
    },
    recognize(image: string, { kind = 'card', language = 'en' }: { kind?: LocalScanKind; language?: LocalScanLanguage } = {}): Promise<LocalRecognitionResult> {
      const started = now()
      let barcode: string | null = null
      const finish = (result: Omit<LocalRecognitionResult, 'duration_ms'>): LocalRecognitionResult => ({ ...result, duration_ms: Math.max(0, Math.round(now() - started)) })
      const operation = serial(async () => {
        let canvas: HTMLCanvasElement | null = null
        let region: HTMLCanvasElement | null = null
        if (unavailable()) return finish({ observation: null, slab: null, status: 'unavailable', warnings: [] })
        try {
          canvas = await photoCanvas(image)
          if (kind === 'slab') {
            report('Reading slab barcode…')
            try { barcode = await withTimeout(readBarcode(canvas), 4000) } catch { /* OCR can still read the label. */ }
          }
          const ready = await getWorker(language)
          report(kind === 'slab' ? 'Reading slab label…' : 'Reading card number…')
          region = kind === 'slab' ? crop(canvas, 0, canvas.width > canvas.height ? 1 : 0.38, 1600) : crop(canvas, 0.60, 0.40, 1600)
          await withTimeout(ready.setParameters({ tessedit_pageseg_mode: '11' as PSM }), timeoutMs, stopWorker)
          const result = await withTimeout(ready.recognize(region), timeoutMs, stopWorker)
          let parsed = parseLocalCardText(result.data.text, { kind, language, barcode, confidence: result.data.confidence })
          if (kind === 'slab' && !parsed.observation && region.height < canvas.height) {
            region.width = 0; region.height = 0
            region = crop(canvas, 0, 1, 1600)
            const full = await withTimeout(ready.recognize(region), timeoutMs, stopWorker)
            const fullResult = parseLocalCardText(full.data.text, { kind, language, barcode, confidence: full.data.confidence })
            // Use one coherent reading rather than combining potentially
            // contradictory numbers from separate passes.
            const hintCount = (value: typeof parsed) => Object.values(value.slab ?? {}).filter(item => item !== null).length
            if (fullResult.observation || hintCount(fullResult) > hintCount(parsed)) parsed = fullResult
          }
          // A plain label number can repeat across sets. Read the top card name
          // only when its denominator/set code did not already give enough detail.
          if (kind === 'card' && parsed.observation && !parsed.observation.printed_total && !parsed.observation.set_code) {
            region.width = 0; region.height = 0
            region = crop(canvas, 0, 0.22, 1600)
            const name = await withTimeout(ready.recognize(region), timeoutMs, stopWorker)
            parsed = parseLocalCardText(result.data.text, { kind, language, barcode, nameText: name.data.text, confidence: result.data.confidence })
          }
          return finish({ ...parsed, status: parsed.observation ? 'ready' : 'unreadable' })
        } catch {
          const hints = parseLocalCardText('', { kind, language, barcode })
          return finish({ ...hints, status: 'unavailable' })
        } finally {
          if (region) { region.width = 0; region.height = 0 }
          if (canvas) { canvas.width = 0; canvas.height = 0 }
        }
      })
      // Include model warmup/queue time in one overall bound, not a fresh full
      // timeout for every crop. A slow local path can then fall back promptly.
      return withTimeout(operation, timeoutMs, stopWorker).catch(() => {
        const hints = parseLocalCardText('', { kind, language, barcode })
        return finish({ ...hints, status: 'unavailable' })
      })
    },
    async dispose(): Promise<void> {
      stopped = true
      const previous = worker
      worker = null
      if (previous) await previous.terminate().catch(() => {})
    }
  }
}
