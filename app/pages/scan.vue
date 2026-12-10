<script setup lang="ts">
import { automaticScanPocket, scanBinderPockets } from '../../shared/scan-binders.mjs'
import { prepareCardScanPhoto } from '../utils/scan-photo'
import { createLocalCardRecognizer } from '../utils/local-card-recognition'
import { recogniseScanPhoto } from '../../shared/scan-recognition-flow.mjs'
import { mergeScanReceipt } from '../../shared/scan-batch.mjs'
const api = useApi(), route = useRoute(), router = useRouter(), auth = useAuth()
const batch = reactive(useScanBatch()), batchMode = ref(route.query.mode === 'batch')
const availability = ref<any>(null), scan = ref<any>(null), card = ref<any>(null), binders = ref<any[]>([]), binder = ref<any>(null)
const photo = ref(''), requestId = ref(''), busy = ref(false), preparing = ref(false), error = ref(''), message = ref('')
const printingId = ref(''), condition = ref('UNKNOWN'), quantity = ref(1), binderId = ref(typeof route.query.binder === 'string' ? route.query.binder : ''), binderPage = ref(1), position = ref<number | null>(null)
const placementMode = ref('auto'), bindersLoading = ref(true)
const query = ref(''), language = ref(''), searchResults = ref<any[]>([]), searched = ref(false), searching = ref(false), cardLoading = ref(false), binderLoading = ref(false)
const confirmationBody = ref<any>(null), fileInput = ref<HTMLInputElement>()
const recognitionLanguage = ref<'en' | 'ja'>('en'), recognitionStage = ref('')
const canScan = computed(() => !!(availability.value?.local_available || availability.value?.available))
let recognizer: ReturnType<typeof createLocalCardRecognizer> | undefined
function localRecognizer() { return recognizer ||= createLocalCardRecognizer() }
async function recognisePhoto(id: string, image: string, access: any, stage: (value: string) => void) {
  return recogniseScanPhoto({ id, image, access, api, binderId: binderId.value, language: recognitionLanguage.value,
    recogniseLocal: (data: string, options: any) => localRecognizer().recognize(data, options), onStage: stage, alive: () => alive })
}
watch(recognitionLanguage, value => { if (availability.value?.local_available) void localRecognizer().warmup(value) })
const cardPrices = ref<any>(null), pricesLoading = ref(false), priceError = ref('')
let priceSequence = 0
const selectedPrice = computed(() => {
  const row = cardPrices.value?.printings?.find((p: any) => p.id === printingId.value)
  return row?.estimate ?? row?.price ?? null
})
function cardNumber(value: any) { return '#' + value.local_id + (value.printed_total ? ' / ' + value.printed_total : '') }
watch(() => card.value?.id, async id => {
  const seq = ++priceSequence; cardPrices.value = null; priceError.value = ''; pricesLoading.value = !!id
  if (!id) return
  try {
    const data = await api('/api/cards/' + encodeURIComponent(id) + '/prices')
    if (alive && seq === priceSequence) cardPrices.value = data
  } catch { if (alive && seq === priceSequence) priceError.value = 'Prices could not be loaded. You can still add this card.' }
  finally { if (alive && seq === priceSequence) pricesLoading.value = false }
})
let alive = true, poll: ReturnType<typeof setTimeout> | undefined, cardSequence = 0, binderSequence = 0, scanSequence = 0, searchSequence = 0
const immutable = computed(() => busy.value || batch.restoring || !!confirmationBody.value)
function scannerQuery(id = scan.value?.id) { return { ...(batchMode.value ? { mode: 'batch' } : {}), ...(binderId.value ? { binder: binderId.value } : {}), ...(id ? { scan: id } : {}) } }
function syncScannerUrl(id = scan.value?.id) { return router.replace({ path: '/scan', query: scannerQuery(id) }) }
const printing = computed(() => card.value?.printings.find((p: any) => p.id === printingId.value))
const entry = computed(() => card.value?.entries.find((e: any) => e.printing_id === printingId.value && e.condition === condition.value))
const owned = computed(() => card.value?.entries.filter((e: any) => e.printing_id === printingId.value).reduce((n: number, e: any) => n + e.quantity, 0) || 0)
const availableBinders = computed(() => binders.value.filter(b => (availability.value?.binder_types || ['collection', 'tracking']).includes(b.binder_type)))
const allPockets = computed(() => scanBinderPockets(binder.value, printingId.value))
const pockets = computed(() => allPockets.value.filter(p => p.page === binderPage.value))
const automaticPocket = computed(() => automaticScanPocket(binder.value, printingId.value))
const selectedPocket = computed(() => placementMode.value === 'auto' ? automaticPocket.value : allPockets.value.find(p => p.position === position.value))
const placementDescription = computed(() => {
  if (!selectedPocket.value) return ''
  if (binder.value?.binder_type === 'tracking') return selectedPocket.value.existing
    ? selectedPocket.value.collected ? 'This pocket is already marked collected. You can still add the extra copies to your collection.' : 'Mark this planned pocket collected when you confirm.'
    : 'Place this printing in an empty pocket and mark it collected.'
  return selectedPocket.value.existing ? 'Use the pocket already set up for this printing.' : 'Place this printing in an empty pocket.'
})
watch([printingId, binderPage, binder], () => { position.value = null })
watch(binderId, () => {
  if (!alive) return
  placementMode.value = 'auto'; loadBinder()
  syncScannerUrl()
})
watch(placementMode, () => { position.value = null; binderPage.value = automaticPocket.value?.page || 1 })
async function loadAvailability() {
  const data = await api('/api/scans')
  if (alive) availability.value = data
  return data
}
async function loadBinder() {
  const seq = ++binderSequence; binder.value = null; position.value = null; binderPage.value = 1
  if (!binderId.value) { binderLoading.value = false; return }
  binderLoading.value = true
  try {
    const data = await api('/api/binders/' + encodeURIComponent(binderId.value))
    if (alive && seq === binderSequence) {
      if (!['collection', 'tracking'].includes(data.binder_type) || data.game !== 'pokemon') throw new Error('Choose a Pokémon Collection or Tracking binder.')
      binder.value = data
    }
  } catch (e) { if (alive && seq === binderSequence) error.value = errorMessage(e) }
  finally { if (alive && seq === binderSequence) binderLoading.value = false }
}
function applyScan(data: any) {
  data = mergeScanReceipt(scan.value, data)
  scan.value = data
  batch.syncReceipt(data)
  if (['queued', 'processing'].includes(data.status)) schedulePoll()
  else { clearTimeout(poll); confirmationBody.value = null; loadAvailability().catch(() => {}) }
}
function schedulePoll() {
  clearTimeout(poll)
  poll = setTimeout(() => { if (alive && ['queued', 'processing'].includes(scan.value?.status)) checkScan() }, 1000)
}
async function checkScan() {
  const id = scan.value?.id || requestId.value
  if (!id) return
  try { const data = await api('/api/scans/' + id); if (alive && id === (scan.value?.id || requestId.value)) { error.value = ''; applyScan(data) } }
  catch (e) { if (alive) { error.value = errorMessage(e); clearTimeout(poll) } }
}
async function resume(id: string) {
  if (immutable.value || preparing.value) return
  const seq = ++scanSequence; cardSequence++; searchSequence++; cardLoading.value = false; searching.value = false
  clearTimeout(poll); error.value = ''; card.value = null; printingId.value = ''; confirmationBody.value = null
  photo.value = batchMode.value ? batch.items.find(i => i.id === id)?.image || '' : ''; requestId.value = id; scan.value = null; searchResults.value = []; searched.value = false
  placementMode.value = 'auto'
  try {
    const data = await api('/api/scans/' + id)
    if (alive && seq === scanSequence) { applyScan(data); await syncScannerUrl(id); if (binderId.value) await loadBinder() }
  } catch (e) { if (alive && seq === scanSequence) error.value = errorMessage(e) }
}
async function choosePhoto(event: Event) {
  const file = (event.target as HTMLInputElement).files?.[0]
  if (!file || immutable.value || preparing.value) return
  const sequence = ++scanSequence; cardSequence++; searchSequence++; cardLoading.value = false; searching.value = false
  error.value = ''; message.value = ''; preparing.value = true; photo.value = ''; scan.value = null; card.value = null
  confirmationBody.value = null; clearTimeout(poll)
  try {
    const image = await prepareCardScanPhoto(file)
    if (alive && sequence === scanSequence) { photo.value = image; requestId.value = crypto.randomUUID(); await syncScannerUrl('') }
  } catch (e) { if (alive) error.value = errorMessage(e) }
  finally { if (alive) preparing.value = false }
}
async function analyse() {
  if (busy.value || !photo.value || !canScan.value) return
  busy.value = true; error.value = ''; message.value = ''
  const id = requestId.value
  try {
    const data = await recognisePhoto(id, photo.value, availability.value, value => { if (alive) recognitionStage.value = value })
    if (alive) { applyScan(data); await syncScannerUrl(id) }
  } catch (e) {
    if (alive) {
      error.value = errorMessage(e)
      // A lost HTTP response does not imply the provider call failed. Recover the
      // same receipt; retrying the same photo keeps the original request ID.
      try {
        const data = await api('/api/scans/' + id)
        if (alive) { error.value = ''; applyScan(data); await syncScannerUrl(id) }
      } catch { /* Original error stays visible. */ }
    }
  } finally { if (alive) { busy.value = false; recognitionStage.value = ''; loadAvailability().catch(() => {}) } }
}
async function chooseCard(id: string) {
  if (immutable.value) return
  const seq = ++cardSequence; cardLoading.value = true; error.value = ''; card.value = null; printingId.value = ''; position.value = null
  try {
    const data = await api('/api/cards/' + encodeURIComponent(id))
    if (alive && seq === cardSequence) { data.printings = data.printings.filter((p: any) => p.catalogue_available !== false); card.value = data; condition.value = 'UNKNOWN'; quantity.value = 1; printingId.value = data.printings.length === 1 ? data.printings[0].id : '' }
  } catch (e) { if (alive && seq === cardSequence) error.value = errorMessage(e) }
  finally { if (alive && seq === cardSequence) cardLoading.value = false }
}
async function search() {
  if (searching.value || !query.value.trim()) return
  const seq = ++searchSequence
  searching.value = true; error.value = ''
  try { const data = await api('/api/catalogue', { query: { game: 'pokemon', q: query.value, language: language.value, limit: 12 } }); if (alive && seq === searchSequence) { searchResults.value = data.items; searched.value = true } }
  catch (e) { if (alive && seq === searchSequence) error.value = errorMessage(e) }
  finally { if (alive && seq === searchSequence) searching.value = false }
}
async function confirm() {
  if (busy.value || !scan.value || !printing.value || cardLoading.value || binderLoading.value) return
  if (binderId.value && (!binder.value || !selectedPocket.value)) return
  busy.value = true; error.value = ''
  if (!confirmationBody.value) confirmationBody.value = { printing_id: printingId.value, condition: condition.value, quantity: Number(quantity.value), entry_revision: entry.value?.revision || 0,
    binder: binder.value ? { id: binder.value.id, revision: binder.value.revision, ...(placementMode.value === 'auto' ? { mode: 'auto' } : { position: position.value }) } : null, confirm: true }
  try {
    const data = await api('/api/scans/' + scan.value.id + '/confirm', { method: 'POST', body: confirmationBody.value })
    if (alive) { applyScan(data); message.value = data.status === 'undone' ? 'This addition was already undone.' : 'Card added to your collection.' }
  } catch (e: any) {
    if (alive) {
      error.value = errorMessage(e)
      try {
        const data = await api('/api/scans/' + scan.value.id)
        if (alive && ['added', 'undone'].includes(data.status)) { error.value = ''; applyScan(data); message.value = data.status === 'added' ? 'Card added to your collection.' : 'This addition was already undone.' }
      } catch { /* Keep retry details unchanged. */ }
      const status = e?.statusCode || e?.status || e?.response?.status
      if (status && status < 500 && scan.value?.status === 'ready') {
        confirmationBody.value = null
        if (status === 409 && card.value) {
          try {
            const data = await api('/api/cards/' + encodeURIComponent(card.value.id)); if (alive) card.value = data
            if (binderId.value) await loadBinder()
          } catch { /* The conflict remains visible; the user can reselect the card. */ }
        }
      }
    }
  } finally { if (alive) busy.value = false }
}
async function undo() {
  if (busy.value || scan.value?.status !== 'added') return
  busy.value = true; error.value = ''
  try { const data = await api('/api/scans/' + scan.value.id + '/undo', { method: 'POST', body: { confirm: true } }); if (alive) { applyScan(data); message.value = 'The scanned addition was undone.' } }
  catch (e) { if (alive) error.value = errorMessage(e) }
  finally { if (alive) busy.value = false }
}
async function nextPhoto() {
  if (busy.value) return
  scanSequence++; cardSequence++; searchSequence++; cardLoading.value = false; searching.value = false
  clearTimeout(poll); scan.value = null; card.value = null; photo.value = ''; confirmationBody.value = null
  requestId.value = ''; error.value = ''; message.value = ''; searched.value = false; searchResults.value = []
  printingId.value = ''; position.value = null; placementMode.value = 'auto'
  if (fileInput.value) fileInput.value.value = ''
  await syncScannerUrl('')
  if (binderId.value) await loadBinder()
}
async function anotherCopy() {
  const addition = scan.value?.addition
  if (immutable.value || !addition || !availability.value?.local_available) return
  busy.value = true; error.value = ''; message.value = ''
  try {
    const selected = await api('/api/cards/' + encodeURIComponent(addition.card_id))
    const id = crypto.randomUUID()
    const data = await api('/api/scans/local', { method: 'POST', body: { request_id: id, observation: {
      card_count: 1, readable: true, card_name: selected.name, collector_number: selected.local_id,
      printed_total: selected.printed_total ? String(selected.printed_total) : null,
      set_code: selected.printed_codes?.[0] || null, set_name: selected.set_name, language: selected.language
    } } })
    if (!alive) return
    if (data.matched === false) throw new Error('This card is no longer available in the catalogue.')
    requestId.value = id; photo.value = ''; applyScan(data); await syncScannerUrl(id)
    selected.printings = selected.printings.filter((p: any) => p.catalogue_available !== false)
    card.value = selected; printingId.value = selected.printings.some((p: any) => p.id === addition.printing_id) ? addition.printing_id : ''
    condition.value = addition.condition; quantity.value = 1; placementMode.value = 'auto'
    if (binderId.value) await loadBinder()
  } catch (e) { if (alive) error.value = errorMessage(e) }
  finally { if (alive) busy.value = false }
}
async function setBatchMode(value: boolean) {
  if (immutable.value || batch.locked || preparing.value || ['queued', 'processing'].includes(scan.value?.status)) return
  batchMode.value = value
  await nextPhoto()
  if (value) await batch.restore()
}
async function startBatch() {
  if (immutable.value || batch.locked || preparing.value || ['queued', 'processing'].includes(scan.value?.status)) return
  await nextPhoto()
  await batch.start(loadAvailability, (item: any, access: any) => recognisePhoto(item.id, item.image, access, value => { if (alive) item.stage = value }))
  if (alive) loadAvailability().catch(() => {})
}
async function nextBatchReview() {
  const next = batch.items.find(i => !i.skipped && i.receipt?.status === 'ready' && i.id !== scan.value?.id)
  if (next) await resume(next.id)
  else await nextPhoto()
}
async function clearBatch() { if (!immutable.value && !batch.locked) { await nextPhoto(); batch.clear() } }
async function skipBatchPhoto(item: any) { if (!immutable.value) { if (!item.skipped && item.id === scan.value?.id) await nextPhoto(); batch.skip(item) } }
async function refreshScanAccess() { if (!immutable.value) { try { await loadAvailability() } catch (e) { error.value = errorMessage(e) } } }
const unsentPhotos = computed(() => batch.items.some(i => i.image && !i.receipt && !i.skipped))
function leaving(event: BeforeUnloadEvent) { if (unsentPhotos.value) { event.preventDefault(); event.returnValue = '' } }
onBeforeRouteLeave(() => !unsentPhotos.value || window.confirm('Unprocessed photos are only in this tab. Leave and reselect them later? Scan request IDs and saved additions are retained.'))
onMounted(async () => {
  window.addEventListener('beforeunload', leaving)
  try {
    const [, data] = await Promise.all([loadAvailability(), api('/api/binders')])
    if (!alive) return
    binders.value = (Array.isArray(data) ? data : data.items || []).filter((b: any) => ['collection', 'tracking'].includes(b.binder_type) && b.game === 'pokemon')
    if (binderId.value) await loadBinder()
    if (batchMode.value) await batch.restore()
    if (typeof route.query.scan === 'string') await resume(route.query.scan)
    if (availability.value?.local_available) void localRecognizer().warmup(recognitionLanguage.value)
  } catch (e) { if (alive) error.value = errorMessage(e) }
  finally { if (alive) bindersLoading.value = false }
})
onBeforeUnmount(() => { alive = false; scanSequence++; cardSequence++; binderSequence++; clearTimeout(poll); photo.value = ''; void recognizer?.dispose(); window.removeEventListener('beforeunload', leaving) })
</script>
<template>
  <div class="scanner">
    <header class="page-heading"><div><span class="eyebrow">YOUR COLLECTION · PHOTO SCANNING</span><h1>{{ batchMode ? 'Scan a batch' : 'Scan a card' }}</h1><p>{{ batchMode ? 'A stack of cards. One queue. Your final say on every addition.' : 'A photo, a match, another card on your shelf.' }}</p></div><div class="button-row"><button v-if="batchMode || !photo && !scan" class="button secondary" :disabled="immutable || batch.locked || preparing || ['queued', 'processing'].includes(scan?.status)" @click="setBatchMode(!batchMode)">{{ batchMode ? 'Single card scanning' : 'Scan a batch' }}</button><NuxtLink to="/slabs" class="button secondary">Scan a slab</NuxtLink><NuxtLink to="/cards" class="button secondary">Back to cards</NuxtLink></div></header>
    <ol v-if="!batchMode" class="scan-steps" aria-label="Scanning steps"><li :class="{ active: !scan }">1 <span>Take a photo</span></li><li :class="{ active: ['queued', 'processing'].includes(scan?.status) || scan?.status === 'ready' && !card }">2 <span>Find your card</span></li><li :class="{ active: card || scan?.status === 'added' || scan?.status === 'undone' }">3 <span>Confirm & add</span></li></ol>
    <p v-if="error" class="alert error" role="alert">{{ error }} <NuxtLink v-if="!scan" to="/cards">Search the catalogue manually</NuxtLink></p><p v-if="message" class="alert success" role="status">{{ message }}</p>
    <p v-if="availability?.message" class="alert info">{{ availability.message }} <NuxtLink v-if="auth.state.value.user?.role === 'admin'" to="/admin/scanning">Manage scanning</NuxtLink></p>
    <p v-if="availability?.enabled && availability.eligible" class="small muted">{{ availability.unlimited ? "Unlimited AI scans" : availability.remaining + " of " + availability.monthly_limit + " AI scans left this month" }}. Local matches do not use this allowance.</p>
    <p v-if="batchMode && availability?.local_available" class="small muted"><label>Card language <select v-model="recognitionLanguage" :disabled="batch.running"><option value="en">English</option><option value="ja">Japanese</option></select></label></p>
    <ScanBatchQueue v-if="batchMode" :state="batch" :can-analyse="canScan || batch.items.some(i => i.submitted && !i.receipt)" :selected-id="scan?.id || ''" :disabled="busy || bindersLoading || !!confirmationBody" @files="batch.addFiles" @start="startBatch" @pause="batch.pauseRequested = true" @review="resume" @skip="skipBatchPhoto" @clear="clearBatch" @refresh="refreshScanAccess" />
    <section v-if="!card && (!scan || ['ready', 'queued', 'processing'].includes(scan.status))" class="panel scan-destination">
      <label>Add scanned cards to<select v-model="binderId" :disabled="immutable || bindersLoading"><option value="">Collection only</option><option v-if="binderId && !availableBinders.some(b => b.id === binderId)" :value="binderId" disabled>Selected binder unavailable</option><option v-for="b in availableBinders" :key="b.id" :value="b.id">{{ b.title }} · {{ b.binder_type === 'tracking' ? 'Tracking' : 'Collection' }}</option></select></label>
      <p class="data-note">Choose a binder once for this scanning session. After you select the printing, automatic placement finds its existing pocket or the first empty pocket. You can review or change the pocket before confirming.</p>
      <p v-if="!bindersLoading && !availableBinders.length" class="data-note">No available Pokémon binders. <NuxtLink to="/binders">View or create your binders</NuxtLink>.</p>
    </section>
    <section v-if="!scan && !batchMode" class="panel scan-capture">
      <div class="scan-photo" :class="{ 'has-photo': photo }"><img v-if="photo" :src="photo" alt="Your card photo to analyse" /><div v-else class="scan-photo-guide"><AppIcon name="cards" :size="52" /><strong>One upright card. All four corners.</strong><p>Use even light and avoid reflections.<br />Keep the bottom-left set code and card number sharp.</p></div></div>
      <div class="scan-capture-controls"><h2>Start with the front</h2><p class="muted">Take a photo on your phone or choose an existing image.</p>
        <label class="scan-file-label">{{ photo ? 'Retake or choose another photo' : 'Take or choose a photo' }}<input ref="fileInput" type="file" accept="image/jpeg,image/png,image/webp" capture="environment" :disabled="busy || preparing || !canScan" @change="choosePhoto" /></label>
        <label>Card language<select v-model="recognitionLanguage" :disabled="busy"><option value="en">English</option><option value="ja">Japanese</option></select></label>
        <p v-if="preparing" role="status">Preparing your photo…</p>
        <button class="button primary" :disabled="!photo || busy || preparing || !canScan" @click="analyse">{{ busy ? ({ local: 'Reading on your device…', matching: 'Checking the catalogue…', cloud: 'Cloud recognition…' } as Record<string, string>)[recognitionStage] || 'Analysing your card…' : 'Find this card' }}</button>
        <p class="data-note">CardShelf reads the printed details on your device first. If needed and available, OpenAI recognises the photo. Review the match before anything is added.</p>
      </div>
    </section>
    <section v-else-if="['queued', 'processing'].includes(scan?.status)" class="panel scan-state" aria-live="polite"><h2>{{ scan.status === 'queued' ? 'Your photo is queued…' : 'Finding your card…' }}</h2><p>Reading the printed details and checking your catalogue.</p><button class="button secondary" @click="checkScan">Check status</button><p class="data-note">You can return to this scan from Recent scans.</p></section>
    <section v-else-if="scan?.status === 'failed'" class="panel scan-state"><h2>Let’s try another photo</h2><p>{{ scan.error }}</p><div class="button-row"><button class="button primary" @click="nextPhoto">{{ batchMode ? 'Back to queue' : 'Retake photo' }}</button><NuxtLink to="/cards" class="button secondary">Search cards manually</NuxtLink></div></section>
    <template v-else-if="scan?.status === 'ready'">
      <section class="panel scan-matches">
        <div class="section-heading"><div><h2>Choose the matching card</h2><p class="muted">Check the artwork, number, set and language against your card.</p></div><button class="text-button" :disabled="immutable" @click="nextPhoto">{{ batchMode ? 'Back to queue' : 'Retake photo' }}</button></div>
        <p v-if="scan.observations?.card_count !== 1 || !scan.observations?.readable" class="alert info">The photo could not be read as one clear Pokémon card. Retake it or search below.</p>
        <p v-else-if="!scan.candidates.length" class="alert info">No matching imported card was found. Search below, or ask an administrator to import the card’s set.</p>
        <p v-if="scan.provider === 'local'" class="small muted" data-testid="scan-local-match">Matched from text read on your device · no AI scan used.</p>
        <details v-if="photo" class="scan-original"><summary>Compare with your photo</summary><img :src="photo" alt="Your original card photo" /></details>
        <p v-if="scan.observations?.readable && (scan.observations.collector_number || scan.observations.set_code)" class="scan-observed-id" data-testid="scan-observed-id">Read from your photo: <strong>{{ scan.observations.set_code || '' }} {{ scan.observations.collector_number || '' }}<template v-if="scan.observations.printed_total && !scan.observations.collector_number?.includes('/')"> / {{ scan.observations.printed_total }}</template></strong></p>
        <div class="scan-candidates"><button v-for="c in scan.candidates" :key="c.id" class="scan-candidate" :class="{ selected: card?.id === c.id }" :disabled="immutable || cardLoading" @click="chooseCard(c.id)"><CardArtwork :card="c" effects-mode="off" :badges="false" /><strong>{{ c.name }}</strong><span class="scan-set-name">Set / collection: {{ c.set_name }}</span><small><template v-if="c.printed_codes?.length">{{ c.printed_codes.join(' / ') }} · </template>{{ cardNumber(c) }} · {{ c.language.toUpperCase() }}</small><ScanCardPrice :price="c.price_from" from /><small class="scan-match-evidence">{{ c.match_evidence.join(' + ') }}<br />{{ c.match_strength }}<template v-if="c.match_conflicts?.length"><br />{{ c.match_conflicts.join(' · ') }}</template></small></button></div>
        <details class="scan-manual" :open="!scan.candidates.length"><summary>Search the catalogue manually</summary><form class="scan-search" @submit.prevent="search"><label>Card name or number<input v-model="query" maxlength="100" required :disabled="immutable" /></label><label>Language<select v-model="language" :disabled="immutable"><option value="">English & Japanese</option><option value="en">English</option><option value="ja">Japanese</option></select></label><button class="button secondary" :disabled="searching || immutable">{{ searching ? 'Searching…' : 'Search' }}</button></form><p v-if="searched && !searchResults.length" class="muted">No imported cards matched. Try another search or import the set.</p><div class="scan-manual-results"><button v-for="c in searchResults" :key="c.id" :disabled="immutable || cardLoading" @click="chooseCard(c.id)"><strong>{{ c.name }}</strong><span>Set / collection: {{ c.set_name }} · {{ cardNumber(c) }} · {{ c.language.toUpperCase() }}</span><ScanCardPrice :price="c.price_from" from /></button></div></details>
      </section>
      <p v-if="cardLoading" class="loading-panel">Loading printings and ownership…</p>
      <section v-if="card" class="panel scan-review">
        <div class="scan-review-art"><CardArtwork :card="card" :printing="printing" effects-mode="off" :low="false" :badges="false" /></div>
        <form class="form-stack" @submit.prevent="confirm"><div><span class="eyebrow">REVIEW YOUR ADDITION</span><h2>{{ card.name }}</h2><p class="muted" data-testid="scan-review-set">Set / collection: {{ card.set_name }}<br /><template v-if="card.printed_codes?.length">{{ card.printed_codes.join(' / ') }} · </template>{{ cardNumber(card) }} · {{ card.language.toUpperCase() }}</p></div>
          <fieldset class="scan-fieldset form-stack" :disabled="immutable">
            <label>Printing / finish<select v-model="printingId" required><option value="" disabled>Choose the exact printing</option><option v-for="p in card.printings" :key="p.id" :value="p.id">{{ p.label }}</option></select></label>
            <div class="scan-price-summary" aria-live="polite" data-testid="scan-review-price"><span class="eyebrow">PRICE PER CARD</span><p v-if="!printing" class="small muted">Choose a printing to see its price.</p><p v-else-if="pricesLoading" class="small muted">Loading price…</p><p v-else-if="priceError" class="small muted">{{ priceError }}</p><ScanCardPrice v-else :price="selectedPrice" /><small class="muted">Indicative market value; condition is not assessed.</small></div>
            <div class="scan-review-fields"><label>Condition<select v-model="condition"><option value="UNKNOWN">Not assessed</option><option value="NM">Near mint</option><option value="LP">Lightly played</option><option value="MP">Moderately played</option><option value="HP">Heavily played</option><option value="DMG">Damaged</option></select></label><label>Copies to add<input v-model.number="quantity" type="number" min="1" max="99" step="1" required /></label></div>
            <p v-if="printing" class="scan-ownership">You own <strong>{{ owned }}</strong> of this printing across all conditions. This adds <strong>{{ quantity }}</strong> more.<br /><small>Selected condition: {{ entry?.quantity || 0 }} → {{ (entry?.quantity || 0) + Number(quantity || 0) }}</small></p>
            <label>Add to a binder<select v-model="binderId" :disabled="bindersLoading"><option value="">Collection only</option><option v-if="binderId && !availableBinders.some(b => b.id === binderId)" :value="binderId" disabled>Selected binder unavailable</option><option v-for="b in availableBinders" :key="b.id" :value="b.id">{{ b.title }} · {{ b.binder_type === 'tracking' ? 'Tracking' : 'Collection' }}</option></select></label>
            <p v-if="binderLoading" role="status">Loading binder pockets…</p>
            <label v-if="binder">Pocket selection<select v-model="placementMode"><option value="auto">Automatic · matching pocket, then first empty</option><option value="manual">Choose a pocket myself</option></select></label>
            <div v-if="binder && placementMode === 'manual'" class="scan-review-fields"><label>Page<select v-model.number="binderPage"><option v-for="p in binder.page_count" :key="p" :value="p">Page {{ p }}</option></select></label><label>Pocket<select v-model="position" required><option :value="null" disabled>Choose a pocket</option><option v-for="p in pockets" :key="p.position" :value="p.position">Pocket {{ p.pocket }} · {{ p.existing ? 'matching card' : 'empty' }}{{ p.collected ? ' · collected' : '' }}</option></select></label></div>
            <p v-if="binder && printing && !allPockets.length" class="alert info">This binder has no matching or empty pocket. Choose another binder or Collection only.</p>
            <p v-else-if="binder && printing && placementMode === 'manual' && !pockets.length" class="alert info">No available pockets on this page. Choose another page or automatic placement.</p>
            <div v-if="binder && selectedPocket" class="scan-placement" data-testid="scan-placement" aria-live="polite"><strong>{{ binder.title }} · Page {{ selectedPocket.page }}, pocket {{ selectedPocket.pocket }}</strong><p>{{ placementDescription }}</p></div>
            <p v-if="binder" class="data-note">{{ binder.binder_type === 'tracking' ? 'Confirmation adds the copies to your collection and marks this checklist pocket collected. Future checklist marks remain independent of your inventory.' : 'The binder shows this printing and its ownership status. Choose another empty pocket if you want an additional placement.' }} Each scan adds the chosen quantity once. A scan cannot replace a different printing.</p>
          </fieldset>
          <p class="data-note">Confirm the exact printing yourself. Photo recognition does not assess condition or authenticity.</p>
          <button class="button primary" :disabled="busy || !printing || cardLoading || binderLoading || (!!binderId && (!binder || !selectedPocket))">{{ busy ? 'Saving…' : confirmationBody ? 'Retry this same addition' : 'Confirm & add to collection' }}</button>
          <button v-if="confirmationBody && !busy" type="button" class="text-button" @click="checkScan">Check whether it saved</button>
        </form>
      </section>
    </template>
    <section v-else-if="['added', 'undone'].includes(scan?.status)" class="panel scan-state" aria-live="polite"><span class="scan-success-icon"><AppIcon :name="scan.status === 'added' ? 'check' : 'refresh'" :size="32" /></span><h2>{{ scan.status === 'added' ? 'Another card on your shelf.' : 'Addition undone.' }}</h2><p>{{ scan.addition.quantity }} × {{ scan.addition.name }} · {{ scan.addition.printing_label }}</p><p v-if="scan.status === 'added' && scan.addition.binder" class="muted" data-testid="scan-binder-receipt">{{ scan.addition.binder.title }}<template v-if="scan.addition.binder.page"> · Page {{ scan.addition.binder.page }}, pocket {{ scan.addition.binder.pocket }}</template><template v-if="scan.addition.binder.binder_type === 'tracking'"> · Marked collected</template>.</p><div class="button-row"><button v-if="batchMode" class="button primary" :disabled="immutable" @click="nextBatchReview">Next card to review</button><button v-else class="button primary" :disabled="busy" @click="nextPhoto">Scan another card</button><button v-if="scan.status === 'added' && availability?.local_available" class="button secondary" :disabled="immutable" @click="anotherCopy">Add another copy</button><NuxtLink v-if="scan.addition.binder" :to="'/binders/' + scan.addition.binder.id" class="button secondary">Open binder</NuxtLink><button v-if="scan.status === 'added'" class="text-button" :disabled="immutable" @click="undo">Undo this addition</button></div><p v-if="scan.status === 'added'" class="data-note">Undo restores this addition while its ownership entry and any pocket or checklist mark changed by this scan remain unchanged.</p></section>
    <section v-if="availability?.recent?.length" class="scan-recent"><h2>Recent scans</h2><div class="scan-recent-list"><button v-for="s in availability.recent" :key="s.id" :disabled="immutable" @click="resume(s.id)"><span><strong>{{ s.addition?.name || 'Card photo' }}</strong><small>{{ new Date(s.created_at).toLocaleString() }}</small></span><span class="badge">{{ ({ queued: 'Queued', processing: 'Analysing', ready: 'Review match', failed: 'Try again', added: 'Added', undone: 'Undone' } as Record<string, string>)[s.status] }}</span></button></div></section>
  </div>
