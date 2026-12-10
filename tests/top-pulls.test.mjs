import test from 'node:test';
import assert from 'node:assert/strict';
import { TOP_PULLS_MAX_PRINTINGS, topPullsAccess, topPullsInput, topPullsResult } from '../lib/top-pulls-logic.mjs';

const date = '2026-12-10T00:00:00.000Z', now = Date.parse('2026-12-10T12:00:00.000Z');
const set = { id: 'en:pulls-test', name: 'Synthetic pack set', game: 'pokemon', language: 'en' };
const rates = [{ currency: 'USD', aud_rate: 1.5, rate_date: '2026-12-10' }];
const quote = (variant = 'normal', amount = 10) => ({ source: 'TCGplayer', variant, currency: 'USD',
  metric: 'marketPrice', amount, source_updated_at: date, received_at: date });
function row(number, changes = {}) {
  return { card_id: set.id + '-' + number, printing_id: 'printing-' + number, key: 'normal', label: 'Normal',
    local_id: String(number), name: 'Synthetic card ' + number, rarity: 'Rare', image_url: null,
    game: 'pokemon', language: 'en', set_id: set.id, source: 'tcgdex', distribution: 'regular',
    catalogue_available: true, quotes: [quote()], fetched_at: date, last_error: '', quantity: 0, wishlist: false, ...changes };
}
function result(rows, query = {}, options = {}, fx = rates) {
  return topPullsResult(set, rows, fx, topPullsInput({ set: set.id, ...query }),
    { now, collectionAvailable: true, ...options });
}

test('Top Pulls requires one Pokémon set and validates the game and language together', () => {
  assert.throws(() => topPullsInput(), error => error.status === 400 && /Choose a Pokémon set/.test(error.message));
  assert.equal(topPullsInput({ set: 'ja:SM1+' }).language, 'ja');
  assert.equal(topPullsInput({ set: set.id }).limit, 20);
  for (const input of [{ set: '' }, { set: [set.id] }, { set: 'mtg:en:demo' },
    { set: set.id, game: 'mtg' }, { set: set.id, language: 'ja' }, { set: set.id, language: 'fr' }]) {
    assert.throws(() => topPullsInput(input), error => error.status === 400);
  }
});

test('pagination and filters reject repeated, malformed and unsupported query values', () => {
  for (const extra of [{ page: ['1'] }, { limit: ['20'] }, { page: 0 }, { limit: 61 },
    { page: '1e2' }, { page: '1.5' }, { page: {} }, { page: TOP_PULLS_MAX_PRINTINGS + 1 },
    { ownership: 'someone-else' }, { sort: 'psa10' }, { user_id: 'another-user' }]) {
    assert.throws(() => topPullsInput({ set: set.id, ...extra }), error => error.status === 400);
  }
});

test('only confirmed regular available printings are eligible, with unknowns reported separately', () => {
  const data = result([row(1), row(2, { distribution: 'promo' }), row(3, { distribution: 'product_exclusive' }),
    row(4, { distribution: 'unknown' }), row(5, { distribution: undefined }), row(6, { catalogue_available: false })]);
  assert.deepEqual(data.coverage, { total_printings: 5, eligible_printings: 1, priced_printings: 1,
    unpriced_printings: 0, excluded_printings: 2, unconfirmed_printings: 2 });
  assert.equal(data.items.length, 1);
  assert.equal(data.items[0].id, set.id + '-1');
});

test('whole-set descending ranks stay stable across pages, with natural-number tie breaks', () => {
  const rows = [row(10, { quotes: [quote('normal', 50)] }), row(3, { quotes: [] }),
    row(2, { quotes: [quote('normal', 50)] }), row(1, { quotes: [quote('normal', 100)] })];
  const first = result(rows, { limit: 2 }), second = result(rows, { limit: 2, page: 2 });
  assert.deepEqual(first.items.map(item => [item.local_id, item.rank]), [['1', 1], ['2', 2]]);
  assert.deepEqual(second.items.map(item => [item.local_id, item.rank]), [['10', 3], ['3', null]]);
  assert.equal(first.items[0].price.aud, 150);
  assert.equal(second.total, 4);
  assert.deepEqual(first.coverage, second.coverage);
  assert.deepEqual(result(rows, { page: 10 }).items, []);
});

test('ownership and wishlists are printing-specific and never renumber set ranks', () => {
  const normal = row(1, { quantity: 5, quotes: [quote('normal', 10), quote('reverse', 20)] });
  const reverse = { ...normal, printing_id: 'reverse-1', key: 'reverse', label: 'Reverse', quantity: 0, wishlist: true };
  const rows = [normal, reverse, row(2, { quotes: [quote('normal', 30)] })];
  const owned = result(rows, { ownership: 'owned' }), wanted = result(rows, { ownership: 'wishlist' });
  assert.deepEqual(owned.items.map(item => [item.printing.key, item.quantity, item.rank]), [['normal', 5, 3]]);
  assert.deepEqual(wanted.items.map(item => [item.printing.key, item.quantity, item.rank]), [['reverse', 0, 2]]);
  assert.equal(result(rows, { ownership: 'missing' }).total, 2);
  assert.deepEqual(owned.coverage, result(rows).coverage);
});

