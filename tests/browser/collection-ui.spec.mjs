import {test, expect} from '@playwright/test';
const binderId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const normal = {id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', label: 'Normal', key: 'normal', source: 'tcgdex'};
const holo = {id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc', label: 'Holo', key: 'holo', source: 'tcgdex'};
const card = {id: 'en:fixture-001', game: 'pokemon', name: 'Pikachu', local_id: '001', language: 'en',
  set_name: 'Fixture set', rarity: 'Rare', image_url: null, faces: [], rules_text: '', entries: [], printings: [normal, holo]};
const today = new Date().toISOString().slice(0, 10);
const yesterday = new Date(Date.parse(today) - 86400000).toISOString().slice(0, 10);
const valuation = {aud_total: 180, quantity: 12, priced_quantity: 10, unpriced_quantity: 2, stale_quantity: 0,
  fx_missing_quantity: 0, approximate_quantity: 2, approximate_aud_total: 20, matched_aud_total: 160,
  stale_reference_quantity: 1, failed_reference_quantity: 0};
const summary = {enabled: true, refresh_hours: 6, rates: [], valuation,
  portfolio: {allocation: [], movers: {}},
  history: {today, enabled: true, points: [yesterday, today].map((date, i) => ({snapshot_date: date, valuation: {...valuation, aud_total: 170 + i * 10}})),
    changes: {30: {from: yesterday, to: today, total_aud: 10, percent: 5.88, price_fx_aud: 10,
      quantity_aud: 0, coverage_aud: 0, added_quantity: 0, removed_quantity: 0}}}};
const binders = ['Fire favourites', 'Water collection', 'Dragon checklist', 'Grass collection', 'Trading cards'].map((title, i) =>
  ({id: i ? binderId.slice(0, -1) + i : binderId, title, game: 'pokemon', binder_type: i === 2 ? 'tracking' : 'collection',
    color: '#5546d8', columns: 3, rows: 3, page_count: 2, filled: 3, collected: 1}));
async function fixtures(page, theme = 'light', mode = 'collection', pageCount = 2, startOnRight = false) {
  const errors = [], calls = [], writes = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.addInitScript(value => localStorage.setItem('cardshelf.theme', value), theme);
  await page.route('**/api/**', async route => {
    const request = route.request(), url = new URL(request.url()), path = decodeURIComponent(url.pathname);
    calls.push({path, query: Object.fromEntries(url.searchParams)});
    if (request.method() !== 'GET') writes.push(path);
    let data;
    if (path === '/api/session') data = {user: {id: 'ui-fixture', name: 'Sean Collector', role: 'user'}, setup_required: false};
    else if (path === '/api/account/games') data = {tier: 'complimentary', games: [{code: 'pokemon', manageable: true}]};
    else if (path === '/api/account/membership') data = {access: {tier: 'complimentary', features: mode === 'quick' ? ['collection', 'binders', 'prices'].map(code => ({code})) : [], allowed: true}};
    else if (path === '/api/dashboard') data = {counts: {copies: 12, owned_printings: 8, wishlist: 4, binders: 5, catalogue_cards: 20}, binders,
      progress: [{id: 'en:fixture', name: 'Fixture set', language: 'en', imported: 20, card_count: 20, owned: 8}]};
    else if (path === '/api/prices/summary') data = summary;
    else if (path === '/api/binders') data = binders;
    else if (path === '/api/binders/' + binderId || path === '/api/shared/' + 's'.repeat(64)) data = {...binders[0], binder_type: mode === 'tracking' ? 'tracking' : 'collection', quick_tracking: mode === 'quick', page_count: pageCount, start_on_right: startOnRight,
      revision: 1, description: 'My favourite cards in one place.',
      slots: [{...card, ...normal, card_id: card.id, printing_id: normal.id, position: 0, owned: false, is_collected: false}],
      appearance: {effects_mode: 'off'}};
    else if (path === '/api/catalogue') data = {items: [card], total: 1, limit: 30};
    else if (path === '/api/catalogue/facets') data = {sets: [{id: 'en:fixture', name: 'Fixture set', game: 'pokemon', language: 'en'}], rarities: ['Rare']};
    else if (path === '/api/cards/' + card.id) data = card;
    else if (path === '/api/cards/' + card.id + '/prices') data = {enabled: true, fetched_at: today, attempted_at: null, last_error: '',
      game: 'pokemon', printings: [], references: [], history: [yesterday, today].map((date, i) =>
        ({source: 'TCGplayer', variant: 'normal', metric: 'marketPrice', currency: 'USD', amount: 10 + i, source_updated_at: date + 'T00:00:00Z'}))};
    else if (path === '/api/public/affiliate-shops') data = {shops: []};
    else if (path.startsWith('/api/ads/')) data = {eligible: false};
    else if (path === '/api/public/platform') data = {};
    else return route.fulfill({status: 404, json: {message: 'Unexpected fixture: ' + path}});
    return route.fulfill({json: data});
  });
  return {errors, calls, writes};
}
async function fits(page) {expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);}
test('quick tracking shows ownership beside the number and the market price below', async ({page}) => {
  await fixtures(page, 'light', 'quick');
  await page.route('**/api/binders/' + binderId, async route => {
    const slots = [0, 1, 2].map((quantity, position) => ({
      ...card, ...normal, card_id: card.id, printing_id: normal.id, position,
      local_id: '00' + (position + 1), owned: quantity > 0, owned_quantity: quantity,
      market_price: position === 2 ? null : {amount: 12.5, currency: 'AUD', approximate: position === 1}
    }));
    await route.fulfill({json: {...binders[0], quick_tracking: true, revision: 1, slots}});
  });
  await page.goto('/binders/' + binderId);
  const cards = page.locator('.quick-card:not(.empty)');
  await expect(cards.nth(0).locator(':scope > small')).toHaveText(['#001 · 0 Owned', '$12.50 AUD']);
  await expect(cards.nth(1).locator(':scope > small')).toHaveText(['#002 · 1 Owned', '≈ $12.50 AUD']);
  await expect(cards.nth(2).locator(':scope > small')).toHaveText(['#003 · 2 Owned', 'No price']);
});

for (const theme of ['light', 'dark']) {
  test(theme + ' overview shows useful totals and binders before optional charts', async ({page}, info) => {
    const state = await fixtures(page, theme); await page.goto('/app');
    const details = page.locator('.value-details');
    await expect(page.locator('.price-total')).toHaveText('$180.00');
    await expect(details).not.toHaveAttribute('open');
    await expect(page.getByRole('region', {name: 'Collection value history', exact: true})).not.toBeVisible();
    await expect(page.getByRole('region', {name: 'Portfolio overview', exact: true}).getByRole('img')).toBeVisible();
    await expect(page.locator('.compact-price-warning')).toBeVisible();
    const first = page.locator('.dashboard-binders .binder-card').first(); await expect(first).toBeVisible();
    expect((await first.boundingBox()).y).toBeLessThan(page.viewportSize().height);
    await fits(page); await page.screenshot({path: info.outputPath(theme + '-overview.png'), fullPage: true});
    await details.locator('summary').first().focus(); await page.keyboard.press('Enter');
    await expect(page.getByRole('region', {name: 'Collection value history', exact: true})).toBeVisible();
    await page.getByText('What changed', {exact: true}).click(); await expect(page.locator('.history-breakdown')).toBeVisible();
    await page.getByRole('link', {name: 'Wishlist', exact: true}).first().click();
    await expect(page.locator('.catalogue-tabs button.active')).toHaveText('Wishlist');
    expect(state.errors).toEqual([]); expect(state.writes).toEqual([]);
  });
  test(theme + ' binder opens on cards and reveals value and secondary tools on demand', async ({page}, info) => {
    const state = await fixtures(page, theme); await page.goto('/binders/' + binderId);
    await expect(page.locator('.pocket').first()).toBeVisible();
    expect((await page.locator('.pocket').first().boundingBox()).y).toBeLessThan(page.viewportSize().height);
    expect(state.calls.some(call => call.path === '/api/prices/summary')).toBe(false);
    await expect(page.getByRole('button', {name: 'Cards', exact: true})).toHaveAttribute('aria-pressed', 'true');
    await fits(page); await page.screenshot({path: info.outputPath(theme + '-binder.png'), fullPage: true});
    await page.getByRole('button', {name: 'Value & history', exact: true}).click();
    await expect(page.getByRole('region', {name: 'Planned binder value history', exact: true})).toBeVisible();
    await page.getByRole('button', {name: 'Cards', exact: true}).click(); await expect(page.locator('.pocket').first()).toBeVisible();
    await page.locator('.binder-tools > summary').click(); await page.getByRole('button', {name: 'Share', exact: true}).click();
    await expect(page.getByRole('dialog', {name: 'Read-only sharing'})).toBeVisible();
    await page.getByRole('button', {name: 'Close dialog'}).click(); await fits(page);
    expect(state.errors).toEqual([]); expect(state.writes).toEqual([]);
  });
}
test('advanced catalogue filters remain usable, counted and clearable while collapsed', async ({page}, info) => {
  const state = await fixtures(page); await page.goto('/cards');
  await expect(page.locator('.card-tile')).toBeVisible(); await expect(page.getByRole('combobox', {name: 'Set', exact: true})).toBeVisible();
  const details = page.locator('.catalogue-more-filters'); await expect(details).not.toHaveAttribute('open');
  await expect(page.getByRole('combobox', {name: 'Language', exact: true})).not.toBeVisible();
  await details.locator('summary').focus(); await page.keyboard.press('Enter');
  await page.getByRole('combobox', {name: 'Language', exact: true}).selectOption('en');
  await expect.poll(() => state.calls.filter(call => call.path === '/api/catalogue').at(-1)?.query.language).toBe('en');
  await details.locator('summary').click(); await expect(details.locator('summary')).toContainText('1 active');
  await page.getByRole('button', {name: 'Clear filters', exact: true}).click();
  await expect(details.locator('summary')).not.toContainText('active'); await fits(page);
  await page.screenshot({path: info.outputPath('compact-catalogue.png'), fullPage: true});
  expect(state.errors).toEqual([]); expect(state.writes).toEqual([]);
});
test('binder search and clear filters do not hide access to the full collection', async ({page}) => {
  const state = await fixtures(page); await page.goto('/binders'); await expect(page.locator('.binder-card')).toHaveCount(5);
  await page.getByRole('searchbox', {name: 'Search binders'}).fill('Water'); await expect(page.locator('.binder-card')).toHaveCount(1);
  await page.getByRole('button', {name: 'Tracking', exact: true}).click(); await expect(page.getByText('No binders match your filters.')).toBeVisible();
  await page.getByRole('button', {name: 'Clear filters', exact: true}).first().click(); await expect(page.locator('.binder-card')).toHaveCount(5);
  await fits(page); expect(state.errors).toEqual([]); expect(state.writes).toEqual([]);
});
test('card prices and printing editors collapse without losing unsaved ownership changes', async ({page}) => {
  const state = await fixtures(page); await page.goto('/cards?ads=off&card=' + encodeURIComponent(card.id));
  const dialog = page.getByRole('dialog'), panels = dialog.locator('.printing-panel');
  await expect(panels).toHaveCount(2); await expect(panels.first()).toHaveAttribute('open');
  await panels.first().getByLabel('Quantity', {exact: true}).fill('3');
  await panels.first().locator(':scope > summary').click(); await panels.nth(1).locator(':scope > summary').click();
  await expect(panels.nth(1).getByLabel('Quantity', {exact: true})).toBeVisible();
  await panels.first().locator(':scope > summary').click(); await expect(panels.first().getByLabel('Quantity', {exact: true})).toHaveValue('3');
  const prices = dialog.locator('.card-value-details'); await expect(prices).not.toHaveAttribute('open');
  await prices.locator('summary').first().click(); await expect(dialog.getByRole('heading', {name: 'Card price history', exact: true})).toBeVisible();
  await fits(page); expect(state.errors).toEqual([]); expect(state.writes).toEqual([]);
});

for (const mode of ['collection', 'tracking', 'quick']) {
  test(mode + ' book has matching two-page spreads, boundaries, keyboard controls and a single-page option', async ({page}, info) => {
    const state = await fixtures(page, 'light', mode, 5); await page.goto('/binders/' + binderId);
    const book = page.locator('.binder-book'), range = book.locator('.book-range');
    await expect(range).toHaveText('Pages 1–2 of 5');
    const leaves = book.locator(mode === 'tracking' ? '.tracking-page' : mode === 'quick' ? '.quick-page' : '.binder-page');
    await expect(leaves).toHaveCount(2);
    const left = await leaves.nth(0).boundingBox(), right = await leaves.nth(1).boundingBox();
    expect(Math.abs(left.y - right.y)).toBeLessThan(2); expect(right.x).toBeGreaterThan(left.x + left.width);
    // A visible pocket must receive taps; Chromium 143 can paint the themed
    // pages while incorrectly hitting the stage behind them.
    const pocket = book.locator(mode === 'tracking' ? '.tracking-card:not(.empty)' : mode === 'quick' ? '.quick-card:not(.empty)' : '.pocket.filled').first();
    await pocket.evaluate(node => node.scrollIntoView({block: 'center', behavior: 'instant'}));
    expect(await pocket.evaluate(node => {
      const box = node.getBoundingClientRect();
      return node.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2));
    })).toBe(true);
    await book.getByRole('button', {name: 'Next', exact: true}).click(); await expect(range).toHaveText('Pages 3–4 of 5');
    if (mode !== 'tracking') {
      await page.getByRole('button', {name: 'Value & history', exact: true}).click();
      await expect(page.locator('.price-total')).toBeVisible();
      await page.getByRole('button', {name: 'Cards', exact: true}).click();
      await expect(range).toHaveText('Pages 3–4 of 5');
    }
    await book.getByRole('button', {name: 'Next', exact: true}).click(); await expect(range).toHaveText('Page 5 of 5');
    await expect(book.getByRole('button', {name: 'Next', exact: true})).toBeDisabled();
    await book.getByRole('button', {name: 'Previous', exact: true}).click(); await expect(range).toHaveText('Pages 3–4 of 5');
    await expect(book).not.toHaveClass(/turning/); await book.locator('.book-viewport').focus(); await page.keyboard.press('ArrowLeft');
    await expect(range).toHaveText('Pages 1–2 of 5');
    await book.getByRole('button', {name: 'Single page', exact: true}).click(); await expect(range).toHaveText('Page 1 of 5');
    await book.getByRole('button', {name: 'Next', exact: true}).click(); await expect(range).toHaveText('Page 2 of 5');
    await book.getByRole('button', {name: 'Two pages', exact: true}).click(); await expect(range).toHaveText('Pages 1–2 of 5');
    await fits(page); await page.screenshot({path: info.outputPath(mode + '-book-spread.png'), fullPage: true});
    expect(state.errors).toEqual([]); expect(state.writes).toEqual([]);
  });
  test(mode + ' touch swipes turn the book without editing a pocket or intercepting vertical scrolling', async ({page}, info) => {
    test.skip(info.project.name !== 'phone', 'Native touch gestures are exercised in the phone context.');
    const state = await fixtures(page, 'light', mode, 5); await page.goto('/binders/' + binderId);
    const book = page.locator('.binder-book'), viewport = book.locator('.book-viewport');
    await expect(book.locator('.book-range')).toHaveText('Pages 1–2 of 5');
    await book.locator(mode === 'tracking' ? '.tracking-card:not(.empty)' : mode === 'quick' ? '.quick-card:not(.empty)' : '.pocket.filled').first().tap();
    await expect(page.locator('dialog[open]')).toHaveCount(1);
    await page.getByRole('button', {name: 'Close dialog'}).click();
    const cdp = await page.context().newCDPSession(page);
    async function swipe(dx, dy) {
      await expect(book).not.toHaveClass(/turning/); await viewport.scrollIntoViewIfNeeded();
      const box = await viewport.boundingBox();
      const x = box.x + box.width * (dx < 0 ? .8 : .2), y = box.y + Math.min(box.height * .5, 160);
      await cdp.send('Input.dispatchTouchEvent', {type: 'touchStart', touchPoints: [{x, y}]});
      for (let i = 1; i <= 6; i++) {
        await cdp.send('Input.dispatchTouchEvent', {type: 'touchMove', touchPoints: [{x: x + dx * i / 6, y: y + dy * i / 6}]});
        await page.waitForTimeout(16);
      }
      await page.waitForTimeout(80);
      await cdp.send('Input.dispatchTouchEvent', {type: 'touchEnd', touchPoints: []});
    }
    await swipe(160, 5); await expect(book.locator('.book-range')).toHaveText('Pages 1–2 of 5');
    await expect(page.locator('dialog[open]')).toHaveCount(0);
    await swipe(-160, 5); await expect(book.locator('.book-range')).toHaveText('Pages 3–4 of 5');
    await expect(page.locator('dialog[open]')).toHaveCount(0);
    await swipe(5, -90); await expect(book.locator('.book-range')).toHaveText('Pages 3–4 of 5');
    await expect.poll(() => page.evaluate(async () => {const y = scrollY; await new Promise(resolve => setTimeout(resolve, 100)); return Math.abs(scrollY - y) < 1;})).toBe(true);
    await swipe(160, 5); await expect(book.locator('.book-range')).toHaveText('Pages 1–2 of 5');
    await expect(page.locator('dialog[open]')).toHaveCount(0); await fits(page);
    await expect(book).not.toHaveClass(/turning/);
    // Keep the post-swipe gesture in the same native input session.
    const target = book.locator(mode === 'tracking' ? '.tracking-card:not(.empty)' : mode === 'quick' ? '.quick-card:not(.empty)' : '.pocket.filled').first();
    await target.evaluate(node => node.scrollIntoView({block: 'center', behavior: 'instant'}));
    const box = await target.boundingBox();
    await cdp.send('Input.synthesizeTapGesture', {x: box.x + box.width / 2, y: box.y + box.height / 2, gestureSourceType: 'touch', duration: 50});
    await expect(page.locator('dialog[open]')).toHaveCount(1);
    await page.getByRole('button', {name: 'Close dialog'}).click();
    expect(state.errors).toEqual([]); expect(state.writes).toEqual([]);
  });
}

