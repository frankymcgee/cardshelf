<script setup lang="ts">
const props = defineProps<{ printingId: string; cardId: string }>()
const api = useApi(), data = ref<any>(null), error = ref('')
let sequence = 0
watch(() => props.printingId, async id => {
  const seq = ++sequence; data.value = null; error.value = ''
  if (!id) return
  try { const response = await api('/api/slabs', { query: { printing_id: id } }); if (seq === sequence) data.value = response }
  catch { if (seq === sequence) error.value = 'Slab ownership could not be loaded.' }
}, { immediate: true })
onBeforeUnmount(() => { sequence++ })
</script>
<template><section v-if="printingId" class="slab-ownership" aria-label="Graded ownership"><div class="section-heading"><strong>Graded ownership</strong><NuxtLink :to="{ path: '/slabs', query: { card: cardId, printing: printingId } }">Add a slab</NuxtLink></div><p v-if="error" class="muted small">{{ error }} <NuxtLink to="/slabs">Open My slabs</NuxtLink></p><template v-else-if="data"><p v-if="!data.total" class="muted small">No slabs owned for this printing.</p><ul v-else><li v-for="slab in data.items.slice(0, 5)" :key="slab.id"><strong>PSA {{ slab.grade }}</strong><span>Cert. {{ slab.certificate_number }}</span></li></ul><NuxtLink v-if="data.total" to="/slabs" class="small">Manage {{ data.total }} owned slab{{ data.total === 1 ? '' : 's' }}</NuxtLink></template><p v-else class="muted small">Loading slab ownership…</p></section></template>
<style scoped>.slab-ownership{border-top:1px solid var(--line);padding-top:16px;margin-top:16px}.slab-ownership .section-heading{gap:12px;font-size:13px;flex-wrap:wrap}.slab-ownership ul{list-style:none;padding:0;margin:10px 0}.slab-ownership li{display:flex;gap:12px;justify-content:space-between;font-size:12px;padding:7px 0;overflow-wrap:anywhere}.slab-ownership li span{color:var(--muted)}</style>
