-- Individual graded holdings are separate from raw condition/quantity entries.
-- Keep a removed receipt so retrying a lost create response cannot restore a slab.
CREATE TABLE collection_slabs (
  id uuid PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES app_users ON DELETE CASCADE,
  printing_id uuid NOT NULL REFERENCES printings,
  grader text NOT NULL CHECK (grader = 'PSA'),
  grade numeric(3,1) NOT NULL CHECK (grade BETWEEN 1 AND 10 AND grade * 2 = trunc(grade * 2) AND grade <> 9.5),
  certificate_number text NOT NULL CHECK (certificate_number ~ '^[0-9]{6,12}$'),
  notes text NOT NULL DEFAULT '' CHECK (length(notes) <= 2000),
  creation_hash text NOT NULL CHECK (length(creation_hash) = 64),
  revision integer NOT NULL DEFAULT 1 CHECK (revision > 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  removed_at timestamptz
);
CREATE UNIQUE INDEX collection_slabs_certificate ON collection_slabs(user_id, grader, certificate_number) WHERE removed_at IS NULL;
CREATE INDEX collection_slabs_owner ON collection_slabs(user_id, created_at DESC, id) WHERE removed_at IS NULL;
CREATE INDEX collection_slabs_printing ON collection_slabs(user_id, printing_id) WHERE removed_at IS NULL;