test('book page turns respect reduced-motion preferences', async ({page}) => {
  await fixtures(page, 'dark', 'tracking', 4); await page.emulateMedia({reducedMotion: 'reduce'}); await page.goto('/binders/' + binderId);
  const book = page.locator('.binder-book'); await book.getByRole('button', {name: 'Next', exact: true}).click();
  await expect(book.locator('.book-range')).toHaveText('Pages 3–4 of 4');
  await expect(book.locator('.book-content')).toHaveCSS('animation-name', 'none');
});

test('portrait binder tools stay visible when all primary actions wrap', async ({page}, info) => {
  test.skip(info.project.name === 'desktop', 'Portrait phone layout.');
  const state = await fixtures(page, 'light', 'quick', 5);
  for (const width of [320, 390, 430]) {
    await page.setViewportSize({width, height: 844}); await page.goto('/binders/' + binderId);
    await expect(page.getByRole('link', {name: 'Scan a card', exact: true})).toBeVisible();
    await page.locator('.binder-tools > summary').click();
    const actions = page.locator('.binder-tools-actions');
    for (const button of await actions.locator('button, a').all()) {
      await button.scrollIntoViewIfNeeded();
      const box = await button.boundingBox();
      expect(box.x).toBeGreaterThanOrEqual(16); expect(box.x + box.width).toBeLessThanOrEqual(width - 16);
      expect(box.y).toBeGreaterThanOrEqual(65); expect(box.y + box.height).toBeLessThan(770);
    }
    await fits(page);
    await page.getByRole('button', {name: 'Binder settings', exact: true}).click();
    await expect(page.getByRole('dialog', {name: 'Binder settings', exact: true})).toBeVisible();
    await page.getByRole('button', {name: 'Close dialog'}).click();
    await expect(page.locator('.binder-tools')).not.toHaveAttribute('open');
  }
  expect(state.errors).toEqual([]); expect(state.writes).toEqual([]);
});

