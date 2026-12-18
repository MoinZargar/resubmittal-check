-- True when the drawings differ so much that a list of extra changes would not help anyone.
ALTER TABLE resubmittal.reviews ADD COLUMN IF NOT EXISTS too_many_changes BOOLEAN NOT NULL DEFAULT false;
