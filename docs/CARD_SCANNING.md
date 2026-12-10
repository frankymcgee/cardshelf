# Card photo scanning (v0.68.0)

CardShelf reads printed identifiers on the device first, then matches them against
its imported catalogue. If local reading cannot find a match and cloud recognition
is available, the prepared photo goes through the configured OpenAI connection.
English and Japanese Pokémon cards are supported. Every addition still requires
the user to choose the catalogue card, exact printing/finish, condition and copies.

An optional Collection or Tracking binder pocket can be empty or already show that
printing. Choose the binder once to keep using it while scanning further cards.
Tracking placement also marks the chosen checklist pocket collected. PSA slabs
have their own [ownership workflow](SLAB_OWNERSHIP.md) at `/slabs`; they do not use
raw-card condition or quantity records.

## Upgrade and start scanning

1. Run the normal dependency install, build and database migration procedure.
   Migration `049_local_scan_queue.sql` adds queued receipts and recognition timing;
   `050_slab_ownership.sql` adds individual slab holdings. Earlier migrations still
   run in their normal order. Existing OpenAI settings are preserved.
2. Import the Pokémon sets that members need, then open **Collection → Scan a card**.
   Select **English** or **Japanese**, take a clear upright photo, and choose
   **Find this card**. Local recognition requires collection/game access but does
   not require an OpenAI key, shared budget or unused AI allowance.
3. Review the suggested card and printing before confirming. Try an addition and
   Undo, including any intended binder placement, before scanning a large batch.

`npm install`/`npm ci` and `npm run build` prepare the OCR assets automatically.
`scripts/prepare-ocr-assets.mjs` copies the pinned worker, WebAssembly cores and
English/Japanese language data from installed packages into `/ocr/v1/` for the
built application. The files are served by CardShelf; no third-party CDN, separate
recognition service, GPU, host setting or additional credential is needed.

The scanner warms one reusable OCR worker when its screen opens. The first visit,
a cleared browser cache or a change to Japanese can require language/model files
to load. Browser support, device speed, reflections and small text affect results.
No fixed speed improvement or physical-device benchmark is claimed. Installing the
PWA on the home screen still uses the browser implementation, not native iOS or
Android scanning frameworks.

The text/barcode computation happens on the device once its required files are
loaded. Catalogue matching and ownership saves still need CardShelf's server.
This release does not add an offline catalogue or an offline ownership-save queue.

### Optional OpenAI fallback

New installations start with cloud recognition disabled, a zero budget and no
credential. To make fallback available:

1. Preserve the existing `CARDSHELF_INTEGRATION_KEY`. If none exists, use
   `sh scripts/configure-integrations.sh`, retain a secure backup of `.env`, and
   recreate the application container with that environment. Do not replace a key
   already used by another integration.
2. Open **More → Administration → Card scanning** as an administrator. Add an OpenAI
   project API key with Responses API access, set a monthly USD budget and per-tier
   AI allowances, enable cloud recognition, and confirm with the current password.
3. Test representative English/Japanese cards, reprints, foil finishes and difficult
   lighting. Check the catalogue match and exact printing before confirming.

The OpenAI API is billed separately from a ChatGPT subscription. The API key is
encrypted with AES-256-GCM, never returned to the browser, and sent only to
`https://api.openai.com/v1/responses`. Use a dedicated project/key for invoice
comparison. HTTPS should already be configured for the site and mobile uploads.

## Membership allowances

Set each tier's AI allowance in **Monthly scans by membership tier**. The Plus row
also covers Stripe products named Collector Pro. Complimentary covers
administrators and protected tester grants. `0` means unlimited AI scans per
member; a zero shared USD budget still prevents cloud dispatch. Local recognition
and catalogue matching consume neither that allowance nor the shared AI budget.

Limits do not grant new permissions. Free remains catalogue-only and Collector
cannot scan when collection access is excluded by tier enforcement. Protected
testers retain their access and use the Complimentary AI allowance. Local scanning
continues to enforce the same collection and Pokémon game access.

