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
interface WorkerGeneration {
  languages: string
  worker: OcrWorker | null
  ready: Promise<OcrWorker>
  settled: Promise<void>
  retirement: Promise<void> | null
  retiring: boolean
  terminated: boolean
  fail: (error: Error) => void
}
interface RecognitionOperation {
  generation: WorkerGeneration | null
  check: () => void
  wait: <T>(operation: () => Promise<T>) => Promise<T>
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
  let current: WorkerGeneration | null = null
  let stopped = false
  let work = Promise.resolve()

  function report(message: string) { options.onProgress?.(message) }
  function unavailable() { return stopped || !canRecognize() }
  async function terminate(generation: WorkerGeneration) {
    const previous = generation.worker
    generation.worker = null
    if (previous) {
      await previous.terminate().catch(() => {})
      generation.terminated = true
    }
  }
  function retire(generation: WorkerGeneration): Promise<void> {
    if (generation.retirement) return generation.retirement
    generation.retiring = true
    generation.fail(new Error('Local recognition stopped.'))
    // createWorker does not expose its native worker until initialization ends.
    // Wait for its late completion/cleanup before allowing a replacement.
    generation.retirement = generation.worker ? terminate(generation) : generation.settled
    return generation.retirement
  }
  function serial<T>(operation: (context: RecognitionOperation) => Promise<T>): Promise<T> {
    const deadline = now() + timeoutMs
    let cancelled = false
    const cancel = () => {
      cancelled = true
      if (context.generation) void retire(context.generation)
    }
    const context: RecognitionOperation = {
      generation: null,
      check() {
        if (cancelled || unavailable() || now() >= deadline) {
          cancel()
          throw new Error('Local recognition is unavailable.')
        }
      },
      async wait(task) {
        context.check()
        const result = await withTimeout(task(), Math.max(1, deadline - now()), cancel)
        context.check()
        return result
      }
    }
    const execution = work.then(() => { context.check(); return operation(context) })
    const result = withTimeout(execution, timeoutMs, cancel)
    // Release the queue at the deadline even if a terminated worker never
    // resolves its old job. Every continuation checks its own cancelled state.
    work = result.then(() => {}, () => {})
    return result.finally(() => { cancelled = true })
  }
  function assets(generation: WorkerGeneration) {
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
      errorHandler: () => { void retire(generation) }
    }
  }
  function createGeneration(languages: string): WorkerGeneration {
    let generation: WorkerGeneration
    let started = false
    let fail!: (error: Error) => void
    const failure = new Promise<never>((_resolve, reject) => { fail = reject })
    const initialization = import('tesseract.js').then(({ createWorker }) => {
      if (unavailable() || generation.retiring) throw new Error('Local recognition stopped.')
      const configuration = assets(generation)
      started = true
      return createWorker(languages, 1, configuration)
    }).then(async created => {
      generation.worker = created
      if (unavailable() || generation.retiring) {
        await terminate(generation)
        throw new Error('Local recognition stopped.')
      }
      return created
    }).catch(error => {
      // A cancelled/failed module load never created a native worker. It is safe
      // to retry once that import settles; disposal must not start a late worker.
      if (!started) generation.terminated = true
      throw error
    })
    generation = {
      languages, worker: null, ready: Promise.race([initialization, failure]),
      settled: initialization.then(() => {}, () => {}), retirement: null, retiring: false, terminated: false, fail
    }
    // Retirement can happen just before an expired operation starts awaiting
    // readiness. Keep that rejection observed even when its caller has left.
    void generation.ready.catch(() => {})
    return generation
  }
  async function getWorker(language: LocalScanLanguage, context: RecognitionOperation): Promise<OcrWorker> {
    context.check()
    const languages = language === 'ja' ? 'eng+jpn' : 'eng'
    if (current?.retiring) {
      const previous = current
      await context.wait(() => retire(previous))
      // An initialization failure that never exposes a worker cannot be safely
      // replaced in this screen. A timed-out successful initialization is
      // terminated above and can be retried by the next user operation.
      if (!previous.terminated) throw new Error('Local recognition is unavailable.')
      if (current === previous) current = null
    }
    if (!current) {
      report('Loading scanner…')
      current = createGeneration(languages)
    }
    const generation = current
    context.generation = generation
    try {
      const ready = await context.wait(() => generation.ready)
      if (generation.languages !== languages) {
        report('Loading card language…')
        await context.wait(() => ready.reinitialize(languages, 1))
        generation.languages = languages
      }
      return ready
    } catch (error) {
      void retire(generation)
      throw error
    }
  }

  return {
    warmup(language: LocalScanLanguage = 'en'): Promise<boolean> {
      return serial(async context => { await getWorker(language, context); return true }).catch(() => false)
    },
    recognize(image: string, { kind = 'card', language = 'en' }: { kind?: LocalScanKind; language?: LocalScanLanguage } = {}): Promise<LocalRecognitionResult> {
      const started = now()
      let barcode: string | null = null
      const finish = (result: Omit<LocalRecognitionResult, 'duration_ms'>): LocalRecognitionResult => ({ ...result, duration_ms: Math.max(0, Math.round(now() - started)) })
      const operation = serial(async context => {
        let canvas: HTMLCanvasElement | null = null
        let region: HTMLCanvasElement | null = null
        if (unavailable()) return finish({ observation: null, slab: null, status: 'unavailable', warnings: [] })
        try {
          canvas = await context.wait(() => photoCanvas(image))
          if (kind === 'slab') {
            report('Reading slab barcode…')
            try { barcode = await context.wait(() => withTimeout(readBarcode(canvas!), 4000)) }
            catch { context.check() /* OCR can still read a missing barcode. */ }
          }
          const ready = await getWorker(language, context)
          report(kind === 'slab' ? 'Reading slab label…' : 'Reading card number…')
          region = kind === 'slab' ? crop(canvas, 0, canvas.width > canvas.height ? 1 : 0.38, 1600) : crop(canvas, 0.60, 0.40, 1600)
          await context.wait(() => ready.setParameters({ tessedit_pageseg_mode: '11' as PSM }))
          const result = await context.wait(() => ready.recognize(region!))
          let parsed = parseLocalCardText(result.data.text, { kind, language, barcode, confidence: result.data.confidence })
          if (kind === 'slab' && !parsed.observation && region.height < canvas.height) {
            region.width = 0; region.height = 0
            region = crop(canvas, 0, 1, 1600)
            const full = await context.wait(() => ready.recognize(region!))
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
            const name = await context.wait(() => ready.recognize(region!))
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
      return operation.catch(() => {
        const hints = parseLocalCardText('', { kind, language, barcode })
        return finish({ ...hints, status: 'unavailable' })
      })
    },
    async dispose(): Promise<void> {
      stopped = true
      const previous = current
      if (previous) {
        const ready = !!previous.worker
        const retirement = retire(previous)
        if (ready) await retirement
      }
    }
  }
}
