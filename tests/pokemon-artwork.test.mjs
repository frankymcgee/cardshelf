import test from 'node:test';
import assert from 'node:assert/strict';
import { cacheNextPokemonArtwork } from '../lib/pokemon-artwork.mjs';
import { cardImageSources } from '../shared/card-images.mjs';

const card = {
  id: 'en:mee-001', game: 'pokemon', language: 'en', set_id: 'en:mee', local_id: '001',
  image_url: 'https://assets.tcgdex.net/en/me/mee/001/high.webp'
};
const local = '/api/public/catalogue/artwork/' + 'a'.repeat(64);
function database(candidate) {
  const calls = [];
  const sql = async (parts, ...values) => {
    calls.push({ query: parts.join('?'), values });
    return calls.length === 1 && candidate ? [candidate] : [];
  };
  return { sql, calls };
}

test('background artwork tries exact candidates and attaches the self-hosted copy', async () => {
  const { sql, calls } = database(card);
  const attempts = [];
  await cacheNextPokemonArtwork(sql, async (provider, id, url) => {
    attempts.push([provider, url]);
    assert.equal(id, url);
    if (provider === 'tcgdex') throw Error('Provider image unavailable');
    return local;
  });
  assert.deepEqual(attempts.map(([provider]) => provider), ['tcgdex', 'tcgdex', 'pokemon']);
  assert.deepEqual(calls[1].values, [local, card.id, card.image_url]);
  assert.match(calls[1].query, /image_url IS NOT DISTINCT FROM/);
  for (const low of [true, false]) {
    const rendered = cardImageSources({ ...card, image_url: local }, { low });
    assert.equal(rendered[0].url, local);
  }
});

test('a failed artwork download preserves the original URL and schedules a later retry', async () => {
  const { sql, calls } = database(card);
  await cacheNextPokemonArtwork(sql, async () => { throw Error('Provider image unavailable'); });
  assert.match(calls[0].query, /interval '1 day'/);
  assert.match(calls[1].query, /artwork_checked_at=now\(\)/);
  assert.deepEqual(calls[1].values, [null, card.id, card.image_url]);
});

test('a card without an approved artwork URL does not trigger a provider download', async () => {
  const { sql, calls } = database({ ...card, id: 'en:unknown-001', image_url: 'https://example.test/card.webp' });
  await cacheNextPokemonArtwork(sql, async () => assert.fail('Unexpected artwork download'));
  assert.equal(calls[1].values[0], null);
});
