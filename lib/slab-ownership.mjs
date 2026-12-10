import { db, collectionLock, audit } from './db.mjs';
import { ensure } from './errors.mjs';
import * as v from './validate.mjs';
import { membershipState } from './membership.mjs';
import { requirePrintingGame } from './game-access.mjs';
import { slabInput, slabCreationHash, slabSameDetails, slabRemovalInput } from './slab-ownership-logic.mjs';

function publicSlab(row) {
  const { creation_hash, user_id, ...slab } = row;
  return { ...slab, grade: Number(row.grade), removed: !!row.removed_at };
}
async function requireSlabAccess(sql, userId, printingId) {
  const { access } = await membershipState(userId, sql);
  ensure(access.features.some(f => f.code === 'collection'), 403, 'Adding or editing slabs needs collection access. Review your membership.');
  await requirePrintingGame(sql, userId, printingId);
  const [printing] = await sql`SELECT id FROM printings WHERE id=${printingId} AND catalogue_available`;
  ensure(printing, 400, 'Choose an available printing from the catalogue.');
}
async function slabRow(sql, userId, id) {
  const [row] = await sql`SELECT cs.*,p.label AS printing_label,p.key AS printing_key,c.id AS card_id,c.name,c.local_id,c.image_url,c.game,c.language,c.set_id,s.name AS set_name
    FROM collection_slabs cs JOIN printings p ON p.id=cs.printing_id JOIN cards c ON c.id=p.card_id JOIN card_sets s ON s.id=c.set_id
    WHERE cs.user_id=${userId} AND cs.id=${id}`;
  ensure(row, 404, 'Slab not found.');
  return publicSlab(row);
}
async function uniqueCertificate(sql, userId, data, except = null) {
  const rows = await sql`SELECT id FROM collection_slabs WHERE user_id=${userId} AND grader=${data.grader}
    AND certificate_number=${data.certificate_number} AND removed_at IS NULL ${except ? sql`AND id<>${except}` : sql``} LIMIT 1`;
  ensure(!rows.length, 409, 'You already own a slab with this PSA certificate number. Open My slabs to review it.');
}
export async function listSlabs(userId, input = {}, sql = db()) {
  const pageText = String(input.page ?? '1');
  ensure(/^[1-9][0-9]{0,5}$/.test(pageText), 400, 'Choose a valid page.');
  const page = Number(pageText), limit = 24;
  const printing = input.printing_id ? v.uuid(input.printing_id, 'Printing') : null;
  const predicate = sql`cs.user_id=${userId} AND cs.removed_at IS NULL ${printing ? sql`AND cs.printing_id=${printing}` : sql``}`;
  const [count] = await sql`SELECT count(*)::integer AS total FROM collection_slabs cs WHERE ${predicate}`;
  const rows = await sql`SELECT cs.*,p.label AS printing_label,p.key AS printing_key,c.id AS card_id,c.name,c.local_id,c.image_url,c.game,c.language,c.set_id,s.name AS set_name
    FROM collection_slabs cs JOIN printings p ON p.id=cs.printing_id JOIN cards c ON c.id=p.card_id JOIN card_sets s ON s.id=c.set_id
    WHERE ${predicate} ORDER BY cs.created_at DESC,cs.id LIMIT ${limit} OFFSET ${(page - 1) * limit}`;
  return { items: rows.map(publicSlab), total: count.total, page, limit };
}
export async function getSlab(userId, idInput, sql = db()) { return slabRow(sql, userId, v.uuid(idInput, 'Slab')); }
export async function createSlab(userId, input) {
  const data = slabInput(input), hash = slabCreationHash(data);
  return db().begin(async sql => {
    await collectionLock(sql, userId);
    const [prior] = await sql`SELECT * FROM collection_slabs WHERE id=${data.request_id}`;
    if (prior) {
      ensure(prior.user_id === userId && prior.creation_hash === hash, 409, 'This request ID was already used for different slab details.');
      return slabRow(sql, userId, prior.id);
    }
    await requireSlabAccess(sql, userId, data.printing_id);
    await uniqueCertificate(sql, userId, data);
    const inserted = await sql`INSERT INTO collection_slabs(id,user_id,printing_id,grader,grade,certificate_number,notes,creation_hash)
      VALUES(${data.request_id},${userId},${data.printing_id},${data.grader},${data.grade},${data.certificate_number},${data.notes},${hash})
      ON CONFLICT (id) DO NOTHING RETURNING id`;
    ensure(inserted.length, 409, 'This request ID was already used for a slab.');
    await audit(sql, userId, 'slabs.created', { slab_id: data.request_id, printing_id: data.printing_id });
    return slabRow(sql, userId, data.request_id);
  });
}
export async function updateSlab(userId, idInput, input) {
  const id = v.uuid(idInput, 'Slab'), data = slabInput(input, { update: true });
  return db().begin(async sql => {
    await collectionLock(sql, userId);
    const [old] = await sql`SELECT * FROM collection_slabs WHERE id=${id} AND user_id=${userId} FOR UPDATE`;
    ensure(old && !old.removed_at, 404, 'Slab not found.');
    await requirePrintingGame(sql, userId, old.printing_id);
    await requireSlabAccess(sql, userId, data.printing_id);
    // A retry after a lost successful response is a no-op, never a second edit.
    if (old.revision === data.revision + 1 && slabSameDetails(old, data)) return slabRow(sql, userId, id);
    ensure(old.revision === data.revision, 409, 'This slab changed. Reload its details before saving.');
    await uniqueCertificate(sql, userId, data, id);
    await sql`UPDATE collection_slabs SET printing_id=${data.printing_id},grader=${data.grader},grade=${data.grade},certificate_number=${data.certificate_number},
      notes=${data.notes},revision=revision+1,updated_at=now() WHERE id=${id}`;
    await audit(sql, userId, 'slabs.updated', { slab_id: id, printing_id: data.printing_id });
    return slabRow(sql, userId, id);
  });
}
export async function removeSlab(userId, idInput, input) {
  const id = v.uuid(idInput, 'Slab'), data = slabRemovalInput(input);
  return db().begin(async sql => {
    await collectionLock(sql, userId);
    const [old] = await sql`SELECT * FROM collection_slabs WHERE id=${id} AND user_id=${userId} FOR UPDATE`;
    ensure(old, 404, 'Slab not found.');
    if (old.removed_at) return { id, removed: true };
    ensure(old.revision === data.revision, 409, 'This slab changed. Reload its details before removing it.');
    // Existing ownership can be read or removed even after membership expiry.
    await sql`UPDATE collection_slabs SET removed_at=now(),updated_at=now(),revision=revision+1 WHERE id=${id}`;
    await audit(sql, userId, 'slabs.removed', { slab_id: id });
    return { id, removed: true };
  });
}