for (const mode of ['collection', 'tracking', 'quick']) test(mode + ' touch stream survives pointer cancellation and preserves vertical scroll and pinch', async ({page}, info) => {
  test.skip(info.project.name === 'desktop', 'Touch-only event stream used by mobile browsers.');
  const state = await fixtures(page, 'light', mode, 5); await page.goto('/binders/' + binderId);
  const book = page.locator('.binder-book'); await expect(book.locator('.book-range')).toHaveText('Pages 1–2 of 5');
  async function gesture(dx, dy, pinch = false) {
    await expect(book).not.toHaveClass(/turning/);
    return book.locator('.book-viewport').evaluate((node, {dx, dy, pinch}) => {
      const target = node.querySelector('button'), box = target.getBoundingClientRect();
      const touch = (id, x, y) => ({identifier: id, target, clientX: x, clientY: y});
      const first = touch(1, box.x + box.width / 2, box.y + box.height / 2);
      function send(type, touches, changedTouches) {
        const event = new Event(type, {bubbles: true, cancelable: true});
        Object.defineProperties(event, {touches: {value: touches}, changedTouches: {value: changedTouches}});
        target.dispatchEvent(event); return event.defaultPrevented;
      }
      send('touchstart', [first], [first]);
      target.dispatchEvent(new PointerEvent('pointercancel', {bubbles: true, pointerType: 'touch', pointerId: 1}));
      if (pinch) send('touchstart', [first, touch(2, first.clientX + 10, first.clientY)], [first]);
      const last = touch(1, first.clientX + dx, first.clientY + dy);
      const prevented = send('touchmove', pinch ? [last, touch(2, last.clientX + 20, last.clientY)] : [last], [last]);
      send('touchend', [], [last]); return prevented;
    }, {dx, dy, pinch});
  }
  expect(await gesture(-100, 4)).toBe(true); await expect(book.locator('.book-range')).toHaveText('Pages 3–4 of 5');
  expect(await gesture(5, -90)).toBe(false); await expect(book.locator('.book-range')).toHaveText('Pages 3–4 of 5');
  expect(await gesture(-100, 0, true)).toBe(false); await expect(book.locator('.book-range')).toHaveText('Pages 3–4 of 5');
  expect(await gesture(100, 4)).toBe(true); await expect(book.locator('.book-range')).toHaveText('Pages 1–2 of 5');
  await expect(page.locator('dialog[open]')).toHaveCount(0);
  await expect(book).not.toHaveClass(/turning/);
  await book.locator(mode === 'tracking' ? '.tracking-card:not(.empty)' : mode === 'quick' ? '.quick-card:not(.empty)' : '.pocket.filled').first().tap();
  await expect(page.locator('dialog[open]')).toHaveCount(1);
  await page.getByRole('button', {name: 'Close dialog'}).click();
  expect(state.writes).toEqual([]); expect(state.errors).toEqual([]);
});

