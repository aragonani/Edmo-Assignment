import { expect, test } from '@playwright/test';
import { start } from './start.js';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';

for (const width of [1440, 390]) {
  test('login, rename, restart, reload and block advisor at ' + width, async ({ page }, info) => {
    const env = {
      NODE_ENV: 'test', PORT: '0', DATABASE_PATH: info.outputPath('browser.sqlite'),
      MARKETING_PASSWORD: randomUUID(), ADVISOR_PASSWORD: randomUUID(),
    };
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    const screenshot = async name => {
      await page.evaluate(() => document.fonts.ready);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
      await page.screenshot({ path: join(info.outputDir, name + '.png'), fullPage: true });
    };
    await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
    let server = await start(env);
    const origin = server.origin;
    try {
      await page.goto(origin + '/planner');
      await expect(page).toHaveURL(origin + '/');
      const login = page.getByRole('button', { name: 'Sign in' });
      const password = page.getByLabel('Password', { exact: true });
      await expect(login).toBeVisible();
      await screenshot('signin');
      await password.fill(env.ADVISOR_PASSWORD);
      await login.click();
      await expect(page.getByRole('alert')).toBeVisible();
      await password.fill(env.MARKETING_PASSWORD);
      await password.press('Enter');
      await expect(page.getByText('Your first draft will appear here.')).toBeVisible();
      await page.getByRole('button', { name: 'Quick draft' }).click();
      await page.getByLabel('Campaign name').fill('Spring webinar');
      await page.getByRole('button', { name: 'Save draft' }).click();
      await page.getByRole('button', { name: 'Rename Spring webinar' }).click();
      await page.getByLabel('Rename draft').fill('Online MBA information session');
      await page.getByRole('button', { name: 'Save changes' }).click();
      await expect(page.getByText('Draft renamed.')).toBeVisible();
      await screenshot('draft');
      await server.stop();
      server = await start({ ...env, PORT: new URL(origin).port });
      expect(server.origin).toBe(origin);
      await page.reload();
      await expect(page.getByText('Online MBA information session', { exact: true })).toBeVisible();
      await expect(page.getByRole('listitem')).toHaveCount(1);
      const secondTab = await page.context().newPage();
      await secondTab.goto(origin + '/planner');
      await expect(secondTab.getByRole('listitem')).toHaveCount(1);
      await page.getByRole('button', { name: 'Sign out' }).click();
      await expect(secondTab.getByRole('button', { name: 'Sign in' })).toBeVisible();
      await secondTab.close();
      await page.getByText('Admissions advisor', { exact: false }).click();
      await password.fill(env.ADVISOR_PASSWORD);
      await login.click();
      await expect(page.getByRole('heading', { name: 'Access denied' })).toBeVisible();
      const response = await page.goto(origin + '/planner/1');
      expect(response.status()).toBe(403);
      await expect(page.getByRole('heading', { name: 'Access denied' })).toBeVisible();
      await expect(page.getByText('Online MBA information session')).toHaveCount(0);
      await expect(page.getByRole('button', { name: 'Save draft' })).toHaveCount(0);
      expect((await page.request.get(origin + '/api/plans')).status()).toBe(403);
      await screenshot('denied');
      await page.getByRole('button', { name: 'Switch account' }).click();
      await expect(login).toBeVisible();
      expect(errors).toEqual([]);
    } finally {
      await server.stop();
    }
  });
}
