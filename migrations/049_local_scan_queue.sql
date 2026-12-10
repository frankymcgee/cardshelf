-- Local observations contain text only. AI photos remain in bounded, temporary
-- process memory; queued receipts allow safe replay without a second submission.
ALTER TABLE card_scans
  DROP CONSTRAINT card_scans_status_check,
  ADD CONSTRAINT card_scans_status_check CHECK(status IN ('queued','processing','ready','failed','added','undone')),
  ADD COLUMN started_at timestamptz,
  ADD COLUMN local_duration_ms integer CHECK(local_duration_ms BETWEEN 0 AND 180000);
UPDATE card_scans SET started_at=created_at WHERE provider='openai';
CREATE INDEX card_scans_queue ON card_scans(created_at,id) WHERE status='queued';

