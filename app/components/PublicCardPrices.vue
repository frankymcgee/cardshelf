<script setup lang="ts">
const props = defineProps<{ cardId: string }>()
const prices = ref<any>(null), error = ref('')
const printingId = ref('')
const selectedPrinting = computed(() => prices.value?.printings.find((printing: any) => printing.id === printingId.value) || prices.value?.printings[0])
const api = useApi(), route = useRoute(); let sequence = 0, alive = true
const money = (amount: number | null | undefined, currency = 'AUD') => amount == null ? 'Unavailable' : new Intl.NumberFormat('en-AU', { style: 'currency', currency }).format(amount)
async function load() {
  const request = ++sequence; prices.value = null; error.value = ''; printingId.value = ''
  try { const result = await api('/api/public/catalogue/cards/' + encodeURIComponent(props.cardId) + '/prices'); if (alive && request === sequence) { prices.value = result; printingId.value = result.printings.find((printing: any) => printing.id === route.query.printing)?.id || result.printings[0]?.id || '' } }
  catch (e) { if (alive && request === sequence) error.value = errorMessage(e) }
}
watch(() => props.cardId, load, { immediate: true })
watch(() => route.query.printing, value => { if (prices.value?.printings.some((printing: any) => printing.id === value)) printingId.value = String(value) })
onBeforeUnmount(() => { alive = false; sequence++ })
</script>
<template>
  <section class="public-card-prices">
    <h2>Source prices · free to view</h2><p v-if="error" class="alert warning">{{ error }}</p>
    <template v-if="prices">
      <label v-if="prices.printings.length > 1" class="public-comparison-printing">Compare printing<select v-model="printingId"><option v-for="printing in prices.printings" :key="printing.id" :value="printing.id">{{ printing.label }}</option></select></label>
      <CardValueComparison v-if="selectedPrinting" :printing="selectedPrinting" />
      <p v-if="prices.last_error" class="alert warning">{{ prices.last_error }}</p>
      <article v-for="printing in prices.printings" :key="printing.id" class="public-price-row"><strong>{{ printing.label }}</strong><template v-if="printing.estimate"><span>{{ printing.estimate.aud == null ? money(printing.estimate.amount, printing.estimate.currency) : money(printing.estimate.aud) + ' AUD' }}</span><small>{{ printing.estimate.source }} · {{ printing.estimate.approximate ? 'Approximate reference' : 'Printing-matched reference' }}<template v-if="printing.estimate.stale"> · Last-known / stale</template></small></template><span v-else class="muted">No usable reference for this printing.</span></article>
      <details v-if="prices.references.length" open><summary>Available reference values</summary><p v-for="(r, i) in prices.references" :key="i" class="small">{{ r.source }} · {{ r.metric }} · {{ r.variant }}: {{ money(r.amount, r.currency) }} {{ r.currency }}<template v-if="r.aud != null"> ≈ {{ money(r.aud) }} AUD</template><span v-if="r.stale"> · Last-known / stale</span></p></details>
      <CardPriceHistory :history="prices.history || []" />
      <p class="data-note">Estimates may use unmatched or stale Cardmarket and vendor references. Condition, edition and language are not always confirmed. A missing price is never replaced with zero.</p>
      <p class="data-note">Last successful check: {{ prices.fetched_at ? new Date(prices.fetched_at).toLocaleString() : 'Not checked yet' }}. Prices update through the shared server cache, not a request to the provider for every visitor.</p>
    </template>
  </section>
</template>
<style scoped>
.public-comparison-printing{max-width:320px;margin:15px 0 0}
</style>