for (const mode of ['tracking', 'collection']) test('shared ' + mode + ' binders use the same read-only book navigation', async ({page}) => {
  const state = await fixtures(page, 'light', mode, 4); await page.goto('/shared/' + 's'.repeat(64));
  const book = page.locator('.binder-book'); await expect(book.locator('.book-range')).toHaveText('Pages 1–2 of 4');
  await book.getByRole('button', {name: 'Next', exact: true}).click(); await expect(book.locator('.book-range')).toHaveText('Pages 3–4 of 4');
  await expect(page.locator('dialog[open]')).toHaveCount(0); await fits(page);
  expect(state.errors).toEqual([]); expect(state.writes).toEqual([]);
});

for (const mode of ['collection', 'tracking', 'quick']) {
  test(mode + ' right-hand start keeps a blank left leaf and every real page reachable', async ({page}, info) => {
    const state = await fixtures(page, 'light', mode, 4, true); await page.goto('/binders/' + binderId);
    const book = page.locator('.binder-book'), range = book.locator('.book-range');
    const leaves = book.locator(mode === 'tracking' ? '.tracking-page' : mode === 'quick' ? '.quick-page' : '.binder-page');
    await expect(range).toHaveText('Page 1 of 4'); await expect(leaves).toHaveCount(2);
    await expect(leaves.first()).toHaveAttribute('aria-hidden', 'true'); await expect(leaves.first().locator('button')).toHaveCount(0);
    await expect(leaves.nth(1)).toContainText('PAGE 1');
    const left = await leaves.first().boundingBox(), right = await leaves.nth(1).boundingBox();
    expect(right.x).toBeGreaterThan(left.x + left.width); expect(Math.abs(right.y - left.y)).toBeLessThan(2);
    const art = book.locator(mode === 'collection' ? '.pocket.filled .card-artwork' : mode === 'tracking' ? '.tracking-card.missing .card-artwork' : '.quick-card.missing .card-artwork').first();
    await expect(art).toHaveCSS('filter', 'grayscale(1)');
    await page.screenshot({path: info.outputPath(mode + '-right-hand-cover.png'), fullPage: true});
    await book.getByRole('button', {name: 'Next', exact: true}).click(); await expect(range).toHaveText('Pages 2–3 of 4');
    await expect(book).not.toHaveClass(/turning/); await book.getByRole('button', {name: 'Next', exact: true}).click(); await expect(range).toHaveText('Page 4 of 4');
    await expect(book.getByRole('button', {name: 'Next', exact: true})).toBeDisabled(); await expect(leaves.last()).toHaveAttribute('aria-hidden', 'true');
    await expect(book).not.toHaveClass(/turning/); await book.getByRole('button', {name: 'Previous', exact: true}).click(); await expect(range).toHaveText('Pages 2–3 of 4');
    await expect(book).not.toHaveClass(/turning/); await book.getByRole('button', {name: 'Single page', exact: true}).click(); await expect(range).toHaveText('Page 2 of 4'); await expect(leaves).toHaveCount(1);
    await fits(page); expect(state.errors).toEqual([]); expect(state.writes).toEqual([]);
  });
}

