import { channels } from './recommendations.js';

// These guards expect server-loaded actors, plans and assets. HTTP authorization and
// transactional writes must be wired in by the application layer.
export function requireMarketing(actor) {
  if (!actor?.id || actor.role !== 'marketing') throw new Error('Marketing access required.');
}

export function requiredKeys(channelIds) {
  if (!channelIds?.length) throw new Error('Select a channel before approving the plan.');
  if (channelIds.some(id => !Object.hasOwn(channels, id)) ||
      new Set(channelIds).size !== channelIds.length) throw new Error('Invalid channel selection.');
  return [...channelIds, 'landing', 'form'];
}

// A transparent first pass for the prototype. Flag examples of promises in either
// word order, including "admission is guaranteed" and "we guarantee a job".
function promisesOutcome(text) {
  const normalized = text.normalize('NFKC').toLowerCase().replace(/[^a-z0-9%]+/g, ' ');
  // ponytail: phrase matching is a heuristic. Expand regression cases or add human review when copy patterns grow.
  const outcome = /\b(admissions?|admitted|admit|acceptance|accepted|jobs?|employment|careers?|salar(?:y|ies)|placements?|outcomes?|success|scholarships?|hired|income|promotions?|results?|earnings?|degree|get in)\b/;
  const promise = /\b(guarantee[ds]?|guaranteeing|promise[ds]?|assur(?:e|es|ed|ing)|automatic(?:ally)?)\b|\b100 *%/;
  const definite = /\b(will|you ll|we ll) (?:(?:definitely|certainly|surely|automatically) )?(get|gain|secure|receive|land|find|earn|have|be offered|be granted|be admitted|be accepted|be hired|admit you|accept you)\b/;
  return outcome.test(normalized) && (promise.test(normalized) || definite.test(normalized));
}

export function checkContent(key, content) {
  const errors = [];
  const copy = [];
  function checkField(name, text, limit) {
    if (typeof text !== 'string' || !text.trim()) {
      errors.push(name + ' is required.');
      return;
    }
    copy.push(text);
    if (limit && Array.from(text).length > limit) errors.push(name + ' exceeds ' + limit + ' characters.');
  }
  if (Object.hasOwn(channels, key)) {
    checkField('Headline', content.headline, channels[key].headline);
    checkField('Description', content.description, channels[key].description);
  } else if (key === 'landing') {
    checkField('Title', content.title);
    checkField('Body', content.body);
    checkField('Call to action', content.cta);
  } else if (key === 'form') {
    checkField('Title', content.title);
    const fields = Array.isArray(content.fields) ? content.fields : [];
    for (const field of fields) checkField('Field label', field.label);
    if (!fields.some(field => field.id === 'emailConsent' && field.type === 'checkbox' &&
      /\be[- ]?mail\b/i.test(field.label) &&
      /\b(consent|agree|permission|opt[ -]?in|subscribe|receive)\b/i.test(field.label))) {
      errors.push('Add an email consent checkbox.');
    }
  } else {
    throw new Error('Unknown asset.');
  }
  if (promisesOutcome(copy.join(' '))) errors.push('Remove promises of admission or outcomes.');
  return errors;
}

export function requireApprovedPlan(plan) {
  if (plan?.status !== 'approved') throw new Error('Approve the current plan first.');
  return requiredKeys(plan.channels);
}

export function checkApproval(plan, asset) {
  if (!requireApprovedPlan(plan).includes(asset.key) || asset.planRevision !== plan.revision) {
    throw new Error('Asset does not belong to the current plan.');
  }
  const errors = checkContent(asset.key, asset.content);
  if (errors.length) throw new Error(errors.join(' '));
}

export function checkLaunch(plan, assets, confirmed) {
  const keys = requireApprovedPlan(plan);
  if (confirmed !== true) throw new Error('Confirm the simulated launch.');
  if (assets.length !== keys.length) throw new Error('Incomplete or unexpected asset set.');
  for (const key of keys) {
    const asset = assets.find(item => item.key === key);
    if (!asset || !Number.isInteger(asset.version) || asset.version < 1 ||
        asset.approvedVersion !== asset.version) throw new Error('Review the latest version of ' + key + '.');
    checkApproval(plan, asset);
  }
}

export function launchSummary({ options, totals, assets }) {
  return {
    channels: options.filter(option => option.selected).map(({ id, label, budgetCents }) =>
      ({ id, label, budgetCents })),
    spendCents: totals.spendCents,
    versions: Object.fromEntries(assets.map(asset => [asset.key, asset.version])),
  };
}
