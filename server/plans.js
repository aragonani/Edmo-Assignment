import { Router } from 'express';
import { isDeepStrictEqual } from 'node:util';
import { transaction } from './database.js';
import { InvalidInput, prepareChange, restoreBrief } from './campaign.js';
import { channels, estimate, summarize } from '../src/planner/recommendations.js';
import { checkContent, checkLaunch, launchSummary, requiredKeys } from '../src/planner/review.js';
import { templates } from '../src/planner/templates.js';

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
  const readAssets = db.prepare(`SELECT key, plan_revision AS planRevision, content, version, approved_version AS approvedVersion,
    approved_at AS approvedAt
    FROM assets WHERE plan_id = ? AND plan_revision = ? ORDER BY rowid`);
  const readReceipt = db.prepare(`SELECT l.revision, u.email AS actor, l.launched_at AS time, l.snapshot
    FROM launches l JOIN users u ON u.id = l.actor_id WHERE l.plan_id = ?`);

  function detail(plan) {
    const row = readBrief.get(plan.id, plan.revision);
    if (!row) return { ...plan, selectedCount: null };
    const brief = restoreBrief(row);
    const options = readOptions.all(plan.id, plan.revision).map(option => ({
      ...option, label: channels[option.id].label, selected: Boolean(option.selected),
      estimatedRegistrations: estimate(option),
    }));
    const totals = summarize(brief, options);
    const assets = plan.status !== 'draft'
      ? readAssets.all(plan.id, plan.revision).map(asset => ({ ...asset, content: JSON.parse(asset.content) }))
      : [];
    const state = { ...plan, brief, options, totals, selectedCount: totals.channels.length, assets };
    if (plan.status === 'launched') {
      const { snapshot, ...receipt } = readReceipt.get(plan.id);
      state.receipt = { ...receipt, ...JSON.parse(snapshot) };
    }
    return state;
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
    res.json(db.prepare(`SELECT u.email AS actor, a.action, a.target, a.revision, a.occurred_at AS time,
      a.asset_version AS assetVersion
      FROM audit_events a JOIN users u ON u.id = a.actor_id WHERE a.plan_id = ? ORDER BY a.id`)
      .all(req.params.id));
  });

  const create = db.prepare(`INSERT INTO plans(owner_id, title, updated_at)
    VALUES (?, ?, ?) RETURNING ${columns}`);
  const update = db.prepare(`UPDATE plans SET title = ?, updated_at = ?, revision = revision + 1, status = 'draft'
    WHERE id = ? AND revision = ? AND status IN ('draft', 'approved') RETURNING ${columns}`);
  const addBrief = db.prepare(`INSERT INTO plan_briefs
    (plan_id, revision, title, event_type, program, starts_at, time_zone, audience, registration_goal, paid_budget_cents)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
  const addOption = db.prepare(`INSERT INTO plan_options
    (plan_id, revision, channel, target, reason, cost_cents, budget_cents, selected)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)`);
  const log = db.prepare(`INSERT INTO audit_events
    (plan_id, actor_id, action, target, revision, occurred_at) VALUES (?, ?, ?, ?, ?, ?)`);
  const approve = db.prepare(`UPDATE plans SET status = 'approved', updated_at = ?
    WHERE id = ? AND revision = ? AND status = 'draft' RETURNING ${columns}`);
  const addAsset = db.prepare(`INSERT INTO assets (plan_id, plan_revision, key, content) VALUES (?, ?, ?, ?)`);
  const updateAsset = db.prepare(`UPDATE assets SET content = ?, version = version + 1,
    approved_version = NULL, approved_by = NULL, approved_at = NULL
    WHERE plan_id = ? AND plan_revision = ? AND key = ? AND version = ?`);
  const approveAsset = db.prepare(`UPDATE assets SET approved_version = version, approved_by = ?, approved_at = ?
    WHERE plan_id = ? AND plan_revision = ? AND key = ? AND version = ?`);
  const logAsset = db.prepare(`INSERT INTO audit_events
    (plan_id, actor_id, action, target, revision, occurred_at, asset_version) VALUES (?, ?, ?, ?, ?, ?, ?)`);

  function generationBrief(brief) {
    const startsAt = new Intl.DateTimeFormat('en-US', {
      month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit',
      timeZone: brief.timeZone, timeZoneName: 'short',
    }).format(new Date(brief.startsAt));
    return { ...brief, startsAt };
  }

  router.get('/:id/assets', (req, res) => {
    const plan = read.get(req.params.id);
    if (!plan) return res.status(404).json(missing);
    if (plan.status === 'draft') return res.status(409).json({ error: 'Approve the plan to view drafts.' });
    res.json(detail(plan).assets);
  });

  router.post('/:id/approve', async (req, res) => {
    const plan = read.get(req.params.id);
    if (!plan) return res.status(404).json(missing);
    if (!Number.isSafeInteger(req.body?.revision)) throw new InvalidInput('Revision required.');
    if (plan.status !== 'draft' || plan.revision !== req.body.revision) {
      return res.status(409).json({ error: 'This plan changed or was already approved. Reload to continue.' });
    }
    const current = detail(plan);
    if (!current.brief || !current.selectedCount) {
      return res.status(422).json({ error: 'Complete the brief and select at least one channel.' });
    }
    const keys = requiredKeys(current.totals.channels);
    const content = await Promise.all(keys.map(key => templates.generate(generationBrief(current.brief), key)));
    const now = new Date().toISOString();
    const result = transaction(db, () => {
      const updated = approve.get(now, plan.id, plan.revision);
      if (!updated) return null;
      keys.forEach((key, index) => addAsset.run(plan.id, plan.revision, key, JSON.stringify(content[index])));
      log.run(plan.id, req.actor.id, 'plan.approved', 'plan', plan.revision, now);
      return detail(updated);
    });
    if (!result) return res.status(409).json({ error: 'This plan changed. Reload before approving.' });
    res.json(result);
  });

  function currentAsset(req, res) {
    const plan = read.get(req.params.id);
    if (!plan) { res.status(404).json(missing); return; }
    if (!Number.isSafeInteger(req.body?.revision) || !Number.isSafeInteger(req.body?.version)) {
      res.status(422).json({ error: 'Plan revision and asset version are required.' }); return;
    }
    if (plan.status !== 'approved' || plan.revision !== req.body.revision) {
      res.status(409).json({ error: 'The plan changed. Reload to continue.' }); return;
    }
    const state = detail(plan);
    const asset = state.assets.find(item => item.key === req.params.key);
    if (!asset || !requiredKeys(state.totals.channels).includes(req.params.key)) {
      res.status(404).json({ error: 'Asset not found in this plan.' }); return;
    }
    if (asset.version !== req.body.version) {
      res.status(409).json({ error: 'This asset changed. Reload to continue.' }); return;
    }
    return { plan, state, asset };
  }

  function validShape(key, content) {
    if (!content || typeof content !== 'object' || Array.isArray(content)) return false;
    const text = value => typeof value === 'string' && value.length <= 8000 && !value.includes('\0');
    const only = (object, keys) => Object.keys(object).length === keys.length && keys.every(key => Object.hasOwn(object, key));
    if (Object.hasOwn(channels, key)) {
      return only(content, ['headline', 'description']) && text(content.headline) && text(content.description);
    }
    if (key === 'landing') return only(content, ['title', 'body', 'cta']) && [content.title, content.body, content.cta].every(text);
    if (key !== 'form' || !only(content, ['title', 'fields']) || !text(content.title) || !Array.isArray(content.fields)) return false;
    const expected = { name: 'text', email: 'email', emailConsent: 'checkbox' };
    return content.fields.length <= 3 && new Set(content.fields.map(field => field?.id)).size === content.fields.length &&
      content.fields.some(field => field?.id === 'name') && content.fields.some(field => field?.id === 'email') &&
      content.fields.every(field => field && only(field, ['id', 'type', 'label']) &&
        Object.hasOwn(expected, field.id) && field.type === expected[field.id] && text(field.label));
  }

  router.patch('/:id/assets/:key', (req, res) => {
    const current = currentAsset(req, res);
    if (!current) return;
    if (!validShape(req.params.key, req.body.content)) {
      return res.status(422).json({ error: 'Invalid asset fields.' });
    }
    const now = new Date().toISOString();
    transaction(db, () => {
      updateAsset.run(JSON.stringify(req.body.content), current.plan.id, current.plan.revision, current.asset.key, current.asset.version);
      logAsset.run(current.plan.id, req.actor.id, 'asset.edited', current.asset.key, current.plan.revision, now, current.asset.version + 1);
    });
    res.json(detail(read.get(current.plan.id)));
  });

  router.post('/:id/assets/:key/regenerate', async (req, res) => {
    const current = currentAsset(req, res);
    if (!current) return;
    const content = await templates.generate(generationBrief(current.state.brief), current.asset.key, current.asset.version);
    const now = new Date().toISOString();
    const changed = transaction(db, () => {
      const latest = read.get(current.plan.id);
      if (latest.status !== 'approved' || latest.revision !== current.plan.revision) return false;
      const result = updateAsset.run(JSON.stringify(content), current.plan.id, current.plan.revision, current.asset.key, current.asset.version);
      if (!result.changes) return false;
      logAsset.run(current.plan.id, req.actor.id, 'asset.regenerated', current.asset.key, current.plan.revision, now, current.asset.version + 1);
      return true;
    });
    if (!changed) return res.status(409).json({ error: 'The plan or asset changed. Reload to continue.' });
    res.json(detail(read.get(current.plan.id)));
  });

  router.post('/:id/assets/:key/approve', (req, res) => {
    const current = currentAsset(req, res);
    if (!current) return;
    const issues = checkContent(current.asset.key, current.asset.content);
    if (issues.length) return res.status(422).json({ error: 'Resolve the checks before approving.', issues });
    if (current.asset.approvedVersion === current.asset.version) return res.json(current.state);
    const now = new Date().toISOString();
    transaction(db, () => {
      approveAsset.run(req.actor.id, now, current.plan.id, current.plan.revision, current.asset.key, current.asset.version);
      logAsset.run(current.plan.id, req.actor.id, 'asset.approved', current.asset.key, current.plan.revision, now, current.asset.version);
    });
    res.json(detail(read.get(current.plan.id)));
  });

  const launch = db.prepare(`UPDATE plans SET status = 'launched', updated_at = ?
    WHERE id = ? AND revision = ? AND status = 'approved' RETURNING ${columns}`);
  const addReceipt = db.prepare(`INSERT INTO launches (plan_id, revision, actor_id, launched_at, snapshot)
    VALUES (?, ?, ?, ?, ?)`);

  router.post('/:id/launch', (req, res) => {
    const { revision, confirmed, versions } = req.body ?? {};
    if (confirmed !== true) throw new InvalidInput('Confirm the simulated launch.');
    if (!Number.isSafeInteger(revision) || !versions || typeof versions !== 'object' || Array.isArray(versions)) {
      throw new InvalidInput('Plan revision and reviewed asset versions are required.');
    }
    // Hold the write lock from the final review through the receipt and audit writes.
    const result = transaction(db, () => {
      const plan = read.get(req.params.id);
      if (!plan) return null;
      if (plan.revision !== revision) return { error: 'The plan changed. Reload before launching.' };
      if (plan.status === 'draft') return { error: 'Approve the current plan first.' };
      const state = detail(plan);
      const summary = state.receipt ?? launchSummary(state);
      if (!isDeepStrictEqual(versions, summary.versions)) {
        return { error: 'The assets changed. Reload and review the latest versions.' };
      }
      if (state.receipt) return state;
      if (state.assets.some(asset => !validShape(asset.key, asset.content))) {
        return { error: 'Invalid asset fields. Review the drafts before launching.' };
      }
      try {
        checkLaunch({ ...plan, channels: state.totals.channels }, state.assets, confirmed);
      } catch (error) {
        return { error: error.message };
      }
      const now = new Date().toISOString();
      const updated = launch.get(now, plan.id, revision);
      addReceipt.run(plan.id, revision, req.actor.id, now, JSON.stringify(summary));
      log.run(plan.id, req.actor.id, 'plan.launched', 'plan', revision, now);
      return detail(updated);
    });
    if (!result) return res.status(404).json(missing);
    if (result.error) return res.status(409).json(result);
    res.json(result);
  });

  function save(req, res) {
    const { id } = req.params;
    const previous = id && read.get(id);
    if (id && !previous) return res.status(404).json(missing);
    if (id && !Number.isSafeInteger(req.body?.revision)) throw new InvalidInput('Revision required.');
    const conflict = { error: 'This draft changed. Reload the latest version before editing.' };
    if (id && (previous.revision !== req.body.revision || previous.status === 'launched')) {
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