test('layout settings describe the blank cover and optional gap closing', async ({page}) => {
  await fixtures(page); await page.goto('/binders/' + binderId); await page.locator('.binder-tools > summary').click();
  await page.getByRole('button', {name: 'Binder settings', exact: true}).click();
  const dialog = page.getByRole('dialog', {name: 'Binder settings'});
  await expect(dialog.getByLabel('Start the first card page on the right')).toBeVisible();
  await expect(dialog.getByLabel('Close gaps automatically when a card is removed')).toBeVisible();
  await dialog.getByLabel('Start the first card page on the right').check(); await dialog.getByLabel('Close gaps automatically when a card is removed').check(); await fits(page);
});

test('purchase failure retries the same transaction while keeping inventory addition explicit', async ({page}, info) => {
  const state = await fixtures(page); const writes = []; let lot = null;
  await page.route('**/api/portfolio/costs**', async route => {
    if (route.request().method() === 'GET') return route.fulfill({json: {lots: lot ? [lot] : [], sales: [], entries: [{condition: 'NM', quantity: 2, revision: 1}]}});
    const body = route.request().postDataJSON(); writes.push(body);
    if (writes.length === 1) return route.fulfill({status: 500, json: {message: 'Synthetic lost response'}});
    lot = {id: normal.id, acquired_on: today, condition: 'NM', quantity: 2, remaining_quantity: 2, currency: 'AUD', cost_aud_minor: 1000, revision: 1};
    return route.fulfill({json: {lot}});
  });
  await page.goto('/cards?ads=off&card=' + encodeURIComponent(card.id)); const ledger = page.locator('.cost-ledger');
  await ledger.locator(':scope > summary').click(); const form = ledger.locator('form').first();
  await expect(form.getByLabel('Also add these copies to my collection')).not.toBeChecked();
  expect(await form.evaluate(node => node.scrollWidth <= node.clientWidth + 1)).toBe(true);
  await expect(form.getByLabel('Also add these copies to my collection')).toHaveCSS('width', '17px');
  await form.getByLabel('Copies', {exact: true}).fill('2'); await form.getByLabel('Cards total', {exact: true}).fill('10.00');
  await form.getByRole('button', {name: 'Save purchase', exact: true}).click(); await expect(ledger.getByRole('button', {name: 'Retry transaction'})).toBeVisible();
  await expect(form.getByLabel('Cards total', {exact: true})).toBeDisabled(); await ledger.getByRole('button', {name: 'Retry transaction'}).click();
  await expect(ledger.locator('.cost-lot')).toHaveCount(1); expect(writes).toHaveLength(2); expect(writes[1]).toEqual(writes[0]); expect(writes[0].add_to_collection).toBe(false); expect(writes[0].goods_minor).toBe(1000);
  await fits(page); await page.screenshot({path: info.outputPath('purchase-cost-ledger.png'), fullPage: true}); expect(state.errors).toEqual([]);
});

