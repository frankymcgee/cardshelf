<script setup lang="ts">
import { tcgplayerMetricLabel, tcgplayerProductUrl, cardmarketHighlights, cardmarketMetricLabel, cardmarketGroupLabel, priceAvailabilityMessage, missingPrintingMessage } from '../../shared/price-display.mjs';
import type { DisplayQuote } from '../../shared/price-display.mjs';
interface PrintingPrice { id: string; key: string; label: string; source: string; price: DisplayQuote | null; estimate?: DisplayQuote | null; comparison?: {raw: DisplayQuote | null; graded: {grader: string; grade: number; status: string; quote: DisplayQuote | null}[]} }
interface PricesResponse {
  game?: string; enabled: boolean; fetched_at: string | null; attempted_at: string | null; last_error: string;
  printings: PrintingPrice[]; references: DisplayQuote[]; history: DisplayQuote[]; market_metrics?: DisplayQuote[]; providers?: Record<string, {state: string;checked_at: string;received_at: string|null;source_updated_at:string|null}>;
}
const props = defineProps<{ cardId: string; printingId?: string }>();
const api = useApi(), notice = useNotice();
const data = ref<PricesResponse | null>(null), error = ref(''), busy = ref(false), waiting = ref(false);
let sequence = 0, timer: ReturnType<typeof setTimeout> | undefined, alive = true;
const money = (amount: number | null, currency: string) => amount == null ? 'Unavailable' : new Intl.NumberFormat('en-AU', { style: 'currency', currency, currencyDisplay: 'narrowSymbol' }).format(amount);
const metricQuotes = (key: string) => (data.value?.market_metrics || []).filter(q => q.variant === key)
const feedPartial = computed(() => Object.values(data.value?.providers || {}).some(p => p.state !== 'available'))
const feedState = (state: string) => ({available: 'Prices returned', partial: 'Some older observations retained', missing: 'No usable prices returned', older: 'Previous observations retained'} as Record<string, string>)[state] || 'Not checked'
const highlights = computed(() => cardmarketHighlights(data.value?.references || []));
const additionalGame = computed(() => !!data.value?.game && data.value.game !== 'pokemon');
const selectedPrinting = computed(() => props.printingId ? data.value?.printings.find(printing => printing.id === props.printingId) : data.value?.printings[0]);
const availability = computed(() => !data.value ? '' : additionalGame.value && data.value.references.length ? 'Available provider references are shown below. Edition, condition and realised sale values are not confirmed.' : priceAvailabilityMessage(data.value));
const date = (value: string | null | undefined) => value ? new Date(value).toLocaleString() : 'Not supplied';
async function load() {
  const request = ++sequence, id = props.cardId;
  try { const value = await api<PricesResponse>('/api/cards/' + encodeURIComponent(id) + '/prices'); if (alive && request === sequence) { data.value = value; error.value = ''; } }
  catch (e) { if (alive && request === sequence) error.value = errorMessage(e); }
}
watch(() => props.cardId, () => { clearTimeout(timer); data.value = null; waiting.value = false; load(); }, { immediate: true });
onBeforeUnmount(() => { alive = false; sequence++; clearTimeout(timer); });
async function refresh() {
  if (busy.value) return;
  busy.value = true;
  const id = props.cardId, before = data.value?.attempted_at;
  try {
    const result = await api('/api/prices/refresh', { method: 'POST', body: { card_id: id } });
    notice.show(result.message || (result.already_queued ? 'Price check already queued.' : 'Price check queued.'));
    if (id !== props.cardId || !alive) return;
    await load();
    if (id !== props.cardId || !alive) return;
    if (!result.recent) {
      waiting.value = true; let remaining = 12;
      const poll = async () => {
        if (!alive || id !== props.cardId) return;
        await load();
        if (!alive || id !== props.cardId) return;
        if (data.value?.attempted_at !== before || --remaining <= 0) { waiting.value = false; return; }
        timer = setTimeout(poll, 5000);
      };
      clearTimeout(timer); timer = setTimeout(poll, 5000);
    }
  } catch (e) { notice.show(errorMessage(e), 'error'); }
  finally { busy.value = false; }
}
</script>
<template>
  <section class="card-prices">
    <div class="section-heading"><h3>Market prices</h3><button class="text-button" :disabled="busy || waiting || data?.enabled === false" @click="refresh">{{ waiting ? 'Price check queued…' : 'Check prices' }}</button></div>
    <p v-if="error" class="alert warning" role="alert">{{ error }}</p>
    <template v-if="data">
      <CardValueComparison v-if="selectedPrinting" :printing="selectedPrinting" />
      <p class="muted small">Last successful check: {{ date(data.fetched_at) }}</p>
      <p v-if="data.enabled === false" class="muted small">Automatic pricing is disabled. Previously cached observations may still be shown.</p>
      <p v-if="data.last_error" class="alert warning">Latest refresh failed. Last-known reference approximations remain visible and may contribute to estimated totals; failed matched quotes are excluded. {{ data.last_error }}</p>
      <p v-if="availability" class="alert info" role="status">{{ availability }}</p>

      <details v-if="!additionalGame && data.providers && Object.keys(data.providers).length" class="market-feed-status"><summary>TCGdex feed status<span v-if="feedPartial" class="badge amber">Partial data</span></summary><p class="data-note">TCGdex supplies both marketplaces. Missing responses retain last-known observations with their original dates. Retained matched quotes cannot trigger price alerts or contribute matched collection values.</p><div v-for="(provider, name) in data.providers" :key="name" class="feed-provider"><strong>{{ name }}</strong><span>{{ feedState(provider.state) }}</span><small>Checked {{ date(provider.checked_at) }} · Last received {{ date(provider.received_at) }}</small><small>Source updated {{ date(provider.source_updated_at) }}</small></div><p class="data-note">Provider finish and product mappings are not an independent verification of a listing, language or card condition.</p></details>

      <!-- A reference is presented once per provider category, never attached to
           a matched printing value. Approximate selections are labelled separately. -->
      <section v-if="!additionalGame && highlights.length" class="cm-references" aria-label="Cardmarket reference prices">
        <div class="cm-heading"><h4>Cardmarket</h4><span class="badge">Reference prices</span></div>
        <p class="data-note">Printing not confirmed · Used as an approximate fallback in collection and binder estimates when a usable matched price is unavailable.</p>
        <div v-for="reference in highlights" :key="reference.variant" class="cm-reference-quote">
          <strong>{{ cardmarketGroupLabel(reference.variant) }}</strong>
          <span class="cm-reference-amount">{{ reference.aud == null ? money(reference.amount, reference.currency) + ' ' + reference.currency : '≈ ' + money(reference.aud, 'AUD') + ' AUD' }}</span>
          <span class="small">{{ cardmarketMetricLabel(reference.metric) }} · {{ money(reference.amount, reference.currency) }} {{ reference.currency }}</span>
          <span class="small muted">Source updated {{ date(reference.source_updated_at) }}<template v-if="reference.fx_date"> · AUD rate date {{ reference.fx_date }}</template></span>
          <div class="cm-flags"><span v-if="reference.stale" class="badge amber">Stale / source date unavailable</span><span v-if="reference.fetch_error" class="badge amber">Latest refresh failed</span><span v-if="reference.aud == null" class="badge">AUD rate unavailable</span></div>
        </div>
        <p class="data-note">These are the provider’s card-level and holo-category references, not confirmation of the selected finish, edition, language of a marketplace sale or card condition. Different metrics are not independent price sources.</p>
        <details v-if="data.references.length > highlights.length">
          <summary>All Cardmarket reference metrics</summary>
          <div class="table-scroll"><table><thead><tr><th>Category</th><th>Metric</th><th>EUR</th><th>Approx. AUD</th><th>Source updated</th></tr></thead><tbody>
            <tr v-for="reference in data.references" :key="reference.variant + ':' + reference.metric"><td>{{ cardmarketGroupLabel(reference.variant) }}</td><td>{{ cardmarketMetricLabel(reference.metric) }}</td><td>{{ money(reference.amount, reference.currency) }}</td><td>{{ money(reference.aud ?? null, 'AUD') }}</td><td>{{ date(reference.source_updated_at) }}<span v-if="reference.stale" class="badge amber">Stale</span></td></tr>
          </tbody></table></div>
          <p class="data-note">The highlighted metric prefers trend, then a 30-day average, 7-day average, average selling price or 1-day average. Original metric labels and timestamps are retained.</p>
        </details>
      </section>
      <p v-else-if="!additionalGame && data.fetched_at && !data.last_error" class="muted small">No supported Cardmarket reference was supplied in the last successful feed response.</p>

      <ProviderReferencePrices v-if="additionalGame" :references="data.references" :printings="data.printings" />
      <h4 class="tcg-heading">{{ additionalGame ? 'Printing price estimates' : 'TCGplayer printing prices' }}</h4>
      <div v-for="printing in data.printings" :key="printing.id" class="printing-price">
        <strong>{{ printing.label }}</strong>
        <span v-if="printing.estimate?.approximate" class="badge amber">{{ printing.estimate.source }} approximation used for estimate</span>
        <span v-if="printing.estimate?.approximate" class="small">{{ printing.estimate.aud == null ? money(printing.estimate.amount,printing.estimate.currency) + ' ' + printing.estimate.currency + ' · AUD rate unavailable' : '≈ ' + money(printing.estimate.aud,'AUD') + ' AUD' }} · {{ additionalGame ? printing.estimate.metric : cardmarketMetricLabel(printing.estimate.metric) }}<template v-if="printing.estimate.stale || printing.estimate.fetch_error"> · Last-known / may be outdated</template></span>
        <template v-if="printing.price">
          <span>{{ printing.price.aud == null ? money(printing.price.amount, printing.price.currency) : money(printing.price.aud, 'AUD') + ' AUD' }}</span>
          <small class="muted">{{ printing.price.source }} · {{ money(printing.price.amount, printing.price.currency) }} {{ printing.price.currency }} · {{ printing.price.metric === 'retail' ? 'Retail reference' : 'Market price' }}</small>
          <small v-if="printing.price.retained" class="badge amber">Last received price · not current</small><small v-if="printing.price.mapping_basis === 'detailed_variant'" class="muted">Matched to the provider’s detailed finish</small><small class="muted">Source updated {{ date(printing.price.source_updated_at) }}<template v-if="printing.price.fx_date"> · AUD rate date {{ printing.price.fx_date }}</template></small>
          <span v-if="printing.price.stale" class="badge amber">Stale / source date unavailable</span><span v-if="printing.price.aud == null" class="badge">AUD rate unavailable</span>
        </template>
        <span v-else class="muted small">{{ additionalGame ? 'No matched printing quote is available. Any guide value shown above is approximate.' : missingPrintingMessage(printing, data) }}</span>
        <details v-if="!additionalGame && metricQuotes(printing.key).length" class="tcg-market-metrics"><summary>More TCGplayer prices</summary><p class="data-note">Asking-price comparisons are shown separately from the market value used for your collection.</p><dl><template v-for="quote in metricQuotes(printing.key)" :key="quote.metric"><dt>{{ tcgplayerMetricLabel(quote.metric) }}</dt><dd>{{ money(quote.amount, 'USD') }} USD<template v-if="quote.aud != null"> · {{ money(quote.aud, 'AUD') }} AUD</template><span v-if="quote.retained || quote.stale || quote.fetch_error" class="badge amber">Last-known / may be outdated</span></dd></template></dl></details>
        <a v-if="printing.price && tcgplayerProductUrl(printing.price.product_id)" class="text-button" :href="tcgplayerProductUrl(printing.price.product_id) || undefined" target="_blank" rel="noopener noreferrer">View TCGplayer product</a>
      </div>
      <CardPriceHistory :history="data.history" />
    </template>
    <p v-else-if="!error" class="muted small">Loading prices…</p>
    <p class="data-note">Indicative market prices, not an appraisal, sale guarantee or condition-specific value. Pokémon uses TCGdex; additional games use their named free catalogue feeds. No extra API key is needed. English and Japanese card records are never substituted for one another.</p>
  </section>
