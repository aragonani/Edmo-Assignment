CREATE TABLE launches (
  plan_id INTEGER PRIMARY KEY,
  revision INTEGER NOT NULL,
  actor_id INTEGER NOT NULL REFERENCES users(id),
  launched_at TEXT NOT NULL,
  snapshot TEXT NOT NULL CHECK (json_valid(snapshot)),
  FOREIGN KEY (plan_id, revision) REFERENCES plan_briefs(plan_id, revision)
) STRICT;
