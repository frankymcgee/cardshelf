# Top Pulls and PSA comparisons

## Browse Top Pulls

Open **Collection → Top Pulls**, or choose a Pokémon set in **Cards & wishlist**
and follow its Top Pulls link. Select an imported English or Japanese set. Each
result represents one exact printing, so holo and reverse holo can have different
values, ownership and wishlist status.

The list ranks confirmed regular set printings by usable cached raw market prices
in AUD. Rankings use a fresh matching quote and a usable exchange rate. Stale,
retained, failed, unmatched and approximate guide values do not set the ranking.
Unpriced regular printings remain browsable after the ranked results. Selecting
Owned, Missing or Wishlist filters the existing set ranking rather than assigning
a new rank to a different card pool.

Coverage reports how many printings are eligible, priced, unpriced, excluded or
unconfirmed. Confirmed promos and product exclusives are excluded. Unconfirmed
distribution stays outside the pull list until the existing sourced rules or an
administrator's evidence-backed correction confirms it. This does not remove
those cards from the normal catalogue or the user's collection.

Existing automatic distribution evidence covers English printings. Japanese sets
can be selected, but may have no eligible pulls until existing or manually sourced
distribution evidence confirms their regular printings.

The current release works at set level. It does not predict a particular pack's
contents, identify pack wrappers or publish pull probabilities. Set membership
and regular distribution provide the eligibility basis; mixed-set products and
guaranteed box promos need separate product composition when added later.

## Raw and PSA comparison

Private and public card-price panels show **Raw**, **PSA 8**, **PSA 9** and **PSA 10**
for the selected printing. Raw prices retain their existing source, currency,
exchange-rate, approximation and freshness information. Selecting another finish
updates the comparison to that exact printing.

No PSA pricing source is connected in this release. Each PSA value is `null` with
an explicit `source_unavailable` reason; the interface displays **Price
unavailable**. This means the app has no graded source, not that the card has no
sales. There are no zero-price substitutions, raw-to-grade multipliers, sample
prices or mixed-grader values. PSA ranking is unavailable until real data exists.

The comparison is separate from ownership and portfolio valuation. Looking at a
PSA column does not turn an owned raw card into a slab or change its value history.
Individual PSA holdings and local label/certificate scanning are available in
**Collection → My slabs** (`/slabs`); see [Slab ownership](SLAB_OWNERSHIP.md).
They remain separate from raw quantities and raw value history. Graded price
sourcing, slab valuation and grading-cost scenarios are later work.

## Data and access

The existing cache, background worker and price-refresh controls supply raw data.
Opening Top Pulls performs bounded catalogue/database reads, without calling a
new provider or requesting prices separately for every result. No subscription,
API credential, external service or database migration is added.

Top Pulls requires a signed-in session and the existing prices entitlement when
membership enforcement is active. Ownership filters and collection actions use
the existing collection entitlement. Private result responses must not be shared
between sessions. Public card comparisons continue through the existing public
price endpoint and contain no ownership data.

The price response adds a `comparison` object to each printing. Its `raw` field
uses the same estimate already returned for that printing. Its `graded` array
contains separate PSA 8, 9 and 10 states, including empty history arrays. A future
source can fill this explicit boundary after its exact-printing, grade, freshness
and permitted-use behaviour has been validated. Existing raw quote selection,
provider series and collection totals are unchanged.

## Verification

Focused unit and API tests cover eligibility, ranking, missing data, currency and
freshness exclusion, printing-specific ownership, pagination and access. Price
endpoint regressions check both public and private comparison responses against
the raw estimate, including approximate and failed-refresh observations. Browser
checks exercise set selection, exact-printing navigation, grade placeholders,
coverage and narrow layouts.