</template>
<style scoped>
.market-feed-status{margin:12px 0 18px}.market-feed-status summary,.tcg-market-metrics summary{cursor:pointer;min-height:36px;font-size:12px}.market-feed-status summary .badge{margin-left:8px}.feed-provider{display:flex;flex-direction:column;gap:6px;border-top:1px solid var(--line);padding:12px 0;font-size:12px}.tcg-market-metrics{width:100%;min-width:0}.tcg-market-metrics dl{display:grid;grid-template-columns:1fr 1fr;gap:8px;font-size:12px}.tcg-market-metrics dd{margin:0;text-align:right}.tcg-market-metrics .badge{white-space:normal}

.cm-references{border:1px solid var(--border,#dcdfe7);border-radius:12px;padding:16px;margin:16px 0;min-width:0}
.cm-heading{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap}
.cm-heading h4,.tcg-heading{margin:0;font-size:1rem}
.cm-reference-quote{display:grid;gap:6px;padding:14px 0;overflow-wrap:anywhere}
.cm-reference-quote+.cm-reference-quote{border-top:1px solid var(--border,#dcdfe7)}
.cm-reference-amount{font-size:1.35rem;font-weight:700}
.cm-flags{display:flex;gap:6px;flex-wrap:wrap}.cm-flags:empty{display:none}
.tcg-heading{margin-top:20px}.cm-references .table-scroll{max-width:100%;margin-top:12px}
.cm-references .data-note{line-height:1.5}
@media(max-width:480px){.cm-references{padding:12px}.cm-reference-amount{font-size:1.2rem}}
</style>
