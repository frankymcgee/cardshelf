ALTER TABLE catalogue_artwork DROP CONSTRAINT catalogue_artwork_provider_check;
ALTER TABLE catalogue_artwork ADD CONSTRAINT catalogue_artwork_provider_check
  CHECK (provider IN ('ygoprodeck','scryfall','tcgdex','pokemon','limitless'));

ALTER TABLE cards ADD COLUMN artwork_checked_at timestamptz;
CREATE INDEX cards_pokemon_artwork_due ON cards (artwork_checked_at NULLS FIRST, id)
  WHERE game = 'pokemon' AND coalesce(image_url, '') NOT LIKE '/api/public/catalogue/artwork/%';
