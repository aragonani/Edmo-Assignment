import { expect, test } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { start } from './start.js';

const labels = ['Google Search', 'Meta', 'LinkedIn', 'Retargeting'];
const testEnv = info => ({
  NODE_ENV: 'test', PORT: '0', DATABASE_PATH: info.outputPath('campaign.sqlite'),
  MARKETING_PASSWORD: randomUUID(), ADVISOR_PASSWORD: randomUUID(),
});

async function signIn(page, origin, env) {
  await page.goto(origin);
  await page.getByLabel('Password', { exact: true }).fill(env.MARKETING_PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.getByRole('link', { name: 'New campaign' }).click();
}

async function checkForecast(page, registrations, spend, remaining) {
  await expect(page.getByTestId('registration-total')).toHaveText(registrations);
  await expect(page.getByTestId('spend-total')).toHaveText(spend);
  await expect(page.getByText(remaining, { exact: true })).toBeVisible();
}

for (const width of [1440, 390]) {
  test('I2: complete webinar, compare forecasts and recover saved choices at ' + width, async ({ page }, info) => {
    const env = testEnv(info);
    let server = await start(env);
    const origin = server.origin;
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    const screenshot = async name => {
      await page.evaluate(() => document.fonts.ready);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
      await page.screenshot({ path: info.outputPath(name + '.png'), fullPage: true });
    };
    const saved = () => expect(page.getByText('All changes saved')).toBeVisible();
    const field = name => page.getByLabel(name, { exact: true });
    const toggle = name => page.getByRole('checkbox', { name });
    const submit = page.getByRole('button', { name: 'Get recommendations' });
    await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });

    try {
      await signIn(page, origin, env);
      await submit.click();
      await expect(page.getByLabel('Event title')).toBeFocused();
      await field('Event title').fill('Online MBA information session');
      await field('Event type').fill('Webinar');
      await field('Program').fill('Online MBA');
      await field('Event date').fill('2027-01-14');
      await field('Start time').fill('18:00');
      await field('Time zone').selectOption('America/New_York');
      await field('Audience').fill('Working professionals');
      await field('Registration goal').fill('0.5');
      await field('Paid budget (USD)').fill('4000.001');
      await submit.click();
      await expect(page.getByText(/Enter a positive whole/)).toBeVisible();
      await expect(page.getByText(/Enter a nonnegative USD/)).toBeVisible();
      await field('Registration goal').fill('100');
      await field('Paid budget (USD)').fill('4,000.00');
      await screenshot('brief');
      await submit.click();
      await expect(page.getByRole('heading', { name: 'Recommendations' })).toBeVisible();
      await expect(page.getByRole('checkbox')).toHaveCount(4);
      await checkForecast(page, '0 of 100', '$0 of $4,000', '$4,000 left');
      for (const channel of labels.slice(0, 3)) await toggle(channel).check();
      await checkForecast(page, '96 of 100', '$3,400 of $4,000', '$600 left');
      await expect(page.getByText('4 short of goal')).toBeVisible();
      await saved();
      const meta = field('Meta budget');
      await meta.fill('1100.001');
      await expect(page.getByText('Correct budgets to save')).toBeVisible();
      await expect(page.getByTestId('meta-estimate')).toHaveText('—');
      await meta.fill('1100');
      await checkForecast(page, '100 of 100', '$3,500 of $4,000', '$500 left');
      await expect(page.getByText('Goal met')).toBeVisible();
      await expect(page.getByTestId('meta-estimate')).toHaveText('44');
      await saved();
      await page.evaluate(() => window.scrollTo(0,0));
      await screenshot('recommendations');
      const planUrl = origin + '/api/plans/1';
      const before = await (await page.request.get(planUrl)).json();
      await server.stop();
      server = await start({ ...env, PORT: new URL(origin).port });
      await page.reload();
      await checkForecast(page, '100 of 100', '$3,500 of $4,000', '$500 left');
      expect(await (await page.request.get(planUrl)).json()).toEqual(before);
      await expect(meta).toHaveValue('1100');
      for (const name of labels.slice(0, 3)) await expect(toggle(name)).toBeChecked();
      await expect(toggle('Retargeting')).not.toBeChecked();
      await toggle('Retargeting').check();
      await checkForecast(page, '130 of 100', '$4,100 of $4,000', '$100 over budget');
      await saved();
      await page.reload();
      await expect(page.getByText('$100 over budget')).toBeVisible();
      await toggle('Retargeting').uncheck();
      await saved();
      await page.getByRole('button', { name: 'Edit brief' }).click();
      await expect(field('Event date')).toHaveValue('2027-01-14');
      await expect(field('Start time')).toHaveValue('18:00');
      await field('Audience').fill('MBA applicants');
      await page.getByRole('button', { name: 'Save brief' }).click();
      await expect(page.getByText('MBA applicants searching for Online MBA', { exact: false })).toBeVisible();
      await checkForecast(page, '100 of 100', '$3,500 of $4,000', '$500 left');
      await page.getByRole('link', { name: 'All campaigns' }).click();
      await page.getByRole('link', { name: 'View plan' }).click();
      await checkForecast(page, '100 of 100', '$3,500 of $4,000', '$500 left');
      await expect(page.getByRole('button', { name: /approve|launch/i })).toHaveCount(0);
      expect(errors).toEqual([]);
    } finally {
      await server.stop();
    }
  });
}

