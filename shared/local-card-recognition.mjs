// OCR and barcodes provide hints, never catalogue IDs or confirmed ownership.
// Keep this parser usable in both the browser and tests without loading an OCR engine.
const MAX_TEXT_LENGTH = 12000;
const IDENTIFIER = '[A-Z]{0,5}\\d{1,4}';

function cleanText(value) {
  return typeof value === 'string'
    ? value.slice(0, MAX_TEXT_LENGTH).normalize('NFKC').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').replace(/\r\n?/g, '\n')
    : '';
}
function unique(values) { return [...new Set(values)]; }
function identifierKey(value) { return value.toUpperCase().replace(/(^|\/)([A-Z]*)0+(?=\d)/g, '$1$2'); }
function bounded(value) { return value ? value.trim().slice(0, 160) || null : null; }

/** Extract only the certificate from a known PSA URL; never follow scanned URLs. */
export function parsePsaCertificateBarcode(value) {
  const text = cleanText(value).trim();
  if (!text || text.length > 512) return null;
  if (/^\d{6,12}$/.test(text)) return { certificate_number: text, grader: null };
  let url;
  try { url = new URL(text); } catch { return null; }
  if (!['https:', 'http:'].includes(url.protocol) || !['psacard.com', 'www.psacard.com'].includes(url.hostname.toLowerCase()) || url.username || url.password || url.port) return null;
  const match = url.pathname.match(/^\/cert\/(\d{6,12})(?:\/psa)?\/?$/i);
  return match ? { certificate_number: match[1], grader: 'PSA' } : null;
}

function cardNumbers(text, kind) {
  const upper = text.toUpperCase();
  const fractions = [...upper.matchAll(new RegExp(`(?<![A-Z0-9])(${IDENTIFIER})\\s*/\\s*(${IDENTIFIER})(?![A-Z0-9])`, 'g'))]
    .map(match => `${match[1]}/${match[2]}`);
  const uniqueFractions = unique(fractions.map(identifierKey));
  if (uniqueFractions.length > 1) return { conflict: true, number: null, total: null };
  const hashNumbers = kind === 'slab'
    ? [...upper.matchAll(new RegExp(`(?:^|[\\s,;])#\\s*(${IDENTIFIER})(?![A-Z0-9/])`, 'g'))].map(match => match[1])
    : [];
  const promos = [...upper.matchAll(/\b((?:SWSH|SVP|SM|XY|BW)\d{1,4})\b/g)].map(match => match[1]);
  const standalone = unique([...hashNumbers, ...promos].map(identifierKey));
  if (uniqueFractions.length) {
    const [number, total] = fractions[0].split('/');
    if (standalone.some(value => value !== identifierKey(number))) return { conflict: true, number: null, total: null };
    return { conflict: false, number, total };
  }
  if (standalone.length > 1) return { conflict: true, number: null, total: null };
  return { conflict: false, number: standalone[0] ?? null, total: null };
}

function setCode(text) {
  const upper = text.toUpperCase();
  // English cards print an abbreviation beside their language. Japanese cards
  // use an alphanumeric set code; do not mistake arbitrary capitalised words for it.
  const languageCodes = [...upper.matchAll(/\b([A-Z][A-Z0-9-]{1,7})\s+(?:EN|JA|JP|JPN)\b/g)]
    .map(match => match[1]).filter(code => !['POKEMON', 'POKÉMON', 'PRINTED', 'MADE', 'PSA'].includes(code));
  // OCR occasionally joins the tiny English language marker to the set code.
  // Only recover that space immediately before a printed collector fraction.
  const joinedEnglish = [...upper.matchAll(/\b([A-Z]{2,5})EN\s+(?=[A-Z]{0,5}\d{1,4}\s*\/)/g)].map(match => match[1]);
  const japaneseCodes = [...upper.matchAll(/\b((?:SV|SM|XY|BW|CP|S)\d{1,2}[ABN]?|(?:SV|SM|XY|S)-P)\b/g)].map(match => match[1]);
  const codes = unique([...languageCodes, ...joinedEnglish, ...japaneseCodes]);
  return codes.length === 1 ? codes[0] : null;
}

