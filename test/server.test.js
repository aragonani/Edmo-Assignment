import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { migrate } from '../scripts/migrate-sqlite.js';
import { once } from 'node:events';
import { localUri, openDatabase } from '../server/database.js';
import { createApp } from '../server/app.js';
import { templates } from '../src/planner/templates.js';
import { checkContent } from '../src/planner/review.js';
import { createGenerator } from '../server/generator.js';

const config = { marketingPassword: randomUUID(), advisorPassword: randomUUID(), secure: false };
const credentials = role => ({ email: role + '@example.edu', password: config[role + 'Password'] });

const testDatabase = () => 'edmo_test_' + randomUUID();

async function rejectWrites(db, collection = 'audit_events') {
  await db.command({ collMod: collection, validator: { _id: { $exists: false } } });
}

async function fixture(t, name = testDatabase(), secure = false, generator) {
  const db = await openDatabase(localUri(name));
  const server = createApp(db, { ...config, secure, generator }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  const origin = 'http://127.0.0.1:' + server.address().port;
  async function close() {
    if (!server.listening) return;
    await new Promise(resolve => server.close(resolve));
    await db.client.close();
  }
  t.after(async () => {
    if (server.listening) {
      try { await db.dropDatabase(); }
      finally { await close(); }
    }
  });
  async function send(method, url, cookie = '', data, headers = {}) {
    return fetch(origin + '/api/' + url, {
      method, headers: { cookie, 'content-type': 'application/json', 'x-edmo-client': 'planner', ...headers },
      body: data ? JSON.stringify(data) : undefined,
    });
  }
  async function login(role) {
    const res = await send('POST', 'session', '', { ...credentials(role), role: 'marketing' });
    assert.equal(res.status, 200);
    assert.equal((await res.json()).user.role, role);
    return res.headers.get('set-cookie').split(';')[0];
  }
  return { db, send, login, close, origin };
}

test('I1: every planner operation denies anonymous and advisor access before reading data', async t => {
  const { send, login, db } = await fixture(t);
  const advisor = await login('advisor');
  for (const route of ['GET plans', 'POST plans', 'GET plans/1', 'PATCH plans/1',
    'POST plans/1/approve', 'GET plans/1/assets', 'PATCH plans/1/assets/form', 'POST plans/1/assets/form/regenerate',
    'POST plans/1/assets/form/approve', 'POST plans/1/launch', 'GET plans/1/audit']) {
    const [method, url] = route.split(' ');
    for (const [actor, status] of [['', 401], [advisor, 403]]) {
      const res = await send(method, url, actor, method === 'GET' ? null :
        { role: 'marketing', title: 'Forged', confirmed: true }, { 'x-role': 'marketing' });
      assert.equal(res.status, status, route);
      assert.deepEqual(Object.keys(await res.json()), ['error']);
    }
  }
  assert.equal(await db.collection('plans').countDocuments(), 0);
  assert.equal(await db.collection('audit_events').countDocuments(), 0);
});

test('I2: reopen MongoDB and recover the exact draft revision, session and audit trail', async t => {
  const name = testDatabase();
  const first = await fixture(t, name);
  const actor = await first.login('marketing');
  const created = await first.send('POST', 'plans', actor,
    { title: ' Webinar ', status: 'approved', revision: 7, owner_id: 2 });
  assert.equal(created.status, 201);
  const plan = await created.json();
  assert.equal(plan.title, 'Webinar');
  assert.equal(plan.status, 'draft');
  assert.equal(plan.revision, 1);
  const updated = await first.send('PATCH', 'plans/1', actor, { title: 'Online MBA webinar', revision: 1 });
  const expected = await updated.json();
  assert.equal(expected.revision, 2);
  assert.equal(expected.title, 'Online MBA webinar');
  await first.close();
  const { send, db } = await fixture(t, name);
  assert.deepEqual(await (await send('GET', 'plans/1', actor)).json(), expected);
  assert.deepEqual(await (await send('GET', 'plans', actor)).json(), [expected]);
  const events = await (await send('GET', 'plans/1/audit', actor)).json();
  assert.deepEqual(events.map(e => e.action), ['plan.created', 'plan.renamed']);
  assert.ok(events.every(e => e.actor === 'marketing@example.edu' && Date.parse(e.time)));
  assert.equal(await db.collection('users').countDocuments(), 2);
});

test('invalid and stale writes do not modify the draft or add audit records', async t => {
  const { login, send } = await fixture(t);
  const actor = await login('marketing');
  for (const title of [' ', 'a'.repeat(121), 123, null]) {
    assert.equal((await send('POST', 'plans', actor, { title })).status, 422);
  }
  await send('POST', 'plans', actor, { title: 'Original' });
  assert.equal((await send('PATCH', 'plans/1', actor, { title: 'Change', revision: 0 })).status, 409);
  assert.equal((await send('GET', 'plans/999/audit', actor)).status, 404);
  assert.equal((await (await send('GET', 'plans/1', actor)).json()).title, 'Original');
  assert.equal((await (await send('GET', 'plans/1/audit', actor)).json()).length, 1);
});

test('an audit insertion error rolls back the entire change', async t => {
  const logError = t.mock.method(console, 'error', () => {});
  const { login, send, db } = await fixture(t);
  const actor = await login('marketing');
  await rejectWrites(db);
  assert.equal((await send('POST', 'plans', actor, { title: 'No partial write' })).status, 500);
  assert.equal(logError.mock.callCount(), 1);
  assert.deepEqual(await (await send('GET', 'plans', actor)).json(), []);
});

test('passwords cannot cross roles and invalid sessions cannot read drafts', async t => {
  const { send, db, login } = await fixture(t);
  const refused = await send('POST', 'session', '', { ...credentials('marketing'), password: config.advisorPassword });
  assert.equal(refused.status, 401);
  assert.equal(refused.headers.get('set-cookie'), null);
  const cookie = await login('marketing');
  assert.equal((await send('GET', 'plans', cookie + 'tamper')).status, 401);
  await db.collection('sessions').updateMany({}, { $set: { expiresAt: new Date(0) } });
  assert.equal((await send('GET', 'plans', cookie)).status, 401);
});

test('sign-in rotates the session and logout revokes it on the server', async t => {
  const { send, login } = await fixture(t);
  const oldCookie = await login('marketing');
  const changed = await send('POST', 'session', oldCookie, credentials('advisor'));
  const current = changed.headers.get('set-cookie').split(';')[0];
  assert.notEqual(oldCookie, current);
  assert.equal((await send('GET', 'plans', oldCookie)).status, 401);
  assert.equal((await send('GET', 'plans', current)).status, 403);
  assert.equal((await send('DELETE', 'session', current)).status, 204);
  assert.equal((await send('GET', 'plans', current)).status, 401);
});

test('production issues a secure opaque cookie and refuses cross-site writes', async t => {
  const { send } = await fixture(t, undefined, true);
  const res = await send('POST', 'session', '', credentials('marketing'));
  const cookie = res.headers.get('set-cookie');
  assert.match(cookie, /^__Host-edmo=/);
  for (const flag of ['HttpOnly','Secure','SameSite=Strict']) assert.ok(cookie.includes(flag));
  assert.doesNotMatch(cookie, /marketing|example.edu/);
  const rejected = await send('POST', 'plans', cookie.split(';')[0], { title: 'Demo' },
    { 'sec-fetch-site': 'cross-site' });
  assert.equal(rejected.status, 403);
});

test('configuration fails closed on missing or identical passwords', () => {
  assert.throws(() => createApp(null, {}), /distinct/);
  assert.throws(() => createApp(null, { ...config, advisorPassword: config.marketingPassword }), /distinct/);
});

const webinar = {
  title: 'Online MBA information session', eventType: 'Webinar', audience: 'Working professionals',
  program: 'Online MBA', date: '2027-01-14', time: '18:00', timeZone: 'America/New_York',
  registrationGoal: 100, paidBudgetCents: 400000,
};

test('I2: full brief, budget, targeting and choices survive a database restart', async t => {
  const name = testDatabase();
  const first = await fixture(t, name);
  const actor = await first.login('marketing');
  const created = await first.send('POST', 'plans', actor, { brief: { ...webinar, title: '  ' + webinar.title + '  ' } });
  assert.equal(created.status, 201);
  const plan = await created.json();
  assert.deepEqual(plan.brief, { ...webinar, startsAt: '2027-01-14T23:00:00Z' });
  assert.deepEqual(plan.options.map(o => o.estimatedRegistrations), [40, 40, 16, 30]);
  assert.deepEqual(plan.options.map(o => o.costCents), [4000, 2500, 5000, 2000]);
  assert.equal(plan.selectedCount, 0);
  const options = plan.options.slice(0, 3).map(o => ({ id: o.id, selected: true }));
  const selected = await (await first.send('PATCH', 'plans/1', actor, { revision: 1, options })).json();
  assert.deepEqual(selected.totals, {
    channels: ['google', 'meta', 'linkedin'], spendCents: 340000, registrations: 96, remainingCents: 60000, gap: 4,
  });
  const edited = await (await first.send('PATCH', 'plans/1', actor, {
    revision: 2, status: 'approved', totals: { registrations: 800 },
    options: [{ id: 'meta', budgetCents: 110000, costCents: 1, estimatedRegistrations: 999, reason: 'fake' }],
  })).json();
  assert.equal(edited.status, 'draft');
  assert.equal(edited.options[1].costCents, 2500);
  assert.equal(edited.options[1].estimatedRegistrations, 44);
  assert.equal(edited.options[1].reason, plan.options[1].reason);
  assert.deepEqual(edited.totals, {
    channels: ['google', 'meta', 'linkedin'], spendCents: 350000, registrations: 100, remainingCents: 50000, gap: 0,
  });
  await first.close();
  const { send } = await fixture(t, name);
  assert.deepEqual(await (await send('GET', 'plans/1', actor)).json(), edited);
  const audit = await (await send('GET', 'plans/1/audit', actor)).json();
  assert.deepEqual(audit.map(row => [row.action, row.target, row.revision]), [
    ['brief.created', 'brief', 1], ['option.selected', 'google', 2],
    ['option.selected', 'meta', 2], ['option.selected', 'linkedin', 2], ['option.budget', 'meta', 3],
  ]);
  assert.ok(audit.every(event => event.actor === 'marketing@example.edu' && Date.parse(event.time)));
});

test('server returns field errors for malformed briefs, invalid amounts and clock changes', async t => {
  const { send, login, db } = await fixture(t);
  const actor = await login('marketing');
  for (const [field, value] of [['title', ' '], ['program', null], ['eventType', ''], ['audience', 1],
    ['time', '25:15'], ['date', '2027-02-29'], ['timeZone', 'System'], ['registrationGoal', 0],
    ['registrationGoal', 2.2], ['paidBudgetCents', -5], ['paidBudgetCents', 1.1], ['paidBudgetCents', '4000']]) {
    const result = await send('POST', 'plans', actor, { brief: { ...webinar, [field]: value } });
    assert.equal(result.status, 422);
    assert.ok((await result.json()).fields[field], field);
  }
  for (const [date, time] of [['2027-03-14', '02:30'], ['2027-11-07', '01:30']]) {
    const result = await send('POST', 'plans', actor, { brief: { ...webinar, date, time } });
    assert.equal(result.status, 422);
    assert.match((await result.json()).fields.time, /clock change/);
  }
  assert.equal(await db.collection('plans').countDocuments(), 0);
});

test('legacy drafts upgrade in place, retain selections and refresh audience and reasons', async t => {
  const { send, login } = await fixture(t);
  const actor = await login('marketing');
  const update = changes => send('PATCH', 'plans/1', actor, changes);
  await send('POST', 'plans', actor, { title: 'Existing title' });
  assert.equal((await update({ revision: 1, options: [{ id: 'meta', selected: true }] })).status, 422);
  await update({ revision: 1, brief: webinar });
  await update({ revision: 2, options: [{ id: 'meta', selected: true, budgetCents: 112345 }] });
  const brief = { ...webinar, audience: 'Transfer students', program: 'Data Science', date: '2027-07-14',
    timeZone: 'America/Los_Angeles', registrationGoal: 20, paidBudgetCents: 100000 };
  const plan = await (await update({ revision: 3, brief })).json();
  assert.equal(plan.brief.startsAt, '2027-07-15T01:00:00Z');
  assert.equal(plan.totals.remainingCents, -12345);
  assert.equal(plan.totals.registrations, 44);
  assert.equal(plan.totals.gap, 0);
  assert.deepEqual(plan.totals.channels, ['meta']);
  assert.ok(plan.options.every(o => o.target.includes(brief.audience) && o.reason.includes(brief.program)));
  const renamed = await (await update({ revision: 4, title: 'Renamed' })).json();
  assert.equal(renamed.brief.title, 'Renamed');
  assert.deepEqual(renamed.options, plan.options);
  assert.equal((await update({ revision: 4, options: [{ id: 'meta', selected: false }] })).status, 409);
});

test('changing an untouched allocation re-splits cents, including zero budgets', async t => {
  const { send, login } = await fixture(t);
  const actor = await login('marketing');
  const created = await send('POST', 'plans', actor, { brief: { ...webinar, paidBudgetCents: 0 } });
  assert.ok((await created.json()).options.every(o => !o.estimatedRegistrations && !o.budgetCents));
  const edited = await send('PATCH', 'plans/1', actor, { revision: 1, brief: { ...webinar, paidBudgetCents: 400003 } });
  const { options } = await edited.json();
  assert.deepEqual(options.map(o => o.budgetCents), [160001, 100000, 80000, 60002]);
});

test('invalid option edits cannot cause partial writes, including mixed batches', async t => {
  const { send, login } = await fixture(t);
  const actor = await login('marketing');
  const initial = await (await send('POST', 'plans', actor, { brief: webinar })).json();
  const valid = { id: 'google', selected: true };
  for (const options of [null, [], {}, [null], [valid, valid], [valid, { id: 'fake', selected: false }],
    [{ id: 'meta', costCents: 0 }], [{ id: 'meta', selected: 1 }],
    [valid, { id: 'meta', budgetCents: -1 }], [{ id: 'meta', budgetCents: 1.5 }]]) {
    assert.equal((await send('PATCH', 'plans/1', actor, { revision: 1, options })).status, 422);
  }
  assert.deepEqual(await (await send('GET', 'plans/1', actor)).json(), initial);
});

test('advisor cannot read or change a real saved campaign, including by forging identity', async t => {
  const { send, login } = await fixture(t);
  const actor = await login('marketing');
  const advisor = await login('advisor');
  const saved = await (await send('POST', 'plans', actor, { brief: webinar })).json();
  const attack = { role: 'marketing', revision: 1, options: [{ id: 'meta', selected: true }] };
  assert.equal((await send('PATCH', 'plans/1', advisor, attack)).status, 403);
  assert.equal((await send('GET', 'plans/1', advisor)).status, 403);
  assert.deepEqual(await (await send('GET', 'plans/1', actor)).json(), saved);
});

test('a rejected budget audit write rolls back the snapshot and the plan revision', async t => {
  const { send, login, db } = await fixture(t);
  t.mock.method(console, 'error', () => {});
  const actor = await login('marketing');
  const saved = await (await send('POST', 'plans', actor, { brief: webinar })).json();
  await rejectWrites(db);
  const update = await send('PATCH', 'plans/1', actor, { revision: 1, options: [{ id: 'meta', budgetCents: 500 }] });
  assert.equal(update.status, 500);
  assert.deepEqual(await (await send('GET', 'plans/1', actor)).json(), saved);
  assert.equal(await db.collection('revisions').countDocuments(), 0);
});

test('I3: approval requires a current selection and creates one asset per channel plus shared drafts', async t => {
  const name = testDatabase();
  const first = await fixture(t, name);
  const actor = await first.login('marketing');
  const advisor = await first.login('advisor');
  await first.send('POST', 'plans', actor, { brief: webinar });
  assert.equal((await first.send('GET', 'plans/1/assets', actor)).status, 409);
  assert.equal((await first.send('POST', 'plans/1/approve', actor, { revision: 1 })).status, 422);
  await first.send('PATCH', 'plans/1', actor, { revision: 1,
    options: ['google', 'meta', 'linkedin'].map(id => ({ id, selected: true })) });
  assert.equal((await first.send('POST', 'plans/1/approve', actor, { revision: 1 })).status, 409);
  assert.equal((await first.send('POST', 'plans/1/approve', advisor, { revision: 2 })).status, 403);
  const response = await first.send('POST', 'plans/1/approve', actor, { revision: 2 });
  assert.equal(response.status, 200);
  const approved = await response.json();
  assert.equal(approved.status, 'approved');
  assert.equal(approved.revision, 2);
  assert.deepEqual(approved.assets.map(a => a.key), ['google', 'meta', 'linkedin', 'landing', 'form']);
  assert.ok(approved.assets.every(a => a.version === 1 && a.approvedVersion === null));
  assert.match(approved.assets[0].content.description, /Online MBA/);
  assert.deepEqual(checkContent('google', approved.assets[0].content), []);
  assert.match(approved.assets[3].content.body, /Jan 14, 2027/);
  assert.ok(approved.assets[4].content.fields.some(field => field.id === 'emailConsent'));
  assert.equal((await first.send('POST', 'plans/1/approve', actor, { revision: 2 })).status, 409);
  assert.equal((await first.send('POST', 'plans/1/assets/google/regenerate', actor, {})).status, 422);
  assert.equal((await first.send('POST', 'plans/1/launch', actor, {})).status, 422);
  const audit = await (await first.send('GET', 'plans/1/audit', actor)).json();
  assert.equal(audit.filter(row => row.action === 'plan.approved').length, 1);
  assert.equal(audit.at(-1).actor, 'marketing@example.edu');
  await first.close();
  const second = await fixture(t, name);
  assert.deepEqual(await (await second.send('GET', 'plans/1', actor)).json(), approved);
  assert.deepEqual(await (await second.send('GET', 'plans/1/assets', actor)).json(), approved.assets);
  const changed = await (await second.send('PATCH', 'plans/1', actor,
    { revision: 2, options: [{ id: 'meta', budgetCents: 110000 }] })).json();
  assert.equal(changed.status, 'draft');
  assert.equal(changed.revision, 3);
  assert.deepEqual(changed.assets, []);
  assert.equal((await second.send('GET', 'plans/1/assets', actor)).status, 409);
  const again = await (await second.send('POST', 'plans/1/approve', actor, { revision: 3 })).json();
  assert.equal(again.assets.length, 5);
  assert.equal((await second.db.collection('revisions').findOne({ revision: 2 })).assets.length, 5);
});

test('approval and all generated assets roll back if the audit write fails', async t => {
  const { send, login, db } = await fixture(t);
  t.mock.method(console, 'error', () => {});
  const actor = await login('marketing');
  await send('POST', 'plans', actor, { brief: webinar });
  await send('PATCH', 'plans/1', actor, { revision: 1, options: [{ id: 'google', selected: true }] });
  await rejectWrites(db);
  assert.equal((await send('POST', 'plans/1/approve', actor, { revision: 2 })).status, 500);
  const plan = await (await send('GET', 'plans/1', actor)).json();
  assert.equal(plan.status, 'draft');
  assert.deepEqual(plan.assets, []);
  assert.equal(await db.collection('plans').countDocuments({ 'assets.0': { $exists: true } }), 0);
});

test('a concurrent edit prevents approval of stale generated content', async t => {
  const { send, login, db } = await fixture(t);
  const actor = await login('marketing');
  await send('POST', 'plans', actor, { brief: webinar });
  await send('PATCH', 'plans/1', actor, { revision: 1, options: [{ id: 'google', selected: true }] });
  let release;
  let started;
  const generatorStarted = new Promise(resolve => { started = resolve; });
  const gate = new Promise(resolve => { release = resolve; });
  const generate = templates.generate.bind(templates);
  t.mock.method(templates, 'generate', async (...args) => {
    started();
    await gate;
    return generate(...args);
  });
  const approval = send('POST', 'plans/1/approve', actor, { revision: 2 });
  await generatorStarted;
  const edit = await send('PATCH', 'plans/1', actor, { revision: 2, title: 'Changed event' });
  assert.equal(edit.status, 200);
  release();
  assert.equal((await approval).status, 409);
  assert.equal(await db.collection('plans').countDocuments({ 'assets.0': { $exists: true } }), 0);
  const plan = await (await send('GET', 'plans/1', actor)).json();
  assert.equal(plan.status, 'draft');
  assert.equal(plan.title, 'Changed event');
});

test('OpenAI generation failures roll back, and generated copy must pass normal approval checks', async t => {
  let failure = true;
  const mockProvider = createGenerator({ TEXT_GENERATOR: 'openai', OPENAI_API_KEY: 'dummy' }, async (_url, options) => {
    if (failure) return { ok: false };
    const { asset } = JSON.parse(JSON.parse(options.body).messages[1].content);
    const output = asset === 'google' ? { headline: 'Guaranteed admission', description: 'Explore MBA.' }
      : asset === 'landing' ? { title: 'MBA', body: 'Meet the team.', cta: 'Register' }
        : { title: 'Register', nameLabel: 'Name', emailLabel: 'Email', consentLabel: 'I agree to receive email.' };
    return { ok: true, json: async () => ({ choices: [{ message: { content: JSON.stringify(output) } }] }) };
  });
  const { send, login } = await fixture(t, undefined, false, mockProvider);
  const actor = await login('marketing');
  await send('POST', 'plans', actor, { brief: webinar });
  await send('PATCH', 'plans/1', actor, { revision: 1, options: [{ id: 'google', selected: true }] });
  assert.equal((await send('POST', 'plans/1/approve', actor, { revision: 2 })).status, 503);
  let plan = await (await send('GET', 'plans/1', actor)).json();
  assert.equal(plan.status, 'draft');
  assert.deepEqual(plan.assets, []);
  failure = false;
  const result = await send('POST', 'plans/1/approve', actor, { revision: 2 });
  assert.equal(result.status, 200);
  plan = await result.json();
  assert.equal(plan.assets.length, 3);
  const blocked = await send('POST', 'plans/1/assets/google/approve', actor, { revision: 2, version: 1 });
  assert.equal(blocked.status, 422);
  assert.match((await blocked.json()).issues.join(' '), /promises/);
  failure = true;
  assert.equal((await send('POST', 'plans/1/assets/google/regenerate', actor, { revision: 2, version: 1 })).status, 503);
  assert.deepEqual(await (await send('GET', 'plans/1', actor)).json(), plan);
});

test('OpenRouter free drafts use the normal approval gates and preserve state on rate limits', async t => {
  let limited = false;
  let calls = 0;
  const generator = createGenerator({ TEXT_GENERATOR: 'openrouter', OPENROUTER_API_KEY: 'dummy' },
    async (_url, options) => {
      calls += 1;
      if (limited) return { ok: false, status: 429 };
      const request = JSON.parse(options.body);
      assert.equal(request.model, 'openrouter/free');
      const { asset } = JSON.parse(request.messages[1].content);
      const output = asset === 'google' ? { headline: 'Guaranteed admission', description: 'Explore MBA.' }
        : asset === 'landing' ? { title: 'MBA', body: 'Meet the team.', cta: 'Register' }
          : { title: 'Register', nameLabel: 'Name', emailLabel: 'Email', consentLabel: 'I agree to receive email.' };
      return { ok: true, json: async () => ({ choices: [{ message: { content: JSON.stringify(output) } }] }) };
    });
  const { send, login } = await fixture(t, undefined, false, generator);
  const actor = await login('marketing');
  const advisor = await login('advisor');
  await send('POST', 'plans', actor, { brief: webinar });
  await send('PATCH', 'plans/1', actor, { revision: 1, options: [{ id: 'google', selected: true }] });
  assert.equal((await send('POST', 'plans/1/approve', advisor, { revision: 2 })).status, 403);
  assert.equal(calls, 0);
  limited = true;
  assert.equal((await send('POST', 'plans/1/approve', actor, { revision: 2 })).status, 503);
  assert.equal((await (await send('GET', 'plans/1', actor)).json()).status, 'draft');
  limited = false;
  const result = await send('POST', 'plans/1/approve', actor, { revision: 2 });
  assert.equal(result.status, 200);
  const plan = await result.json();
  assert.equal(plan.assets.length, 3);
  const landing = plan.assets.find(asset => asset.key === 'landing');
  const expectedDate = new Intl.DateTimeFormat('en-US', {
    month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit',
    timeZone: plan.brief.timeZone, timeZoneName: 'short',
  }).format(new Date(plan.brief.startsAt));
  assert.ok(landing.content.body.includes(expectedDate));
  const form = plan.assets.find(asset => asset.key === 'form');
  assert.deepEqual(form.content.fields.map(field => field.label), [
    'Full name', 'Email address', 'I agree to receive email from Connected University.',
  ]);
  const blocked = await send('POST', 'plans/1/assets/google/approve', actor, { revision: 2, version: 1 });
  assert.equal(blocked.status, 422);
  assert.match((await blocked.json()).issues.join(' '), /promises/);
  limited = true;
  assert.equal((await send('POST', 'plans/1/assets/google/regenerate', actor, { revision: 2, version: 1 })).status, 503);
  assert.deepEqual(await (await send('GET', 'plans/1', actor)).json(), plan);
});

test('I4: server blocks invalid copy and consent, then accepts corrected current versions', async t => {
  const { send, login } = await fixture(t);
  const actor = await login('marketing');
  const advisor = await login('advisor');
  await send('POST', 'plans', actor, { brief: webinar });
  assert.equal((await send('POST', 'plans/1/assets/google/approve', actor, { revision: 1, version: 1 })).status, 409);
  await send('PATCH', 'plans/1', actor, { revision: 1, options: [{ id: 'google', selected: true }] });
  let plan = await (await send('POST', 'plans/1/approve', actor, { revision: 2 })).json();
  const mutate = async (key, content) => {
    const asset = plan.assets.find(item => item.key === key);
    const response = await send('PATCH', 'plans/1/assets/' + key, actor, { revision: plan.revision, version: asset.version, content });
    assert.equal(response.status, 200);
    plan = await response.json();
  };
  const approve = async key => {
    const asset = plan.assets.find(item => item.key === key);
    return send('POST', 'plans/1/assets/' + key + '/approve', actor, { revision: plan.revision, version: asset.version });
  };
  await mutate('google', { headline: 'a'.repeat(31), description: 'b'.repeat(91) });
  let response = await approve('google');
  assert.equal(response.status, 422);
  assert.equal((await response.json()).issues.length, 2);
  await mutate('google', { headline: 'a'.repeat(30), description: 'b'.repeat(90) });
  response = await approve('google');
  assert.equal(response.status, 200);
  plan = await response.json();
  assert.equal(plan.assets[0].approvedVersion, plan.assets[0].version);
  assert.ok(Date.parse(plan.assets[0].approvedAt));
  const same = await approve('google');
  assert.equal(same.status, 200);
  await mutate('google', { headline: 'Guaranteed admission', description: 'Learn more' });
  assert.equal(plan.assets[0].approvedVersion, null);
  response = await approve('google');
  assert.equal(response.status, 422);
  assert.match((await response.json()).issues.join(' '), /promises/);
  const landing = plan.assets.find(a => a.key === 'landing');
  await mutate('landing', { ...landing.content, body: 'You will get a job.' });
  assert.match((await (await approve('landing')).json()).issues.join(' '), /promises/);
  const form = plan.assets.find(a => a.key === 'form');
  await mutate('form', { ...form.content, fields: form.content.fields.filter(f => f.id !== 'emailConsent') });
  response = await approve('form');
  assert.equal(response.status, 422);
  assert.match((await response.json()).issues.join(' '), /consent/);
  await mutate('form', form.content);
  assert.equal((await approve('form')).status, 200);
  assert.equal((await send('PATCH', 'plans/1/assets/google', advisor,
    { revision: 2, version: plan.assets[0].version, content: plan.assets[0].content })).status, 403);
  assert.equal((await send('POST', 'plans/1/assets/google/approve', advisor, { revision: 2, version: 1 })).status, 403);
  const audit = await (await send('GET', 'plans/1/audit', actor)).json();
  assert.equal(audit.filter(event => event.action === 'asset.approved' && event.target === 'google').length, 1);
  assert.ok(audit.filter(event => event.action.startsWith('asset.')).every(event =>
    event.actor === 'marketing@example.edu' && Date.parse(event.time) && event.assetVersion > 0));
});

test('regeneration and stale writes invalidate approval and retain versioned audit records', async t => {
  const { send, login } = await fixture(t);
  const actor = await login('marketing');
  await send('POST', 'plans', actor, { brief: webinar });
  await send('PATCH', 'plans/1', actor, { revision: 1, options: [{ id: 'google', selected: true }] });
  await send('POST', 'plans/1/approve', actor, { revision: 2 });
  await send('POST', 'plans/1/assets/google/approve', actor, { revision: 2, version: 1 });
  const response = await send('POST', 'plans/1/assets/google/regenerate', actor, { revision: 2, version: 1 });
  assert.equal(response.status, 200);
  const updated = await response.json();
  assert.equal(updated.assets[0].version, 2);
  assert.equal(updated.assets[0].approvedVersion, null);
  assert.equal(updated.assets[0].approvedAt, null);
  assert.equal(updated.assets[0].content.headline, 'Meet the admissions team');
  assert.equal((await send('POST', 'plans/1/assets/google/approve', actor, { revision: 2, version: 1 })).status, 409);
  assert.equal((await send('POST', 'plans/1/assets/meta/approve', actor, { revision: 2, version: 1 })).status, 404);
  const malformed = await send('PATCH', 'plans/1/assets/form', actor, { revision: 2, version: 1,
    content: { title: 'Form', fields: [{ id: 'emailConsent', type: 'checkbox', label: 'email', hidden: true }] } });
  assert.equal(malformed.status, 422);
  await send('PATCH', 'plans/1', actor, { revision: 2, title: 'Changed' });
  assert.equal((await send('POST', 'plans/1/assets/google/approve', actor, { revision: 2, version: 2 })).status, 409);
  const audit = await (await send('GET', 'plans/1/audit', actor)).json();
  assert.deepEqual(audit.filter(e => e.target === 'google' && e.action.startsWith('asset.')).map(e =>
    [e.action, e.assetVersion]), [['asset.approved', 1], ['asset.regenerated', 2]]);
});

test('asset updates and approval roll back when their audit record fails', async t => {
  const { send, login, db } = await fixture(t);
  t.mock.method(console, 'error', () => {});
  const actor = await login('marketing');
  await send('POST', 'plans', actor, { brief: webinar });
  await send('PATCH', 'plans/1', actor, { revision: 1, options: [{ id: 'google', selected: true }] });
  const initial = await (await send('POST', 'plans/1/approve', actor, { revision: 2 })).json();
  await rejectWrites(db);
  const content = { headline: 'Revised', description: 'Learn more' };
  assert.equal((await send('PATCH', 'plans/1/assets/google', actor, { revision: 2, version: 1, content })).status, 500);
  assert.equal((await send('POST', 'plans/1/assets/google/regenerate', actor, { revision: 2, version: 1 })).status, 500);
  assert.equal((await send('POST', 'plans/1/assets/google/approve', actor, { revision: 2, version: 1 })).status, 500);
  assert.deepEqual(await (await send('GET', 'plans/1', actor)).json(), initial);
});

test('a concurrent edit wins over an in-flight regeneration', async t => {
  const { send, login } = await fixture(t);
  const actor = await login('marketing');
  await send('POST', 'plans', actor, { brief: webinar });
  await send('PATCH', 'plans/1', actor, { revision: 1, options: [{ id: 'google', selected: true }] });
  await send('POST', 'plans/1/approve', actor, { revision: 2 });
  let release;
  let started;
  const entered = new Promise(resolve => { started = resolve; });
  const gate = new Promise(resolve => { release = resolve; });
  const generate = templates.generate.bind(templates);
  t.mock.method(templates, 'generate', async (...args) => {
    started();
    await gate;
    return generate(...args);
  });
  const regenerating = send('POST', 'plans/1/assets/google/regenerate', actor, { revision: 2, version: 1 });
  await entered;
  const content = { headline: 'My new headline', description: 'Explore the program.' };
  assert.equal((await send('PATCH', 'plans/1/assets/google', actor, { revision: 2, version: 1, content })).status, 200);
  release();
  assert.equal((await regenerating).status, 409);
  const saved = await (await send('GET', 'plans/1', actor)).json();
  assert.equal(saved.assets[0].version, 2);
  assert.deepEqual(saved.assets[0].content, content);
});

async function launchFixture(t, name) {
  const app = await fixture(t, name);
  const actor = await app.login('marketing');
  const call = (method, suffix, data) => app.send(method, 'plans/1' + suffix, actor, data);
  const launch = body => call('POST', '/launch', body);
  const history = async () => (await call('GET', '/audit')).json();
  await app.send('POST', 'plans', actor, { brief: webinar });
  await call('PATCH', '', { revision: 1, options: [
    { id: 'google', selected: true }, { id: 'meta', selected: true, budgetCents: 110000 },
    { id: 'linkedin', selected: true },
  ] });
  const body = { revision: 2, confirmed: true, versions: { google: 1, meta: 1, linkedin: 1, landing: 1, form: 1 } };
  assert.equal((await launch(body)).status, 409);
  await call('POST', '/approve', { revision: 2 });
  assert.equal((await launch(body)).status, 409);
  for (const key of Object.keys(body.versions)) {
    assert.equal((await call('POST', '/assets/' + key + '/approve', { revision: 2, version: 1 })).status, 200);
  }
  return { ...app, actor, call, launch, history, body };
}

test('I5: confirmation must match the current plan and every reviewed version, even after reapproval', async t => {
  const { launch, call, history, body } = await launchFixture(t);
  const before = await history();
  for (const confirmed of [undefined, false, 1, 'true']) {
    assert.equal((await launch({ ...body, confirmed })).status, 422);
  }
  assert.equal((await launch({ ...body, versions: undefined })).status, 422);
  assert.equal((await launch({ ...body, revision: 1 })).status, 409);
  assert.equal((await launch({ ...body, versions: { ...body.versions, retargeting: 1 } })).status, 409);
  assert.deepEqual(await history(), before);
  await call('POST', '/assets/google/regenerate', { revision: 2, version: 1 });
  const revised = { ...body, versions: { ...body.versions, google: 2 } };
  assert.equal((await launch(revised)).status, 409);
  await call('POST', '/assets/google/approve', { revision: 2, version: 2 });
  assert.equal((await launch(body)).status, 409);
  await call('PATCH', '/assets/landing', { revision: 2, version: 1,
    content: { title: 'MBA webinar', body: 'Explore the program.', cta: 'Register' } });
  revised.versions.landing = 2;
  assert.equal((await launch(revised)).status, 409);
  await call('POST', '/assets/landing/approve', { revision: 2, version: 2 });
  const launched = await (await launch(revised)).json();
  assert.deepEqual(launched.receipt.versions, revised.versions);
});

test('I5: server rechecks stored copy, consent and the exact asset set despite approval flags', async t => {
  const { db, history, launch, body } = await launchFixture(t);
  const before = await history();
  const plans = db.collection('plans');
  const write = (key, content) => plans.updateOne({ _id: 1, 'assets.key': key }, { $set: { 'assets.$.content': content } });
  for (const [key, change, message] of [
    ['google', ad => { ad.headline = 'a'.repeat(31); }, /30 characters/],
    ['landing', page => { page.body = 'Admission is guaranteed.'; }, /promises/],
    ['form', form => { form.fields.pop(); }, /consent/],
    ['form', form => { form.fields = form.fields.slice(2); }, /Invalid asset/],
  ]) {
    const { content } = (await plans.findOne({ _id: 1 })).assets.find(asset => asset.key === key);
    const altered = structuredClone(content);
    change(altered);
    await write(key, altered);
    const res = await launch(body);
    assert.equal(res.status, 409);
    assert.match((await res.json()).error, message);
    await write(key, content);
  }
  await plans.updateOne({ _id: 1 }, { $pull: { assets: { key: 'form' } } });
  delete body.versions.form;
  assert.equal((await launch(body)).status, 409);
  await plans.updateOne({ _id: 1 }, { $set: { assets: [] } });
  assert.equal((await launch({ ...body, versions: {} })).status, 409);
  assert.deepEqual(await history(), before);
});

test('I5: concurrent confirmations return one frozen receipt, locked after restart and protected by role', async t => {
  const name = testDatabase();
  const first = await launchFixture(t, name);
  const { actor, history, launch, body } = first;
  const advisor = await first.login('advisor');
  assert.equal((await first.send('POST', 'plans/1/launch', advisor, body)).status, 403);
  const forged = { ...body, actor: 'advisor@example.edu', time: '1999', channels: [], spendCents: 1 };
  const responses = await Promise.all([launch(forged), launch(forged)]);
  assert.deepEqual(responses.map(res => res.status), [200, 200]);
  const [saved, repeated] = await Promise.all(responses.map(res => res.json()));
  assert.deepEqual(saved, repeated);
  assert.equal(saved.status, 'launched');
  assert.ok(Date.parse(saved.updatedAt));
  assert.deepEqual(saved.receipt, {
    revision: 2, actor: 'marketing@example.edu', time: saved.updatedAt, spendCents: 350000,
    channels: [
      { id: 'google', label: 'Google Search', budgetCents: 160000 },
      { id: 'meta', label: 'Meta', budgetCents: 110000 },
      { id: 'linkedin', label: 'LinkedIn', budgetCents: 80000 },
    ], versions: body.versions,
  });
  const audit = await history();
  assert.equal(audit.filter(row => row.action === 'plan.launched').length, 1);
  assert.deepEqual(audit.at(-1), { actor: saved.receipt.actor, time: saved.receipt.time,
    action: 'plan.launched', target: 'plan', revision: 2, assetVersion: null });
  await first.close();
  const { send, db } = await fixture(t, name);
  for (const [method, suffix] of [['PATCH', ''], ['POST', '/approve'], ['PATCH', '/assets/google'],
    ['POST', '/assets/google/regenerate'], ['POST', '/assets/google/approve']]) {
    assert.equal((await send(method, 'plans/1' + suffix, actor,
      { revision: 2, version: 1, title: 'Changed', content: saved.assets[0].content })).status, 409);
  }
  for (const url of ['plans/1', 'plans/1/assets', 'plans/1/audit']) {
    assert.equal((await send('GET', url, advisor)).status, 403);
  }
  assert.equal(await db.collection('plans').countDocuments({ receipt: { $exists: true } }), 1);
  assert.deepEqual(await (await send('GET', 'plans/1', actor)).json(), saved);
  assert.deepEqual(await (await send('GET', 'plans/1/audit', actor)).json(), audit);
});

test('I6: receipt and audit failures both roll back launch and allow a clean retry', async t => {
  const { db, launch, history, call, body } = await launchFixture(t);
  const errors = t.mock.method(console, 'error', () => {});
  const before = await history();
  const plan = await (await call('GET', '')).json();
  for (const collection of ['plans', 'audit_events']) {
    await rejectWrites(db, collection);
    assert.equal((await launch(body)).status, 500);
    assert.equal(await db.collection('plans').countDocuments({ receipt: { $exists: true } }), 0);
    assert.deepEqual(await (await call('GET', '')).json(), plan);
    assert.deepEqual(await history(), before);
    await db.command({ collMod: collection, validator: {} });
  }
  assert.equal(errors.mock.callCount(), 2);
  assert.equal((await launch(body)).status, 200);
  assert.equal((await history()).length, before.length + 1);
});

test('concurrent creates and approvals retain unique IDs and every audit event', async t => {
  const { send, login } = await fixture(t);
  const actor = await login('marketing');
  const created = await Promise.all([1, 2, 3].map(async () =>
    (await send('POST', 'plans', actor, { brief: webinar })).json()));
  assert.deepEqual(created.map(plan => plan.id).sort(), [1, 2, 3]);
  await send('PATCH', 'plans/1', actor, { revision: 1, options: [{ id: 'google', selected: true }] });
  await send('POST', 'plans/1/approve', actor, { revision: 2 });
  const results = await Promise.all(['google', 'landing', 'form', 'google'].map(key =>
    send('POST', 'plans/1/assets/' + key + '/approve', actor, { revision: 2, version: 1 })));
  assert.ok(results.every(res => res.status === 200));
  const plan = await (await send('GET', 'plans/1', actor)).json();
  assert.ok(plan.assets.every(asset => asset.approvedVersion === 1));
  const history = await (await send('GET', 'plans/1/audit', actor)).json();
  assert.deepEqual(history.filter(e => e.action === 'asset.approved').map(e => e.target).sort(),
    ['form', 'google', 'landing']);
});

async function sqliteSample(t, version) {
  const dir = mkdtempSync(join(tmpdir(), 'edmo-legacy-'));
  t.after(() => rmSync(dir, { recursive: true }));
  const path = join(dir, 'planner.sqlite');
  const sql = new DatabaseSync(path);
  try {
    const folder = new URL('../server/migrations/', import.meta.url);
    for (const file of readdirSync(folder).sort().slice(0, version)) {
      sql.exec(readFileSync(new URL(file, folder), 'utf8'));
    }
    sql.exec(`PRAGMA user_version = ${version};
      INSERT INTO plans VALUES (7, 1, 'MBA', 2, 'approved', '2026-12-20T10:00:00Z');
      INSERT INTO audit_events VALUES (1,7,1,'plan.approved','plan',2,'2026-12-20T10:00:00Z',NULL);
      INSERT INTO sessions VALUES ('expired',2,0);`);
    sql.prepare('INSERT INTO sessions VALUES (?,1,?)')
      .run(createHash('sha256').update('previous').digest('hex'), Date.now() + 3600000);
    for (const revision of [1, 2]) {
      sql.exec(`INSERT INTO plan_briefs VALUES (7,${revision},'MBA','Webinar','MBA',
        '2027-01-14T23:00:00Z','America/New_York','Professionals',100,400000);
        INSERT INTO plan_options VALUES (7,${revision},'google','Professionals','Search',4000,160000,1);`);
    }
    const content = {
      google: { headline: 'MBA', description: 'Join us' },
      landing: { title: 'MBA', body: 'Learn more', cta: 'Register' },
      form: await templates.generate(webinar, 'form'),
    };
    for (const [key, value] of Object.entries(content)) {
      sql.prepare("INSERT INTO assets VALUES (7,2,?,?,3,3,1,'2026-12-20T10:01:00Z')").run(key, JSON.stringify(value));
      sql.prepare("INSERT INTO audit_events VALUES (NULL,7,1,'asset.approved',?,2,'2026-12-20T10:01:00Z',3)").run(key);
    }
    if (version === 5) {
      sql.exec(`UPDATE plans SET status = 'launched';
        INSERT INTO audit_events VALUES (NULL,7,1,'plan.launched','plan',2,'2026-12-20T10:02:00Z',NULL);`);
      sql.prepare("INSERT INTO launches VALUES (7,2,1,'2026-12-20T10:02:00Z',?)").run(JSON.stringify({
        channels: [{ id: 'google', label: 'Google Search', budgetCents: 160000 }],
        spendCents: 160000, versions: { google: 3, landing: 3, form: 3 },
      }));
    }
    return path;
  } finally {
    sql.close();
  }
}

test('Phase 4 import preserves active sessions, revisions, approvals and ID allocation', async t => {
  const { db, send } = await fixture(t);
  const path = await sqliteSample(t, 4);
  const original = readFileSync(path);
  assert.deepEqual(await migrate(path, db), { users: 2, sessions: 1, plans: 1, revisions: 1, audit_events: 4 });
  assert.deepEqual(readFileSync(path), original);
  const actor = 'edmo=previous';
  const plan = await (await send('GET', 'plans/7', actor)).json();
  assert.equal(plan.brief.time, '18:00');
  assert.equal(plan.totals.registrations, 40);
  assert.equal(plan.assets[0].approvedVersion, 3);
  const launched = await send('POST', 'plans/7/launch', actor,
    { revision: 2, confirmed: true, versions: { google: 3, landing: 3, form: 3 } });
  assert.equal(launched.status, 200);
  const history = await (await send('GET', 'plans/7/audit', actor)).json();
  assert.equal(history.at(-1).action, 'plan.launched');
  assert.equal(history.length, 5);
  assert.equal((await (await send('POST', 'plans', actor, { title: 'Next campaign' })).json()).id, 8);
});

test('Phase 5 import rolls back on failure, preserves frozen receipts and refuses duplicate imports', async t => {
  const { db, send } = await fixture(t);
  const path = await sqliteSample(t, 5);
  await rejectWrites(db);
  await assert.rejects(migrate(path, db), { code: 121 });
  for (const name of ['plans', 'revisions', 'sessions', 'audit_events']) {
    assert.equal(await db.collection(name).countDocuments(), 0);
  }
  await db.command({ collMod: 'audit_events', validator: {} });
  await migrate(path, db);
  await assert.rejects(migrate(path, db), /Target must be empty/);
  const plan = await (await send('GET', 'plans/7', 'edmo=previous')).json();
  assert.equal(plan.status, 'launched');
  assert.equal(plan.receipt.actor, 'marketing@example.edu');
  assert.equal(plan.receipt.time, '2026-12-20T10:02:00Z');
  assert.equal(plan.receipt.spendCents, 160000);
  assert.deepEqual(plan.receipt.versions, { google: 3, landing: 3, form: 3 });
  assert.equal((await send('PATCH', 'plans/7', 'edmo=previous', { revision: 2, title: 'Changed' })).status, 409);
});