test('a sample brief supports clock errors, delayed saves, retries and stale edits', async ({ page }, info) => {
  const env = testEnv(info);
  const server = await start(env);
  try {
    await signIn(page, server.origin, env);
    await page.getByRole('button', { name: 'Use sample brief' }).click();
    await page.getByLabel('Event date').fill('2027-03-14');
    await page.getByLabel('Start time').fill('02:30');
    await page.getByRole('button', { name: 'Get recommendations' }).click();
    await expect(page.getByText(/clock change/)).toBeVisible();
    await page.getByLabel('Start time').fill('10:30');
    await page.getByRole('button', { name: 'Get recommendations' }).click();
    const meta = page.getByLabel('Meta budget');
    await expect(meta).toBeVisible();
    let release;
    const gate = new Promise(resolve => { release = resolve; });
    await page.route('**/api/plans/1', async route => {
      await gate;
      await route.continue();
    }, { times: 1 });
    const sending = page.waitForRequest(req => req.method() === 'PATCH');
    await page.getByRole('checkbox', { name: 'Meta' }).check();
    await sending;
    await meta.fill('1500.25');
    await page.getByRole('checkbox', { name: 'LinkedIn' }).check();
    release();
    await expect(page.getByText('All changes saved')).toBeVisible();
    await page.reload();
    await checkForecast(page, '76 of 100', '$2,300.25 of $4,000', '$1,699.75 left');
    await page.route('**/api/plans/1', route => route.abort(), { times: 1 });
    await meta.fill('1000');
    await page.getByRole('button', { name: 'Retry save' }).click();
    await expect(page.getByText('All changes saved')).toBeVisible();
    const url = server.origin + '/api/plans/1';
    const current = await (await page.request.get(url)).json();
    const other = await page.request.patch(url, { headers: { 'X-Edmo-Client': 'planner' },
      data: { revision: current.revision, title: 'New title from second tab' } });
    expect(other.status()).toBe(200);
    await meta.fill('5000');
    await expect(page.getByText(/This draft changed/)).toBeVisible();
    await expect(meta).toHaveValue('5000');
    page.on('dialog', dialog => dialog.accept());
    await page.getByRole('link', { name: 'Reload draft' }).click();
    await expect(page.getByRole('heading', { name: 'New title from second tab' })).toBeVisible();
    await expect(meta).toHaveValue('1000');
  } finally {
    await server.stop();
  }
});