UTC calendar-month boundaries reset AI usage, independently of Stripe billing
cycles. Changing tiers or limits does not reset usage. Accepted cloud requests
reserve one allowance while queued; requests cancelled or expired before starting
release it. Once processing begins, failed attempts still count. A receipt retry,
confirmation or Undo does not count again. Local receipts are excluded from AI
allowances and administrator cost/model reports. Old settings clients may preserve
but cannot change the retired global cap; reload to use the tier inputs.

## Model, reasoning and prompt controls

**More → Administration → Card scanning → Recognition settings** accepts a model ID, reasoning
effort/mode, maximum output tokens, image detail and a multiline recognition prompt.
The initial model remains `gpt-4.1-mini-2025-04-14`. Choose a model with image input
and strict structured-output support. Aliases are accepted; usage reports show
both the requested ID and the model returned by OpenAI. Model availability and
supported options depend on the project and selected model.

Leave reasoning effort and mode at **Model default · omit setting** for GPT-4.1
mini. This omits the corresponding API parameters; selecting `none` explicitly
sends `reasoning.effort: "none"`, which is a different choice. Supported effort
levels vary by model. `pro` mode is available only on models that support it and
can increase token use and latency. Temperature is omitted to avoid incompatibility
with reasoning models. The application does not automatically switch models.

Output tokens include reasoning and the visible result. The default 768-token cap
can be too small for reasoning models; increase it as needed, up to 32,768 tokens.
An incomplete response reports the output-limit problem and still accounts for
reported usage. **Request limits** offers a 15–180-second timeout (default 45) and
a 16,384–131,072-token input reservation (default 16,384). The latter is an
accounting estimate, not a provider-side input limit.

The prompt can contain up to 8,000 characters. **Restore default prompt** edits the
form; it takes effect only after saving with the administrator password. CardShelf
always adds a short instruction to treat image contents as untrusted and return
identification fields. The response schema, catalogue lookup and explicit collection
confirmation remain enforced independently of the editable prompt.

Enter the selected model's current input/output USD prices in **Budget and model
pricing**. These are manual values and do not change automatically with the model.
The reservation preview updates with the unsaved token limits and prices. Every
new request snapshots its configuration and prices before dispatch, so a settings
change cannot reprice or alter a scan already running. Receipts store a prompt hash
and settings revision rather than duplicating prompt text; audit records omit the
prompt and API key. Only administrators can read/edit the saved prompt. Member
scan requests cannot override any provider controls.

An unsupported model/parameter combination returns a generic configuration error;
it does not retry with another model. Test a representative card after saving.

## Batch scanning

Open **Collection → Scan a card → Scan a batch**, or use `/scan?mode=batch`.
A binder chosen before switching modes stays selected. Choose multiple files or
use **Take another card photo** to add phone photos one at a time. A batch accepts
up to 20 separate one-card images, not one photo of an entire binder page.
Choose the card language before starting the queue.

Review the queue, then select **Analyse queued photos**. Each photo tries local
recognition first. A local match does not use an AI scan; an available cloud
fallback uses the shared queue and existing spending controls. Access is checked
before every photo and server admission remains authoritative. There is no
additional external-processing checkbox.

Recognition within one batch remains sequential, but completed results are
reviewable immediately. You can confirm a ready card or capture more photos while
later photos continue processing. **Pause after this photo** finishes/checks the
current request and sends no next photo until resumed. Full queues, exhausted AI
allowances, network uncertainty and failed recognition stop the batch for review.
**Refresh scan access** checks settings without discarding photos. Recognition
never adds inventory.

Select **Review photo** for a result. Confirm its catalogue match, exact printing,
condition, quantity and binder pocket, then save. **Next card to review** reloads
current ownership and binder revisions for the next result. Individual additions
use the same transactions, retry receipts and guarded Undo as single-card scanning.
There is deliberately no unattended bulk-confirm button or inferred condition.

