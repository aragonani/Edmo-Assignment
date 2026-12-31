import { Router } from 'express';
import { isDeepStrictEqual } from 'node:util';
import { transaction } from './database.js';
import { InvalidInput, prepareChange } from './campaign.js';
import { channels, estimate, summarize } from '../src/planner/recommendations.js';
import { checkContent, checkLaunch, launchSummary, requiredKeys } from '../src/planner/review.js';
import { templates } from '../src/planner/templates.js';

class Conflict extends Error {}
class NotFound extends Error {}

function summary({ _id, title, status, revision, updatedAt, options }) {
  return { id: _id, title, status, revision, updatedAt,
    selectedCount: options ? options.filter(option => option.selected).length : null };
}

function detail(plan) {
  const state = summary(plan);
  if (!plan.brief) return state;
  const options = plan.options.map(option => ({
    ...option, label: channels[option.id].label, estimatedRegistrations: estimate(option),
  }));
  return { ...state, brief: plan.brief, options, totals: summarize(plan.brief, options),
    assets: plan.assets.map(({ approvedBy, ...asset }) => asset), receipt: plan.receipt };
}

function generationBrief(brief) {
  const startsAt = new Intl.DateTimeFormat('en-US', {
    month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit',
    timeZone: brief.timeZone, timeZoneName: 'short',
  }).format(new Date(brief.startsAt));
  return { ...brief, startsAt };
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
      typeof field.id === 'string' && Object.hasOwn(expected, field.id) && field.type === expected[field.id] && text(field.label));
}

