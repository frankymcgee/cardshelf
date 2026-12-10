import { test, expect } from '@playwright/test';
const normal = { id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', key: 'normal', label: 'Normal', catalogue_available: true };
const holo = { id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', key: 'holo', label: 'Holo', catalogue_available: true };
const card = { id: 'en:slabfixture-001', name: 'Pikachu', game: 'pokemon', language: 'en', local_id: '001', set_id: 'en:slabfixture',
  set_name: 'Slab test set', image_url: '/slab-art.svg', printings: [normal, holo], entries: [{ printing_id: normal.id, condition: 'NM', quantity: 3, revision: 1 }] };
function holding(extra = {}) { return { id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc', printing_id: holo.id, printing_key: 'holo', printing_label: 'Holo',
  card_id: card.id, name: card.name, game: card.game, language: card.language, local_id: card.local_id, set_id: card.set_id, set_name: card.set_name,
  image_url: card.image_url, grader: 'PSA', grade: 10, certificate_number: '0012345678', notes: '', revision: 1, removed: false, ...extra }; }
async function fixtures(page, { existing = false, loseFirstSave = false } = {}) {
  const state = { slabs: existing ? [holding()] : [], writes: [], calls: [], errors: [] };
  page.on('pageerror', e => state.errors.push(e.message));
  await page.route('**/slab-art.svg', route => route.fulfill({ contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="300" height="420"><rect width="300" height="420" fill="#7568a5"/><text x="150" y="200" text-anchor="middle" fill="white" font-size="28">Test card</text></svg>' }));
  await page.route('**/api/**', async route => {
    const request = route.request(), url = new URL(request.url()), path = decodeURIComponent(url.pathname), method = request.method();
    state.calls.push(path);
    const body = method !== 'GET' ? request.postDataJSON() : null;
    if (body) state.writes.push({ path, method, body });
    let data;
    if (path === '/api/session') data = { user: { id: 'slab-ui', name: 'Collector', role: 'user' }, setup_required: false };
    else if (path === '/api/account/membership') data = { access: { tier: 'complimentary', allowed: true, features: ['collection', 'prices'].map(code => ({ code })) } };
    else if (path === '/api/account/games') data = { tier: 'complimentary', games: [{ code: 'pokemon', manageable: true }] };
    else if (path === '/api/scans') data = { available: false, local_available: true, recent: [] };
    else if (path === '/api/catalogue') data = { items: [card], total: 1 };
    else if (path === '/api/cards/' + card.id) data = card;
    else if (path === '/api/slabs' && method === 'GET') data = { items: state.slabs, total: state.slabs.length, page: 1, limit: 24 };
    else if (path === '/api/slabs' && method === 'POST') {
      let row = state.slabs.find(value => value.id === body.request_id);
      if (!row && state.slabs.some(value => value.certificate_number === body.certificate_number)) return route.fulfill({ status: 409, json: { message: 'You already own a slab with this PSA certificate number.' } });
      if (!row) { row = holding({ ...body, id: body.request_id, revision: 1 }); state.slabs.unshift(row); }
      if (loseFirstSave) { loseFirstSave = false; return route.fulfill({ status: 502, json: { message: 'The save response was interrupted.' } }); }
      data = row;
    } else if (path.startsWith('/api/slabs/') && method === 'PATCH') {
      const row = state.slabs.find(value => path === '/api/slabs/' + value.id);
      Object.assign(row, body, { revision: row.revision + 1 }); data = row;
    } else if (path.startsWith('/api/slabs/') && path.endsWith('/remove') && method === 'POST') {
      const id = path.split('/')[3]; state.slabs = state.slabs.filter(value => value.id !== id); data = { id, removed: true };
    } else if (path.startsWith('/api/ads/')) data = { eligible: false };
    else if (path === '/api/public/platform') data = {};
    else return route.fulfill({ status: 404, json: { message: 'Unexpected slab fixture: ' + path } });
    return route.fulfill({ json: data });
  });
  return state;
}
async function choose(page) {
  await page.getByLabel('Card name or number').fill('Pikachu');
  await page.getByRole('button', { name: 'Find card', exact: true }).click();
  await page.locator('.slab-results').getByRole('button').first().click();
  await page.getByRole('combobox', { name: 'Printing', exact: true }).selectOption(holo.id);
}
async function fits(page) { expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true); }
test('manual slab entry works with cloud scanning disabled and preserves exact grade and printing', async ({ page }, info) => {
  const state = await fixtures(page); await page.goto('/slabs');
  await page.getByRole('button', { name: 'Add a slab', exact: true }).click(); await choose(page);
  await page.getByRole('combobox', { name: 'PSA grade', exact: true }).selectOption('10');
  await page.getByLabel('Certificate number').fill('0012345678'); await page.getByLabel('Notes', { exact: true }).fill('Stored in my display case');
  await fits(page); await page.screenshot({ path: info.outputPath('slab-review.png'), fullPage: true });
  await page.getByRole('button', { name: 'Confirm and add slab', exact: true }).click();
  const tile = page.locator('.slab-tile'); await expect(tile).toHaveCount(1); await expect(tile).toContainText('PSA 10'); await expect(tile).toContainText('Cert. 0012345678'); await expect(tile).toContainText('Holo');
  expect(state.writes).toHaveLength(1); expect(state.writes[0]).toMatchObject({ path: '/api/slabs', method: 'POST', body: { printing_id: holo.id, grader: 'PSA', grade: 10, certificate_number: '0012345678', confirm: true } });
  expect(state.calls.some(path => path.includes('/prices'))).toBe(false); expect(state.writes.some(call => call.path === '/api/scans' || call.path.includes('/collection'))).toBe(false);
  await fits(page); expect(state.errors).toEqual([]);
});
test('lost save response retries one request without creating a second slab', async ({ page }) => {
  const state = await fixtures(page, { loseFirstSave: true }); await page.goto('/slabs?card=' + encodeURIComponent(card.id) + '&printing=' + holo.id);
  await expect(page.getByRole('combobox', { name: 'Printing', exact: true })).toHaveValue(holo.id);
  await page.getByRole('combobox', { name: 'PSA grade', exact: true }).selectOption('8.5'); await page.getByLabel('Certificate number').fill('87654321');
  await page.getByRole('button', { name: 'Confirm and add slab', exact: true }).click();
  await expect(page.getByText('The save response could not be confirmed.', { exact: false })).toBeVisible(); await expect(page.getByLabel('Certificate number')).toBeDisabled();
  await page.getByRole('button', { name: 'Retry save', exact: true }).click(); await expect(page.locator('.slab-tile')).toHaveCount(1);
  expect(state.writes).toHaveLength(2); expect(state.writes[1].body).toEqual(state.writes[0].body); expect(state.slabs).toHaveLength(1);
  await expect(page.locator('.slab-tile')).toContainText('PSA 8.5'); expect(state.errors).toEqual([]);
});
test('owned slabs can be edited and removed with explicit confirmation', async ({ page }) => {
  const state = await fixtures(page, { existing: true }); await page.goto('/slabs');
  await page.locator('.slab-tile').getByRole('button', { name: 'Edit', exact: true }).click();
  await expect(page.getByLabel('Certificate number')).toHaveValue('0012345678'); await expect(page.getByRole('combobox', { name: 'Printing', exact: true })).toHaveValue(holo.id);
  await page.getByRole('combobox', { name: 'PSA grade', exact: true }).selectOption('9'); await page.getByRole('button', { name: 'Save slab details', exact: true }).click();
  await expect(page.locator('.slab-tile')).toContainText('PSA 9'); expect(state.writes[0].body.revision).toBe(1);
  await page.locator('.slab-tile').getByRole('button', { name: 'Remove', exact: true }).click();
  const dialog = page.getByRole('dialog'); await expect(dialog).toContainText('0012345678'); await dialog.getByRole('button', { name: 'Keep slab', exact: true }).click();
  expect(state.writes).toHaveLength(1);
  await page.locator('.slab-tile').getByRole('button', { name: 'Remove', exact: true }).click(); await dialog.getByRole('button', { name: 'Confirm removal', exact: true }).click();
  await expect(page.locator('.slab-tile')).toHaveCount(0); await expect(page.getByRole('heading', { name: 'Your graded cards go here' })).toBeVisible();
  expect(state.writes.at(-1).body).toEqual({ revision: 2, confirm: true }); await fits(page); expect(state.errors).toEqual([]);
});
