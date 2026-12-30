import { DatabaseSync } from 'node:sqlite';
import { isDeepStrictEqual } from 'node:util';
import { localUri, openDatabase, transaction } from '../server/database.js';
import { restoreBrief } from '../server/campaign.js';

function snapshot(path) {
  const sql = new DatabaseSync(path, { readOnly: true });
  try {
    sql.exec('BEGIN');
    const version = sql.prepare('PRAGMA user_version').get().user_version;
    if (![4, 5].includes(version)) throw new Error('Expected a Phase 4 or Phase 5 SQLite database.');
    if (sql.prepare('PRAGMA foreign_key_check').get()) throw new Error('Broken SQLite references.');
    const rows = query => sql.prepare(query).all().map(row => ({ ...row }));
    const users = rows('SELECT id AS _id, email, role FROM users ORDER BY id');
    const sessions = sql.prepare(`SELECT token_hash AS _id, user_id AS userId, expires_at AS expiresAt
      FROM sessions WHERE expires_at > ? ORDER BY token_hash`).all(Date.now())
      .map(row => ({ ...row, expiresAt: new Date(row.expiresAt) }));
    const plans = rows(`SELECT id AS _id, owner_id AS ownerId, title, revision, status,
      updated_at AS updatedAt FROM plans ORDER BY id`);
    const audit_events = rows(`SELECT a.plan_id AS planId, u.email AS actor, a.occurred_at AS time,
      a.action, a.target, a.revision, a.asset_version AS assetVersion,
      row_number() OVER (PARTITION BY a.plan_id ORDER BY a.id) AS sequence
      FROM audit_events a JOIN users u ON u.id = a.actor_id ORDER BY planId, sequence`);
    const briefs = sql.prepare(`SELECT revision, title, event_type AS eventType, program, starts_at AS startsAt,
      time_zone AS timeZone, audience, registration_goal AS registrationGoal, paid_budget_cents AS paidBudgetCents
      FROM plan_briefs WHERE plan_id = ? ORDER BY revision`);
    const options = sql.prepare(`SELECT channel AS id, target, reason, cost_cents AS costCents,
      budget_cents AS budgetCents, selected FROM plan_options WHERE plan_id = ? AND revision = ? ORDER BY rowid`);
    const assets = sql.prepare(`SELECT key, plan_revision AS planRevision, content, version,
      approved_version AS approvedVersion, approved_by AS approvedBy, approved_at AS approvedAt
      FROM assets WHERE plan_id = ? AND plan_revision = ? ORDER BY rowid`);
    const launches = version === 5 ? sql.prepare(`SELECT l.revision, u.email AS actor, l.launched_at AS time,
      l.snapshot FROM launches l JOIN users u ON u.id = l.actor_id WHERE l.plan_id = ?`) : null;
    const revisions = [];
    for (const plan of plans) {
      const planId = plan._id;
      plan.eventCount = audit_events.filter(event => event.planId === planId).length;
      plan.assets = [];
      for (const { revision, ...row } of briefs.all(planId)) {
        const state = {
          brief: restoreBrief(row),
          options: options.all(planId, revision).map(item => ({ ...item, selected: Boolean(item.selected) })),
          assets: assets.all(planId, revision).map(item => ({ ...item, content: JSON.parse(item.content) })),
        };
        if (revision === plan.revision) Object.assign(plan, state);
        else revisions.push({ planId, revision, ...state });
      }
      const launch = launches?.get(planId);
      if ((plan.status === 'launched') !== Boolean(launch) || (launch && launch.revision !== plan.revision)) {
        throw new Error('Inconsistent launch record for plan ' + planId);
      }
      if (launch) {
        const { snapshot, ...receipt } = launch;
        plan.receipt = { ...JSON.parse(snapshot), ...receipt };
      }
    }
    return { users, sessions, plans, revisions, audit_events };
  } finally {
    sql.close();
  }
}

// ponytail: one transaction for this small dataset. Stage batches offline for a larger import.
export async function migrate(path, db) {
  const source = snapshot(path);
  const sorts = { revisions: { planId: 1, revision: 1 }, audit_events: { planId: 1, sequence: 1 } };
  await transaction(db, async session => {
    for (const [name, records] of Object.entries(source)) {
      const collection = db.collection(name);
      if (name !== 'users') {
        if (await collection.findOne({}, { session })) throw new Error('Target must be empty. Found ' + name + '.');
        if (records.length) await collection.insertMany(structuredClone(records), { session });
      }
      const projection = sorts[name] ? { _id: 0 } : {};
      const saved = await collection.find({}, { session, projection }).sort(sorts[name] ?? { _id: 1 }).toArray();
      if (!isDeepStrictEqual(saved, records)) throw new Error('Migration verification failed for ' + name + '.');
    }
    await db.collection('counters').updateOne({ _id: 'plans' },
      { $max: { value: source.plans.at(-1)?._id ?? 0 } }, { session });
  });
  return Object.fromEntries(Object.entries(source).map(([name, rows]) => [name, rows.length]));
}

if (import.meta.main) {
  if (process.argv.length > 3 || (process.argv[2] && process.argv[2] !== '--docker')) {
    throw new Error('Use npm run migrate:sqlite or npm run migrate:sqlite -- --docker.');
  }
  const docker = process.argv[2] === '--docker';
  const db = await openDatabase(localUri(docker ? 'edmo' : 'edmo_native'));
  try {
    const counts = await migrate(docker ? 'data/docker-phase5.sqlite' : 'data/planner.sqlite', db);
    console.log('Verified local import into', db.databaseName, counts);
  } finally {
    await db.client.close();
  }
}
