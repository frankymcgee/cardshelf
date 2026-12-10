import { ensure } from './errors.mjs';
import * as v from './validate.mjs';
import { gameFromCardId } from '../shared/games.mjs';
import { displayPrice, quoteForPrinting } from './price-logic.mjs';

export const TOP_PULLS_MAX_PRINTINGS = 5000;
const ownershipModes = ['all', 'owned', 'missing', 'wishlist'];
const numberOrder = new Intl.Collator('en', { numeric: true, sensitivity: 'base' });

function pageNumber(value, label, fallback, max) {
  const input = value ?? fallback;
  // Repeated query parameters arrive as arrays; never coerce them into a number.
  ensure(typeof input === 'number' || (typeof input === 'string' && /^\d+$/.test(input)), 400,
    `${label} must be an integer.`);
  return v.integer(Number(input), label, 1, max);
}

export function topPullsInput(query = {}) {
  const o = v.object(query);
  ensure(Object.keys(o).every(key => ['set', 'game', 'language', 'ownership', 'page', 'limit', 'sort'].includes(key)),
    400, 'Unsupported Top Pulls filter.');
  ensure(typeof o.set === 'string' && o.set.trim(), 400, 'Choose a Pokémon set to view Top Pulls.');
  const set = v.cardId(o.set);
  const game = v.oneOf(o.game ?? 'pokemon', 'Top Pulls card game', ['pokemon']);
  ensure(gameFromCardId(set) === game, 400, 'Choose a Pokémon set to view Top Pulls.');
  const language = v.language(o.language ?? set.split(':')[0]);
  ensure(set.startsWith(language + ':'), 400, 'The set does not match the selected language.');
  return { set, game, language,
    ownership: v.oneOf(o.ownership ?? 'all', 'Ownership', ownershipModes),
    page: pageNumber(o.page, 'Page', 1, TOP_PULLS_MAX_PRINTINGS),
    limit: pageNumber(o.limit, 'Page size', 20, 60),
    sort: v.oneOf(o.sort ?? 'raw', 'Top Pulls sort order', ['raw']) };
}

/** Read access follows the existing membership feature grants, not managed-game write limits. */
export function topPullsAccess(access, ownership = 'all') {
  const features = Array.isArray(access?.features) ? access.features : [];
  const can = code => access?.allowed === true && features.some(feature => feature?.code === code);
  ensure(can('prices'), 403,
    'Top Pulls needs an active membership with prices. Open Membership to review your access.');
  const collectionAvailable = can('collection');
  ensure(ownership === 'all' || collectionAvailable, 403,
    'Ownership filters need an active membership with collection tracking.');
  return collectionAvailable;
}

function currentExactPrice(row, rates, now) {
  const quotes = Array.isArray(row.quotes)
    ? row.quotes.filter(quote => quote && typeof quote === 'object' && !Array.isArray(quote)) : [];
  const quote = quoteForPrinting(row, quotes);
  if (!quote || quote.approximate === true || quote.mapping_confirmed === false || quote.fetch_error === true
    || quote.stale === true || quote.refresh_failed === true
    || (quote.received_at != null && !Number.isFinite(Date.parse(quote.received_at)))) return null;
  const price = displayPrice(quote, row, rates, now);
  if (!price || price.stale || price.fetch_error || price.retained === true || !Number.isFinite(price.aud)) return null;
  return { ...price, approximate: false };
}

function stableOrder(a, b) {
  return numberOrder.compare(a.local_id, b.local_id)
    || a.id.localeCompare(b.id, 'en')
    || a.printing.key.localeCompare(b.printing.key, 'en')
    || a.printing.id.localeCompare(b.printing.id, 'en');
}

/** Rank the complete bounded set before applying ownership or pagination. No approximate guides enter this list. */
export function topPullsResult(set, rows, rates, input, { collectionAvailable = false, now = Date.now() } = {}) {
  ensure(Array.isArray(rows) && rows.length <= TOP_PULLS_MAX_PRINTINGS, 422,
    `Top Pulls supports up to ${TOP_PULLS_MAX_PRINTINGS} printings in one set.`);
  ensure(input.ownership === 'all' || collectionAvailable, 403,
    'Ownership filters need an active membership with collection tracking.');
  const validRates = Array.isArray(rates) ? rates.filter(rate => rate && typeof rate === 'object') : [];
  const coverage = { total_printings: 0, eligible_printings: 0, priced_printings: 0,
    unpriced_printings: 0, excluded_printings: 0, unconfirmed_printings: 0 };
  const eligible = [];
  for (const row of rows) {
    if (row.catalogue_available === false) continue;
    coverage.total_printings++;
    if (['promo', 'product_exclusive'].includes(row.distribution)) { coverage.excluded_printings++; continue; }
    // A finish or a price is not evidence that a printing can be pulled from this set.
    if (row.distribution !== 'regular') { coverage.unconfirmed_printings++; continue; }
    coverage.eligible_printings++;
    const price = currentExactPrice(row, validRates, now);
    if (price) coverage.priced_printings++; else coverage.unpriced_printings++;
    const quantity = Number(row.quantity);
    eligible.push({ id: row.card_id, name: row.name, local_id: row.local_id, rarity: row.rarity,
      image_url: row.image_url, game: row.game, language: row.language, set_id: row.set_id, set_name: set.name,
      printing: { id: row.printing_id, key: row.key, label: row.label, distribution: row.distribution },
      price, rank: /** @type {number | null} */ (null),
      ...(collectionAvailable ? { quantity: Number.isSafeInteger(quantity) && quantity > 0 ? quantity : 0,
        wishlist: row.wishlist === true } : {}) });
  }
  eligible.sort((a, b) => {
    if (a.price && b.price) return b.price.aud - a.price.aud || stableOrder(a, b);
    if (a.price) return -1;
    if (b.price) return 1;
    return stableOrder(a, b);
  });
  // Rank refers to the whole set, so moving between pages or ownership filters never changes it.
  for (let i = 0; i < eligible.length; i++) if (eligible[i].price) eligible[i].rank = i + 1;
  const filtered = eligible.filter(item => input.ownership === 'all'
    || (input.ownership === 'owned' && item.quantity > 0)
    || (input.ownership === 'missing' && item.quantity === 0)
    || (input.ownership === 'wishlist' && item.wishlist));
  const offset = (input.page - 1) * input.limit;
  return { set, items: filtered.slice(offset, offset + input.limit), coverage, total: filtered.length,
    page: input.page, limit: input.limit, sort: 'raw', graded_available: false, collection_available: collectionAvailable };
}
