<script setup lang="ts">
import { GAMES } from '../../shared/games.mjs'
import { prepareCardScanPhoto } from '../utils/scan-photo'
import { createLocalCardRecognizer } from '../utils/local-card-recognition'
const api = useApi(), route = useRoute()
const listing = ref<any>(null), page = ref(1), loading = ref(false), busy = ref(false), recognising = ref(false), error = ref(''), notice = ref('')
const formOpen = ref(false), editing = ref<any>(null), card = ref<any>(null), printingId = ref(''), grade = ref<number | ''>(''), certificate = ref(''), notes = ref('')
const query = ref(''), game = ref('pokemon'), language = ref('en'), results = ref<any[]>([]), searched = ref(false), searching = ref(false), cardLoading = ref(false)
const photo = ref(''), photoInput = ref<HTMLInputElement>(), recognitionNote = ref(''), availability = ref<any>(null), cloudRequestId = ref(''), cloudReceipt = ref<any>(null)
const pending = ref<any>(null), requestId = ref(''), removal = ref<any>(null)
const grades = [10, 9, 8.5, 8, 7.5, 7, 6.5, 6, 5.5, 5, 4.5, 4, 3.5, 3, 2.5, 2, 1.5, 1]
const locked = computed(() => busy.value || recognising.value || !!pending.value)
const selectedPrinting = computed(() => card.value?.printings?.find((p: any) => p.id === printingId.value))
let alive = true, sequence = 0, searchSequence = 0, loadSequence = 0, poll: ReturnType<typeof setTimeout> | undefined
let recognizer: ReturnType<typeof createLocalCardRecognizer> | undefined
function localReader() { return recognizer ||= createLocalCardRecognizer() }
function statusOf(e: any) { return e?.statusCode || e?.status || e?.response?.status }
async function load() {
  const seq = ++loadSequence; loading.value = true
  try { const data = await api('/api/slabs', { query: { page: page.value } }); if (alive && seq === loadSequence) listing.value = data }
  catch (e) { if (alive && seq === loadSequence) error.value = errorMessage(e) }
  finally { if (alive && seq === loadSequence) loading.value = false }
}
async function openForm(row: any = null) {
  if (locked.value) return
  sequence++; searchSequence++; clearTimeout(poll); formOpen.value = true; editing.value = row; card.value = null
  printingId.value = ''; grade.value = row ? Number(row.grade) : ''; certificate.value = row?.certificate_number || ''; notes.value = row?.notes || ''
  requestId.value = crypto.randomUUID(); pending.value = null; error.value = ''; notice.value = ''; query.value = ''; results.value = []; searched.value = false
  photo.value = ''; recognitionNote.value = ''; cloudReceipt.value = null; cloudRequestId.value = ''; availability.value = null
  if (photoInput.value) photoInput.value.value = ''
  if (row) { game.value = row.game; language.value = row.language; await chooseCard(row.card_id, row.printing_id) }
  api('/api/scans').then(data => {
    if (!alive || !formOpen.value) return
    availability.value = data
    if (data.local_available) void localReader().warmup(language.value === 'ja' ? 'ja' : 'en')
  }).catch(() => {})
}
function closeForm() {
  if (locked.value) return
  sequence++; searchSequence++; clearTimeout(poll); formOpen.value = false; card.value = null; photo.value = ''; cloudReceipt.value = null
  recognizer?.dispose(); recognizer = undefined
}
async function chooseCard(id: string, preferred = '') {
  if (busy.value || pending.value) return
  const seq = ++searchSequence; cardLoading.value = true; error.value = ''; card.value = null; printingId.value = ''
  try {
    const data = await api('/api/cards/' + encodeURIComponent(id))
    if (!alive || seq !== searchSequence || !formOpen.value) return
    data.printings = data.printings.filter((p: any) => p.catalogue_available !== false)
    card.value = data; game.value = data.game; language.value = data.language
    printingId.value = data.printings.some((p: any) => p.id === preferred) ? preferred : data.printings.length === 1 ? data.printings[0].id : ''
  } catch (e) { if (alive && seq === searchSequence) error.value = errorMessage(e) }
  finally { if (alive && seq === searchSequence) cardLoading.value = false }
}
async function search() {
  if (locked.value || !query.value.trim()) return
  const seq = ++searchSequence; searching.value = true; error.value = ''
  try {
    const data = await api('/api/catalogue', { query: { game: game.value, q: query.value, language: language.value, limit: 12 } })
    if (alive && seq === searchSequence) { results.value = data.items; searched.value = true }
  } catch (e) { if (alive && seq === searchSequence) error.value = errorMessage(e) }
  finally { if (alive && seq === searchSequence) searching.value = false }
}
async function showCandidates(data: any, seq: number) {
  if (!alive || seq !== sequence) return
  results.value = data.candidates || []; searched.value = true
  if (results.value.length === 1) await chooseCard(results.value[0].id)
}
async function readLabel(event: Event) {
  const file = (event.target as HTMLInputElement).files?.[0]
  if (!file || locked.value) return
  const seq = ++sequence; searchSequence++; recognising.value = true; error.value = ''; recognitionNote.value = 'Reading the slab label on this device…'
  photo.value = ''; cloudReceipt.value = null; cloudRequestId.value = crypto.randomUUID(); clearTimeout(poll)
  // A new label must not retain the previous slab's identity or grade.
  certificate.value = ''; grade.value = ''; card.value = null; printingId.value = ''; results.value = []; searched.value = false
  try {
    const image = await prepareCardScanPhoto(file)
    if (!alive || seq !== sequence) return
    photo.value = image
    const result = await localReader().recognize(image, { kind: 'slab', language: language.value as 'en' | 'ja' })
    if (!alive || seq !== sequence) return
    if (result.slab?.certificate_number) certificate.value = result.slab.certificate_number
    if (result.slab?.grade != null && grades.includes(result.slab.grade)) grade.value = result.slab.grade
    recognitionNote.value = certificate.value ? 'Certificate read. Check the card, grade and printed certificate before saving.' : 'Check the label and enter any missing details below.'
    if (result.observation && game.value === 'pokemon') {
      const matched = await api('/api/scans/local', { method: 'POST', body: { request_id: crypto.randomUUID(), observation: result.observation } })
      await showCandidates(matched, seq)
      if (alive && seq === sequence && !matched.candidates?.length) query.value = result.observation.card_name || result.observation.collector_number || ''
    } else if (result.observation) query.value = result.observation.card_name || result.observation.collector_number || ''
  } catch (e) {
    if (alive && seq === sequence) recognitionNote.value = 'The label could not be read completely. You can search for the card and enter the grade and certificate below.'
  } finally { if (alive && seq === sequence) recognising.value = false }
}
async function applyCloud(data: any, seq: number) {
  if (!alive || seq !== sequence) return
  cloudReceipt.value = data
  if (['queued', 'processing'].includes(data.status)) {
    recognitionNote.value = data.status === 'queued' ? 'Photo recognition is queued. Your label details are retained.' : 'Recognising the card in your slab photo…'
    poll = setTimeout(() => checkCloud(seq), 1200)
  } else {
    recognising.value = false
    if (data.status === 'failed') error.value = data.error || 'Photo recognition could not identify this card. Search below.'
    else { await showCandidates(data, seq); recognitionNote.value = 'Review the card match and check the printed grade and certificate.' }
  }
}
async function checkCloud(seq: number) {
  if (!alive || seq !== sequence) return
  try { await applyCloud(await api('/api/scans/' + cloudRequestId.value), seq) }
  catch (e) { if (alive && seq === sequence) { recognising.value = false; error.value = errorMessage(e) } }
}
async function cloudFallback() {
  if (locked.value || !photo.value || !availability.value?.available) return
  const seq = sequence; recognising.value = true; error.value = ''
  try {
    const data = await api('/api/scans', { method: 'POST', body: { request_id: cloudRequestId.value, image: photo.value } })
    await applyCloud(data, seq)
  } catch (e) {
    if (!alive || seq !== sequence) return
    try { await applyCloud(await api('/api/scans/' + cloudRequestId.value), seq) }
    catch { recognising.value = false; error.value = errorMessage(e) }
  }
}
async function save() {
  if (busy.value || recognising.value || cardLoading.value || !selectedPrinting.value || grade.value === '' || !certificate.value.trim()) return
  busy.value = true; error.value = ''
  pending.value ||= { printing_id: printingId.value, grader: 'PSA', grade: Number(grade.value), certificate_number: certificate.value,
    notes: notes.value, confirm: true, ...(editing.value ? { revision: editing.value.revision } : { request_id: requestId.value }) }
  try {
    const data = await api(editing.value ? '/api/slabs/' + editing.value.id : '/api/slabs', { method: editing.value ? 'PATCH' : 'POST', body: pending.value })
    if (!alive) return
    notice.value = data.removed ? 'This slab was already removed. It has not been added again.' : editing.value ? 'Slab details updated.' : 'Slab added to your collection.'
    pending.value = null; formOpen.value = false; photo.value = ''; page.value = 1; await load()
  } catch (e) {
    if (alive) {
      error.value = errorMessage(e)
      if (statusOf(e) && statusOf(e) < 500) pending.value = null
    }
  } finally { if (alive) busy.value = false }
}
async function remove() {
  if (busy.value || !removal.value) return
  busy.value = true; error.value = ''
  try {
    await api('/api/slabs/' + removal.value.id + '/remove', { method: 'POST', body: { revision: removal.value.revision, confirm: true } })
    if (alive) { removal.value = null; notice.value = 'Slab removed from your ownership records.'; await load() }
  } catch (e) { if (alive) error.value = errorMessage(e) }
  finally { if (alive) busy.value = false }
}
async function changePage(value: number) { if (!loading.value) { page.value = value; await load() } }
onMounted(async () => {
  await load()
  if (typeof route.query.card === 'string') {
    await openForm()
    await chooseCard(route.query.card, typeof route.query.printing === 'string' ? route.query.printing : '')
  }
})
onBeforeUnmount(() => { alive = false; sequence++; searchSequence++; loadSequence++; clearTimeout(poll); recognizer?.dispose(); photo.value = '' })
</script>
<template>
  <div class="slabs-page">
    <header class="page-heading"><div><span class="eyebrow">YOUR COLLECTION</span><h1>My slabs</h1><p>{{ listing?.total || 0 }} graded card{{ listing?.total === 1 ? '' : 's' }} owned</p></div><button v-if="!formOpen" class="button primary" :disabled="busy" @click="openForm()">Add a slab</button></header>
    <p v-if="error" class="alert error" role="alert">{{ error }}</p><p v-if="notice" class="alert success" role="status">{{ notice }}</p>
    <section v-if="formOpen" class="panel slab-form" aria-labelledby="slab-form-title">
      <div class="section-heading"><h2 id="slab-form-title">{{ editing ? 'Edit slab' : 'Add a slab' }}</h2><button class="text-button" :disabled="locked" @click="closeForm">Cancel</button></div>
      <p class="muted small">Choose the exact card and printing, then check its PSA label.</p>
      <fieldset class="slab-fieldset" :disabled="locked">
        <div class="slab-capture"><div><label>Photograph the slab label<input ref="photoInput" type="file" accept="image/jpeg,image/png,image/webp" capture="environment" @change="readLabel" /></label><p class="muted small">Keep the label and card visible. Text and barcodes are read on this device first.</p></div><img v-if="photo" :src="photo" alt="Your slab photo" /></div>
        <p v-if="recognitionNote" class="data-note" role="status">{{ recognitionNote }}</p>
        <button v-if="photo && game === 'pokemon' && availability?.available && !card" type="button" class="button secondary" @click="cloudFallback">Use photo recognition</button>
        <p v-if="photo && availability?.available && !card" class="muted small">Optional photo recognition sends this photo to the configured AI service and uses your scan allowance.</p>
        <form class="slab-search" @submit.prevent="search"><label>Card name or number<input v-model="query" placeholder="Search your imported catalogue" maxlength="100" /></label><label>Card game<select v-model="game"><option v-for="item in GAMES" :key="item.code" :value="item.code">{{ item.name }}</option></select></label><label>Language<select v-model="language"><option value="en">English</option><option v-if="game === 'pokemon'" value="ja">Japanese</option></select></label><button class="button secondary" :disabled="searching || !query.trim()">{{ searching ? 'Searching…' : 'Find card' }}</button></form>
        <div v-if="results.length" class="slab-results"><button v-for="result in results" :key="result.id" type="button" :class="{ selected: card?.id === result.id }" @click="chooseCard(result.id)"><strong>{{ result.name }}</strong><span>{{ result.set_name }} · #{{ result.local_id }} · {{ result.language?.toUpperCase() }}</span></button></div>
        <p v-else-if="searched && !searching" class="muted small">No matching cards. Try the name or number, or import the set first.</p>
        <p v-if="cardLoading" class="muted" role="status">Loading card details…</p>
        <div v-if="card" class="slab-selected"><CardArtwork :card="card" :printing="selectedPrinting" :badges="false" /><div><h3>{{ card.name }}</h3><p class="muted small">{{ card.set_name }} · #{{ card.local_id }} · {{ card.language.toUpperCase() }}</p><label>Printing<select v-model="printingId"><option value="">Choose the printing</option><option v-for="p in card.printings" :key="p.id" :value="p.id">{{ p.label }}</option></select></label><p v-if="!card.printings.length" class="alert error">This card has no available printing. Choose another catalogue entry.</p></div></div>
        <div class="slab-label-fields"><label>Grader<input value="PSA" readonly /></label><label>PSA grade<select v-model="grade"><option value="">Choose the grade</option><option v-for="value in grades" :key="value" :value="value">{{ value }}</option></select></label><label>Certificate number<input v-model="certificate" inputmode="numeric" maxlength="24" autocomplete="off" placeholder="Printed on the PSA label" /></label></div>
        <label>Notes<textarea v-model="notes" maxlength="2000" rows="2" placeholder="Optional notes about this slab" /></label>
      </fieldset>
      <p v-if="pending" class="data-note">The save response could not be confirmed. Retry uses the same request, so the slab will not be added twice.</p>
      <div class="button-row slab-actions"><button class="button primary" :disabled="busy || recognising || cardLoading || !selectedPrinting || grade === '' || !certificate.trim()" @click="save">{{ busy ? 'Saving…' : pending ? 'Retry save' : editing ? 'Save slab details' : 'Confirm and add slab' }}</button></div>
      <p class="muted small">Slabs are recorded separately from raw copies. Graded market prices are not available yet.</p>
    </section>
    <p v-if="loading && !listing" class="loading-panel">Loading your slabs…</p>
    <section v-else-if="listing && !listing.items.length && !formOpen" class="panel slab-empty"><h2>Your graded cards go here</h2><p class="muted">Scan a PSA label or choose a card and enter its certificate.</p><button class="button primary" @click="openForm()">Add your first slab</button></section>
    <section v-if="listing?.items.length" class="slab-grid" aria-label="Owned slabs"><article v-for="slab in listing.items" :key="slab.id" class="panel slab-tile"><CardArtwork :card="{ ...slab, id: slab.card_id }" :printing="{ key: slab.printing_key, label: slab.printing_label }" :badges="false" /><div class="slab-tile-info"><span class="badge">{{ slab.grader }} {{ slab.grade }}</span><h2>{{ slab.name }}</h2><p>{{ slab.set_name }} · #{{ slab.local_id }}</p><p>{{ slab.printing_label }} · {{ slab.language.toUpperCase() }}</p><p class="slab-cert">Cert. {{ slab.certificate_number }}</p><p v-if="slab.notes" class="slab-notes">{{ slab.notes }}</p><div class="button-row"><button class="text-button" :disabled="locked" @click="openForm(slab)">Edit</button><button class="text-button" :disabled="locked" @click="removal = slab">Remove</button></div></div></article></section>
    <nav v-if="listing && listing.total > listing.limit" class="button-row slab-pagination" aria-label="Slab pages"><button class="button secondary" :disabled="loading || page === 1" @click="changePage(page - 1)">Previous</button><span>Page {{ page }} of {{ Math.ceil(listing.total / listing.limit) }}</span><button class="button secondary" :disabled="loading || page * listing.limit >= listing.total" @click="changePage(page + 1)">Next</button></nav>
    <AppModal :open="!!removal" title="Remove slab?" @close="!busy && (removal = null)"><p>Remove {{ removal?.name }} · PSA {{ removal?.grade }} · cert. {{ removal?.certificate_number }} from your ownership records?</p><div class="button-row"><button class="button secondary" :disabled="busy" @click="removal = null">Keep slab</button><button class="button primary" :disabled="busy" @click="remove">{{ busy ? 'Removing…' : 'Confirm removal' }}</button></div></AppModal>
  </div>
