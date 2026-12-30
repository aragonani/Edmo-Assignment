CREATE TABLE assets (
  plan_id INTEGER NOT NULL,
  plan_revision INTEGER NOT NULL,
  key TEXT NOT NULL,
  content TEXT NOT NULL CHECK (json_valid(content)),
  version INTEGER NOT NULL DEFAULT 1 CHECK (version > 0),
  approved_version INTEGER,
  approved_by INTEGER REFERENCES users(id),
  approved_at TEXT,
  PRIMARY KEY (plan_id, plan_revision, key),
  FOREIGN KEY (plan_id, plan_revision) REFERENCES plan_briefs(plan_id, revision)
) STRICT;