Identical prepared photos within a queue are ignored. For multiple physical copies,
set the quantity during review. **Skip photo** excludes a photo without changing
inventory, and **Restore photo** brings it back. Clearing the queue does not delete
server receipts, undo additions or alter binders. Recent scans now shows the latest
20 receipts, covering a full batch.

Photos stay in browser memory, bounded to 24 million data-URL characters after
preparation. Source-file and per-photo limits remain below. The browser session
stores only account-bound request IDs, image fingerprints, submitted flags and skip
flags—not photos, filenames, candidates, quantities or notes. Reload recovery reads
submitted receipts without uploading again. Reselect unprocessed original photos
to reattach them to the same IDs. An uncertain request is checked before retrying;
it never receives a replacement ID automatically. Closing the tab can remove its
session metadata; saved receipts remain private on the server. If browser storage
is blocked, the queue warns that same-tab recovery is unavailable.

## Automatic binder placement

Choose **Add scanned cards to** before taking the first photo, or **Add to a binder**
when reviewing a recognised card. Both Pokémon Collection and Tracking binders
are listed when permitted by the member's access. The binder's **Scan a card**
button opens the scanner with that destination selected. Scanning still requires
collection access; a standalone checklist subscription does not gain inventory or
paid recognition access through a Tracking binder.

After choosing the exact printing, **Automatic** looks across every page for a
pocket already displaying that printing. If none exists, it selects the first
empty pocket. A full binder can still accept a scan when it has a matching pocket.
Already-owned printings and already-collected checklist pockets remain selectable:
confirmation adds the requested copies once and reuses that pocket.

The destination page/pocket is shown before confirmation and on the saved receipt.
Choose **Choose a pocket myself** to use another allowed position. Collection
binders permit an additional placement of the same printing in an empty pocket.
Tracking binders reuse their existing checklist entry; they do not create duplicate
checklist rows for the same printing. A different printing is never replaced, even
if it belongs to the same card. A full binder without a match requires a different
binder or **Collection only**; no partial inventory addition occurs.

Tracking placement marks the selected pocket collected in the same transaction as
the inventory addition. This is an explicit action for that scan; later independent
checklist marks do not automatically change inventory. Undo removes a pocket created
by the scan, or restores a previously missing Tracking mark. A mark that was already
collected stays collected. Later edits to a pocket/checklist changed by the scan
prevent Undo from overwriting those changes.

**Scan another card** retains the binder, returns to automatic placement and reloads
its current pockets. **Add another copy** starts another review of the same card
without a new photograph or AI call; confirm its printing, condition and quantity
before saving. The URL also retains the binder across page reloads. The server
checks binder ownership, game, membership, revision and available pockets again
under the collection lock before saving. Retrying an automatic confirmation uses
the original receipt and cannot pick another pocket or add copies again.

## Set identifiers and prices

Keep the card upright, with all four corners visible and the bottom-left set code,
collector number and printed total sharp. Local OCR reads a crop of the lower 40%
of the photo, with a card-name crop when additional evidence is needed. Conflicting
numbers, low-confidence text and absent identifiers may require fallback or a
manual catalogue search. Printed text supplies search hints, never database IDs.

An owned generated binder can narrow the search when it was created from exactly
one set and its current slots do not contain another set. A partly filled manual
binder is not treated as evidence of a single-set destination.

Cloud fallback receives the full prepared image and a lower-edge crop in one
request. The crop covers both sides for older layouts and is identified as the
same card. Saved administrator prompts are preserved; fixed instructions emphasise
printed identifiers for both default and custom prompts.

Matches show the set / collection name, collector number / official denominator,
language, any saved printed set codes and the catalogue's cached starting price.
The detected text is also shown for comparison. Selecting a card loads its printing
prices; changing the finish updates the per-card price. Approximate references,
outdated values, absent AUD conversion and missing prices remain labelled. Price
requests never block confirmation or trigger another recognition request.