</template>
<style scoped>
.slabs-page{max-width:1120px;margin:auto}.slab-form,.slab-empty{padding:24px;margin-bottom:24px}.slab-form h2{font-size:21px;margin:0}.slab-fieldset{border:0;margin:0;padding:0;min-width:0}.slab-capture{display:flex;gap:18px;align-items:start;background:var(--bg);padding:16px;border-radius:12px;margin:20px 0}.slab-capture>div{flex:1;min-width:0}.slab-capture img{width:90px;height:130px;object-fit:contain}.slab-capture input{max-width:100%;font-size:12px}.slab-search{display:grid;grid-template-columns:minmax(0,2fr) minmax(0,1fr) minmax(0,1fr) auto;gap:12px;align-items:end;margin:20px 0}.slab-search label,.slab-label-fields label{min-width:0}.slab-search input,.slab-search select,.slab-label-fields input,.slab-label-fields select{width:100%;min-width:0}.slab-results{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px;margin-bottom:20px}.slab-results button{display:grid;gap:6px;text-align:left;background:var(--paper);color:var(--ink);border:1px solid var(--line);border-radius:9px;padding:12px;cursor:pointer}.slab-results button.selected{border-color:var(--accent,#5546d8)}.slab-results span{font-size:12px;color:var(--muted)}.slab-selected{display:flex;gap:24px;align-items:center;background:var(--bg);padding:18px;border-radius:12px;margin:20px 0}.slab-selected .card-artwork{width:110px;flex-shrink:0;aspect-ratio:.716}.slab-selected>div{min-width:0;flex:1}.slab-selected h3{margin:0;font-size:19px}.slab-label-fields{display:grid;grid-template-columns:100px 120px minmax(0,1fr);gap:14px;margin:20px 0}.slab-actions{margin-top:20px}.slab-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:18px}.slab-tile{display:flex;gap:20px;padding:20px;min-width:0}.slab-tile>.card-artwork{width:110px;flex-shrink:0;align-self:start;aspect-ratio:.716}.slab-tile-info{min-width:0;overflow-wrap:anywhere;flex:1}.slab-tile h2{font-size:17px;margin:12px 0 8px}.slab-tile p{font-size:12px;color:var(--muted);line-height:1.7;margin:4px 0}.slab-tile .slab-cert{font-variant-numeric:tabular-nums;color:var(--ink);margin:10px 0}.slab-notes{white-space:pre-wrap}.slab-tile .button-row{margin-top:12px}.slab-pagination{justify-content:center;margin:24px 0;font-size:13px}.slabs-page button:focus-visible{outline:3px solid var(--accent,#5546d8);outline-offset:3px}@media(max-width:760px){.slab-grid{grid-template-columns:1fr}.slab-search{grid-template-columns:1fr 1fr}.slab-search label:first-child{grid-column:1/-1}.slab-search button{grid-column:1/-1}.slab-form{padding:18px}.slab-label-fields{grid-template-columns:1fr 1fr}.slab-label-fields label:last-child{grid-column:1/-1}.slab-results{grid-template-columns:1fr}.slab-selected{gap:14px;padding:12px}.slab-selected .card-artwork{width:85px}.slab-tile{padding:16px;gap:16px}.slab-tile>.card-artwork{width:95px}.slab-capture{padding:12px}.slab-capture img{width:60px;height:90px}}
</style>
