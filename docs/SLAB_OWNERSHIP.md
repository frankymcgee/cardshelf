# PSA slab ownership

Open **Collection → My slabs** (`/slabs`) to record individual graded holdings.
Each slab belongs to one user and links to an exact imported card printing, PSA
grade, certificate number and optional notes. Adding a slab does not change raw
card quantities, binder pockets, raw collection value or raw price history.

## Add a slab

1. Choose **Add a slab**. Select the card's game and English/Japanese language.
2. Photograph the slab with its label and card visible, or search for the card and
   enter the label details manually. A photograph is optional.
3. The browser tries QR/barcode decoding and label OCR. It fills only the hints it
   can extract. Pokémon label identifiers can be matched against the imported
   catalogue; for other supported games, choose the card through catalogue search.
4. Review the card, exact printing/finish, **PSA grade** and **Certificate number**.
   Fill any missing details, add optional notes and choose **Confirm and add slab**.

The current grader is PSA. Grades run from 1 to 10, with half grades below 9; PSA
9.5 is not offered. Certificates are stored as text to preserve leading zeroes.
Input accepts 6–12 digits after spaces/hyphens are removed. This format validation
does not certify that PSA issued a number or that a physical slab is authentic.

Reading a QR code does not automatically retrieve its linked page. The parser
accepts a bounded numeric certificate or an expected PSA certificate URL and never
follows arbitrary scanned URLs. Printed label and barcode disagreement leaves the
uncertain field for review. CardShelf does not automatically verify certificates
with PSA, infer a grade from card condition, or generate a missing certificate.

### Optional photo recognition

For Pokémon, **Use photo recognition** is available when local reading has not
selected a card and the existing cloud connection/allowance permits it. This
explicit action sends the prepared slab photo to the configured OpenAI service to
identify the card. It uses the same bounded queue, allowance and spending controls
as ordinary card fallback. Review the printed grade and certificate yourself;
cloud card recognition does not establish either field's authenticity.

Manual entry and local label reading need no paid recognition or graded-price API.
They remain available without an OpenAI key, provided the account has the required
collection/game access. Saving ownership never needs to wait for a market price.

## Editing, duplicates and removal

- **Edit** changes the selected printing, grade, certificate or notes. Revision
  checks prevent a stale screen from overwriting a later change.
- An account can have only one active slab with a given PSA certificate number.
  The check is enforced in the database, including concurrent submissions.
- Retrying a create request after a lost response returns the same slab. Retrying
  an identical successful edit is also a no-op. Reusing an ID for different
  creation details is rejected.
- **Remove** requires confirmation. Removal retains a receipt so an old create
  retry cannot restore the slab. A deliberate new request can add the same
  certificate again after removal.
- Existing records can be read or removed after membership expiry. Adding or
  editing requires collection access and access to the printing's game. Users
  cannot read or change another user's private slab records.

## Prices and scope

The Raw / PSA 8 / PSA 9 / PSA 10 panel remains a separate pricing comparison.
No graded-price source is connected, and unavailable PSA values are not replaced
with raw prices, multipliers or sample numbers. This release adds ownership, not
slab portfolio valuation, certificate verification or grading-cost projections.
See [Top Pulls and PSA comparisons](TOP_PULLS.md) for the pricing boundary.

## Upgrade, assets and privacy

The normal upgrade applies `049_local_scan_queue.sql` for recognition receipts and
`050_slab_ownership.sql` for individual slab records. Dependency installation and
the production build run `scripts/prepare-ocr-assets.mjs`; no separate service,
GPU, new credential or host setting is required for local reading.

Tesseract.js and ZXing execute in the browser. The OCR worker, WebAssembly cores
and English/Japanese model files are served by CardShelf under `/ocr/v1/`.
The first model load and a language change can take longer than a warm scan; no
physical-device speed benchmark is claimed. The device can perform recognition
once those files are loaded, but catalogue lookup and ownership saving still
require the server. This release does not provide an offline save queue.

Photos remain in browser memory unless the user chooses cloud recognition; cloud
photos use temporary server memory and are not persisted in CardShelf's database,
disk or audit log. Slab records retain the reviewed certificate, grade and notes
as private account data. Removing the account deletes its slab records. See
[card scanning](CARD_SCANNING.md) for receipt retention and cloud-provider data
controls.

## Verification coverage

Unit tests cover grade/certificate validation, normalized certificates, strict
input shapes, barcode URL parsing and conflicting label evidence. Integration
tests cover ownership isolation, duplicate certificates, concurrent/replayed
saves, stale revisions, removal and access. Browser tests exercise manual entry,
edit/remove, duplicate errors, form state and narrow layouts. This describes the
suite's scope, not a completed physical-device recognition benchmark.

Implementation references:

- [Tesseract.js](https://github.com/naptha/tesseract.js)
- [ZXing browser reader](https://github.com/zxing-js/browser)