Migration `037_scan_set_identifiers.sql` backfills official denominators from
existing imported card responses where the set's records agree. It never uses the
total including secret cards as a printed denominator. New/repeated set imports
retain provider-supplied abbreviations and TCG Online codes. Previously imported
sets without those codes can still match by printed number and official total;
a normal set re-import supplies any available codes. No code is guessed from the
artwork or card name, and ambiguous matches still require review.

## Flow, queue and limits

- The camera/file input accepts JPEG, PNG or WebP. The browser resizes to at most
  1600 pixels per side; source files are limited to 12 MB. HEIC must be converted
  to a supported format. No continuous video is captured.
- Local OCR and barcode decoding run in the browser. A successful local lookup
  sends only bounded identifying text, an optional destination binder ID and a
  request ID to CardShelf. Its ready receipt has provider `local` and zero AI cost.
- Cloud upload accepts at most 4 MB of decoded image data and 16 megapixels. The
  server validates, rotates/resizes and re-encodes JPEG without metadata. It
  reserves cost and returns a `queued` receipt before recognition finishes.
- The shared queue admits at most twelve queued/processing photos, with at most
  four per user. At most two analyses run across the installation and at most one
  per user. Database locking coordinates these limits across app processes. An
  idle user's queued request can run while another user's earlier request waits
  behind that user's active analysis.
- Queued photos remain in temporary process memory. A request that cannot start
  within 120 seconds becomes failed and releases its unused cost and allowance.
  A server restart does not persist or re-upload its photo; polling or subsequent
  admission expires its receipt safely. Reselect the photo as a new scan or use
  manual search. Request replay never starts another provider call.
- Membership and administrator enablement are checked again before dispatch.
  Cancelled queued requests release their unused reservation. Once processing has
  started, the saved provider timeout plus 75 seconds of grace determines an
  interrupted receipt; uncertain provider costs remain reserved.
- Cloud recognition uses the saved model, prompt and request limits with a strict
  JSON schema and no tools. Both image views share one request and allowance. The
  lower-edge close-up is high detail; the full photo follows the saved detail
  setting. The model cannot choose database IDs, add inventory or grade cards.
- Catalogue candidates show supporting details rather than a fabricated
  probability. Reprints, number collisions and finish ambiguity still require
  review. Missing sets can be imported separately; manual search remains available.
- A request ID is bound to its source and input. Replaying the same local
  observation or cloud photo returns the existing receipt. A failed local lookup
  creates no receipt, so the same ID can be used for its first cloud fallback.
- Confirmation is idempotent and transactional. Every addition increases the
  selected raw condition's quantity and preserves notes/wishlist. Binder layouts
  are not physical-copy allocation. Undo restores the prior quantity and any
  pocket/checklist change if the relevant revisions have not since changed.
- Recent receipts support recovery after a lost connection. Existing ownership
  can be read and safe additions undone after membership loss; new recognition and
  additions require the relevant collection/game access.

## AI budgets and timing

Budget enforcement happens in CardShelf before dispatch, under a database lock.
Each accepted cloud request reserves an estimated maximum using its saved input token reservation
plus the output cap. At the initial limits and rates ($0.40 / million input
and $1.60 / million output tokens), the reservation is **$0.007783**. This is a
reservation, not a prediction of typical scan cost.

Valid reported usage replaces the reservation with rounded-up microdollar cost.
Cached-input discounts are ignored conservatively. A provider timeout or response
without valid usage keeps the reservation, since the upstream request may have been
charged. A server-side image rejection releases its money reservation but counts
as a started AI attempt. Queue cancellation or expiry before dispatch releases both
cost and allowance. Local OCR matching uses neither. Confirmation and Undo make no
additional API call. Limits reset by UTC calendar month; decreasing limits mid-month
does not remove existing usage. Deleted accounts retain anonymous cost records so
account deletion cannot reset the shared budget.

