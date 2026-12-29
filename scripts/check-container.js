// Local Compose only. Seed one fictional campaign on the first run. Never overwrite existing work.
import { chromium, expect } from '@playwright/test';
import assert from 'node:assert/strict';

const app = 'http://localhost:3100';
const title = 'Online MBA webinar';
const browser = await chromium.launch({
  channel: process.env.BROWSER_CHANNEL || (process.platform === 'win32' ? 'chrome' : undefined),
});
try {
  const page = await browser.newPage();
  page.setDefaultTimeout(10000);
  await page.goto(app);
  const signIn = page.getByRole('button', { name: 'Sign in' });
  const password = page.getByLabel('Password', { exact: true });
  await password.fill(process.env.MARKETING_PASSWORD);
  await signIn.click();
  const create = page.getByRole('link', { name: 'New campaign' });
  await create.waitFor();
  const drafts = await page.request.get(app + '/api/plans');
  assert.equal(drafts.status(), 200);
  const list = await drafts.json();
  const legacy = list.find(d => d.title === 'Online MBA information session');
  if (legacy) console.log('Earlier draft', legacy.id, legacy.updatedAt);

  const existing = list.find(d => d.title === title);
  if (!existing && process.argv.includes('seed')) {
    await create.click();
    await page.getByRole('button', { name: 'Use sample brief' }).click();
    await page.getByLabel('Event title').fill(title);
    await page.getByRole('button', { name: 'Get recommendations' }).click();
    for (const name of ['Google Search', 'Meta', 'LinkedIn']) {
      await page.getByRole('checkbox', { name }).check();
    }
    await expect(page.getByTestId('registration-total')).toHaveText('96 of 100');
    await expect(page.getByTestId('spend-total')).toHaveText('$3,400 of $4,000');
    await page.getByLabel('Meta budget').fill('1100');
    await page.getByText('All changes saved').waitFor();
  } else {
    assert.ok(existing, 'Run with seed once to create the local webinar.');
    await page.goto(app + '/planner/' + existing.id);
  }
  await page.reload();
  await expect(page.getByTestId('registration-total')).toHaveText('100 of 100');
  await expect(page.getByTestId('spend-total')).toHaveText('$3,500 of $4,000');
  await expect(page.getByText('$500 left')).toBeVisible();
  const id = new URL(page.url()).pathname.split('/').at(-1);
  const plan = await (await page.request.get(app + '/api/plans/' + id)).json();
  assert.deepEqual(plan.totals.channels, ['google', 'meta', 'linkedin']);
  assert.equal(plan.options[1].budgetCents, 110000);
  assert.equal(plan.totals.spendCents, 350000);
  assert.equal(plan.totals.registrations, 100);
  assert.equal(plan.brief.startsAt, '2027-01-14T23:00:00Z');
  console.log('Verified webinar', plan.id, plan.updatedAt, 'revision', plan.revision);
  await page.getByRole('button', { name: 'Sign out' }).click();
  await page.getByText('Admissions advisor').click();
  await password.fill(process.env.ADVISOR_PASSWORD);
  await signIn.click();
  await page.getByRole('heading', { name: 'Access denied' }).waitFor();
  assert.equal((await page.request.get(app + '/api/plans/' + id)).status(), 403);
  assert.equal((await page.goto(app + '/planner/' + id)).status(), 403);
  await page.getByRole('button', { name: 'Switch account' }).click();
  await signIn.waitFor();
  console.log('Container role and reload checks passed.');
} finally {
  await browser.close();
}