export function plansRouter(db, generator = templates) {
  const router = Router();
  const plans = db.collection('plans');
  const audit = db.collection('audit_events');

  router.param('id', (req, res, next, id) => {
    if (!/^[1-9]\d*$/.test(id) || !Number.isSafeInteger(Number(id))) throw new NotFound('Draft not found.');
    req.planId = Number(id);
    next();
  });

  async function read(id, session) {
    const plan = await plans.findOne({ _id: id }, { session });
    if (!plan) throw new NotFound('Draft not found.');
    return plan;
  }

  router.get('/', async (_req, res) => {
    const rows = await plans.find({}, { projection: {
      title: 1, status: 1, revision: 1, updatedAt: 1, 'options.selected': 1,
    } }).sort({ updatedAt: -1, _id: -1 }).toArray();
    res.json(rows.map(summary));
  });
  router.get('/:id', async (req, res) => res.json(detail(await read(req.planId))));
  router.get('/:id/audit', async (req, res) => {
    await read(req.planId);
    res.json(await audit.find({ planId: req.planId }, {
      projection: { _id: 0, planId: 0, sequence: 0 },
    }).sort({ sequence: 1 }).toArray());
  });
  router.get('/:id/assets', async (req, res) => {
    const plan = await read(req.planId);
    if (plan.status === 'draft') throw new Conflict('Approve the plan to view drafts.');
    res.json(detail(plan).assets);
  });

  // Each retry reads a fresh snapshot and rechecks the submitted revision before writing.
  function change(apply, prepare) {
    return async (req, res) => {
      const prepared = prepare ? await prepare(req, await read(req.planId)) : undefined;
      const saved = await transaction(db, async session => {
        const { planId, actor } = req;
        const plan = planId ? await read(planId, session) : { ownerId: actor.id, revision: 0, eventCount: 0 };
        const previous = { ...plan };
        const time = new Date().toISOString();
        const events = await apply(req, plan, time, prepared);
        if (!events.length) return detail(plan);
        if (!planId) {
          const counter = await db.collection('counters').findOneAndUpdate({ _id: 'plans' },
            { $inc: { value: 1 } }, { session, returnDocument: 'after' });
          plan._id = counter.value;
        }
        plan.updatedAt = time;
        const entries = events.map(([action, target, assetVersion = null]) => ({
          planId: plan._id, sequence: ++plan.eventCount, actor: actor.email, time,
          action, target, revision: plan.revision, assetVersion,
        }));
        if (planId) {
          await plans.replaceOne({ _id: planId }, plan, { session });
          if (previous.revision !== plan.revision) {
            const { _id, ...snapshot } = previous;
            await db.collection('revisions').insertOne({ planId, ...snapshot }, { session });
          }
        } else {
          await plans.insertOne(plan, { session });
        }
        await audit.insertMany(entries, { session });
        return detail(plan);
      });
      res.status(req.planId ? 200 : 201).json(saved);
    };
  }

  const save = change((req, plan) => {
    if (req.planId && !Number.isSafeInteger(req.body?.revision)) throw new InvalidInput('Revision required.');
    if (req.planId && (plan.revision !== req.body.revision || plan.status === 'launched')) {
      throw new Conflict('This draft changed. Reload the latest version before editing.');
    }
    const { title, brief, options, events } = prepareChange(req.body, req.planId ? plan : null);
    if (events.length) {
      Object.assign(plan, { title, status: 'draft', revision: plan.revision + 1, assets: [] });
      if (brief) Object.assign(plan, { brief, options });
    }
    return events;
  });
  router.post('/', save);
  router.patch('/:id', save);

  function checkPlanApproval(req, plan) {
    if (!Number.isSafeInteger(req.body?.revision)) throw new InvalidInput('Revision required.');
    if (plan.status !== 'draft' || plan.revision !== req.body.revision) {
      throw new Conflict('This plan changed or was already approved. Reload to continue.');
    }
    const current = detail(plan);
    if (!current.selectedCount) throw new InvalidInput('Complete the brief and select at least one channel.');
    return requiredKeys(current.totals.channels);
  }
  router.post('/:id/approve', change((req, plan, _time, assets) => {
    checkPlanApproval(req, plan);
    plan.assets = assets;
    plan.status = 'approved';
    return [['plan.approved', 'plan']];
  }, async (req, plan) => {
    const keys = checkPlanApproval(req, plan);
    const brief = generationBrief(plan.brief);
    return Promise.all(keys.map(async key => {
      const content = await generator.generate(brief, key);
      if (!validShape(key, content)) throw new Error('Invalid generated asset.');
      return { key, planRevision: plan.revision, content,
        version: 1, approvedVersion: null, approvedBy: null, approvedAt: null };
    }));
  }));

  function currentAsset(req, plan) {
    const { revision, version } = req.body ?? {};
    if (!Number.isSafeInteger(revision) || !Number.isSafeInteger(version)) {
      throw new InvalidInput('Plan revision and asset version are required.');
    }
    if (plan.status !== 'approved' || plan.revision !== revision) {
      throw new Conflict('The plan changed. Reload to continue.');
    }
    const key = req.params.key;
    const asset = plan.assets.find(item => item.key === key && item.planRevision === revision);
    if (!asset || !requiredKeys(detail(plan).totals.channels).includes(key)) {
      throw new NotFound('Asset not found in this plan.');
    }
    if (asset.version !== version) throw new Conflict('This asset changed. Reload to continue.');
    return asset;
  }

  function assetChange(action) {
    return change((req, plan, time, generated) => {
      const asset = currentAsset(req, plan);
      const { version, content } = req.body;
      const key = req.params.key;
      if (action === 'asset.approved') {
        const issues = checkContent(key, asset.content);
        if (issues.length) throw new InvalidInput('Resolve the checks before approving.', {}, issues);
        if (asset.approvedVersion === version) return [];
        Object.assign(asset, { approvedVersion: version, approvedBy: req.actor.id, approvedAt: time });
      } else {
        const next = action === 'asset.edited' ? content : generated;
        if (!validShape(key, next)) throw new InvalidInput('Invalid asset fields.');
        Object.assign(asset, { content: next, version: version + 1, approvedVersion: null, approvedBy: null, approvedAt: null });
      }
      return [[action, key, asset.version]];
    }, action !== 'asset.regenerated' ? undefined : async (req, plan) => {
      const asset = currentAsset(req, plan);
      return generator.generate(generationBrief(plan.brief), asset.key, asset.version);
    });
  }
  router.patch('/:id/assets/:key', assetChange('asset.edited'));
  router.post('/:id/assets/:key/regenerate', assetChange('asset.regenerated'));
  router.post('/:id/assets/:key/approve', assetChange('asset.approved'));

  router.post('/:id/launch', change((req, plan, time) => {
    const { revision, confirmed, versions } = req.body ?? {};
    if (confirmed !== true) throw new InvalidInput('Confirm the simulated launch.');
    if (!Number.isSafeInteger(revision) || !versions || typeof versions !== 'object' || Array.isArray(versions)) {
      throw new InvalidInput('Plan revision and reviewed asset versions are required.');
    }
    if (plan.revision !== revision) throw new Conflict('The plan changed. Reload before launching.');
    if (plan.status === 'draft') throw new Conflict('Approve the current plan first.');
    const state = detail(plan);
    const snapshot = plan.receipt ?? launchSummary(state);
    if (!isDeepStrictEqual(versions, snapshot.versions)) {
      throw new Conflict('The assets changed. Reload and review the latest versions.');
    }
    if (plan.receipt) return [];
    if (plan.assets.some(asset => !validShape(asset.key, asset.content))) {
      throw new Conflict('Invalid asset fields. Review the drafts before launching.');
    }
    try {
      checkLaunch({ ...plan, channels: state.totals.channels }, plan.assets, confirmed);
    } catch (error) {
      throw new Conflict(error.message);
    }
    plan.status = 'launched';
    plan.receipt = { revision, actor: req.actor.email, time, ...snapshot };
    return [['plan.launched', 'plan']];
  }));

  router.use((error, _req, res, next) => {
    if (error instanceof NotFound) return res.status(404).json({ error: error.message });
    if (error instanceof Conflict) return res.status(409).json({ error: error.message });
    if (!(error instanceof InvalidInput)) return next(error);
    res.status(422).json({ error: error.message, fields: error.fields, issues: error.issues });
  });
  return router;
}