test('wishlist target saves selected conditions and opens a private match inbox', async ({page}, info) => {
  const state = await fixtures(page); let saved = null; const writes = [];
  await page.route('**/api/cards/**', async route => {
    if (decodeURIComponent(new URL(route.request().url()).pathname) !== '/api/cards/' + card.id) return route.fallback();
    return route.fulfill({json: {...card, entries: [{printing_id: normal.id, condition: 'UNKNOWN', quantity: 0, wishlist: true, notes: '', revision: 1}]}});
  });
  await page.route('**/api/wishlist-alerts**', async route => {
    if (route.request().method() === 'POST') {
      const body = route.request().postDataJSON(); writes.push(body);
      saved = {...body, id: normal.id, revision: 1, name: card.name, card_id: card.id, label: normal.label, set_name: card.set_name, language: 'en', wishlisted: true, catalogue_available: true};
      return route.fulfill({json: saved});
    }
    return route.fulfill({json: {rules: saved ? [saved] : [], unread: saved ? 1 : 0, events: saved ? [{id: holo.id, kind: 'listing', amount_aud_minor: 1200, target_aud_minor: 1500, created_at: today + 'T12:00:00Z', listing_id: binderId, listing_active: true, name: card.name, card_id: card.id, label: normal.label}] : []}});
  });
  await page.goto('/cards?ads=off&card=' + encodeURIComponent(card.id)); const alert = page.locator('.printing-alert');
  await alert.locator(':scope > summary').click(); await alert.getByLabel('Target total (AUD)').fill('15.00');
  await alert.getByLabel('LP', {exact: true}).check(); await alert.getByRole('button', {name: 'Create alert', exact: true}).click();
  await expect(alert.getByText('Alert saved.', {exact: true})).toBeVisible(); expect(writes).toHaveLength(1); expect(writes[0].conditions.sort()).toEqual(['LP', 'NM']); expect(writes[0].target_aud_minor).toBe(1500);
  await alert.getByRole('link', {name: 'Wishlist alerts', exact: true}).click(); await expect(page.getByRole('heading', {name: 'Wishlist alerts', exact: true})).toBeVisible();
  await expect(page.getByText('Member listing total $12.00 · target $15.00')).toBeVisible(); await expect(page.getByRole('link', {name: 'View listing', exact: true})).toHaveAttribute('href', '/marketplace/' + binderId);
  await fits(page); await page.screenshot({path: info.outputPath('wishlist-alert-inbox.png'), fullPage: true}); expect(state.errors).toEqual([]);
});

test('an existing pocket can inspect its retired printing without substituting another finish', async ({page}) => {
  const state = await fixtures(page);
  await page.route('**/api/cards/**', async route => {
    if (decodeURIComponent(new URL(route.request().url()).pathname) !== '/api/cards/' + card.id) return route.fallback();
    return route.fulfill({json: {...card, printings: [{...normal, catalogue_available: false}, {...holo, catalogue_available: true}]}});
  });
  await page.goto('/binders/' + binderId); await page.locator('.pocket.filled').first().click();
  await page.getByRole('button', {name: 'View card & ownership', exact: true}).click();
  const dialog = page.getByRole('dialog', {name: card.name, exact: true});
  await expect(dialog.getByLabel('Visualise printing')).toHaveValue(normal.id);
  await expect(dialog.getByText('Retired catalogue printing', {exact: true})).toBeVisible();
  expect(state.errors).toEqual([]);
});