function cardName(text, kind) {
  const lines = cleanText(text).split('\n').map(line => line.trim()).filter(Boolean);
  if (kind === 'slab') {
    const choices = lines.filter(line => !/\b(?:PSA|POK[EÉ]MON|PROFESSIONAL|AUTHENTICATOR|CERT(?:IFICATE)?|GEM|MINT|NM[ -]?MT|EX[ -]?MT|GRADE|HOLO|REVERSE|JAPANESE|ENGLISH)\b/i.test(line)
      && !/^\d{4}\b/.test(line) && !/^(?:#|\d)/.test(line) && !/[\/]/.test(line)
      && /[\p{L}]/u.test(line) && line.length <= 80);
    return choices.length === 1 ? bounded(choices[0]) : null;
  }
  // The caller supplies only the optional card-name crop, not body/rules text.
  const name = lines[0]?.replace(/^(?:BASIC|STAGE\s*[12]|TRAINER|SUPPORTER|ITEM|たね|[12]進化)\s*/i, '')
    .replace(/\s*(?:HP\s*\d+|\d+\s*HP).*$/i, '').trim();
  return name && name.length <= 80 && /[\p{L}]/u.test(name) ? bounded(name) : null;
}

export function parseLocalSlabLabel(text, barcode = null) {
  const label = cleanText(text);
  const code = parsePsaCertificateBarcode(barcode);
  const knownPsa = code?.grader === 'PSA' || /\bPSA\b|PROFESSIONAL\s+SPORTS\s+AUTHENTICATOR/i.test(label);
  const explicitlyLabelled = [...label.matchAll(/\b(?:CERT(?:IFICATE)?(?:\s*(?:NO\.?|NUMBER|#))?)\s*[:#-]?\s*(\d{6,12})\b/gi)].map(match => match[1]);
  const standaloneNumbers = label.split('\n').map(line => line.trim()).filter(line => /^\d{6,12}$/.test(line));
  const certificates = unique([...explicitlyLabelled, ...standaloneNumbers, ...(code ? [code.certificate_number] : [])]);
  const grades = unique([...label.matchAll(/\b(?:GEM[ -]*(?:MT|MINT)|MINT|NM[ -]*MT|NEAR[ -]*MINT|EX[ -]*(?:MT|MINT)|EXCELLENT|VERY[ -]*GOOD|GOOD|FAIR|POOR|GRADE|PSA)\s*[:#-]?\s*(10|[1-9](?:\.5)?)\b(?![\d.])/gi)]
    .map(match => Number(match[1])).filter(grade => grade <= 10 && grade !== 9.5));
  return {
    slab: {
      grader: knownPsa ? 'PSA' : null,
      grade: knownPsa && grades.length === 1 ? grades[0] : null,
      certificate_number: certificates.length === 1 ? certificates[0] : null
    },
    warnings: [
      ...(certificates.length > 1 ? ['The label and barcode show different certificate numbers. Enter the certificate shown on your slab.'] : []),
      ...(grades.length > 1 ? ['More than one grade was read. Check the grade on your slab.'] : [])
    ]
  };
}

/** Convert OCR text into the same bounded observations as the cloud provider. */
export function parseLocalCardText(value, { kind = 'card', language = 'unknown', barcode = null, nameText = null, confidence = null } = {}) {
  const text = cleanText(value);
  const numbers = cardNumbers(text, kind);
  const slabResult = kind === 'slab' ? parseLocalSlabLabel(text, barcode) : { slab: null, warnings: [] };
  const warnings = [...slabResult.warnings];
  if (numbers.conflict) warnings.push('More than one card number was read. Retake one card or use cloud recognition.');
  const confident = confidence === null || (Number.isFinite(confidence) && confidence >= 35);
  const observation = numbers.number && !numbers.conflict && confident ? {
    card_count: 1,
    readable: true,
    card_name: cardName(kind === 'slab' ? text : nameText, kind),
    collector_number: bounded(numbers.number),
    printed_total: bounded(numbers.total),
    set_code: setCode(text),
    set_name: null,
    language: ['en', 'ja'].includes(language) ? language
      : /[\u3040-\u30ff]|\bJAPANESE\b/i.test(text) ? 'ja' : 'unknown'
  } : null;
  return { observation, slab: slabResult.slab, warnings };
}
