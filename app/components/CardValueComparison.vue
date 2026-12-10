<script setup lang="ts">
import type { DisplayQuote } from '../../shared/price-display.mjs'

interface GradedValue {
  grader: string
  grade: number
  status: string
  quote: DisplayQuote | null
}
interface PrintingValue {
  id: string
  label: string
  estimate?: DisplayQuote | null
  comparison?: { raw: DisplayQuote | null; graded: GradedValue[] }
}
const props = defineProps<{ printing: PrintingValue }>()
const raw = computed(() => props.printing.comparison ? props.printing.comparison.raw : props.printing.estimate || null)
const grades = computed(() => [8, 9, 10].map(grade => {
  const entry = props.printing.comparison?.graded.find(value => value.grader === 'PSA' && value.grade === grade)
  return { grade, quote: entry?.status === 'available' ? entry.quote : null }
}))
const noGradedPrices = computed(() => grades.value.every(value => !value.quote))
const money = (quote: DisplayQuote) => {
  const currency = quote.aud == null ? quote.currency : 'AUD'
  return new Intl.NumberFormat('en-AU', { style: 'currency', currency, currencyDisplay: 'narrowSymbol' }).format(quote.aud ?? quote.amount) + ' ' + currency
}
const date = (value: string | null | undefined) => value ? new Date(value).toLocaleDateString('en-AU', { day: 'numeric', month: 'short', year: 'numeric' }) : 'Date unavailable'
</script>

<template>
  <section class="value-comparison" aria-label="Raw and PSA value comparison" :data-printing-id="printing.id">
    <div class="comparison-heading"><h4>Raw & PSA values</h4><span>{{ printing.label }}</span></div>
    <dl class="comparison-grid">
      <div class="comparison-value raw-value" data-grade="raw">
        <dt>Raw</dt>
        <dd v-if="raw"><strong>{{ raw.approximate ? '≈ ' : '' }}{{ money(raw) }}</strong><small>{{ raw.source }} · {{ raw.approximate ? 'Approximate reference' : 'Market reference' }}</small></dd>
        <dd v-else><strong aria-label="Unavailable">—</strong><small>Price unavailable</small></dd>
      </div>
      <div v-for="entry in grades" :key="entry.grade" class="comparison-value" :data-grade="'psa-' + entry.grade">
        <dt>PSA {{ entry.grade }}</dt>
        <dd v-if="entry.quote"><strong>{{ entry.quote.approximate ? '≈ ' : '' }}{{ money(entry.quote) }}</strong><small>{{ entry.quote.source }}</small></dd>
        <dd v-else><strong aria-label="Unavailable">—</strong><small>Price unavailable</small></dd>
      </div>
    </dl>
    <div v-if="raw" class="comparison-source">
      <span v-if="raw.approximate">Printing not confirmed.</span>
      <span v-if="raw.retained || raw.stale || raw.fetch_error" class="last-known">Last-known price · may be outdated.</span>
      <span v-if="raw.fetch_error">Latest refresh failed.</span>
      <span v-if="raw.aud == null">AUD rate unavailable.</span>
      <span>Source updated {{ date(raw.source_updated_at) }}.<template v-if="raw.fx_date && raw.aud != null"> AUD rate {{ raw.fx_date }}.</template></span>
    </div>
    <p v-if="noGradedPrices" class="comparison-note">PSA market prices aren’t available yet.</p>
  </section>
</template>

<style scoped>
.value-comparison{min-width:0;margin:16px 0 20px}.comparison-heading{display:flex;justify-content:space-between;align-items:baseline;gap:10px;margin-bottom:10px}.comparison-heading h4{margin:0;font-size:14px}.comparison-heading>span{font-size:11px;color:var(--muted);text-align:right;overflow-wrap:anywhere}.comparison-grid{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:8px;margin:0}.comparison-value{min-width:0;padding:13px 11px;border:1px solid var(--line);border-radius:10px;background:var(--surface-soft)}.comparison-value dt{font-size:11px;font-weight:650;color:var(--muted);margin-bottom:7px}.comparison-value dd{margin:0;display:grid;gap:5px;overflow-wrap:anywhere}.comparison-value strong{font-size:16px;color:var(--ink);line-height:1.45}.comparison-value small{font-size:10px;color:var(--muted)}.raw-value{border-color:var(--accent-line);background:var(--accent-soft)}.comparison-source{display:flex;gap:3px 8px;flex-wrap:wrap;margin-top:9px;font-size:10px;line-height:1.6;color:var(--muted)}.last-known{color:var(--warning)}.comparison-note{font-size:11px;color:var(--muted);margin:9px 0 0}
@media(max-width:650px){.comparison-grid{grid-template-columns:repeat(2,minmax(0,1fr))}.comparison-value{padding:12px}.comparison-value strong{font-size:15px}}
</style>