</template>
<style scoped>
.scan-observed-id,.scan-price-summary{padding:12px 14px;border:1px solid var(--line);border-radius:10px;background:var(--bg);font-size:13px;line-height:1.7}.scan-price-summary{display:grid;gap:5px}.scan-price-summary p{margin:0}.scan-price-summary>small{font-size:11px}.scan-candidate .scan-card-price{margin-top:10px}.scan-candidate>span,.scan-candidate>small{overflow-wrap:anywhere}.scan-destination{padding:20px 26px;margin-bottom:22px}.scan-destination label{max-width:600px}.scan-destination p{margin-bottom:0;line-height:1.7}.scan-placement{padding:14px;border:1px solid var(--line);border-radius:10px;background:var(--bg);font-size:13px;line-height:1.7}.scan-placement p{margin:5px 0 0;color:var(--muted)}
.scanner{max-width:1120px;margin:0 auto}.scan-steps{display:flex;list-style:none;gap:25px;padding:0;margin:0 0 26px;color:var(--muted)}.scan-steps li{display:flex;align-items:center;gap:9px;font-size:13px;font-weight:600}.scan-steps li.active{color:var(--accent,#5546d8)}.scan-capture{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:36px;padding:30px}.scan-photo{background:var(--bg);border:1px dashed var(--line);border-radius:16px;min-height:350px;display:flex;align-items:center;justify-content:center;padding:20px}.scan-photo.has-photo{border-style:solid}.scan-photo img{max-height:440px;max-width:100%;object-fit:contain;border-radius:10px}.scan-photo-guide{text-align:center;color:var(--muted)}.scan-photo-guide strong{display:block;color:var(--ink);margin-top:20px}.scan-photo-guide p{font-size:13px;line-height:1.9}.scan-capture-controls{align-self:center;min-width:0}.scan-capture-controls h2{margin-top:0}.scan-capture-controls>p{line-height:1.8}.scan-file-label{display:grid;gap:10px;margin:24px 0}.scan-file-label input{max-width:100%;font-size:12px}.scan-state{padding:40px;text-align:center}.scan-state .button-row{justify-content:center}.scan-matches,.scan-review{padding:26px;margin-bottom:24px}.scan-matches h2,.scan-review h2{margin:0 0 10px}.scan-original{margin:16px 0}.scan-original summary{cursor:pointer;font-weight:600}.scan-original img{display:block;max-height:300px;max-width:100%;margin-top:12px;border-radius:10px}.scan-candidates{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:18px}.scan-candidate{display:flex;flex-direction:column;text-align:left;padding:15px;min-width:0;border:2px solid var(--line);border-radius:14px;background:var(--paper);color:var(--ink);cursor:pointer}.scan-candidate.selected{border-color:var(--accent,#5546d8)}.scan-candidate .card-artwork{width:100%;max-width:170px;align-self:center;aspect-ratio:0.716;margin-bottom:13px}.scan-candidate strong{font-size:14px;margin-bottom:6px}.scan-candidate>span,.scan-candidate>small{font-size:12px;line-height:1.6;color:var(--muted)}.scan-match-evidence{margin-top:10px}.scan-manual{margin-top:25px;border-top:1px solid var(--line);padding-top:20px}.scan-manual summary{cursor:pointer;font-weight:600}.scan-search{display:grid;grid-template-columns:1fr minmax(0,190px) auto;gap:15px;align-items:end;margin:20px 0}.scan-manual-results{display:grid;grid-template-columns:1fr 1fr;gap:10px}.scan-manual-results button{display:grid;gap:6px;border:1px solid var(--line);border-radius:9px;background:var(--bg);color:var(--ink);padding:13px;text-align:left;cursor:pointer}.scan-manual-results span{font-size:12px;color:var(--muted)}.scan-review{display:grid;grid-template-columns:minmax(0,0.7fr) minmax(0,1.3fr);gap:32px}.scan-review-art .card-artwork{width:100%;max-width:280px;aspect-ratio:0.716}.scan-review-art{display:flex;align-items:flex-start;justify-content:center;padding-top:10px}.scan-review-fields{display:grid;grid-template-columns:1fr 1fr;gap:16px}.scan-fieldset{border:0;margin:0;padding:0;min-width:0}.scan-ownership{background:var(--bg);border-radius:10px;padding:14px;font-size:13px;line-height:1.8;margin:0}.scan-success-icon{display:inline-flex;padding:15px;border-radius:50%;background:var(--bg);color:var(--accent,#5546d8);margin-bottom:15px}.scan-recent{margin-top:35px}.scan-recent h2{font-size:18px}.scan-recent-list{display:grid;gap:8px}.scan-recent-list>button{display:flex;align-items:center;justify-content:space-between;gap:20px;text-align:left;padding:16px;border:1px solid var(--line);border-radius:10px;background:var(--paper);color:var(--ink);cursor:pointer}.scan-recent-list small{display:block;color:var(--muted);font-size:11px;margin-top:5px}.scanner button:focus-visible,.scanner summary:focus-visible{outline:3px solid var(--accent,#5546d8);outline-offset:3px}.scanner input,.scanner select{min-width:0;max-width:100%}@media(max-width:700px){.scan-capture,.scan-review{grid-template-columns:1fr;gap:22px;padding:18px}.scan-photo{min-height:260px}.scan-photo img{max-height:330px}.scan-steps{gap:16px;justify-content:space-between}.scan-steps li{font-size:11px;gap:5px}.scan-candidates{grid-template-columns:repeat(2,minmax(0,1fr));gap:10px}.scan-candidate{padding:10px}.scan-matches{padding:18px}.scan-review-art .card-artwork{max-width:180px}.scan-search{grid-template-columns:1fr}.scan-manual-results{grid-template-columns:1fr}.scan-state{padding:25px 18px}.scanner .page-heading{display:block}.scanner .page-heading>.button{margin-top:15px}.scan-matches .section-heading{flex-wrap:wrap;gap:12px}}
</style>
