import test from 'node:test';
import assert from 'node:assert/strict';
import { createGenerator, GenerationError } from '../server/generator.js';
import { templates } from '../src/planner/templates.js';

const env = { TEXT_GENERATOR: 'openai', OPENAI_API_KEY: 'test-secret', OPENAI_MODEL: 'test-model' };
const brief = { title: 'MBA webinar', program: 'MBA', eventType: 'Webinar', audience: 'Adults', startsAt: 'Jan 14' };
const success = value => ({ ok: true, json: async () => ({ choices: [{ message: { content: JSON.stringify(value) } }] }) });

test('templates are the default and invalid provider configuration fails closed', () => {
  assert.equal(createGenerator({}), templates);
  assert.throws(() => createGenerator({ TEXT_GENERATOR: 'other' }), /TEXT_GENERATOR/);
  assert.throws(() => createGenerator({ TEXT_GENERATOR: 'openai' }), /OPENAI_API_KEY/);
});

test('OpenAI receives structured, bounded instructions and maps each asset type', async () => {
  const requests = [];
  const outputs = [
    { headline: 'Explore MBA', description: 'Meet the team.' },
    { title: 'MBA', body: 'Meet the team.', cta: 'Register' },
    { title: 'Register', nameLabel: 'Full name', emailLabel: 'Email', consentLabel: 'I agree to receive email.' },
  ];
  const generator = createGenerator(env, async (url, options) => {
    requests.push({ url, options, body: JSON.parse(options.body) });
    return success(outputs[requests.length - 1]);
  });
  assert.deepEqual(await generator.generate(brief, 'google', 2), outputs[0]);
  assert.deepEqual(await generator.generate(brief, 'landing'), outputs[1]);
  const form = await generator.generate(brief, 'form');
  assert.deepEqual(form.fields.map(field => [field.id, field.type]), [
    ['name', 'text'], ['email', 'email'], ['emailConsent', 'checkbox'],
  ]);
  assert.equal(requests[0].url, 'https://api.openai.com/v1/chat/completions');
  assert.equal(requests[0].options.headers.Authorization, 'Bearer test-secret');
  assert.equal(requests[0].body.model, 'test-model');
  assert.equal(requests[0].body.store, false);
  assert.equal(requests[0].body.response_format.json_schema.strict, true);
  assert.match(requests[0].body.messages[0].content, /Headline limit 30/);
  assert.equal(JSON.parse(requests[0].body.messages[1].content).variant, 2);
  assert.ok(requests[0].options.signal instanceof AbortSignal);
});

test('provider failures, refusals and malformed output return a safe error', async () => {
  for (const send of [
    async () => { throw new Error('test-secret'); },
    async () => ({ ok: false }),
    async () => ({ ok: true, json: async () => ({ choices: [{ message: { refusal: 'No' } }] }) }),
    async () => ({ ok: true, json: async () => ({ choices: [{ message: { content: '{' } }] }) }),
    async () => success({ headline: 'Only headline' }),
    async () => success({ headline: '', description: 'Description' }),
    async () => success({ headline: 'a', description: 'b', extra: 'c' }),
  ]) {
    await assert.rejects(createGenerator(env, send).generate(brief, 'google'), error =>
      error instanceof GenerationError && !error.message.includes('test-secret'));
  }
});
