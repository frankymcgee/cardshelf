import { createHash } from 'node:crypto';
import { ensure } from './errors.mjs';
import * as v from './validate.mjs';

export function slabInput(input, { update = false } = {}) {
  const o = v.object(input);
  const keys = ['printing_id', 'grader', 'grade', 'certificate_number', 'notes', 'confirm', update ? 'revision' : 'request_id'];
  ensure(Object.keys(o).every(key => keys.includes(key)), 400, 'Unsupported slab field.');
  ensure(o.confirm === true, 400, 'Confirm the card, printing, grade and certificate before saving.');
  const certificate = v.text(o.certificate_number, 'Certificate number', 6, 24).replace(/[\s-]/g, '');
  ensure(/^[0-9]{6,12}$/.test(certificate), 400, 'Enter the 6–12 digit PSA certificate number.');
  ensure(typeof o.grade === 'number' && Number.isFinite(o.grade) && o.grade >= 1 && o.grade <= 10 && Number.isInteger(o.grade * 2) && o.grade !== 9.5,
    400, 'Choose a PSA grade from 1 to 10. Half grades are available below 9.');
  const data = { printing_id: v.uuid(o.printing_id, 'Printing'), grader: v.oneOf(o.grader, 'Grader', ['PSA']),
    grade: o.grade, certificate_number: certificate, notes: v.text(o.notes ?? '', 'Notes') };
  return update ? { ...data, revision: v.integer(o.revision, 'Revision', 1, Number.MAX_SAFE_INTEGER) }
    : { ...data, request_id: v.uuid(o.request_id, 'Request ID') };
}
export function slabCreationHash(data) {
  return createHash('sha256').update(JSON.stringify({ printing_id: data.printing_id, grader: data.grader,
    grade: data.grade, certificate_number: data.certificate_number, notes: data.notes })).digest('hex');
}
export function slabSameDetails(row, data) {
  return ['printing_id', 'grader', 'certificate_number', 'notes'].every(key => row[key] === data[key]) && Number(row.grade) === data.grade;
}
export function slabRemovalInput(input) {
  const o = v.object(input);
  ensure(Object.keys(o).every(key => ['revision', 'confirm'].includes(key)), 400, 'Unsupported slab removal field.');
  ensure(o.confirm === true, 400, 'Confirm removal of this slab from your ownership records.');
  return { revision: v.integer(o.revision, 'Revision', 1, Number.MAX_SAFE_INTEGER) };
}