test('stale, failed, retained and invalid source observations stay browsable without a rank', () => {
  const old = '2026-11-01T00:00:00.000Z';
  const rows = [row(1), row(2, { quotes: [{ ...quote(), source_updated_at: old }] }),
    row(3, { fetched_at: old }), row(4, { last_error: 'Provider unavailable' }),
    row(5, { quotes: [{ ...quote(), retained: true }] }), row(6, { quotes: [{ ...quote(), received_at: old }] }),
    row(7, { quotes: [{ ...quote(), source_updated_at: null }] }),
    row(8, { quotes: [{ ...quote(), approximate: true }] }), row(9, { quotes: [{ ...quote(), mapping_confirmed: false }] }),
    row(10, { quotes: [{ ...quote(), fetch_error: true }] }),
    row(11, { quotes: [{ ...quote(), received_at: 'invalid' }] }),
    row(12, { quotes: [{ ...quote(), refresh_failed: true }] })];
  const data = result(rows);
  assert.equal(data.coverage.priced_printings, 1);
  assert.equal(data.coverage.unpriced_printings, 11);
  assert.ok(data.items.slice(1).every(item => item.price === null && item.rank === null));
  assert.equal(data.items[0].price.approximate, false);
  assert.equal(data.items[0].price.fx_rate, 1.5);
  assert.equal(data.items[0].price.fx_date, '2026-12-10');
});

test('missing or stale FX never ranks original USD amounts against AUD values', () => {
  for (const fx of [[], [{ ...rates[0], rate_date: '2026-10-01' }], [{ ...rates[0], aud_rate: 'invalid' }]]) {
    const data = result([row(1)], {}, {}, fx);
    assert.equal(data.items[0].price, null);
    assert.equal(data.items[0].rank, null);
    assert.equal(data.coverage.unpriced_printings, 1);
  }
});

test('manual and unmatched finishes never inherit another printing or approximate Cardmarket guide', () => {
  const rows = [row(1, { key: 'reverse' }), row(2, { source: 'manual' }), row(3, { key: 'firstEdition' }),
    row(4, { quotes: [], reference_prices: [{ source: 'Cardmarket', variant: 'card-reference',
      currency: 'EUR', metric: 'trend', amount: 999, source_updated_at: date }] })];
  const data = result(rows);
  assert.equal(data.total, 4);
  assert.equal(data.coverage.priced_printings, 0);
  assert.ok(data.items.every(item => item.price === null && item.rank === null));
});

test('malformed cache payloads cannot crash or create ranked prices', () => {
  const data = result([row(1, { quotes: {} }), row(2, { quotes: [null, false, 'quote', []] }),
    row(3, { quotes: [{ ...quote(), amount: '100' }] }), row(4, { quotes: [{ ...quote(), amount: -10 }] })]);
  assert.equal(data.coverage.unpriced_printings, 4);
  assert.equal(data.coverage.priced_printings, 0);
});

test('pricing and collection feature grants fail closed independently', () => {
  const access = { allowed: true, features: [{ code: 'prices' }, { code: 'collection' }] };
  assert.equal(topPullsAccess(access, 'owned'), true);
  const pricesOnly = { ...access, features: [{ code: 'prices' }] };
  assert.equal(topPullsAccess(pricesOnly), false);
  assert.throws(() => topPullsAccess(pricesOnly, 'owned'), error => error.status === 403);
  for (const denied of [undefined, {}, { ...access, allowed: false }, { allowed: true, features: [] }]) {
    assert.throws(() => topPullsAccess(denied), error => error.status === 403);
  }
});

test('all-results research omits private ownership fields when collection access is absent', () => {
  const data = result([row(1, { quantity: 8, wishlist: true })], {}, { collectionAvailable: false });
  assert.equal(data.collection_available, false);
  assert.equal('quantity' in data.items[0], false);
  assert.equal('wishlist' in data.items[0], false);
  assert.equal(data.items[0].rank, 1);
  assert.equal(data.graded_available, false);
  assert.throws(() => result([row(1)], { ownership: 'missing' }, { collectionAvailable: false }), error => error.status === 403);
});

test('an oversized set is rejected instead of publishing a truncated or misleading ranking', () => {
  assert.throws(() => result(Array(TOP_PULLS_MAX_PRINTINGS + 1).fill(row(1))), error => error.status === 422);
  const empty = result([row(1, { distribution: 'unknown' })]);
  assert.equal(empty.total, 0);
  assert.equal(empty.coverage.unconfirmed_printings, 1);
  assert.deepEqual(empty.items, []);
});
