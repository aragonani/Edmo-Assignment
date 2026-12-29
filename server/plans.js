import { Router } from 'express';
import { transaction } from './database.js';
import { InvalidInput, prepareChange, restoreBrief } from './campaign.js';
import { channels, estimate, summarize } from '../src/planner/recommendations.js';

const columns = 'id, title, revision, status, updated_at AS updatedAt';
const missing = { error: 'Draft not found.' };

export function plansRouter(db) {
  const router = Router();
  const read = db.prepare(`SELECT ${columns} FROM plans WHERE id = ?`);
  const list = db.prepare(`SELECT ${columns}, (SELECT SUM(selected) FROM plan_options
    WHERE plan_id = plans.id AND revision = plans.revision) AS selectedCount
    FROM plans ORDER BY updated_at DESC, id DESC`);
  const readBrief = db.prepare(`SELECT title, event_type AS eventType, program, starts_at AS startsAt,
    time_zone AS timeZone, audience, registration_goal AS registrationGoal, paid_budget_cents AS paidBudgetCents
    FROM plan_briefs WHERE plan_id = ? AND revision = ?`);
  const readOptions = db.prepare(`SELECT channel AS id, target, reason, cost_cents AS costCents,
    budget_cents AS budgetCents, selected FROM plan_options WHERE plan_id = ? AND revision = ? ORDER BY rowid`);

  function detail(plan) {
    const row = readBrief.get(plan.id, plan.revision);
    if (!row) return { ...plan, selectedCount: null };
    const brief = restoreBrief(row);
    const options = readOptions.all(plan.id, plan.revision).map(option => ({
      ...option, label: channels[option.id].label, selected: Boolean(option.selected),
      estimatedRegistrations: estimate(option),
    }));
    const totals = summarize(brief, options);
    return { ...plan, brief, options, totals, selectedCount: totals.channels.length };
  }

  router.param('id', (req, res, next, id) => {
    if (!/^[1-9]\d*$/.test(id) || !Number.isSafeInteger(Number(id))) return res.status(404).json(missing);
    next();
  });
  router.get('/', (_req, res) => res.json(list.all()));
  router.get('/:id', (req, res) => {
    const plan = read.get(req.params.id);
    if (!plan) return res.status(404).json(missing);
    res.json(detail(plan));
  });
  router.get('/:id/audit', (req, res) => {
    if (!read.get(req.params.id)) return res.status(404).json(missing);
    res.json(db.prepare(`SELECT u.email AS actor, a.action, a.target, a.revision, a.occurred_at AS time
      FROM audit_events a JOIN users u ON u.id = a.actor_id WHERE a.plan_id = ? ORDER BY a.id`)
      .all(req.params.id));
  });

  const create = db.prepare(`INSERT INTO plans(owner_id, title, updated_at)
    VALUES (?, ?, ?) RETURNING ${columns}`);
  const update = db.prepare(`UPDATE plans SET title = ?, updated_at = ?, revision = revision + 1
    WHERE id = ? AND revision = ? AND status = 'draft' RETURNING ${columns}`);
  const addBrief = db.prepare(`INSERT INTO plan_briefs
    (plan_id, revision, title, event_type, program, starts_at, time_zone, audience, registration_goal, paid_budget_cents)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
  const addOption = db.prepare(`INSERT INTO plan_options
    (plan_id, revision, channel, target, reason, cost_cents, budget_cents, selected)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)`);
  const log = db.prepare(`INSERT INTO audit_events
    (plan_id, actor_id, action, target, revision, occurred_at) VALUES (?, ?, ?, ?, ?, ?)`);

  function save(req, res) {
    const { id } = req.params;
    const previous = id && read.get(id);
    if (id && !previous) return res.status(404).json(missing);
    if (id && !Number.isSafeInteger(req.body?.revision)) throw new InvalidInput('Revision required.');
    const conflict = { error: 'This draft changed. Reload the latest version before editing.' };
    if (id && (previous.revision !== req.body.revision || previous.status !== 'draft')) {
      return res.status(409).json(conflict);
    }
    const current = previous && detail(previous);
    const { title, brief, options, events } = prepareChange(req.body, current);
    if (!events.length) return res.json(current);

    const now = new Date().toISOString();
    const saved = transaction(db, () => {
      const plan = id ? update.get(title, now, id, previous.revision) : create.get(req.actor.id, title, now);
      if (!plan) return null;
      if (brief) {
        addBrief.run(plan.id, plan.revision, title, brief.eventType, brief.program, brief.startsAt,
          brief.timeZone, brief.audience, brief.registrationGoal, brief.paidBudgetCents);
        for (const option of options) {
          addOption.run(plan.id, plan.revision, option.id, option.target, option.reason, option.costCents,
            option.budgetCents, Number(option.selected));
        }
      }
      for (const [action, target] of events) {
        log.run(plan.id, req.actor.id, action, target, plan.revision, now);
      }
      return detail(plan);
    });
    if (!saved) return res.status(409).json(conflict);
    res.status(id ? 200 : 201).json(saved);
  }
  router.post('/', save);
  router.patch('/:id', save);
  router.use((error, _req, res, next) => {
    if (!(error instanceof InvalidInput)) return next(error);
    res.status(422).json({ error: error.message, fields: error.fields });
  });
  return router;
}
