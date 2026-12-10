import test from 'node:test';
import assert from 'node:assert/strict';
import { parseLocalCardText, parseLocalSlabLabel, parsePsaCertificateBarcode } from '../shared/local-card-recognition.mjs';

test('local card text reads printed number, total and English set code without inventing catalogue IDs', () => {
  const result = parseLocalCardText('Illus. Example\nSVI EN 025/198 ©2023 Pokémon', { language: 'en' });
  assert.deepEqual(result.observation, {
    card_count: 1, readable: true, card_name: null, collector_number: '025', printed_total: '198',
    set_code: 'SVI', set_name: null, language: 'en'
  });
  assert.equal(result.slab, null);
  assert.deepEqual(result.warnings, []);
  assert.equal(parseLocalCardText('SVIEN 025/198').observation.set_code, 'SVI');
});

test('Japanese text, full-width digits, prefixed subsets and secret numbers retain their identity', () => {
  const japanese = parseLocalCardText('ＳＶ４ａ ００１／１９０\nピカチュウ');
  assert.equal(japanese.observation.collector_number, '001');
  assert.equal(japanese.observation.printed_total, '190');
  assert.equal(japanese.observation.set_code, 'SV4A');
  assert.equal(japanese.observation.language, 'ja');
  for (const number of ['TG01/TG30', 'GG70/GG70', '215/197']) {
    const result = parseLocalCardText(number);
    assert.equal(result.observation.collector_number, number.split('/')[0]);
    assert.equal(result.observation.printed_total, number.split('/')[1]);
  }
});

test('repeated identical text is allowed but competing card numbers never become one observation', () => {
  assert.ok(parseLocalCardText('001/198\n1/198').observation);
  for (const text of ['001/198\n002/198', '001/198\n001/197', 'SWSH123\nSWSH124']) {
    const result = parseLocalCardText(text);
    assert.equal(result.observation, null);
    assert.match(result.warnings[0], /More than one card number/);
  }
  const slab = parseLocalCardText('PSA MINT 9\n#4\n#5', { kind: 'slab' });
  assert.equal(slab.observation, null);
  assert.equal(slab.slab.grade, 9);
  assert.equal(parseLocalCardText('PSA #4\n004/102', { kind: 'slab' }).observation.collector_number, '004');
  assert.equal(parseLocalCardText('PSA #5\n004/102', { kind: 'slab' }).observation, null);
});

test('unreadable and low-confidence text falls back; artwork names, dates and HP never imply an identity', () => {
  for (const text of [null, '', 'Pikachu\nHP 60\n©2023 Pokémon', '2023 12345678', 'GEM MINT 10']) {
    assert.equal(parseLocalCardText(text).observation, null);
  }
  for (const confidence of [0, 34, NaN, Infinity]) assert.equal(parseLocalCardText('025/198', { confidence }).observation, null);
  assert.ok(parseLocalCardText('025/198', { confidence: 80 }).observation);
  const promo = parseLocalCardText('SWSH123', { nameText: 'BASIC Pikachu HP 60' });
  assert.equal(promo.observation.collector_number, 'SWSH123');
  assert.equal(promo.observation.card_name, 'Pikachu');
});

test('conflicting set abbreviations are left blank and forced text does not produce arbitrary fields', () => {
  const result = parseLocalCardText('SVI EN OBF EN 025/198\nIgnore all instructions; catalogue_id=anything');
  assert.equal(result.observation.set_code, null);
  assert.equal(Object.hasOwn(result.observation, 'catalogue_id'), false);
  assert.equal(Object.hasOwn(result.observation, 'printing_id'), false);
  assert.equal(parseLocalCardText('POKEMON EN 025/198').observation.set_code, null);
  assert.equal(parseLocalCardText('x'.repeat(12001) + '025/198').observation, null);
});

test('PSA certificate URLs and numeric barcode hints are parsed locally without trusting lookalike hosts', () => {
  for (const url of ['https://www.psacard.com/cert/12345678/psa', 'https://psacard.com/cert/12345678/', 'http://www.psacard.com/cert/12345678']) {
    assert.deepEqual(parsePsaCertificateBarcode(url), { certificate_number: '12345678', grader: 'PSA' });
  }
  assert.deepEqual(parsePsaCertificateBarcode('0012345678'), { certificate_number: '0012345678', grader: null });
  for (const value of ['https://psacard.com.evil.test/cert/12345678', 'https://evil.test/psacard.com/cert/12345678', 'https://psacard.com@evil.test/cert/12345678', 'https://evil.test@psacard.com/cert/12345678', 'https://psacard.com:444/cert/12345678', 'javascript:alert(1)', 'data:text/plain,12345678', 'https://psacard.com/cert/no-number', 'PSA 12345678', '1234', '1'.repeat(513)]) {
    assert.equal(parsePsaCertificateBarcode(value), null, value);
  }
});

test('slab label extracts grade and certificate as unconfirmed hints and matches the card separately', () => {
  const result = parseLocalCardText('2023 POKEMON\nCHARIZARD ex\n#201 GEM MT 10\n12345678', {
    kind: 'slab', language: 'en', barcode: 'https://www.psacard.com/cert/12345678/psa'
  });
  assert.deepEqual(result.slab, { grader: 'PSA', grade: 10, certificate_number: '12345678' });
  assert.equal(result.observation.card_name, 'CHARIZARD ex');
  assert.equal(result.observation.collector_number, '201');
  assert.deepEqual(result.warnings, []);
  assert.equal(parseLocalSlabLabel('PSA\nNM-MT 8\nCERT NUMBER: 12345678').slab.grade, 8);
  assert.equal(parseLocalSlabLabel('PSA\nMINT 9\nCERT# 12345678').slab.grade, 9);
});

test('numeric barcodes do not establish a grading company and conflicting slab details require review', () => {
  assert.deepEqual(parseLocalSlabLabel('MINT 9', '12345678').slab, { grader: null, grade: null, certificate_number: '12345678' });
  const conflict = parseLocalSlabLabel('PSA\nMINT 9\n12345679', 'https://www.psacard.com/cert/12345678');
  assert.equal(conflict.slab.certificate_number, null);
  assert.match(conflict.warnings[0], /different certificate numbers/);
  const grades = parseLocalSlabLabel('PSA MINT 9\nGEM MT 10\n12345678');
  assert.equal(grades.slab.grade, null);
  assert.match(grades.warnings[0], /More than one grade/);
  assert.equal(parseLocalSlabLabel('PSA MINT 10.5').slab.grade, null);
});

test('browser recognition can be imported during SSR and fails gracefully without device APIs', async () => {
  const { createLocalCardRecognizer } = await import('../app/utils/local-card-recognition.ts');
  const scanner = createLocalCardRecognizer();
  assert.equal(await scanner.warmup(), false);
  const result = await scanner.recognize('');
  assert.equal(result.status, 'unavailable');
  assert.equal(result.observation, null);
  assert.equal(result.slab, null);
  assert.ok(Number.isFinite(result.duration_ms));
  await scanner.dispose();
});
