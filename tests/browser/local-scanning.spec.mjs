import { test, expect } from '@playwright/test';
import sharp from 'sharp';
import QRCode from 'qrcode';

const cardId = 'en:local-ocr-025', printingId = '11111111-1111-4111-8111-111111111111';
const rawPhoto = await sharp(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="600" height="840"><rect width="600" height="840" fill="white"/><rect x="15" y="15" width="570" height="810" rx="20" fill="none" stroke="#e2bc22" stroke-width="15"/><text x="40" y="75" font-family="sans-serif" font-size="32">Pikachu</text><rect x="40" y="110" width="520" height="390" fill="#f8e6a0"/><text x="40" y="770" font-family="sans-serif" font-size="32">SVI EN 025 / 198</text></svg>')).png().toBuffer();
const japanesePhoto = await sharp(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="600" height="840"><rect width="600" height="840" fill="white"/><rect x="40" y="110" width="520" height="390" fill="#e2eef5"/><text x="40" y="770" font-family="sans-serif" font-size="32">sv4a 001 / 190</text></svg>')).png().toBuffer();
const label = await sharp(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="520"><rect width="1200" height="520" fill="white"/><rect x="10" y="10" width="1180" height="500" fill="none" stroke="#b51121" stroke-width="12"/><text x="50" y="90" font-family="sans-serif" font-size="44" fill="#b51121">PSA</text><text x="50" y="170" font-family="sans-serif" font-size="34">2023 POKEMON</text><text x="50" y="250" font-family="sans-serif" font-size="42">PIKACHU</text><text x="50" y="340" font-family="sans-serif" font-size="44">#025 GEM MT 10</text></svg>')).png().toBuffer();
// The number is intentionally only in the QR. Reading it demonstrates a real
// barcode decode rather than an OCR fixture or a simulated recognition result.
const qr = await QRCode.toBuffer('https://www.psacard.com/cert/12345678/psa', { width: 220, margin: 4, errorCorrectionLevel: 'M' });
const slabPhoto = await sharp(label).composite([{ input: qr, left: 900, top: 70 }]).png().toBuffer();
const card = {
  id: cardId, game: 'pokemon', language: 'en', name: 'Pikachu', local_id: '025', set_name: 'Synthetic OCR set',
  set_provider_id: 'synthetic-ocr', printed_codes: ['SVI'], printed_total: 198,
  image_url: '/fixture-local-card.png', price_from: null,
  printings: [{ id: printingId, key: 'normal', label: 'Normal' }], entries: [],
  match_evidence: ['Card number', 'Printed total'], match_conflicts: [], match_strength: 'Multiple details match'
};

async function fixtures(page, context) {
  const calls = [], errors = [], workers = [], external = [], receipts = new Map(), slabs = [];
  const cardState = structuredClone(card);
  page.on('pageerror', error => errors.push(error.message));
  page.on('worker', worker => workers.push(worker.url()));
  context.on('request', request => {
    if (/^https?:/.test(request.url()) && new URL(request.url()).origin !== 'http://127.0.0.1:4204') external.push(request.url());
  });
  await page.route('**/fixture-local-card.png', route => route.fulfill({ contentType: 'image/png', body: rawPhoto }));
  await page.route('**/api/**', async route => {
    const request = route.request(), path = decodeURIComponent(new URL(request.url()).pathname), method = request.method();
    const body = ['POST', 'PATCH'].includes(method) ? request.postDataJSON() : null;
    calls.push({ path, method, body });
    let data;
    if (path === '/api/session') data = { user: { id: 'local-scanner-user', name: 'Local scanner tester', role: 'admin' }, setup_required: false };
    else if (path === '/api/account/games') data = { tier: 'complimentary' };
    else if (path === '/api/binders') data = [];
    else if (path === '/api/scans' && method === 'GET') data = {
      available: false, enabled: false, local_available: true, eligible: true, binder_types: ['collection', 'tracking'],
      remaining: 0, monthly_limit: 0, recent: [...receipts.values()], message: ''
    };
    else if (path === '/api/scans/local' && method === 'POST') {
      const candidate = body.observation.language === 'ja' ? { ...cardState, id: 'ja:local-ocr-001', language: 'ja', local_id: '001', printed_codes: ['SV4A'], printed_total: 190 } : cardState;
      const receipt = { id: body.request_id, provider: 'local', status: 'ready', created_at: new Date().toISOString(), observations: body.observation, candidates: [candidate], addition: null };
      receipts.set(receipt.id, receipt); data = receipt;
    }
    else if (path.startsWith('/api/scans/') && path.endsWith('/confirm') && method === 'POST') {
      const receipt = receipts.get(path.split('/')[3]);
      if (!receipt) return route.fulfill({ status: 404, json: { message: 'Unknown scan' } });
      if (receipt.status !== 'added') {
        let entry = cardState.entries.find(row => row.printing_id === body.printing_id && row.condition === body.condition);
        if (body.entry_revision !== (entry?.revision ?? 0)) return route.fulfill({ status: 409, json: { message: 'Ownership revision changed' } });
        if (!entry) { entry = { printing_id: body.printing_id, condition: body.condition, quantity: 0, revision: 0 }; cardState.entries.push(entry); }
        const previousQuantity = entry.quantity;
        entry.quantity += body.quantity; entry.revision++;
        receipt.status = 'added'; receipt.addition = { card_id: cardId, printing_id: body.printing_id, condition: body.condition, quantity: body.quantity,
          name: cardState.name, printing_label: 'Normal', previous_quantity: previousQuantity, binder: null };
      }
      data = receipt;
    }
    else if (path.startsWith('/api/scans/') && method === 'GET') {
      data = receipts.get(path.split('/').pop());
      if (!data) return route.fulfill({ status: 404, json: { message: 'Scan not found' } });
    }
    else if (path === '/api/cards/' + cardId) data = cardState;
    else if (path === '/api/cards/' + cardId + '/prices') data = { printings: [] };
    else if (path === '/api/slabs' && method === 'GET') data = { items: slabs, total: slabs.length, page: 1, limit: 24 };
    else if (path === '/api/slabs' && method === 'POST') {
      const slab = { ...card, ...body, id: '22222222-2222-4222-8222-222222222222', card_id: cardId, printing_key: 'normal', printing_label: 'Normal', revision: 1 };
      slabs.push(slab); data = slab;
    }
    else return route.fulfill({ status: 404, json: { message: 'Unexpected fixture route ' + path } });
    await route.fulfill({ json: data });
  });
  return { calls, errors, workers, external, cardState };
}

test('real browser OCR identifies two cards locally with a reused worker under production CSP', async ({ page, context }) => {
  const state = await fixtures(page, context);
  const response = await page.goto('/scan');
  const documentCsp = response.headers()['content-security-policy'];
  expect(documentCsp).toContain("worker-src 'self'");
  expect(documentCsp).not.toContain('wasm-unsafe-eval');
  const workerResponse = await page.request.get('/ocr/v1/worker.min.js');
  expect(workerResponse.ok()).toBe(true);

  for (let scan = 0; scan < 2; scan++) {
    if (scan) await page.getByRole('combobox', { name: 'Card language', exact: true }).selectOption('ja');
    await page.locator('input[type=file]').setInputFiles({ name: 'synthetic-local-card.png', mimeType: 'image/png', buffer: scan ? japanesePhoto : rawPhoto });
    await page.getByRole('button', { name: 'Find this card', exact: true }).click();
    await expect(page.getByTestId('scan-local-match')).toBeVisible({ timeout: 25000 });
    await expect(page.getByTestId('scan-observed-id')).toContainText(scan ? '001 / 190' : '025 / 198');
    if (!scan) await page.getByRole('button', { name: 'Retake photo', exact: true }).click();
  }
  const lookups = state.calls.filter(call => call.path === '/api/scans/local' && call.method === 'POST');
  expect(lookups).toHaveLength(2);
  for (const [index, { body }] of lookups.entries()) {
    expect(body).not.toHaveProperty('image');
    expect(body.observation.collector_number).toBe(index ? '001' : '025');
    expect(body.observation.printed_total).toBe(index ? '190' : '198');
    expect(body.observation.language).toBe(index ? 'ja' : 'en');
    expect(body.duration_ms).toBeGreaterThanOrEqual(0);
  }
  expect(state.workers.filter(url => url.endsWith('/ocr/v1/worker.min.js'))).toHaveLength(1);
  expect(state.calls.filter(call => call.path === '/api/scans' && call.method === 'POST')).toHaveLength(0);
  expect(state.external).toEqual([]);
  expect(state.errors).toEqual([]);
  expect(workerResponse.headers()['content-security-policy']).toContain('wasm-unsafe-eval');
});

test('adding another known copy uses a fresh receipt and current ownership revision without another photo', async ({ page, context }) => {
  const state = await fixtures(page, context);
  await page.goto('/scan');
  await page.locator('input[type=file]').setInputFiles({ name: 'synthetic-local-card.png', mimeType: 'image/png', buffer: rawPhoto });
  await page.getByRole('button', { name: 'Find this card', exact: true }).click();
  await expect(page.getByTestId('scan-local-match')).toBeVisible({ timeout: 25000 });
  await page.locator('.scan-candidate').click();
  await page.getByRole('button', { name: 'Confirm & add to collection', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Another card on your shelf.', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Add another copy', exact: true }).click();
  await expect(page.getByText('You own', { exact: false })).toContainText('1');
  await expect(page.getByRole('combobox', { name: 'Printing / finish', exact: true })).toHaveValue(printingId);
  await page.getByRole('button', { name: 'Confirm & add to collection', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Another card on your shelf.', exact: true })).toBeVisible();
  const lookups = state.calls.filter(call => call.path === '/api/scans/local' && call.method === 'POST');
  const saves = state.calls.filter(call => call.path.endsWith('/confirm') && call.method === 'POST');
  expect(lookups).toHaveLength(2);
  expect(lookups[0].body.request_id).not.toBe(lookups[1].body.request_id);
  expect(saves).toHaveLength(2);
  expect(saves.map(call => call.path)).toEqual(lookups.map(call => '/api/scans/' + call.body.request_id + '/confirm'));
  expect(saves.map(call => call.body.entry_revision)).toEqual([0, 1]);
  expect(saves.map(call => call.body.quantity)).toEqual([1, 1]);
  expect(state.cardState.entries).toMatchObject([{ printing_id: printingId, condition: 'UNKNOWN', quantity: 2, revision: 2 }]);
  expect(state.calls.filter(call => call.path === '/api/scans' && call.method === 'POST')).toHaveLength(0);
  expect(state.workers.filter(url => url.endsWith('/ocr/v1/worker.min.js'))).toHaveLength(1);
  expect(state.external).toEqual([]);
  expect(state.errors).toEqual([]);
});

test('a later scan recovers after a slow model times out without overlapping OCR workers', async ({ page, context }) => {
  const state = await fixtures(page, context);
  const active = new Set();
  let maximumActive = 0, modelRequests = 0, releaseModel;
  const heldModel = new Promise(resolve => { releaseModel = resolve; });
  page.on('worker', worker => {
    active.add(worker); maximumActive = Math.max(maximumActive, active.size);
    worker.on('close', () => active.delete(worker));
  });
  await context.route('**/ocr/v1/lang/eng.traineddata.gz', async route => {
    if (++modelRequests === 1) await heldModel;
    await route.continue();
  });
  try {
    await page.clock.install();
    await page.goto('/scan');
    await expect.poll(() => modelRequests, { timeout: 15000 }).toBe(1);
    await page.locator('input[type=file]').setInputFiles({ name: 'synthetic-local-card.png', mimeType: 'image/png', buffer: rawPhoto });
    await page.getByRole('button', { name: 'Find this card', exact: true }).click();
    await page.clock.fastForward(16000);
    await expect(page.getByRole('alert')).toContainText('No clear local match was found');
    expect(state.calls.filter(call => call.path === '/api/scans/local')).toHaveLength(0);
    expect(state.workers).toHaveLength(1);

    // Retry while the old model is still in flight. It must be allowed to
    // finish/terminate before a fresh worker is created for this user action.
    await page.getByRole('button', { name: 'Find this card', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Reading on your device…', exact: true })).toBeVisible();
    expect(state.workers).toHaveLength(1);
    releaseModel();
    await expect(page.getByTestId('scan-local-match')).toBeVisible({ timeout: 25000 });
    await expect(page.getByTestId('scan-observed-id')).toContainText('025 / 198');
    expect(state.workers).toHaveLength(2);
    expect(maximumActive).toBe(1);
    expect(state.calls.filter(call => call.path === '/api/scans/local' && call.method === 'POST')).toHaveLength(1);
    expect(state.calls.filter(call => call.path === '/api/scans' && call.method === 'POST')).toHaveLength(0);
    expect(state.external).toEqual([]);
    expect(state.errors).toEqual([]);
  } finally { releaseModel(); }
});

test('real slab OCR and QR decoding fill ownership fields while cloud recognition is disabled', async ({ page, context }, info) => {
  const state = await fixtures(page, context);
  await page.goto('/slabs');
  await page.getByRole('button', { name: 'Add a slab', exact: true }).click();
  await page.getByLabel('Photograph the slab label').setInputFiles({ name: 'synthetic-psa-label.png', mimeType: 'image/png', buffer: slabPhoto });
  await expect(page.getByLabel('Certificate number', { exact: true })).toHaveValue('12345678', { timeout: 25000 });
  await expect(page.getByRole('combobox', { name: 'PSA grade', exact: true })).toHaveValue('10');
  await expect(page.getByRole('button', { name: 'Confirm and add slab', exact: true })).toBeEnabled();
  await expect(page.getByRole('button', { name: 'Use photo recognition', exact: true })).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
  await page.screenshot({ path: info.outputPath('local-slab-label.png'), fullPage: true });
  await page.getByRole('button', { name: 'Confirm and add slab', exact: true }).click();
  await expect(page.getByText('Slab added to your collection.', { exact: true })).toBeVisible();
  const save = state.calls.find(call => call.path === '/api/slabs' && call.method === 'POST');
  expect(save.body).toMatchObject({ printing_id: printingId, grader: 'PSA', grade: 10, certificate_number: '12345678', confirm: true });
  expect(save.body).not.toHaveProperty('image');
  const lookup = state.calls.find(call => call.path === '/api/scans/local' && call.method === 'POST');
  expect(Number(lookup.body.observation.collector_number)).toBe(25);
  expect(lookup.body).not.toHaveProperty('image');
  expect(state.calls.filter(call => call.path === '/api/scans' && call.method === 'POST')).toHaveLength(0);
  expect(state.external).toEqual([]);
  expect(state.errors).toEqual([]);
});
