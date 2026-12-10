import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';
const artwork = readFileSync(new URL('../../public/appearance-demo.svg', import.meta.url));
const printing = { id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', key: 'reverse', label: 'Reverse Holo', source: 'tcgdex' };
const cards = [1, 2, 3, 4].map(n => ({ id: `en:mee-00${n}`, game: 'pokemon', language: 'en', local_id: `00${n}`,
  name: ['Grass Energy', 'Fire Energy', 'Water Energy', 'Lightning Energy'][n - 1], set_name: 'Mega Evolution Energy',
  image_url: null, quantity: 0, visual_printings: [printing], printings: [printing], entries: [] }));
cards[3] = { ...cards[3], id: 'ja:mee-004', language: 'ja' };
cards.push({ ...cards[0], id: 'en:me01-001', name: 'Bulbasaur', set_name: 'Mega Evolution',
  image_url: 'https://assets.tcgdex.net/en/me/me01/001/high.webp' });
const binderId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

async function fixture(page, cacheArtwork = false, dataset = cards, binderType = 'collection') {
  const requests = [], errors = [], writes = [];
  page.on('pageerror', error => errors.push(error.message));
  await (cacheArtwork ? page.context() : page).route(/^https:\/\/(?:www\.pokemon\.com\/static-assets\/|limitlesstcg\.nyc3\.cdn\.digitaloceanspaces\.com\/tpci\/|assets\.tcgdex\.net\/)/, route => {
    const url = route.request().url(); requests.push(url);
    const failed = url.includes('MEE_EN_2.png') || url.includes('MEE_EN_3.png') || url.includes('MEE_003_') || url.endsWith('/low.webp') || url.includes('/DLR/DLR_EN_');
    return route.fulfill(failed ? { status: 404, body: '', headers: {'Access-Control-Allow-Origin': '*'} } : { contentType: 'image/svg+xml', body: artwork, headers: {'Access-Control-Allow-Origin': '*'} });
  });
  await page.route('**/api/**', route => {
    const req = route.request(), path = decodeURIComponent(new URL(req.url()).pathname);
    if (req.method() !== 'GET') writes.push(path);
    let data;
    if (path === '/api/session') data = { user: { id: 'image-fixture', name: 'Collector', role: 'user' }, setup_required: false };
    else if (path === '/api/account/games') data = { tier: 'complimentary', games: [{ code: 'pokemon', manageable: true }] };
    else if (path === '/api/account/membership') data = { access: { tier: 'complimentary', features: [], allowed: true } };
    else if (path === '/api/catalogue') data = { items: dataset, total: dataset.length, page: 1, limit: 30 };
    else if (path === '/api/catalogue/facets') data = { sets: [], rarities: [] };
    else if (path === '/api/public/catalogue') data = { items: dataset, total: dataset.length, page: 1, limit: 30 };
    else if (path === '/api/public/catalogue/sets') data = [];
    else if (path === '/api/binders/' + binderId) data = { id: binderId, title: 'Image fallbacks', binder_type: binderType, game: 'pokemon',
      color: '#282f49', columns: 3, rows: 3, page_count: 1, revision: 1, appearance: { effects_mode: 'subtle' },
      slots: dataset.map((card, position) => ({ ...card, ...printing, card_id: card.id, printing_id: printing.id, position, owned: false })) };
    else if (path.startsWith('/api/cards/') && path.endsWith('/prices')) data = { enabled: false, game: 'pokemon', printings: [], references: [], history: [] };
    else if (path.startsWith('/api/cards/')) data = dataset.find(card => path === '/api/cards/' + card.id);
    else if (path === '/api/public/affiliate-shops') data = { shops: [] };
    else if (path.startsWith('/api/ads/')) data = { eligible: false };
    else if (path === '/api/public/platform') data = {};
    else return route.fulfill({ status: 404, json: { message: 'Unexpected fixture: ' + path } });
    return route.fulfill({ json: data });
  });
  return { requests, errors, writes };
}
async function loaded(img, source) {
  await expect(img).toHaveAttribute('data-artwork-source', source);
  await expect.poll(() => img.evaluate(node => node.complete && node.naturalWidth > 0)).toBe(true);
}

test('decoded artwork survives reload and works offline without another image download', async ({page, context}) => {
  const state = await fixture(page, true); await page.goto('/cards');
  await page.evaluate(async () => {
    await navigator.serviceWorker.register('/sw.js', {scope: '/', updateViaCache: 'none'});
    await navigator.serviceWorker.ready;
    if (!navigator.serviceWorker.controller) await new Promise(resolve => navigator.serviceWorker.addEventListener('controllerchange', resolve, {once: true}));
  });
  await page.reload();
  const tiles = page.locator('.card-tile');
  await loaded(tiles.nth(0).locator('img'), 'Pokémon');
  await loaded(tiles.nth(1).locator('img'), 'Limitless TCG');
  await tiles.nth(4).scrollIntoViewIfNeeded(); await loaded(tiles.nth(4).locator('img'), 'TCGdex');
  const cached = () => page.evaluate(async () => (await (await caches.open('cardshelf-artwork-v1')).keys()).map(request => request.url).sort());
  await expect.poll(cached).toHaveLength(3);
  const urls = await cached();
  expect(urls.some(url => url.includes('MEE_EN_2.png') || url.includes('MEE_EN_3.png') || url.includes('MEE_003_') || url.endsWith('/low.webp'))).toBe(false);
  const downloads = () => state.requests.filter(url => urls.includes(url)).length;
  const before = downloads();
  // Only the worker cache can satisfy the images once HTTP caching is disabled.
  const cdp = await context.newCDPSession(page); await cdp.send('Network.enable'); await cdp.send('Network.setCacheDisabled', {cacheDisabled: true});
  await page.reload();
  await loaded(page.locator('.card-tile').nth(0).locator('img'), 'Pokémon');
  expect(downloads()).toBe(before);
  await context.setOffline(true);
  await page.getByRole('button', {name: 'List view', exact: true}).click();
  await loaded(page.locator('.table-card-button').nth(0).locator('img'), 'Pokémon');
  await loaded(page.locator('.table-card-button').nth(1).locator('img'), 'Limitless TCG');
  await page.locator('.table-card-button').nth(4).scrollIntoViewIfNeeded();
  await loaded(page.locator('.table-card-button').nth(4).locator('img'), 'TCGdex');
  expect(downloads()).toBe(before); await context.setOffline(false);
  expect(state.errors).toEqual([]); expect(state.writes).toEqual([]);
});

test.describe('image source and loading regressions', () => {
test.use({serviceWorkers: 'block'});
test('production catalogue recovers missing images, falls through errors and respects language', async ({ page }) => {
  const state = await fixture(page), response = await page.goto('/cards');
  expect(response.headers()['content-security-policy']).toContain('https://www.pokemon.com/static-assets/content-assets/cms2/img/cards/web/');
  expect(response.headers()['content-security-policy']).toContain('https://limitlesstcg.nyc3.cdn.digitaloceanspaces.com/tpci/');
  const tiles = page.locator('.card-tile');
  await loaded(tiles.nth(0).locator('img'), 'Pokémon');
  await loaded(tiles.nth(1).locator('img'), 'Limitless TCG');
  await expect(tiles.nth(2).locator('.artwork-fallback')).toBeVisible();
  await expect(tiles.nth(2).locator('.foil-layer')).toHaveCount(0);
  await expect(tiles.nth(3).locator('.artwork-fallback')).toBeVisible();
  await tiles.nth(4).scrollIntoViewIfNeeded();
  await loaded(tiles.nth(4).locator('img'), 'TCGdex');
  await expect(tiles.nth(4).locator('img')).toHaveAttribute('src', /\/high\.webp$/);
  expect(state.requests.filter(url => /MEE_EN_3\.png|MEE_003_/.test(url))).toHaveLength(2);
  expect(state.requests.some(url => /MEE_EN_4\.png|MEE_004_/.test(url))).toBe(false);
  expect(state.requests.some(url => /MEG|high\.png/.test(url))).toBe(false);
  expect(state.errors).toEqual([]); expect(state.writes).toEqual([]);
});

test('Delta Reign secrets recover in catalogue, details and existing binder pockets', async ({ page }) => {
  const holo={...printing,key:'holo',label:'Holo'};
  const delta={...cards[0],id:'en:me06-141',local_id:'141',set_id:'en:me06',name:'Mega Rayquaza ex',set_name:'Delta Reign',visual_printings:[holo],printings:[holo]};
  const state=await fixture(page,false,[delta]);
  await page.goto('/cards');
  await loaded(page.locator('.card-tile').first().locator('img'),'Limitless TCG');
  await page.getByRole('button',{name:'List view',exact:true}).click();
  await page.locator('.table-card-button').first().click();
  await loaded(page.locator('.detail-art > .card-artwork img'),'Limitless TCG');
  await expect(page.locator('.detail-art > .card-artwork img')).toHaveAttribute('src',/DLR_141_R_EN\.png$/);
  await page.goto('/binders/'+binderId);
  await loaded(page.locator('.binder-stage button[data-position="0"] > .card-artwork img'),'Limitless TCG');
  expect(state.requests.some(url=>url.includes('DLR_EN_141.png'))).toBe(true);
  expect(state.errors).toEqual([]);expect(state.writes).toEqual([]);
});

test('list thumbnails and card details use the same fallback chain', async ({ page }) => {
  const state = await fixture(page);
  await page.goto('/cards');
  await page.getByRole('button', { name: 'List view', exact: true }).click();
  const rows = page.locator('.table-card-button');
  await loaded(rows.nth(0).locator('img'), 'Pokémon');
  await loaded(rows.nth(1).locator('img'), 'Limitless TCG');
  await rows.nth(1).click();
  await loaded(page.locator('.detail-art > .card-artwork img'), 'Limitless TCG');
  await expect(page.locator('.detail-art > .card-artwork')).toHaveAttribute('data-foil', 'reverse');
  expect(state.errors).toEqual([]); expect(state.writes).toEqual([]);
});

test('previously imported binder slots recover without a write or re-import', async ({ page }) => {
  const state = await fixture(page);
  await page.goto('/binders/' + binderId);
  const pocket = n => page.locator(`.binder-stage button[data-position="${n}"] > .card-artwork`);
  await loaded(pocket(0).locator('img'), 'Pokémon');
  await loaded(pocket(1).locator('img'), 'Limitless TCG');
  await expect(pocket(2).locator('.artwork-fallback')).toBeVisible();
  await expect(pocket(3).locator('.artwork-fallback')).toBeVisible();
  expect(state.errors).toEqual([]); expect(state.writes).toEqual([]);
});

for (const view of [
  { name: 'private', path: '/cards', filters: '**/api/catalogue/facets', tile: '.card-tile', payload: { sets: [{ id: 'en:mee', name: 'Mega Evolution Energy', language: 'en', game: 'pokemon' }], rarities: [] } },
  { name: 'public', path: '/explore', filters: '**/api/public/catalogue/sets?*', tile: '.public-card-tile', payload: [{ id: 'en:mee', name: 'Mega Evolution Energy' }] }
]) {
  test(`${view.name} cards and artwork appear while set filters are still pending`, async ({ page }) => {
    const state = await fixture(page);
    let release;
    const pending = new Promise(resolve => { release = resolve; });
    await page.route(view.filters, async route => {
      await pending;
      await route.fulfill({ json: view.payload });
    });
    try {
      await page.goto(view.path);
      await loaded(page.locator(view.tile).first().locator('img'), 'Pokémon');
      if (view.name === 'public') await expect(page.getByRole('button', { name: 'Search', exact: true })).toBeEnabled();
      release();
      await expect(page.getByRole('combobox', { name: 'Set', exact: true }).locator('option[value="en:mee"]')).toHaveCount(1);
      expect(state.errors).toEqual([]); expect(state.writes).toEqual([]);
    } finally { release(); }
  });

  test(`${view.name} card browsing survives a failed set-filter request`, async ({ page }) => {
    const state = await fixture(page);
    await page.route(view.filters, route => route.fulfill({ status: 503, json: { message: 'Filter service unavailable' } }));
    await page.goto(view.path);
    await loaded(page.locator(view.tile).first().locator('img'), 'Pokémon');
    if (view.name === 'public') {
      await expect(page.getByRole('alert')).toContainText('You can still browse and search cards.');
      await page.route(view.filters, route => route.fulfill({ json: view.payload }));
      await page.getByRole('button', { name: 'Retry set filters', exact: true }).click();
      await expect(page.getByRole('combobox', { name: 'Set', exact: true }).locator('option[value="en:mee"]')).toHaveCount(1);
      await expect(page.getByRole('alert')).toHaveCount(0);
    }
    expect(state.errors).toEqual([]); expect(state.writes).toEqual([]);
  });
}

test('public searches reuse the loaded set choices', async ({ page }) => {
  const state = await fixture(page);
  let setRequests = 0;
  await page.route('**/api/public/catalogue/sets?*', route => {
    setRequests++;
    return route.fulfill({ json: [{ id: 'en:mee', name: 'Mega Evolution Energy' }] });
  });
  await page.goto('/explore');
  await expect(page.getByRole('combobox', { name: 'Set', exact: true }).locator('option[value="en:mee"]')).toHaveCount(1);
  const response = page.waitForResponse(r => new URL(r.url()).pathname === '/api/public/catalogue' && new URL(r.url()).searchParams.get('q') === 'Energy');
  await page.getByRole('searchbox', { name: 'Find a card', exact: true }).fill('Energy');
  await page.getByRole('button', { name: 'Search', exact: true }).click();
  await response;
  await expect(page.getByRole('button', { name: 'Search', exact: true })).toBeEnabled();
  expect(setRequests).toBe(1);
  expect(state.errors).toEqual([]); expect(state.writes).toEqual([]);
});

for (const view of ['layout', 'collection', 'tracking', 'quick tracking']) {
  test(`artwork appears first and expands in the ${view} card popup`, async ({ page }) => {
    const card = cards[4];
    const state = await fixture(page, false, [card], view === 'tracking' ? 'tracking' : 'collection');
    if (view === 'quick tracking') {
      await page.route('**/api/account/membership', route => route.fulfill({
        json: { access: { tier: 'complimentary', allowed: true, features: ['collection', 'binders', 'prices'].map(code => ({ code })) } }
      }));
    }
    await page.goto('/binders/' + binderId);
    if (view === 'quick tracking') {
      await page.getByRole('button', { name: 'Quick tracking', exact: true }).click();
      await page.getByTestId('collection-quick-binder').getByRole('button', { name: /^Bulbasaur, Reverse Holo, 0 owned/ }).click();
    } else {
      await page.locator('button[data-position="0"]').click();
      if (view === 'collection') await page.getByRole('button', { name: 'View card & ownership' }).click();
    }

    const popup = page.getByRole('dialog', { name: card.name, exact: true });
    const expand = popup.getByRole('button', { name: 'Expand ' + card.name + ' artwork' });
    await loaded(expand.getByRole('img', { name: card.name }), 'TCGdex');
    const artworkBox = await expand.boundingBox();
    expect(artworkBox.width).toBeGreaterThan(250);
    if (view === 'layout') {
      const pocketActions = popup.locator('.action-menu');
      await expect(pocketActions.getByRole('button')).toHaveText([
        'View card & ownership', 'Move or swap this card', 'Choose a different card', 'Clear this pocket only'
      ]);
      const pocketActionsBox = await pocketActions.boundingBox();
      expect(artworkBox.y + artworkBox.height).toBeLessThan(pocketActionsBox.y);
    } else {
      const details = view === 'collection'
        ? popup.getByRole('combobox', { name: 'Visualise printing' })
        : popup.getByText('Missing', { exact: true });
      const actionName = view === 'collection' ? /^Add to wishlist:/ : view === 'tracking' ? 'Mark collected' : '+ I have this card';
      const action = popup.getByRole('button', { name: actionName, exact: true });
      await expect(details).toBeVisible();
      await expect(action).toBeVisible();
      const detailsBox = await details.boundingBox();
      const actionBox = await action.boundingBox();
      expect(artworkBox.y + artworkBox.height).toBeLessThan(detailsBox.y);
      expect(detailsBox.y + detailsBox.height).toBeLessThan(actionBox.y);
    }

    await expand.click();
    const preview = page.getByRole('dialog', { name: card.name + ' expanded artwork' });
    await expect(preview).toBeVisible();
    const close = preview.getByRole('button', { name: 'Close expanded artwork' });
    await expect(close).toBeFocused();
    const image = preview.getByRole('img', { name: card.name });
    await loaded(image, 'TCGdex');
    await expect(image).toHaveAttribute('src', /\/high\.webp$/);
    const viewport = page.viewportSize();
    const bounds = await preview.boundingBox();
    expect(bounds).toEqual({ x: 0, y: 0, ...viewport });
    await close.click();
    await expect(preview).toBeHidden();
    await expect(popup).toBeVisible();
    await expect(expand).toBeFocused();
    await expand.press('Enter');
    await expect(preview).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(preview).toBeHidden();
    await expect(popup).toBeVisible();
    if (view === 'layout') {
      await popup.getByRole('button', { name: 'View card & ownership', exact: true }).click();
      await expect(popup.getByRole('combobox', { name: 'Visualise printing' })).toHaveValue(printing.id);
    }
    if (view === 'quick tracking') {
      await popup.getByText('Market prices & history', { exact: true }).click();
      const market = popup.getByRole('heading', { name: 'Market prices', exact: true });
      await market.scrollIntoViewIfNeeded();
      await expect(market).toBeInViewport();
      await expect(popup.getByRole('button', { name: 'Close dialog' })).toBeInViewport();
    }
    expect(state.writes).toEqual([]);
    expect(state.errors).toEqual([]);
  });
}
});
