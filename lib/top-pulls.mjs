import { db } from './db.mjs';
import { ensure } from './errors.mjs';
import { membershipState } from './membership.mjs';
import { TOP_PULLS_MAX_PRINTINGS, topPullsAccess, topPullsInput, topPullsResult } from './top-pulls-logic.mjs';

/** Cache-only set research: no provider requests, refresh jobs, or changes to collection records. */
export async function topPulls(userId, query = {}) {
  const input = topPullsInput(query);
  return db().begin('isolation level repeatable read, read only', async sql => {
    const { access } = await membershipState(userId, sql);
    const collectionAvailable = topPullsAccess(access, input.ownership);
    const [set] = await sql`SELECT s.id,s.provider_id,s.name,s.game,s.language,s.release_date,s.card_count,s.printed_total,
      (SELECT count(*)::integer FROM cards c WHERE c.set_id=s.id AND c.game=s.game AND c.language=s.language) AS imported_count
      FROM card_sets s WHERE s.id=${input.set}`;
    ensure(set, 404, 'Set not found in the local catalogue.');
    ensure(set.game === input.game && set.language === input.language, 400,
      'The set does not match the selected game and language.');
    const [rows, rates] = await Promise.all([
      sql`SELECT c.id AS card_id,c.name,c.local_id,c.rarity,c.image_url,c.game,c.language,c.set_id,
        p.id AS printing_id,p.key,p.label,p.source,p.distribution,p.catalogue_available,
        pc.quotes,pc.fetched_at,pc.last_error,
        ${collectionAvailable ? sql`coalesce(owned.quantity,0) AS quantity,coalesce(owned.wishlist,false) AS wishlist`
          : sql`0 AS quantity,false AS wishlist`}
        FROM cards c JOIN printings p ON p.card_id=c.id AND p.catalogue_available
        LEFT JOIN card_price_cache pc ON pc.card_id=c.id
        ${collectionAvailable ? sql`LEFT JOIN LATERAL (
          SELECT sum(e.quantity)::integer AS quantity,bool_or(e.wishlist) AS wishlist
          FROM collection_entries e WHERE e.user_id=${userId} AND e.printing_id=p.id
        ) owned ON true` : sql``}
        WHERE c.set_id=${input.set} AND c.game=${input.game} AND c.language=${input.language}
        LIMIT ${TOP_PULLS_MAX_PRINTINGS + 1}`,
      sql`SELECT currency,aud_rate,rate_date FROM price_fx_rates ORDER BY currency`
    ]);
    return topPullsResult(set, rows, rates, input, { collectionAvailable });
  });
}
