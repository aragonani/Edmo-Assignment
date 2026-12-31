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
  assert.throws(() => createGenerator({ TEXT_GENERATOR: 'openrouter' }), /OPENROUTER_API_KEY/);
});

test('OpenRouter selects only the free router and maps all asset shapes', async () => {
  const requests = [];
  const output = [
    { headline: 'Explore MBA', description: 'Meet the team.' },
    { title: 'MBA', body: 'Meet the team.', cta: 'Register' },
    { title: 'Register', nameLabel: 'Full name', emailLabel: 'Email', consentLabel: 'I agree to receive email.' },
  ];
  const generator = createGenerator({
    TEXT_GENERATOR: 'openrouter', OPENROUTER_API_KEY: 'router-secret', OPENAI_MODEL: 'paid-model',
    OPENROUTER_MODEL: 'paid-model',
  }, async (url, options) => {
    requests.push({ url, options, body: JSON.parse(options.body) });
    const asset = JSON.parse(JSON.parse(options.body).messages[1].content).asset;
    return success(asset === 'form' ? output[2] : output[0]);
  });
  assert.deepEqual(await generator.generate(brief, 'google'), output[0]);
  assert.deepEqual(await generator.generate(brief, 'landing'), await templates.generate(brief, 'landing'));
  const form = await generator.generate(brief, 'form');
  assert.deepEqual(form.fields.map(field => [field.id, field.type]), [
    ['name', 'text'], ['email', 'email'], ['emailConsent', 'checkbox'],
  ]);
  for (const { url, options, body } of requests) {
    assert.equal(url, 'https://openrouter.ai/api/v1/chat/completions');
    assert.equal(options.headers.Authorization, 'Bearer router-secret');
    assert.equal(body.model, 'openrouter/free');
    assert.deepEqual(body.provider, { require_parameters: true });
    assert.equal(body.response_format.json_schema.strict, true);
    assert.ok(!('models' in body) && !('plugins' in body));
  }
});

test('OpenRouter uses a longer bounded timeout and reports timeout without exposing provider data', async () => {
  const original = AbortSignal.timeout;
  const controller = new AbortController();
  const durations = [];
  AbortSignal.timeout = duration => { durations.push(duration); return controller.signal; };
  try {
    const generator = createGenerator({ TEXT_GENERATOR: 'openrouter', OPENROUTER_API_KEY: 'router-secret' },
      async (_url, { signal }) => ({ ok: true, json: () => new Promise((_resolve, reject) => {
        signal.addEventListener('abort', () => reject(new Error('router-secret')));
      }) }));
    const pending = generator.generate(brief, 'google');
    await new Promise(resolve => setImmediate(resolve));
    controller.abort();
    await assert.rejects(pending, error => {
      assert.deepEqual(error.details, { provider: 'openrouter', failure: 'timeout' });
      assert.ok(!JSON.stringify(error).includes('router-secret'));
      return true;
    });
    assert.deepEqual(durations, [120000]);
  } finally {
    AbortSignal.timeout = original;
  }
});

test('OpenRouter reports sanitized status and errors returned inside HTTP 200 responses', async () => {
  const cases = [
    [{ ok: false, status: 429 }, { provider: 'openrouter', failure: 'http', status: 429 }],
    [{ ok: true, json: async () => ({ error: { message: 'router-secret' } }) },
      { provider: 'openrouter', failure: 'provider' }],
    [{ ok: true, json: async () => ({ choices: [{ finish_reason: 'error', error: 'router-secret' }] }) },
      { provider: 'openrouter', failure: 'provider' }],
    [{ ok: true, json: async () => { throw new Error('router-secret'); } },
      { provider: 'openrouter', failure: 'response' }],
  ];
  for (const [response, details] of cases) {
    const generator = createGenerator({ TEXT_GENERATOR: 'openrouter', OPENROUTER_API_KEY: 'router-secret' }, async () => response);
    await assert.rejects(generator.generate(brief, 'google'), error => {
      assert.deepEqual(error.details, details);
      assert.ok(!JSON.stringify(error).includes('router-secret'));
      return true;
    });
  }
});

test('OpenRouter rate limits, refusals and malformed outputs fail safely', async () => {
  for (const send of [
    async () => ({ ok: false, status: 429 }),
    async () => { throw new Error('router-secret'); },
    async () => ({ ok: true, json: async () => ({ choices: [{ message: { refusal: 'No' } }] }) }),
    async () => ({ ok: true, json: async () => ({ choices: [{ message: { content: 'not json' } }] }) }),
    async () => success({ headline: 'Only headline' }),
  ]) {
    const generator = createGenerator({ TEXT_GENERATOR: 'openrouter', OPENROUTER_API_KEY: 'router-secret' }, send);
    await assert.rejects(generator.generate(brief, 'google'), error =>
      error instanceof GenerationError && !error.message.includes('router-secret'));
  }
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
    const asset = JSON.parse(JSON.parse(options.body).messages[1].content).asset;
    return success(asset === 'form' ? outputs[2] : outputs[0]);
  });
  assert.deepEqual(await generator.generate(brief, 'google', 2), outputs[0]);
  assert.deepEqual(await generator.generate(brief, 'landing'), await templates.generate(brief, 'landing'));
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

test('provider cannot substitute form labels or invent a landing date', async () => {
  const event = { ...brief, startsAt: 'Jan 14, 2027, 6:00 PM EST' };
  const generator = createGenerator({ TEXT_GENERATOR: 'openrouter', OPENROUTER_API_KEY: 'dummy' },
    async (_url, options) => {
      const { asset } = JSON.parse(JSON.parse(options.body).messages[1].content);
      return success(asset === 'landing'
        ? { title: 'Wednesday event', body: 'Wednesday, Jan 15, 2027', cta: 'Join Wednesday' }
        : { title: 'Register', nameLabel: 'Event title', emailLabel: 'Consent', consentLabel: 'Send spam' });
    });
  for (const variant of [0, 1]) {
    const landing = await generator.generate(event, 'landing', variant);
    assert.match(landing.body, /Jan 14, 2027, 6:00 PM EST/);
    assert.doesNotMatch(JSON.stringify(landing), /Wednesday|Jan 15/);
    const form = await generator.generate(event, 'form', variant);
    assert.deepEqual(form.fields.map(field => field.label), [
      'Full name', 'Email address', 'I agree to receive email from Connected University.',
    ]);
  }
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
