// Local text is a search hint only. The server resolves catalogue IDs and every
// inventory change still goes through the existing explicit confirmation route.
function status(error) { return error?.statusCode || error?.status || error?.response?.status; }
function receipt(value, id) {
  if (!value || value.id !== id || !['queued', 'processing', 'ready', 'failed', 'added', 'undone'].includes(value.status)) {
    throw new Error('The scan response could not be verified. Check Recent scans before retrying.');
  }
  return value;
}
export async function recogniseScanPhoto({ id, image, access, api, recogniseLocal, binderId = '', language = 'en', onStage = (_stage) => {}, alive = () => true }) {
  const active = () => { if (!alive()) throw new Error('Scanning was stopped.'); };
  active();
  if (access?.local_available && recogniseLocal) {
    onStage('local');
    let local;
    try { local = await recogniseLocal(image, { kind: 'card', language }); }
    catch { /* Unsupported devices and unreadable text can use the cloud fallback. */ }
    active();
    if (local?.observation?.readable && local.observation.card_count === 1) {
      onStage('matching');
      let found;
      try {
        found = await api('/api/scans/local', { method: 'POST', body: {
          request_id: id, observation: local.observation,
          ...(binderId ? { binder_id: binderId } : {}), duration_ms: Math.round(local.duration_ms || 0)
        } });
      } catch (error) {
        // The local receipt may already exist after a lost HTTP response. Do not
        // start a paid fallback while the outcome of that write is uncertain.
        active();
        try { return receipt(await api('/api/scans/' + id), id); }
        catch (recovery) { if (status(recovery) !== 404) throw recovery; throw error; }
      }
      active();
      if (found?.matched !== false) return receipt(found, id);
    }
  }
  active();
  if (!access?.available) throw new Error(access?.local_available
    ? 'No clear local match was found, and cloud recognition is unavailable. Try a sharper photo or search the catalogue manually.'
    : access?.message || 'Scanning is unavailable. Check your collection access.');
  onStage('cloud');
  return receipt(await api('/api/scans', { method: 'POST', body: { request_id: id, image } }), id);
}
