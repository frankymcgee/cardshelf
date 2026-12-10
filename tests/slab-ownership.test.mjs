import test from 'node:test';
import assert from 'node:assert/strict';
import { slabInput, slabCreationHash, slabSameDetails, slabRemovalInput } from '../lib/slab-ownership-logic.mjs';
const input = { request_id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', printing_id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
  grader: 'PSA', grade: 10, certificate_number: '0012345678', notes: 'Stored securely', confirm: true };
test('slab identity preserves leading zeroes and normalises certificate separators', () => {
  const data = slabInput({ ...input, certificate_number: ' 00-1234 5678 ', notes: '  Stored securely  ' });
  assert.equal(data.certificate_number, '0012345678'); assert.equal(data.notes, 'Stored securely');
  assert.equal(slabCreationHash(data), slabCreationHash(slabInput(input)));
  assert.notEqual(slabCreationHash(data), slabCreationHash(slabInput({ ...input, grade: 9 })));
});
test('PSA grades accept supported half-grades and reject fake values and coerced text', () => {
  for (const grade of [1, 1.5, 8, 8.5, 9, 10]) assert.equal(slabInput({ ...input, grade }).grade, grade);
  for (const grade of [0, -1, 10.5, 9.5, 8.25, Infinity, NaN, '10', null]) assert.throws(() => slabInput({ ...input, grade }), { status: 400 });
});
test('slab forms cannot inject ownership counts, another owner, prices or arbitrary certificate URLs', () => {
  for (const change of [{ user_id: input.request_id }, { quantity: 2 }, { price: 50 }, { revision: 1 }, { grade_verified: true }])
    assert.throws(() => slabInput({ ...input, ...change }), { status: 400 });
  for (const change of [{ grader: 'BGS' }, { certificate_number: 'https://psacard.com/cert/12345678' }, { certificate_number: '12345' },
    { certificate_number: '1234567890123' }, { certificate_number: '<script>' }, { confirm: false }, { notes: 'x'.repeat(2001) }])
    assert.throws(() => slabInput({ ...input, ...change }), { status: 400 });
});
test('edit and removal require revisions; creation retries have a stable details fingerprint', () => {
  const { request_id, ...fields } = input;
  const data = slabInput({ ...fields, revision: 4 }, { update: true });
  assert.equal(data.revision, 4); assert.equal(slabSameDetails({ ...data, grade: '10.0' }, data), true);
  assert.equal(slabSameDetails({ ...data, notes: 'Changed' }, data), false);
  assert.throws(() => slabInput(fields, { update: true }), { status: 400 });
  assert.throws(() => slabRemovalInput({ revision: 0, confirm: true }), { status: 400 });
  assert.throws(() => slabRemovalInput({ revision: 4, confirm: true, printing_id: input.printing_id }), { status: 400 });
  assert.deepEqual(slabRemovalInput({ revision: 4, confirm: true }), { revision: 4 });
});
