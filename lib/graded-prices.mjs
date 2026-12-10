/** @typedef {import('../shared/price-display.mjs').DisplayQuote} DisplayQuote */
const PSA_GRADES = /** @type {const} */ ([8, 9, 10]);

/**
 * Read-only comparison boundary for a future source with exact grader/grade data.
 * Current feeds provide raw estimates only. Missing graded observations must not
 * become prices, history, or portfolio value, including via raw-price multipliers.
 * Keep the selected raw estimate intact, including approximation and FX flags.
 * @param {DisplayQuote|null} raw
 * @returns {{raw: DisplayQuote|null, graded: Array<{
 *   grader: 'PSA', grade: 8|9|10, status: 'unavailable',
 *   reason: 'source_unavailable', quote: null, history: []
 * }>}}
 */
export function printingValueComparison(raw) {
  return {
    raw,
    graded: PSA_GRADES.map(grade => ({
      grader: 'PSA', grade, status: 'unavailable',
      reason: 'source_unavailable', quote: null, history: []
    }))
  };
}
