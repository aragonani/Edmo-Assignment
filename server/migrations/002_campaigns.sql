-- Phase 1 drafts have no brief. Completing one adds its first snapshot.
CREATE TABLE plan_briefs (
  plan_id INTEGER NOT NULL REFERENCES plans(id),
  revision INTEGER NOT NULL,
  title TEXT NOT NULL,
  event_type TEXT NOT NULL,
  program TEXT NOT NULL,
  starts_at TEXT NOT NULL,
  time_zone TEXT NOT NULL,
  audience TEXT NOT NULL,
  registration_goal INTEGER NOT NULL CHECK (registration_goal > 0),
  paid_budget_cents INTEGER NOT NULL CHECK (paid_budget_cents >= 0),
  PRIMARY KEY (plan_id, revision)
) STRICT;

CREATE TABLE plan_options (
  plan_id INTEGER NOT NULL,
  revision INTEGER NOT NULL,
  channel TEXT NOT NULL,
  target TEXT NOT NULL,
  reason TEXT NOT NULL,
  cost_cents INTEGER NOT NULL CHECK (cost_cents > 0),
  budget_cents INTEGER NOT NULL CHECK (budget_cents >= 0),
  selected INTEGER NOT NULL CHECK (selected IN (0, 1)),
  PRIMARY KEY (plan_id, revision, channel),
  FOREIGN KEY (plan_id, revision) REFERENCES plan_briefs(plan_id, revision)
) STRICT;