test('TCGdex prices show partial sources, dated retained values and separate asking comparisons', async ({page}, info) => {
  const state = await fixtures(page), now = new Date().toISOString();
  const quote = {source: 'TCGplayer', variant: 'normal', currency: 'USD', metric: 'marketPrice', amount: 10, aud: 15,
    product_id: 123, mapping_basis: 'detailed_variant', received_at: now, source_updated_at: now, retained: true, fetch_error: true, stale: false};
  await page.route('**/api/cards/**/prices', route => route.fulfill({json: {enabled: true, game: 'pokemon', fetched_at: now, attempted_at: now, last_error: '', history: [],
    printings: [{...normal, price: quote}], references: [], market_metrics: ['lowPrice','midPrice','highPrice','directLowPrice'].map((metric, i) => ({...quote, metric, amount: i + 1, aud: (i + 1) * 1.5})),
    providers: {TCGplayer: {state: 'missing', checked_at: now, received_at: now, source_updated_at: now}, Cardmarket: {state: 'available', checked_at: now, received_at: now, source_updated_at: now}}
  }}));
  await page.goto('/cards?ads=off&card=' + encodeURIComponent(card.id)); const dialog = page.getByRole('dialog');
  await dialog.locator('.card-value-details > summary').click(); const prices = dialog.locator('.card-prices');
  await expect(prices.getByText('Last received price · not current', {exact: true})).toBeVisible();
  await prices.locator('.market-feed-status > summary').click(); await expect(prices.getByText('No usable prices returned', {exact: true})).toBeVisible();
  await prices.locator('.tcg-market-metrics > summary').click(); await expect(prices.getByText('Lowest asking price', {exact: true})).toBeVisible();
  await expect(prices.getByRole('link', {name: 'View TCGplayer product', exact: true})).toHaveAttribute('href', 'https://www.tcgplayer.com/product/123');
  expect(await prices.evaluate(node => node.scrollWidth <= node.clientWidth + 1)).toBe(true); await fits(page);
  await page.screenshot({path: info.outputPath('tcgdex-market-details.png'), fullPage: true}); expect(state.errors).toEqual([]); expect(state.writes).toEqual([]);
});

