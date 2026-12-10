<script setup lang="ts">
import type { DisplayQuote } from '../../shared/price-display.mjs'

interface PullSet { id: string; name: string; game: string; language: string; imported_count?: number; card_count?: number }
interface PullItem {
  id: string; name: string; local_id: string; rarity: string; image_url: string | null
  game: string; language: string; set_id: string; set_name: string
  printing: { id: string; key: string; label: string; distribution: string }
  price: DisplayQuote | null; quantity?: number; wishlist?: boolean; rank: number | null
}
interface PullResponse {
  set: PullSet; items: PullItem[]
  coverage: { total_printings: number; eligible_printings: number; priced_printings: number; unpriced_printings: number; excluded_printings: number; unconfirmed_printings: number }
  total: number; page: number; limit: number; sort: 'raw'; graded_available: boolean; collection_available: boolean
}
const api = useApi(), route = useRoute(), router = useRouter()
const sets = ref<PullSet[]>([]), result = ref<PullResponse | null>(null)
const setId = ref(typeof route.query.set === 'string' ? route.query.set : ''), language = ref('en')
const ownership = ref(['owned', 'missing', 'wishlist'].includes(String(route.query.ownership)) ? String(route.query.ownership) : 'all')
const page = ref(1), loading = ref(false), loadingSets = ref(true), error = ref(''), setsError = ref('')
const selected = ref<PullItem | null>(null), collectionAccess = ref<boolean | null>(null)
const visibleSets = computed(() => sets.value.filter(set => set.language === language.value))
const currentSet = computed(() => sets.value.find(set => set.id === setId.value))
const collectionAvailable = computed(() => collectionAccess.value === true)
const pages = computed(() => Math.max(1, Math.ceil((result.value?.total || 0) / (result.value?.limit || 20))))
const tabs = [{ value: 'all', label: 'All pulls' }, { value: 'owned', label: 'Owned' }, { value: 'missing', label: 'Missing' }, { value: 'wishlist', label: 'Wishlist' }]
let sequence = 0, alive = true
const money = (quote: DisplayQuote) => quote.aud == null ? 'Price unavailable' : new Intl.NumberFormat('en-AU', { style: 'currency', currency: 'AUD' }).format(quote.aud) + ' AUD'
const date = (value: string | null | undefined) => value ? new Date(value).toLocaleDateString('en-AU', { day: 'numeric', month: 'short' }) : 'Date unavailable'

async function load() {
  const request = ++sequence
  result.value = null; error.value = ''
  if (!setId.value) { loading.value = false; return }
  loading.value = true
  try {
    const requestedOwnership = collectionAccess.value === true ? ownership.value : 'all'
    const data = await api<PullResponse>('/api/catalogue/top-pulls', { query: { set: setId.value, game: 'pokemon', language: language.value, ownership: requestedOwnership, page: page.value, limit: 20, sort: 'raw' } })
    if (!alive || request !== sequence) return
    collectionAccess.value = data.collection_available
    if (collectionAccess.value && requestedOwnership !== ownership.value) { await load(); return }
    if (!collectionAccess.value) ownership.value = 'all'
    result.value = data
  } catch (e) { if (alive && request === sequence) error.value = errorMessage(e) }
  finally { if (alive && request === sequence) loading.value = false }
}
async function loadSets() {
  loadingSets.value = true; setsError.value = ''
  try {
    const data = await api<{ sets: PullSet[] }>('/api/catalogue/facets')
    if (!alive) return
    sets.value = data.sets.filter(set => set.game === 'pokemon' && ['en', 'ja'].includes(set.language))
    if (setId.value) {
      const set = sets.value.find(set => set.id === setId.value)
      if (set) language.value = set.language
    } else {
      const first = sets.value.find(set => set.language === language.value) || sets.value[0]
      if (first) { setId.value = first.id; language.value = first.language }
    }
    await load()
  } catch (e) { if (alive) setsError.value = errorMessage(e) }
  finally { if (alive) loadingSets.value = false }
}
async function changeFilters(changeLanguage = false) {
  if (changeLanguage) setId.value = visibleSets.value[0]?.id || ''
  page.value = 1; selected.value = null
  await router.replace({ query: { set: setId.value || undefined, ownership: ownership.value === 'all' ? undefined : ownership.value } })
  await load()
}
function chooseOwnership(value: string) { ownership.value = value; void changeFilters() }
function changePage(value: number) { page.value = value; void load() }
function openCard(item: PullItem) {
  if (collectionAvailable.value) selected.value = item
  else void navigateTo({ path: '/explore/' + encodeURIComponent(item.id), query: { printing: item.printing.id } })
}
watch([() => route.query.set, () => route.query.ownership], ([value, filter]) => {
  const next = typeof value === 'string' ? value : ''
  const nextOwnership = ['owned', 'missing', 'wishlist'].includes(String(filter)) ? String(filter) : 'all'
  if (loadingSets.value || (next === setId.value && nextOwnership === ownership.value)) return
  setId.value = next; ownership.value = nextOwnership; page.value = 1; selected.value = null
  const set = sets.value.find(set => set.id === next)
  if (set) language.value = set.language
  void load()
})
onMounted(loadSets)
onBeforeUnmount(() => { alive = false; sequence++ })
</script>

