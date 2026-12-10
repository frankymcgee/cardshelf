// Synthetic catalogue + disposable database only. No recognition or price provider is contacted.
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import postgres from 'postgres';
import { hashPassword, randomToken, digest } from '../../lib/security.mjs';
const base = process.env.TEST_BASE_URL, database = process.env.DATABASE_URL;
if (process.env.ALLOW_TEST_DATABASE !== 'yes' || !base || !new URL(database || 'http://invalid').pathname.endsWith('_test')) throw new Error('Use a disposable _test database only.');
const sql = postgres(database, { max: 4 }), origin = process.env.APP_ORIGIN || base;
await test('PSA slab ownership keeps exact printings, certificates and raw holdings separate', async t => {
  const suffix = randomUUID().replaceAll('-', ''), users = [randomUUID(), randomUUID(), randomUUID()], tokens = users.map(() => randomToken());
  const set = 'en:slab-' + suffix, card = set + '-001', ids = [], controls = await sql`SELECT * FROM stripe_billing_controls`;
  let normal, holo, owned, initial;
  async function request(path, { method = 'GET', body, user = 0, headers = {} } = {}) {
    const response = await fetch(base + path, { method, redirect: 'manual', headers: { Origin: origin, 'X-Requested-With': 'cardshelf',
      ...(user === null ? {} : { Cookie: 'cardshelf_session=' + tokens[user] }), ...(body === undefined ? {} : { 'Content-Type': 'application/json' }), ...headers },
      body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: response.status, data: await response.json(), headers: response.headers };
  }
  function payload(extra = {}) { const request_id = randomUUID(); ids.push(request_id); return { request_id, printing_id: holo, grader: 'PSA', grade: 10, certificate_number: '0012345678', notes: 'Personal slab notes', confirm: true, ...extra }; }
  const raw = () => sql`SELECT * FROM collection_entries WHERE user_id=${users[0]} AND printing_id=${normal}`;
  try {
    const hash = await hashPassword('Slab fixture password 123');
    for (const [index, id] of users.entries()) {
      await sql`INSERT INTO app_users(id,email,name,password_hash) VALUES(${id},${'slab-' + suffix + '-' + index + '@example.test'},'Slab fixture',${hash})`;
      await sql`INSERT INTO sessions(token_hash,user_id,expires_at) VALUES(${digest(tokens[index])},${id},now()+interval '1 hour')`;
      await sql`INSERT INTO account_tier_overrides(user_id,tier,reason) VALUES(${id},'complimentary','Slab fixture')`;
    }
    await sql`INSERT INTO card_sets(id,provider_id,language,game,name) VALUES(${set},${'slab-' + suffix},'en','pokemon','Slab fixture set')`;
    await sql`INSERT INTO cards(id,provider_id,set_id,language,game,local_id,name) VALUES(${card},${'slab-' + suffix + '-001'},${set},'en','pokemon','001','Slab fixture Pikachu')`;
    [normal, holo] = await Promise.all(['normal', 'holo'].map(async key => (await sql`INSERT INTO printings(card_id,key,label,source) VALUES(${card},${key},${key === 'holo' ? 'Holo' : 'Normal'},'tcgdex') RETURNING id`)[0].id));
    await sql`INSERT INTO collection_entries(user_id,printing_id,condition,quantity,notes,wishlist) VALUES(${users[0]},${normal},'NM',3,'Raw notes',true)`;
    initial = await raw();
    await t.test('requests enforce sessions, origin, body limits and field validation', async () => {
      const body = payload();
      assert.equal((await request('/api/slabs', { method: 'POST', body, user: null })).status, 401);
      assert.equal((await request('/api/slabs', { method: 'POST', body, headers: { Origin: 'https://evil.test' } })).status, 403);
      assert.equal((await request('/api/slabs', { method: 'POST', body, headers: { 'Content-Type': 'text/plain' } })).status, 415);
      assert.equal((await request('/api/slabs', { method: 'POST', body: { ...body, notes: 'x'.repeat(17000) } })).status, 413);
      for (const change of [{ user_id: users[1] }, { quantity: 5 }, { grade: 9.5 }, { certificate_number: 'not-a-cert' }, { printing_id: randomUUID() }])
        assert.ok([400, 404].includes((await request('/api/slabs', { method: 'POST', body: { ...body, ...change } })).status));
    });
    let original;
    await t.test('concurrent same-request retries save one exact slab without changing raw ownership', async () => {
      original = payload();
      const responses = await Promise.all([1, 2].map(() => request('/api/slabs', { method: 'POST', body: original })));
      for (const response of responses) { assert.equal(response.status, 200, JSON.stringify(response.data)); assert.equal(response.data.grade, 10); assert.equal(response.data.printing_id, holo); assert.equal(response.data.certificate_number, '0012345678'); assert.match(response.headers.get('cache-control'), /no-store/); }
      owned = responses[0].data; assert.equal(owned.id, original.request_id); assert.equal(owned.revision, 1);
      const list = await request('/api/slabs'); assert.equal(list.data.total, 1); assert.equal(list.data.items[0].printing_label, 'Holo');
      assert.equal(list.data.items[0].creation_hash, undefined); assert.equal(list.data.items[0].user_id, undefined);
      assert.deepEqual(await raw(), initial); assert.equal((await sql`SELECT * FROM collection_entries WHERE user_id=${users[0]} AND printing_id=${holo}`).length, 0);
    });
    await t.test('duplicate certificate is owner-scoped, and a reused request cannot change details', async () => {
      assert.equal((await request('/api/slabs', { method: 'POST', body: payload() })).status, 409);
      assert.equal((await request('/api/slabs', { method: 'POST', body: { ...original, grade: 9 } })).status, 409);
      const other = await request('/api/slabs', { method: 'POST', body: payload(), user: 1 }); assert.equal(other.status, 200);
      assert.equal((await request('/api/slabs/' + owned.id, { user: 1 })).status, 404);
      assert.equal((await request('/api/slabs', { user: 1 })).data.total, 1);
      assert.equal((await request('/api/slabs?printing_id=' + normal)).data.total, 0);
      assert.equal((await request('/api/slabs?printing_id=' + holo)).data.total, 1);
      assert.equal((await request('/api/slabs?page=0')).status, 400);
    });
    await t.test('revisioned edits handle retry and prevent foreign edits or stale overwrites', async () => {
      const { request_id, ...fields } = original, body = { ...fields, grade: 9, revision: owned.revision };
      assert.equal((await request('/api/slabs/' + owned.id, { method: 'PATCH', body, user: 1 })).status, 404);
      const updated = await request('/api/slabs/' + owned.id, { method: 'PATCH', body }); assert.equal(updated.status, 200); assert.equal(updated.data.grade, 9); assert.equal(updated.data.revision, 2);
      const retry = await request('/api/slabs/' + owned.id, { method: 'PATCH', body }); assert.equal(retry.status, 200); assert.equal(retry.data.revision, 2);
      assert.equal((await request('/api/slabs/' + owned.id, { method: 'PATCH', body: { ...body, grade: 8 } })).status, 409);
      owned = updated.data;
      assert.equal((await request('/api/slabs', { method: 'POST', body: payload({ certificate_number: '87654321' }) })).status, 200);
      assert.equal((await request('/api/slabs/' + owned.id, { method: 'PATCH', body: { ...body, revision: owned.revision, certificate_number: '87654321' } })).status, 409);
      assert.deepEqual(await raw(), initial);
    });
    await t.test('removal is revisioned, owner-only, retryable and cannot be reversed by a late create retry', async () => {
      assert.equal((await request('/api/slabs/' + owned.id + '/remove', { method: 'POST', body: { revision: 1, confirm: true } })).status, 409);
      assert.equal((await request('/api/slabs/' + owned.id + '/remove', { method: 'POST', user: 1, body: { revision: owned.revision, confirm: true } })).status, 404);
      for (let n = 0; n < 2; n++) assert.equal((await request('/api/slabs/' + owned.id + '/remove', { method: 'POST', body: { revision: owned.revision, confirm: true } })).status, 200);
      const retry = await request('/api/slabs', { method: 'POST', body: original }); assert.equal(retry.status, 200); assert.equal(retry.data.removed, true);
      assert.equal((await request('/api/slabs')).data.total, 1);
      assert.equal((await request('/api/slabs', { method: 'POST', body: payload() })).status, 200, 'Certificate can be re-added intentionally with a new request.');
      assert.equal((await request('/api/slabs')).data.total, 2); assert.deepEqual(await raw(), initial);
    });
    await t.test('expired membership blocks adds and edits but retains readable and removable holdings', async () => {
      const body = payload({ certificate_number: '77777777' }), created = await request('/api/slabs', { method: 'POST', body, user: 2 }); assert.equal(created.status, 200);
      await sql`DELETE FROM account_access_grants WHERE user_id=${users[2]}`;
      await sql`DELETE FROM account_tier_overrides WHERE user_id=${users[2]}`;
      await sql`INSERT INTO free_accounts(user_id) VALUES(${users[2]})`;
      await sql`DELETE FROM stripe_billing_controls`;
      await sql`INSERT INTO stripe_billing_controls(environment,subscriptions_enabled,enforcement_enabled) VALUES('production',false,true)`;
      assert.equal((await request('/api/slabs', { user: 2 })).status, 200);
      assert.equal((await request('/api/slabs', { method: 'POST', body: payload({ certificate_number: '77777778' }), user: 2 })).status, 403);
      const { request_id, ...fields } = body;
      assert.equal((await request('/api/slabs/' + created.data.id, { method: 'PATCH', body: { ...fields, grade: 8, revision: 1 }, user: 2 })).status, 403);
      assert.equal((await request('/api/slabs/' + created.data.id + '/remove', { method: 'POST', body: { revision: 1, confirm: true }, user: 2 })).status, 200);
      assert.deepEqual(await raw(), initial);
    });
    await t.test('audit events omit label data and account deletion removes private slab receipts', async () => {
      const rows = await sql`SELECT detail FROM audit_log WHERE user_id=${users[0]} AND action LIKE 'slabs.%'`;
      assert.ok(rows.length); assert.ok(rows.every(r => !JSON.stringify(r.detail).includes('0012345678') && !JSON.stringify(r.detail).includes('Personal slab notes')));
      await sql`DELETE FROM app_users WHERE id=${users[0]}`;
      assert.equal((await sql`SELECT id FROM collection_slabs WHERE user_id=${users[0]}`).length, 0);
    });
  } finally {
    await sql`DELETE FROM stripe_billing_controls`; for (const control of controls) await sql`INSERT INTO stripe_billing_controls ${sql(control)}`;
    await sql`DELETE FROM app_users WHERE id IN ${sql(users)}`;
    await sql`DELETE FROM printings WHERE card_id=${card}`; await sql`DELETE FROM cards WHERE id=${card}`; await sql`DELETE FROM card_sets WHERE id=${set}`;
    await sql.end();
  }
});
