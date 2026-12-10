import { cardImageSources } from '../shared/card-images.mjs';
import { storeArtwork } from './game-provider.mjs';

const providers = new Map([
  ['assets.tcgdex.net', 'tcgdex'],
  ['www.pokemon.com', 'pokemon'],
  ['limitlesstcg.nyc3.cdn.digitaloceanspaces.com', 'limitless']
]);

// Process one card between catalogue jobs. The shared downloader rate-limits
// each host, rejects redirects and stores only safely decoded WebP artwork.
export async function cacheNextPokemonArtwork(sql, store = storeArtwork) {
  const [card] = await sql`SELECT id,game,language,set_id,local_id,image_url FROM cards
    WHERE game='pokemon' AND coalesce(image_url, '') NOT LIKE '/api/public/catalogue/artwork/%'
      AND (artwork_checked_at IS NULL OR artwork_checked_at < now()-interval '1 day')
    ORDER BY artwork_checked_at NULLS FIRST,id LIMIT 1`;
  if (!card) return;

  let localUrl = null;
  for (const { url } of cardImageSources(card, { low: false })) {
    if (!url.startsWith('https://')) continue;
    const provider = providers.get(new URL(url).hostname);
    if (!provider) continue;
    try {
      localUrl = await store(provider, url, url, 8000);
      break;
    } catch (error) {
      if (error.name === 'PostgresError') throw error;
    }
  }
  // Keep a working remote source while waiting for artwork and avoid
  // overwriting a newer source supplied by a concurrent set import.
  await sql`UPDATE cards SET image_url=coalesce(${localUrl},image_url),artwork_checked_at=now()
    WHERE id=${card.id} AND image_url IS NOT DISTINCT FROM ${card.image_url}`;
}