<template>
  <header class="page-heading pulls-heading">
    <div><h1>Top pulls</h1><p>Find the most valuable raw pulls in a Pokémon set.</p></div>
    <NuxtLink :to="{ path: '/cards', query: { set: setId || undefined } }" class="button secondary"><AppIcon name="cards" :size="17" />Browse cards</NuxtLink>
  </header>

  <section class="panel pulls-controls" aria-label="Choose a set">
    <div><label for="top-pulls-language">Language</label><select id="top-pulls-language" v-model="language" :disabled="loadingSets" @change="changeFilters(true)"><option value="en">English</option><option value="ja">Japanese</option></select></div>
    <div class="pulls-set"><label for="top-pulls-set">Set</label><select id="top-pulls-set" v-model="setId" :disabled="loadingSets" @change="changeFilters()"><option value="">Choose an imported set</option><option v-if="setId && !currentSet" :value="setId">Selected set unavailable</option><option v-for="set in visibleSets" :key="set.id" :value="set.id">{{ set.name }}</option></select></div>
  </section>
  <p v-if="setsError" class="alert error" role="alert">{{ setsError }}<button class="text-button" @click="loadSets">Retry</button></p>
  <div v-if="loadingSets || loading" class="loading-panel" role="status">{{ loadingSets ? 'Loading sets…' : 'Finding top pulls…' }}</div>
  <p v-else-if="error" class="alert error" role="alert">{{ error }}<button class="text-button" @click="load">Retry</button></p>
  <div v-else-if="!setId && !setsError" class="empty-state"><AppIcon name="cards" :size="32" /><h2>Choose a set to see its pulls</h2><p>{{ visibleSets.length ? 'Select a Pokémon set above.' : 'No imported Pokémon sets are available in this language yet.' }}</p></div>

  <template v-else-if="result">
    <div class="pulls-summary"><h2>{{ result.set.name }}</h2><span class="badge">Highest raw value first · AUD</span></div>
    <p class="pulls-coverage-line">{{ result.coverage.priced_printings.toLocaleString() }} of {{ result.coverage.eligible_printings.toLocaleString() }} eligible printings priced</p>
    <details class="pulls-coverage">
      <summary>Coverage & ranking</summary>
      <dl><div><dt>Confirmed regular printings</dt><dd>{{ result.coverage.eligible_printings }}</dd></div><div><dt>Current prices available</dt><dd>{{ result.coverage.priced_printings }}</dd></div><div><dt>Price unavailable</dt><dd>{{ result.coverage.unpriced_printings }}</dd></div><div><dt>Promos & product exclusives excluded</dt><dd>{{ result.coverage.excluded_printings }}</dd></div><div><dt>Distribution unconfirmed</dt><dd>{{ result.coverage.unconfirmed_printings }}</dd></div></dl>
      <p>Only confirmed regular printings are included. Ranks use current matched raw prices in AUD; unpriced printings follow the ranked cards. Coverage is for the whole imported set and may be incomplete.</p>
      <p>These are possible pulls, not pull odds. PSA market prices aren’t available yet.</p>
    </details>

    <div v-if="collectionAvailable" class="pulls-tabs tab-list" role="group" aria-label="Filter pulls"><button v-for="tab in tabs" :key="tab.value" :class="{ active: ownership === tab.value }" :aria-pressed="ownership === tab.value" @click="chooseOwnership(tab.value)">{{ tab.label }}</button></div>
    <div v-if="!result.items.length" class="empty-state">
      <h2>{{ result.coverage.eligible_printings ? 'No pulls match this filter' : 'Pulls haven’t been confirmed for this set yet' }}</h2>
      <p>{{ result.coverage.eligible_printings ? 'Try all pulls to browse the set.' : 'You can still browse its cards while printing distribution is confirmed.' }}</p>
      <button v-if="ownership !== 'all'" class="button secondary" @click="chooseOwnership('all')">Show all pulls</button>
      <NuxtLink v-else :to="{ path: '/cards', query: { set: setId } }" class="button secondary">Browse this set</NuxtLink>
    </div>
    <div v-else class="pulls-grid">
      <article v-for="item in result.items" :key="item.printing.id" class="pull-tile panel" :data-printing-id="item.printing.id">
        <button class="pull-card-button" :aria-label="'View ' + item.name + ' · ' + item.printing.label" @click="openCard(item)">
          <div class="pull-art"><CardArtwork :card="item" :printing="item.printing" effects-mode="off" :badges="false" /><span v-if="item.rank != null" class="pull-rank">#{{ item.rank }}</span></div>
          <span class="pull-card-details"><strong class="pull-name">{{ item.name }}</strong><span class="pull-number">#{{ item.local_id }} · {{ item.printing.label }}</span><span v-if="item.rarity" class="pull-rarity">{{ item.rarity }}</span>
            <span v-if="item.price" class="pull-price">{{ money(item.price) }}<small>{{ item.price.source }} · {{ date(item.price.source_updated_at) }}</small></span><span v-else class="pull-price unpriced">—<small>Price unavailable</small></span>
          </span>
        </button>
        <div v-if="collectionAvailable" class="pull-ownership"><span v-if="(item.quantity || 0) > 0" class="badge green">{{ item.quantity }} owned</span><span v-else class="badge">Missing</span><span v-if="item.wishlist" class="badge purple"><AppIcon name="star" :size="11" />Wishlist</span></div>
      </article>
    </div>
    <div v-if="pages > 1" class="pagination"><button class="button secondary" :disabled="page <= 1" @click="changePage(page - 1)"><AppIcon name="left" :size="16" />Previous</button><span>Page {{ page }} / {{ pages }}</span><button class="button secondary" :disabled="page >= pages" @click="changePage(page + 1)">Next<AppIcon name="right" :size="16" /></button></div>
  </template>
  <CardDialog :card-id="selected?.id || null" :printing-id="selected?.printing.id" expandable-artwork @close="selected = null" @saved="load" />
