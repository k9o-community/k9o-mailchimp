-- k9o-mailchimp -- initial schema migration. Own tables only: no trigger, function or grant.

-- Personal data: declare these columns with subject kind `contact` when the manifest
-- field exists. Erasure deletes the whole row, never one column:
--   subscribers.email         contact     (the address)
--   subscribers.merge_fields  identifier  (names, addresses, phone numbers)
--   subscribers.tags          content
--   subscribers.email_hash    identifier  (an unkeyed MD5 of the address: personal data too)
-- A subscriber is one row per audience: the same address in two audiences keeps two rows, so a contact unsubscribed in one
-- audience never shows as subscribed from another audience's sync.
CREATE TABLE subscribers (
  email_hash      TEXT NOT NULL,
  email           TEXT NOT NULL,
  status          TEXT NOT NULL,
  tags            JSONB NOT NULL DEFAULT '[]'::jsonb,
  merge_fields    JSONB NOT NULL DEFAULT '{}'::jsonb,
  audience_id     TEXT NOT NULL,
  updated_at      TIMESTAMPTZ NOT NULL,
  PRIMARY KEY (audience_id, email_hash)
);
CREATE INDEX idx_subscribers_audience ON subscribers (audience_id);

CREATE TABLE campaigns (
  campaign_id     TEXT PRIMARY KEY,
  subject         TEXT,
  send_time       TIMESTAMPTZ,
  type            TEXT NOT NULL,
  status          TEXT NOT NULL,
  opens           INTEGER,
  clicks          INTEGER,
  bounces         INTEGER,
  recipients      INTEGER,
  roas            NUMERIC,
  updated_at      TIMESTAMPTZ NOT NULL
);

CREATE TABLE segments (
  segment_id      TEXT PRIMARY KEY,
  audience_id     TEXT NOT NULL,
  name            TEXT NOT NULL,
  type            TEXT NOT NULL,
  member_count    INTEGER,
  updated_at      TIMESTAMPTZ NOT NULL
);
CREATE INDEX idx_segments_audience ON segments (audience_id);
