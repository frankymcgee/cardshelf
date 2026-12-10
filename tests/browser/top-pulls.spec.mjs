import {test, expect} from '@playwright/test';

const normal = {id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', key: 'normal', label: 'Normal', source: 'tcgdex', distribution: 'regular', catalogue_available: true};
const holo = {id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', key: 'holo', label: 'Holo', source: 'tcgdex', distribution: 'regular', catalogue_available: true};
const unpriced = {id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc', key: 'normal', label: 'Normal', source: 'tcgdex', distribution: 'regular', catalogue_available: true};
const today = new Date().toISOString();
const sets = [
  {id: 'en:pullfixture', name: 'English chase set', game: 'pokemon', language: 'en', imported_count: 4, card_count: 4},
  {id: 'en:unconfirmed', name: 'Unconfirmed set', game: 'pokemon', language: 'en', imported_count: 2, card_count: 2},
  {id: 'ja:pullfixture', name: 'Japanese chase set', game: 'pokemon', language: 'ja', imported_count: 1, card_count: 1},
  {id: 'mtg:other', name: 'Different game', game: 'mtg', language: 'en', imported_count: 1, card_count: 1},
];
const card = {id: 'en:pullfixture-001', name: 'Pikachu', game: 'pokemon', language: 'en', local_id: '001', set_id: sets[0].id,
  set_name: sets[0].name, rarity: 'Rare', image_url: '/pull-artwork.svg', faces: [], rules_text: '', illustrator: 'Fixture artist',
  entries: [], printings: [normal, holo]};
const quote = amount => ({source: 'TCGplayer', variant: 'holo', currency: 'USD', metric: 'marketPrice', amount: amount / 1.5,
  aud: amount, fx_rate: 1.5, fx_date: today.slice(0, 10), source_updated_at: today, approximate: false});
const graded = () => [8, 9, 10].map(grade => ({grader: 'PSA', grade, status: 'unavailable', reason: 'source_unavailable', quote: null, history: []}));

async function fixtures(page, {collection = true, theme = 'light', rawMode = 'normal'} = {}) {
  const calls = [], writes = [], errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.addInitScript(value => localStorage.setItem('cardshelf.theme', value), theme);
  await page.route('**/pull-artwork.svg', route => route.fulfill({contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="300" height="420"><rect width="300" height="420" rx="16" fill="#ead590"/><rect x="18" y="18" width="264" height="384" rx="10" fill="#6d71b7"/><circle cx="150" cy="174" r="70" fill="#f2cb62"/><text x="150" y="340" text-anchor="middle" fill="white" font-size="28">Test card</text></svg>'}));
  await page.route('**/api/**', async route => {
    const request = route.request(), url = new URL(request.url()), path = decodeURIComponent(url.pathname), query = Object.fromEntries(url.searchParams);
    calls.push({path, query});
    if (request.method() !== 'GET') writes.push(path);
    let data;
    if (path === '/api/session') data = {user: {id: 'pull-ui', name: 'Collector', role: 'user'}, setup_required: false};
    else if (path === '/api/account/games') data = {tier: 'complimentary', games: [{code: 'pokemon', manageable: collection}]};
    else if (path === '/api/account/membership') data = {access: {tier: 'complimentary', allowed: true, features: ['prices', ...(collection ? ['collection'] : [])].map(code => ({code}))}};
    else if (path === '/api/catalogue/facets') data = {sets, rarities: ['Rare']};
    else if (path === '/api/catalogue') data = {items: [{...card, quantity: 0, wishlist: false}], total: 1, limit: 30};
    else if (path === '/api/catalogue/top-pulls') {
      const set = sets.find(value => value.id === query.set);
      let items = [
        {...card, printing: holo, price: quote(90), rank: 1, ...(collection ? {quantity: 1, wishlist: false} : {})},
        {...card, printing: normal, price: {...quote(12), variant: 'normal'}, rank: 2, ...(collection ? {quantity: 0, wishlist: true} : {})},
        {...card, id: 'en:pullfixture-002', name: 'Eevee', local_id: '002', printing: unpriced, price: null, rank: null, ...(collection ? {quantity: 0, wishlist: false} : {})},
      ];
      let coverage = {total_printings: 7, eligible_printings: 3, priced_printings: 2, unpriced_printings: 1, excluded_printings: 2, unconfirmed_printings: 2};
      if (set?.id === 'ja:pullfixture') {
        items = [{...items[0], id: 'ja:pullfixture-001', name: 'Japanese Pikachu', language: 'ja', set_id: set.id, set_name: set.name, price: quote(65)}];
        coverage = {total_printings: 1, eligible_printings: 1, priced_printings: 1, unpriced_printings: 0, excluded_printings: 0, unconfirmed_printings: 0};
      } else if (set?.id === 'en:unconfirmed') {
        items = []; coverage = {total_printings: 2, eligible_printings: 0, priced_printings: 0, unpriced_printings: 0, excluded_printings: 0, unconfirmed_printings: 2};
      }
      if (!collection && query.ownership !== 'all') return route.fulfill({status: 403, json: {message: 'Collection access required.'}});
      if (query.ownership === 'owned') items = items.filter(item => item.quantity > 0);
      if (query.ownership === 'missing') items = items.filter(item => item.quantity === 0);
      if (query.ownership === 'wishlist') items = items.filter(item => item.wishlist);
      data = {set, items, coverage, total: items.length, page: 1, limit: 20, sort: 'raw', graded_available: false, collection_available: collection};
    }
    else if (path === '/api/cards/' + card.id || path === '/api/public/catalogue/cards/' + card.id) data = card;
    else if (path === '/api/cards/' + card.id + '/prices' || path === '/api/public/catalogue/cards/' + card.id + '/prices') {
      const printings = [normal, holo].map((printing, i) => {
        const exact = {...quote(i ? 90 : 12), variant: printing.key};
        const estimate = rawMode === 'guide' ? {...exact, source: 'Cardmarket', currency: 'EUR', amount: 7, aud: null, approximate: true, stale: true, fetch_error: true, source_updated_at: null} : exact;
        return {...printing, price: exact, estimate, comparison: {raw: rawMode === 'null' ? null : estimate, graded: graded()}};
      });
      data = {game: 'pokemon', enabled: true, fetched_at: today, attempted_at: today, last_error: '', printings, references: [], history: []};
    }
    else if (path === '/api/public/affiliate-shops') data = {shops: []};
    else if (path.startsWith('/api/ads/')) data = {eligible: false};
    else if (path === '/api/public/platform') data = {};
    else return route.fulfill({status: 404, json: {message: 'Unexpected fixture: ' + path}});
    return route.fulfill({json: data});
  });
  return {calls, writes, errors};
}
async function fits(page) {expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);}

for (const theme of ['light', 'dark']) test(theme + ' top pulls retain rank, exact printing and unavailable PSA prices', async ({page}, info) => {
  const state = await fixtures(page, {theme});
  const response = await page.goto('/top-pulls?set=' + encodeURIComponent(sets[0].id));
  expect(response?.status()).toBe(200);
  const tiles = page.locator('.pull-tile'); await expect(tiles).toHaveCount(3);
  await expect(tiles.first()).toContainText('$90.00 AUD'); await expect(tiles.first().locator('.pull-rank')).toHaveText('#1');
  await expect(tiles.last().locator('.pull-rank')).toHaveCount(0); await expect(tiles.last()).toContainText('Price unavailable');
  await expect(page.locator('.pulls-coverage-line')).toHaveText('2 of 3 eligible printings priced');
  const coverage = page.locator('.pulls-coverage'); await expect(coverage).not.toHaveAttribute('open');
  await coverage.locator('summary').click(); await expect(coverage).toContainText('Distribution unconfirmed');
  await expect(coverage).toContainText('possible pulls, not pull odds'); await coverage.locator('summary').click();
  await fits(page); await page.screenshot({path: info.outputPath(theme + '-top-pulls.png'), fullPage: true});
  await page.getByRole('button', {name: 'Wishlist', exact: true}).click(); await expect(tiles).toHaveCount(1);
  await expect(tiles.first().locator('.pull-rank')).toHaveText('#2');
  await page.getByRole('button', {name: 'All pulls', exact: true}).click(); await expect(tiles).toHaveCount(3);
  await tiles.first().getByRole('button').click();
  const dialog = page.getByRole('dialog'); await expect(dialog.getByLabel('Visualise printing')).toHaveValue(holo.id);
  await dialog.locator('.card-value-details > summary').click();
  const comparison = dialog.getByRole('region', {name: 'Raw and PSA value comparison'});
  await expect(comparison).toHaveAttribute('data-printing-id', holo.id); await expect(comparison.locator('[data-grade="raw"]')).toContainText('$90.00 AUD');
  for (const grade of [8, 9, 10]) {await expect(comparison.locator('[data-grade="psa-' + grade + '"]')).toContainText('Price unavailable'); await expect(comparison.locator('[data-grade="psa-' + grade + '"] strong')).toHaveText('—');}
  await expect(comparison).toContainText('PSA market prices aren’t available yet.');
  await dialog.getByLabel('Visualise printing').selectOption(normal.id); await expect(comparison.locator('[data-grade="raw"]')).toContainText('$12.00 AUD');
  await expect(dialog.getByRole('heading', {name: 'Card price history', exact: true})).toBeVisible();
  await fits(page); await comparison.screenshot({path: info.outputPath(theme + '-raw-psa-comparison.png')});
  expect(state.writes).toEqual([]); expect(state.errors).toEqual([]);
});

test('sets remain language-specific and unconfirmed distribution is not presented as a pull', async ({page}) => {
  const state = await fixtures(page); await page.goto('/cards?set=' + encodeURIComponent(sets[0].id));
  await page.getByRole('link', {name: 'Top pulls in this set'}).click(); await expect(page.locator('.pulls-summary')).toContainText(sets[0].name);
  await page.getByLabel('Set', {exact: true}).selectOption('en:unconfirmed'); await expect(page.getByRole('heading', {name: 'Pulls haven’t been confirmed for this set yet'})).toBeVisible();
  await expect(page.locator('.pull-tile')).toHaveCount(0);
  await page.getByLabel('Language', {exact: true}).selectOption('ja'); await expect(page.locator('.pull-tile')).toHaveCount(1);
  await expect(page.locator('.pull-tile')).toContainText('Japanese Pikachu'); await expect(page.locator('.pull-tile')).toContainText('$65.00 AUD');
  expect(state.calls.filter(call => call.path === '/api/catalogue/top-pulls').at(-1).query).toMatchObject({set: 'ja:pullfixture', language: 'ja'});
  await expect(page.getByLabel('Set', {exact: true}).getByRole('option', {name: 'Different game', exact: true})).toHaveCount(0);
  await fits(page); expect(state.writes).toEqual([]); expect(state.errors).toEqual([]);
});

test('price-only access hides ownership and opens public card details without a forbidden filter request', async ({page}) => {
  const state = await fixtures(page, {collection: false});
  const response = await page.goto('/top-pulls?set=' + encodeURIComponent(sets[0].id) + '&ownership=owned');
  expect(response?.status()).toBe(200);
  await expect(page.locator('.pull-tile')).toHaveCount(3);
  await expect(page.getByRole('group', {name: 'Filter pulls'})).toHaveCount(0); await expect(page.locator('.pull-ownership')).toHaveCount(0);
  expect(state.calls.filter(call => call.path === '/api/catalogue/top-pulls').every(call => call.query.ownership === 'all')).toBe(true);
  await page.locator('.pull-tile').first().getByRole('button').click(); await expect(page).toHaveURL(new RegExp('/explore/.*[?]printing=' + holo.id));
  const comparison = page.getByRole('region', {name: 'Raw and PSA value comparison'}); await expect(comparison).toBeVisible();
  await expect(page.getByLabel('Compare printing')).toHaveValue(holo.id); await expect(comparison).toHaveAttribute('data-printing-id', holo.id);
  await expect(comparison.locator('[data-grade="raw"]')).toContainText('$90.00 AUD');
  await fits(page); expect(state.writes).toEqual([]); expect(state.errors).toEqual([]);
});

test('comparison preserves approximate stale source values and missing AUD conversion', async ({page}) => {
  const state = await fixtures(page, {rawMode: 'guide'}); await page.goto('/explore/' + encodeURIComponent(card.id));
  const comparison = page.getByRole('region', {name: 'Raw and PSA value comparison'});
  await expect(comparison.locator('[data-grade="raw"]')).toContainText('≈ €7.00 EUR');
  await expect(comparison).toContainText('Approximate reference'); await expect(comparison).toContainText('Printing not confirmed.');
  await expect(comparison).toContainText('Last-known price'); await expect(comparison).toContainText('Latest refresh failed.');
  await expect(comparison).toContainText('AUD rate unavailable.'); await expect(comparison).not.toContainText('$0.00');
  await fits(page); expect(state.writes).toEqual([]); expect(state.errors).toEqual([]);
});

test('an explicit unavailable raw comparison does not fall back to an unrelated cached amount', async ({page}) => {
  const state = await fixtures(page, {rawMode: 'null'}); await page.goto('/explore/' + encodeURIComponent(card.id));
  const raw = page.getByRole('region', {name: 'Raw and PSA value comparison'}).locator('[data-grade="raw"]');
  await expect(raw).toContainText('Price unavailable'); await expect(raw.locator('strong')).toHaveText('—');
  await expect(raw).not.toContainText('$12.00'); expect(state.writes).toEqual([]); expect(state.errors).toEqual([]);
});