for (const mode of ['tracking', 'quick']) {
  test(mode + ' regular-set scope counts two finishes and lists the retained extra separately', async ({page}, info) => {
    const state = await fixtures(page, 'light', mode);
    await page.route('**/api/binders/' + binderId, async route => route.fulfill({json: {
      ...binders[0], binder_type: mode === 'tracking' ? 'tracking' : 'collection', quick_tracking: mode === 'quick',
      revision: 1, printing_scope: 'regular', generation: {options: {selection: 'printings'}},
      slots: [
        {...card, ...normal, card_id: card.id, printing_id: normal.id, position: 0, distribution: 'product_exclusive', owned: false, is_collected: false},
        {...card, ...holo, card_id: card.id, printing_id: holo.id, position: 1, distribution: 'regular', owned: true, is_collected: true},
        {...card, ...holo, label: 'Reverse Holo', key: 'reverse', card_id: card.id, printing_id: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd', position: 2, distribution: 'regular', owned: true, is_collected: true}
      ]
    }}));
    await page.goto('/binders/' + binderId);
    const summary = page.locator(mode === 'tracking' ? '.tracking-summary' : '.collection-quick-summary');
    await expect(summary).toContainText('2 / 2'); await expect(summary).toContainText('100%');
    const scope = page.getByLabel('Printing scope', {exact: true}); await expect(scope).toContainText('Regular set variants');
    await scope.locator('summary').click(); await expect(scope).toContainText('Product exclusive');
    await expect(scope).toContainText('1 extra pocket excluded from completion');
    await page.getByRole('button', {name: /^Missing/}).click();
    await expect(page.locator(mode === 'tracking' ? '.tracking-card:not(.empty)' : '.quick-card:not(.empty)')).toHaveCount(0);
    await fits(page); await page.screenshot({path: info.outputPath(mode + '-regular-set-scope.png'), fullPage: true});
    expect(state.errors).toEqual([]); expect(state.writes).toEqual([]);
  });
}

test('set builder defaults to regular variants and reports excluded extras and unknown distribution', async ({page}, info) => {
  const state = await fixtures(page);
  let input;
  await page.route('**/api/binders/generate/preview', async route => {
    input = route.request().postDataJSON();
    await route.fulfill({json: {token: 'f'.repeat(64), volume_count: 1, total_pages: 1, slot_count: 2, owned_slots: 0,
      excluded_extras: 1, unconfirmed_slots: 1, partial: false, volumes: [{title: 'Fixture binder', page_count: 1, slot_count: 2}],
      sample: [{volume: 1, position: 0, page: 1, pocket: 1, local_id: '001', name: 'Pikachu', label: 'Holo', distribution: 'unknown'}]}});
  });
  await page.goto('/binders'); await page.getByRole('button', {name: /From set/}).click();
  const modal = page.getByRole('dialog', {name: 'Create binders from sets or a series'});
  await expect(modal.getByLabel('Printings to count')).toHaveValue('regular');
  await modal.getByRole('button', {name: 'Select displayed sets (maximum 50)'}).click();
  await modal.getByLabel('Binder name', {exact: true}).fill('Fixture binder');
  await modal.getByRole('button', {name: 'Preview layout', exact: true}).click();
  await expect(modal).toContainText('1 confirmed promo or product-exclusive printing excluded');
  await expect(modal).toContainText('1 pocket has unconfirmed distribution'); expect(input.printing_scope).toBe('regular');
  await fits(page); await page.screenshot({path: info.outputPath('printing-scope-preview.png'), fullPage: true});
  await modal.getByLabel('Printings to count').selectOption('all'); await expect(modal.locator('.generation-preview')).toHaveCount(0);
  expect(state.errors).toEqual([]);
});

test('all-set admin review exposes exact provider clues and saves sourced distribution corrections', async ({page}, info) => {
  const state = await fixtures(page);
  await page.route('**/api/session', route => route.fulfill({json: {user: {id: 'ui-fixture', name: 'Sean Collector', role: 'admin'}, setup_required: false}}));
  const printings = [normal, holo, {...holo, id: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd', key: 'reverse', label: 'Reverse Holo'}]
    .map(p => ({...p, distribution: 'unknown', distribution_revision: 1, distribution_override: null,
      distribution_signals: p.key === 'normal' ? [{finish: 'normal', stamps: ['staff'], tcgplayer: 12345}] : []}));
  const requests = [], changes = [];
  await page.route('**/api/catalogue/distribution-review?**', route => {
    requests.push(Object.fromEntries(new URL(route.request().url()).searchParams));
    return route.fulfill({json: {page: 1, total: 1, limit: 12, items: [{...card, printings}]}});
  });
  await page.route('**/api/cards/**/distribution', route => {
    const body = route.request().postDataJSON(); changes.push(body);
    Object.assign(printings[0], {distribution: body.distribution, distribution_note: body.note, distribution_url: body.evidence_url,
      distribution_override: body.distribution, distribution_revision: 2});
    return route.fulfill({json: printings[0]});
  });
  await page.goto('/admin/printing-distribution');
  await expect(page.getByRole('heading', {name: 'Printing distribution', exact: true})).toBeVisible();
  await expect(page.getByText('TCGplayer #12345', {exact: true})).toHaveAttribute('href', 'https://www.tcgplayer.com/product/12345');
  await expect(page.getByRole('combobox', {name: 'Set', exact: true})).toHaveValue('');
  await page.getByRole('combobox', {name: 'Review', exact: true}).selectOption('unknown');
  await expect.poll(() => requests.at(-1)?.mode).toBe('unknown');
  const section = page.locator('.distribution-review-card section').first();
  await section.locator('summary').click();
  await section.getByRole('combobox', {name: 'Distribution', exact: true}).selectOption('product_exclusive');
  await section.getByLabel('Product or evidence note').fill('Verified deck product');
  await section.getByLabel('Evidence URL').fill('https://www.tcgplayer.com/product/12345');
  await section.getByRole('button', {name: 'Save distribution', exact: true}).click();
  await expect(section.locator('.badge').first()).toHaveText('Product exclusive');
  expect(changes).toHaveLength(1); expect(changes[0].revision).toBe(1);
  await fits(page); await page.screenshot({path: info.outputPath('all-set-distribution-review.png'), fullPage: true});
  expect(state.errors).toEqual([]);
});

test('binder display toggle is visible outside More and switches both ways', async ({page}, info) => {
  const state = await fixtures(page, 'light', 'quick');
  await page.goto('/binders/' + binderId);
  const toggle = page.getByRole('group', {name: 'Card display', exact: true});
  await expect(toggle).toBeVisible(); await expect(page.locator('.binder-tools')).not.toHaveAttribute('open');
  await expect(toggle.getByRole('button', {name: 'Quick tracking', exact: true})).toHaveAttribute('aria-pressed', 'true');
  await toggle.getByRole('button', {name: 'Layout view', exact: true}).click(); await expect(page.locator('.pocket').first()).toBeVisible();
  await expect(toggle.getByRole('button', {name: 'Layout view', exact: true})).toHaveAttribute('aria-pressed', 'true');
  await toggle.getByRole('button', {name: 'Quick tracking', exact: true}).click(); await expect(page.locator('.collection-quick-summary')).toBeVisible();
  await fits(page); await page.screenshot({path: info.outputPath('visible-binder-view-toggle.png'), fullPage: true});
  expect(state.errors).toEqual([]); expect(state.writes).toEqual([]);
});

test('bulk product-exclusive controls preview the numbered layout before applying', async ({page}, info) => {
  const state = await fixtures(page, 'light', 'quick');
  const b = {...binders[0], revision: 1, printing_scope: 'regular', quick_tracking: true, slots: [
    {...card, ...holo, card_id: card.id, printing_id: holo.id, set_id: 'en:fixture', position: 3, owned: true}
  ]};
  const writes = [];
  await page.route('**/api/binders/' + binderId, route => route.fulfill({json: b}));
  await page.route('**/api/binders/' + binderId + '/exclusives/preview', route => {
    const input = route.request().postDataJSON();
    return route.fulfill({json: {revision: 1, preview_token: 'a'.repeat(64), ...input, added: input.action === 'add' ? 1 : 0,
      removed: input.action === 'remove' ? 1 : 0, moved: 1, slot_count: 2, page_count: 2, printing_scope: 'regular', removed_sample: [],
      sample: [{position: 0, previous_position: null, local_id: '001', name: 'Pikachu', label: 'Normal', set_name: 'Fixture set'},
        {position: 1, previous_position: 3, local_id: '001', name: 'Pikachu', label: 'Holo', set_name: 'Fixture set'}]}});
  });
  await page.route('**/api/binders/' + binderId + '/exclusives', route => {
    writes.push(route.request().postDataJSON()); b.revision = 2;
    return route.fulfill({json: {added: 1, removed: 0, moved: 1, revision: 2}});
  });
  await page.goto('/binders/' + binderId); await page.getByRole('button', {name: 'Product exclusives', exact: true}).click();
  const modal = page.getByRole('dialog', {name: 'Product-exclusive cards', exact: true});
  await expect(modal.getByRole('checkbox', {name: 'Fixture set · EN', exact: true})).toBeChecked();
  await modal.getByRole('button', {name: 'Preview pocket changes', exact: true}).click();
  await expect(modal).toContainText('1 to add · 0 to remove · 1 to move'); await expect(modal).toContainText('New → 1');
  expect(writes).toHaveLength(0);
  await fits(page); await page.screenshot({path: info.outputPath('bulk-exclusives-preview.png'), fullPage: true});
  await modal.getByRole('button', {name: 'Apply pocket changes', exact: true}).click(); await expect(modal).not.toBeVisible();
  expect(writes).toHaveLength(1); expect(writes[0].set_ids).toEqual(['en:fixture']); expect(writes[0].revision).toBe(1);
  expect(state.errors).toEqual([]);
});