A new scan is refused if the remaining budget cannot cover its reservation. The
admin screen reports accounted spending (including reservations), measured usage
cost, uncertain requests, per-member and per-model volume, confirmed additions, monthly history
and average response time. The application estimate is not an invoice-level hard
cap: provider prices can change, taxes/other API clients are outside it, and an
unexpected usage can exceed a reservation. Such a valid response pauses the same
settings revision automatically; it cannot disable a newer configuration saved
while that request was running. Check the token bounds and accounting rates before
enabling it again. Malformed usage keeps the conservative reservation. The provider
invoice is authoritative. Positive rates from $0.000001 to $1,000 per million tokens
are accepted to support different models; accurate pricing is the administrator's
responsibility.

Receipts expose the recognition source, local duration when supplied by the
browser, cloud start time and processing duration. Local timing is informational
client-reported data; it is not a billing input or a recognition-confidence score.
AI administration averages exclude local matches and queued jobs that never
started. Queue wait is separate from the processing timeout. Compare complete
capture-to-review times on representative devices and cards before making
performance claims; confirmation counts do not measure recognition accuracy.

## Photo and credential handling

Selecting **Find this card** or **Analyse queued photos** starts local reading.
Only a needed, available cloud fallback sends the photo externally. Slab entry has
an explicit optional **Use photo recognition** action. Local computation does not
upload photos to Tesseract.js, ZXing or a model CDN; their required assets are
served by CardShelf.

Photos and cloud lower-edge crops stay in browser and temporary server memory.
They are not written to CardShelf's database, disk, audit log or catalogue. Cloud
receipts retain an image digest; local receipts retain a digest of their validated
observation/context. Receipts retain identifying text, candidate IDs, timings,
usage and confirmed addition details. Treat backups as private collection data.
Reverse proxies should not log request bodies.

OpenAI requests use `store: false`; this disables stored Responses application
state but is not a Zero Data Retention guarantee. The provider's applicable data
controls still govern photos sent for cloud fallback. A local match avoids that
external photo request entirely.

Official implementation references:

- [Tesseract.js browser OCR](https://github.com/naptha/tesseract.js)
- [Tesseract.js performance guidance](https://github.com/naptha/tesseract.js/blob/master/docs/performance.md)
- [ZXing browser barcode reader](https://github.com/zxing-js/browser)
- [OpenAI image inputs](https://developers.openai.com/api/docs/guides/images-vision)
- [Structured outputs](https://developers.openai.com/api/docs/guides/structured-outputs)
- [GPT-4.1 mini model](https://developers.openai.com/api/docs/models/gpt-4.1-mini)
- [Reasoning parameters](https://developers.openai.com/api/docs/guides/reasoning)
- [API data controls](https://platform.openai.com/docs/guides/your-data)

## Validation

The test suite contains the following coverage; this list describes test scope,
not a claim that physical-device or live-provider acceptance has been completed.

- `npm test`: recognition contracts, local text/barcode parsing, contradictory
  identifiers, local-to-cloud fallback/recovery, private batch snapshots, candidate
  matching, image preparation, settings, allowances and credential handling.
- `npm run test:integration`: production HTTP routes and real PostgreSQL
  transactions for local matching without AI, permissions, single/mixed-set binder
  context, queue capacity/fairness, replay, refunds, account deletion, spending
  controls, provider configuration snapshots, explicit additions and guarded Undo.
  Provider behaviour is injected in process or invalid image bytes are rejected
  before dispatch; no public mock/provider override is added.
- `npm run test:scanning-ui` and `npm run test:scan-batch-ui`: built scanner/admin
  screens, desktop/phone layouts, local source labels, queued receipts, review and
  capture while processing, duplicates, pause/resume, network recovery, printing
  selection, binder revisions and checklist marks.
- Slab parser, API and browser coverage is described in
  [Slab ownership](SLAB_OWNERSHIP.md).

Physical mobile camera/OCR performance, glare, first-model loading and live OpenAI
quality/billing require deployment acceptance with representative cards and any
configured provider account. No physical-device speed benchmark is included.
