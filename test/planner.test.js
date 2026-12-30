import test from 'node:test';
import assert from 'node:assert/strict';
import { recommend, summarize, estimate } from '../src/planner/recommendations.js';
import { checkApproval, checkContent, checkLaunch, requireApprovedPlan, requireMarketing, requiredKeys } from '../src/planner/review.js';
import { templates } from '../src/planner/templates.js';

const brief = {
  program: 'Online MBA', eventType: 'webinar', title: 'Explore the Online MBA',
  audience: 'Working professionals', startsAt: 'Jan 14, 2027 at 6 pm ET',
  paidBudgetCents: 400000, registrationGoal: 100,
};
const plan = { status: 'approved', revision: 1, channels: ['google'] };
const ad = { headline: 'a'.repeat(30), description: 'b'.repeat(90) };

async function approvedAssets() {
  return Promise.all(requiredKeys(plan.channels).map(async key => ({
    key, planRevision: 1, content: await templates.generate(brief, key), version: 1, approvedVersion: 1,
  })));
}

test('four relevant options allocate every cent, even with an uneven split', () => {
  const options = recommend({ ...brief, paidBudgetCents: 400003 });
  assert.equal(options.length, 4);
  assert.equal(options.reduce((n, option) => n + option.budgetCents, 0), 400003);
  for (const option of options) {
    assert.match(option.target, /Working professionals/);
    assert.match(option.reason, /Online MBA/);
  }
});

test('selection totals exclude unchecked options and update after a budget edit', () => {
  const options = recommend(brief);
  for (const option of options) option.selected = option.id !== 'retargeting';
  const before = summarize(brief, options);
  assert.equal(before.registrations, 96);
  assert.equal(before.gap, 4);
  options.find(o => o.id === 'meta').budgetCents += 10000;
  const after = summarize(brief, options);
  assert.equal(after.registrations, 100);
  assert.equal(after.spendCents, 350000);
  assert.equal(after.remainingCents, 50000);
  assert.equal(after.gap, 0);
});

test('estimates round down and reject negative or fractional cents', () => {
  assert.equal(estimate({ id: 'meta', budgetCents: 4999 }), 1);
  for (const budgetCents of [-1, 1.5]) assert.throws(() => estimate({ id: 'meta', budgetCents }), RangeError);
});

test('Google accepts exactly 30 headline and 90 description characters', () => {
  assert.deepEqual(checkContent('google', ad), []);
});

test('Google rejects a 31-character headline', () => {
  assert.match(checkContent('google', { ...ad, headline: ad.headline + '!' })[0], /Headline.*30/);
});

test('Google rejects a 91-character description', () => {
  assert.match(checkContent('google', { ...ad, description: ad.description + '!' })[0], /Description.*90/);
});

test('admission and employment promises block approval even outside ad copy', async () => {
  const [google, landing, form] = await approvedAssets();
  google.content.headline = 'Guaranteed admission!';
  landing.content.body = 'You will get a job.';
  form.content.fields[0].label = 'Admission is GUARANTEED';
  for (const asset of [google, landing, form]) assert.throws(() => checkApproval(plan, asset), /promises/);
});

test('neutral admissions language is allowed', () => {
  assert.deepEqual(checkContent('google', {
    headline: 'Meet the admissions team', description: 'Advisors will be available for questions.',
  }), []);
});

test('a regular email input cannot substitute for the email consent checkbox', async () => {
  const form = await templates.generate(brief, 'form');
  form.fields.pop();
  assert.match(checkContent('form', form)[0], /consent/);
});

test('consent must be an opt-in label and common definite promises are detected', async () => {
  const form = await templates.generate(brief, 'form');
  form.fields[2].label = 'Email address';
  assert.match(checkContent('form', form).join(' '), /consent/);
  form.fields[2].label = 'Email consent';
  assert.deepEqual(checkContent('form', form), []);
  for (const description of ['You will definitely get a job.', 'We assure you admission.']) {
    assert.match(checkContent('google', { headline: 'Explore the program', description }).join(' '), /promises/);
  }
});

test('generation requires plan approval and at least one selected option', () => {
  assert.throws(() => requireApprovedPlan({ ...plan, status: 'draft' }), /Approve/);
  assert.throws(() => requiredKeys([]), /Select/);
  assert.deepEqual(requiredKeys(['google', 'meta']), ['google', 'meta', 'landing', 'form']);
});

test('offline templates generate editable variants for all six asset keys', async () => {
  for (const key of requiredKeys(recommend(brief).map(o => o.id))) {
    const original = await templates.generate(brief, key);
    const regenerated = await templates.generate(brief, key, 1);
    assert.notDeepEqual(original, regenerated);
    assert.deepEqual(checkContent(key, original), []);
    assert.deepEqual(checkContent(key, regenerated), []);
  }
});

test('an asset from an older plan revision cannot be approved', async () => {
  const [asset] = await approvedAssets();
  assert.throws(() => checkApproval({ ...plan, revision: 2 }, asset), /current plan/);
});

test('launch rejects missing, duplicate and empty asset sets', async () => {
  const [google, landing] = await approvedAssets();
  for (const assets of [[], [google, landing], [google, landing, landing]]) {
    assert.throws(() => checkLaunch(plan, assets, true));
  }
});

test('editing after approval makes the old approval insufficient', async () => {
  const assets = await approvedAssets();
  assets[0].version += 1;
  assert.throws(() => checkLaunch(plan, assets, true), /latest version/);
});

test('launch rechecks content even if every version appears approved', async () => {
  const assets = await approvedAssets();
  assets[2].content.fields.pop();
  assert.throws(() => checkLaunch(plan, assets, true), /consent/);
});

test('launch needs explicit confirmation and cannot repeat on a launched plan', async () => {
  const assets = await approvedAssets();
  assert.throws(() => checkLaunch(plan, assets, false), /Confirm/);
  assert.doesNotThrow(() => checkLaunch(plan, assets, true));
  assert.throws(() => checkLaunch({ ...plan, status: 'launched' }, assets, true), /Approve/);
});

test('the role guard admits Marketing and denies the advisor and missing actors', () => {
  assert.doesNotThrow(() => requireMarketing({ id: 1, role: 'marketing' }));
  assert.throws(() => requireMarketing({ id: 2, role: 'advisor' }), /Marketing/);
  assert.throws(() => requireMarketing(null), /Marketing/);
});