</template>

<style scoped>
.pulls-controls>div{min-width:0}.pulls-controls select{margin-top:6px}
.pulls-heading{margin-bottom:20px}.pulls-controls{display:grid;grid-template-columns:minmax(130px,1fr) minmax(0,3fr);gap:14px;padding:18px}.pulls-controls label,.pulls-controls select{min-width:0}.pulls-summary{display:flex;align-items:baseline;justify-content:space-between;gap:12px;margin:26px 0 7px}.pulls-summary h2{margin:0}.pulls-summary .badge{white-space:normal;text-align:right}.pulls-coverage-line{font-size:12px;color:var(--muted);margin:0 0 4px}.pulls-coverage{margin:0 0 18px;color:var(--muted);font-size:12px}.pulls-coverage summary{display:list-item;list-style-position:inside;cursor:pointer;min-height:44px;padding:12px 0;color:var(--primary);font-weight:650}.pulls-coverage dl{display:grid;gap:8px;max-width:440px;margin:0 0 14px}.pulls-coverage dl>div{display:flex;justify-content:space-between;gap:12px}.pulls-coverage dd{margin:0;color:var(--ink);font-weight:650}.pulls-coverage p{max-width:660px;margin-bottom:8px}.pulls-tabs{margin-bottom:18px;overflow-x:auto;white-space:nowrap}.pulls-tabs button{min-height:44px;flex-shrink:0}.pulls-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(190px,1fr));gap:18px}.pull-tile{padding:14px;min-width:0}.pull-card-button{display:grid;width:100%;padding:0;text-align:left;gap:14px;border-radius:8px}.pull-art{position:relative;width:100%;max-width:220px;justify-self:center}.pull-art :deep(.card-artwork){width:100%}.pull-rank{position:absolute;z-index:2;top:8px;left:8px;display:flex;justify-content:center;min-width:32px;padding:6px 8px;font-size:12px;font-weight:750;background:var(--paper);color:var(--primary);border:1px solid var(--accent-line);border-radius:8px;box-shadow:0 2px 8px var(--shadow-color)}.pull-card-details{display:grid;gap:5px;min-width:0;overflow-wrap:anywhere}.pull-name{font-size:14px;line-height:1.4}.pull-number,.pull-rarity{font-size:11px;color:var(--muted);line-height:1.5}.pull-price{display:grid;gap:4px;font-size:18px;font-weight:750;color:var(--primary);line-height:1.5;margin-top:5px}.pull-price small{font-size:10px;font-weight:400;color:var(--muted)}.pull-price.unpriced{color:var(--muted)}.pull-ownership{display:flex;flex-wrap:wrap;gap:6px;padding-top:12px}.empty-state h2{margin-top:14px;font-size:18px}
@media(max-width:600px){.pulls-heading{align-items:flex-start;gap:12px}.pulls-heading h1{font-size:26px}.pulls-heading .button{white-space:normal;text-align:center;padding:10px}.pulls-controls{grid-template-columns:minmax(0,1fr) minmax(0,1.7fr);padding:14px;gap:10px}.pulls-summary{align-items:flex-start}.pulls-summary h2{font-size:18px}.pulls-summary .badge{max-width:135px;font-size:9px}.pulls-grid{grid-template-columns:repeat(2,minmax(0,1fr));gap:12px}.pull-tile{padding:10px}.pull-card-button{gap:11px}.pull-name{font-size:13px}.pull-price{font-size:16px}.pull-rank{top:5px;left:5px;font-size:11px;padding:4px 6px;min-width:28px}.pulls-tabs{gap:22px}}
@media(max-width:350px){.pulls-controls{grid-template-columns:minmax(0,1fr)}.pulls-heading{flex-wrap:wrap}.pull-price{font-size:14px}.pulls-grid{gap:9px}.pull-tile{padding:8px}}
</style>
