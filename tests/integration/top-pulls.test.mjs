// Synthetic cached data only, against the existing disposable CI database/server.
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import postgres from 'postgres';
import { hashPassword, randomToken, digest } from '../../lib/security.mjs';

const base = process.env.TEST_BASE_URL, databaseUrl = process.env.DATABASE_URL;
if (process.env.ALLOW_TEST_DATABASE !== 'yes' || !base || !new URL(databaseUrl || 'http://invalid').pathname.endsWith('_test')) {
  throw new Error('Use the disposable _test database only.');
}
const sql = postgres(databaseUrl, { max: 3 });
await test('Top Pulls keeps set rankings exact, private, cached and printing-specific', async t => {
  const suffix = 'top-pulls-' + randomUUID().replaceAll('-', ''), users = [], cards = [], sets = [];
  const setId = 'en:' + suffix, date = new Date().toISOString(), staleDate = new Date(Date.now() - 10 * 86400000).toISOString();
  const savedRates = await sql`SELECT * FROM price_fx_rates`;
  const printings = new Map();
  async function user(name, free = false) {
    const id = randomUUID(), token = randomToken(); users.push(id);
    await sql`INSERT INTO app_users(id,email,name,password_hash) VALUES(${id},${name + '-' + suffix + '@example.test'},${name},
      ${await hashPassword('Synthetic Top Pulls password 123')})`;
    await sql`INSERT INTO sessions(token_hash,user_id,expires_at) VALUES(${digest(token)},${id},now()+interval '1 hour')`;
    if (free) {
      await sql`DELETE FROM account_access_grants WHERE user_id=${id}`;
      await sql`INSERT INTO free_accounts(user_id) VALUES(${id})`;
    }
    return { id, cookie: 'cardshelf_session=' + token };
  }
  async function makeSet(id, language, game = 'pokemon') {
    sets.push(id);
    await sql`INSERT INTO card_sets(id,provider_id,language,game,name,card_count)
      VALUES(${id},${suffix},${language},${game},${'Synthetic ' + language + ' pull set'},9)`;
  }
  const quote = (variant, amount, extra = {}) => ({ source: 'TCGplayer', variant, currency: 'USD', metric: 'marketPrice',
    amount, source_updated_at: date, received_at: date, ...extra });
  async function card(number, quotes = [], { set = setId, language = 'en', game = 'pokemon', error = '', distribution = 'regular', active = true } = {}) {
    const id = set + '-' + number; cards.push(id);
    await sql`INSERT INTO cards(id,provider_id,set_id,language,game,local_id,name)
      VALUES(${id},${suffix + '-' + number},${set},${language},${game},${String(number)},${'Synthetic pull ' + number})`;
    const [printing] = await sql`INSERT INTO printings(card_id,key,label,source,distribution_base,provider_active)
      VALUES(${id},'normal','Normal',${game === 'mtg' ? 'mtgjson' : 'tcgdex'},${distribution},${active}) RETURNING id`;
    printings.set(id + ':normal', printing.id);
    await sql`INSERT INTO card_price_cache(card_id,quotes,fetched_at,last_error)
      VALUES(${id},${sql.json(quotes)},now(),${error})`;
    return id;
  }
  async function request(account, query = { set: setId }) {
    const search = typeof query === 'string' ? query : new URLSearchParams(query).toString();
    const response = await fetch(base + '/api/catalogue/top-pulls?' + search,
      { redirect: 'manual', headers: account ? { Cookie: account.cookie } : {} });
    assert.match(response.headers.get('content-type') || '', /application\/json/);
    return { status: response.status, data: await response.json(), headers: response.headers };
  }
  try {
    await sql`INSERT INTO price_fx_rates(currency,aud_rate,rate_date) VALUES('USD',1.5,${date.slice(0, 10)})
      ON CONFLICT(currency) DO UPDATE SET aud_rate=excluded.aud_rate,rate_date=excluded.rate_date`;
    const alice = await user('Alice'), bob = await user('Bob'), free = await user('Free', true);
    await makeSet(setId, 'en');
    const first = await card(1, [quote('normal', 50), quote('reverse', 75), quote('holo', 500)]);
    for (const [key, distribution] of [['reverse', 'regular'], ['holo', 'promo']]) {
      const [printing] = await sql`INSERT INTO printings(card_id,key,label,source,distribution_base)
        VALUES(${first},${key},${key},'tcgdex',${distribution}) RETURNING id`;
      printings.set(first + ':' + key, printing.id);
    }
    await card(2, [quote('normal', 30)]);
    await card(3, [quote('normal', 400, { source_updated_at: staleDate })]);
    await card(4, [quote('normal', 500)], { error: 'Synthetic provider failure' });
    await card(5, [quote('normal', 600, { retained: true })]);
    const referenceOnly = await card(6);
    await sql`UPDATE card_price_cache SET reference_prices=${sql.json([{ source: 'Cardmarket', variant: 'card-reference',
      currency: 'EUR', metric: 'trend', amount: 9999, source_updated_at: date }])} WHERE card_id=${referenceOnly}`;
    await card(7, [quote('normal', 2000)], { distribution: 'unknown' });
    await card(8, [quote('normal', 3000)], { distribution: 'product_exclusive' });
    await card(9, [quote('normal', 4000)], { active: false });
    const japaneseSet = 'ja:' + suffix, magicSet = 'mtg:en:' + suffix;
    await makeSet(japaneseSet, 'ja'); await makeSet(magicSet, 'en', 'mtg');
    await card(1, [quote('normal', 10000)], { set: japaneseSet, language: 'ja' });
    await card(1, [], { set: magicSet, game: 'mtg' });
    const normal = printings.get(first + ':normal'), reverse = printings.get(first + ':reverse');
    await sql`INSERT INTO collection_entries(user_id,printing_id,condition,quantity,wishlist,notes) VALUES
      (${alice.id},${normal},'NM',2,false,'PRIVATE_ALICE_NOTE'),(${alice.id},${normal},'LP',3,false,''),
      (${alice.id},${reverse},'NM',0,true,''),(${bob.id},${reverse},'NM',7,false,'PRIVATE_BOB_NOTE')`;

    await t.test('authentication and pricing entitlement are enforced without a public fallback', async () => {
      assert.equal((await request()).status, 401);
      assert.equal((await request(free)).status, 403);
      assert.equal((await request(free, { set: setId, ownership: 'owned' })).status, 403);
    });
    await t.test('set, game, language, sorting and pagination are validated', async () => {
      for (const query of [{}, { set: magicSet }, { set: setId, game: 'mtg' }, { set: setId, language: 'ja' },
        { set: setId, sort: 'psa10' }, { set: setId, limit: '61' }, { set: setId, ownership: 'any' },
        'set=' + encodeURIComponent(setId) + '&page=1&page=2']) {
        assert.equal((await request(alice, query)).status, 400, JSON.stringify(query));
      }
      assert.equal((await request(alice, { set: 'en:missing-' + suffix })).status, 404);
    });
    await t.test('rankings cover the entire set before pagination and keep unpriced regular rows', async () => {
      const a = await request(alice, { set: setId, limit: '2' }), b = await request(alice, { set: setId, limit: '2', page: '2' });
      assert.equal(a.status, 200, JSON.stringify(a.data));
      assert.equal(a.data.set.id, setId); assert.equal(a.data.set.game, 'pokemon');
      assert.equal(a.data.total, 7); assert.equal(a.data.graded_available, false);
      assert.deepEqual(a.data.items.map(item => [item.printing.key, item.rank, item.price.aud]), [['reverse', 1, 112.5], ['normal', 2, 75]]);
      assert.deepEqual(b.data.items.map(item => item.rank), [3, null]);
      assert.equal(b.data.items[1].price, null);
      assert.deepEqual(a.data.coverage, { total_printings: 10, eligible_printings: 7, priced_printings: 3,
        unpriced_printings: 4, excluded_printings: 2, unconfirmed_printings: 1 });
      assert.deepEqual(b.data.coverage, a.data.coverage);
    });
    await t.test('condition quantities aggregate for only the requested user and exact printing', async () => {
      const owned = await request(alice, { set: setId, ownership: 'owned' });
      assert.equal(owned.data.total, 1); assert.equal(owned.data.items[0].printing.id, normal);
      assert.equal(owned.data.items[0].quantity, 5); assert.equal(owned.data.items[0].rank, 2);
      const wanted = await request(alice, { set: setId, ownership: 'wishlist' });
      assert.equal(wanted.data.total, 1); assert.equal(wanted.data.items[0].printing.id, reverse);
      assert.equal(wanted.data.items[0].quantity, 0); assert.equal(wanted.data.items[0].rank, 1);
      const missing = await request(alice, { set: setId, ownership: 'missing' });
      assert.equal(missing.data.total, 6); assert.ok(missing.data.items.every(item => item.quantity === 0));
      const other = await request(bob, { set: setId, ownership: 'owned' });
      assert.equal(other.data.items[0].printing.id, reverse); assert.equal(other.data.items[0].quantity, 7);
      assert.equal((await request(bob, { set: setId, ownership: 'wishlist' })).data.total, 0);
      assert.ok(!JSON.stringify(owned.data).includes('PRIVATE_'));
    });
    await t.test('responses are private and not cached across sessions or mixed between languages', async () => {
      const response = await request(alice);
      assert.match(response.headers.get('cache-control'), /private.*no-store/);
      assert.match(response.headers.get('vary'), /Cookie/i);
      assert.ok(response.data.items.every(item => item.language === 'en' && item.set_id === setId));
      const japanese = await request(alice, { set: japaneseSet, language: 'ja' });
      assert.equal(japanese.status, 200); assert.equal(japanese.data.total, 1);
      assert.ok(japanese.data.items.every(item => item.language === 'ja' && item.quantity === 0 && item.wishlist === false));
    });
    await t.test('missing FX leaves every eligible printing visible but unranked', async () => {
      await sql`DELETE FROM price_fx_rates WHERE currency='USD'`;
      const response = await request(alice);
      assert.equal(response.status, 200); assert.equal(response.data.total, 7);
      assert.equal(response.data.coverage.priced_printings, 0); assert.equal(response.data.coverage.unpriced_printings, 7);
      assert.ok(response.data.items.every(item => item.price === null && item.rank === null));
      assert.equal((await sql`SELECT sum(quantity)::integer AS n FROM collection_entries WHERE user_id=${alice.id}`)[0].n, 5);
      assert.equal((await sql`SELECT count(*)::integer AS n FROM jobs WHERE user_id IN ${sql(users)}`)[0].n, 0);
    });
  } finally {
    try {
      if (users.length) await sql`DELETE FROM app_users WHERE id IN ${sql(users)}`;
      if (cards.length) {
        await sql`DELETE FROM printings WHERE card_id IN ${sql(cards)}`;
        await sql`DELETE FROM cards WHERE id IN ${sql(cards)}`;
      }
      if (sets.length) await sql`DELETE FROM card_sets WHERE id IN ${sql(sets)}`;
    } finally {
      await sql`DELETE FROM price_fx_rates`;
      for (const rate of savedRates) await sql`INSERT INTO price_fx_rates ${sql(rate, 'currency', 'aud_rate', 'rate_date', 'fetched_at')}`;
      await sql.end();
    }
  }
});
