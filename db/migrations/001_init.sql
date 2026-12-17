-- Everything lives in its own schema. Never touch "public": another live project uses it.
-- Safe to run twice.
CREATE SCHEMA IF NOT EXISTS resubmittal;

CREATE TABLE IF NOT EXISTS resubmittal.reviews (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  project     TEXT,
  letter_text TEXT,
  status      TEXT NOT NULL DEFAULT 'preparing'
              CHECK (status IN ('preparing','checking','done','failed')),
  error       TEXT,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- The PDF and its text are in Cloudflare KV. This table only keeps their keys.
CREATE TABLE IF NOT EXISTS resubmittal.files (
  id        BIGSERIAL PRIMARY KEY,
  review_id UUID NOT NULL REFERENCES resubmittal.reviews(id) ON DELETE CASCADE,
  kind      TEXT NOT NULL CHECK (kind IN ('old','new','letter')),
  file_key  TEXT NOT NULL,
  text_key  TEXT,
  sha256    TEXT,
  UNIQUE (review_id, kind)
);

-- One row per mistake in the officer's letter.
CREATE TABLE IF NOT EXISTS resubmittal.corrections (
  id         BIGSERIAL PRIMARY KEY,
  review_id  UUID NOT NULL REFERENCES resubmittal.reviews(id) ON DELETE CASCADE,
  item_no    INT  NOT NULL,
  text       TEXT NOT NULL,
  check_type TEXT CHECK (check_type IN ('number','distance','present','text','count','other')),
  target     TEXT,
  rule       JSONB NOT NULL DEFAULT '{}',
  status     TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','done','failed')),
  UNIQUE (review_id, item_no)
);

-- One answer per mistake. The primary key stops a repeated job from saving it twice.
CREATE TABLE IF NOT EXISTS resubmittal.results (
  correction_id BIGINT PRIMARY KEY REFERENCES resubmittal.corrections(id) ON DELETE CASCADE,
  answer     TEXT NOT NULL CHECK (answer IN ('fixed','partly_fixed','not_fixed','not_sure')),
  reason     TEXT NOT NULL,
  old_value  TEXT, old_page INT, old_box REAL[] CHECK (cardinality(old_box) = 4),
  new_value  TEXT, new_page INT, new_box REAL[] CHECK (cardinality(new_box) = 4),
  officer    TEXT NOT NULL DEFAULT 'waiting' CHECK (officer IN ('waiting','accepted','rejected')),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Changes nobody asked for.
CREATE TABLE IF NOT EXISTS resubmittal.extra_changes (
  id         BIGSERIAL PRIMARY KEY,
  review_id  UUID NOT NULL REFERENCES resubmittal.reviews(id) ON DELETE CASCADE,
  item_no    INT  NOT NULL,
  title      TEXT NOT NULL,
  detail     TEXT NOT NULL,
  old_value  TEXT, old_page INT, old_box REAL[] CHECK (cardinality(old_box) = 4),
  new_value  TEXT, new_page INT, new_box REAL[] CHECK (cardinality(new_box) = 4),
  officer    TEXT NOT NULL DEFAULT 'waiting' CHECK (officer IN ('waiting','accepted','rejected')),
  UNIQUE (review_id, item_no)
);

-- LLM replies, so the same sentence is not paid for twice.
CREATE TABLE IF NOT EXISTS resubmittal.llm_cache (
  input_hash TEXT PRIMARY KEY,
  answer     JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
