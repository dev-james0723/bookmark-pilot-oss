import { expect, test } from '@playwright/test';

test('renders scored Watch Value moments and explains the score', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('tab', { name: '影片', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Watch It 影片分析' })).toBeVisible();
  await expect(page.getByText('影片時間點', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: /Why Watch 95:/ })).toBeVisible();
  await expect(page.getByLabel('Highlight time budget')).toHaveValue('300');
  await expect(page.getByRole('group', { name: 'Watch Value timeline' })).toBeVisible();

  await page.getByRole('button', { name: /Why Watch 95:/ }).click();
  await expect(page.getByRole('tooltip')).toContainText('MUST WATCH');
  await expect(page.getByRole('tooltip')).toContainText('Shows the central result with evidence.');
});

test('keeps legacy timestamp moments usable without invented scores', async ({ page }) => {
  await page.goto('/?legacy=1');
  await page.getByRole('tab', { name: '影片', exact: true }).click();
  await expect(page.getByText('影片時間點', { exact: true })).toBeVisible();
  await expect(page.getByText('00:19', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: /Why Watch/ })).toHaveCount(0);
  await expect(page.getByLabel('Highlight time budget')).toHaveCount(0);
});

test('fails truthfully when a timestamp cannot seek to a playable source', async ({ page }) => {
  await page.goto('/?unknown=1');
  await page.getByRole('tab', { name: '影片', exact: true }).click();
  await expect(page.getByRole('button', { name: '播放精華片段' })).toBeDisabled();
  await page.locator('button.video-moment').filter({ hasText: 'Central demonstration' }).click();
  await expect(page.getByText('這個片段暫時沒有可播放的影片來源。')).toBeVisible();
});

test('Watch Value layout remains usable at phone width', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  await page.getByRole('tab', { name: '影片', exact: true }).click();
  await expect(page.getByRole('button', { name: /Why Watch 95:/ })).toBeVisible();
  await expect(page.getByText('Central demonstration', { exact: true })).toBeVisible();
  const bodyWidth = await page.evaluate(() => document.body.scrollWidth);
  const viewportWidth = await page.evaluate(() => window.innerWidth);
  expect(bodyWidth).toBeLessThanOrEqual(viewportWidth + 1);
});
