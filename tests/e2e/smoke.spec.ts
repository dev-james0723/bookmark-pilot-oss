import { expect, test } from '@playwright/test';

test('Bookmark Pilot shell loads and routes home to Today', async ({ page }) => {
  await page.goto('/');
  await expect(page).toHaveURL(/\/today$/);
  await expect(page.getByRole('heading', { name: '今日研究台' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Open Library' })).toBeVisible();
});

test('Library route renders without a client crash', async ({ page }) => {
  await page.goto('/library');
  await expect(page.getByRole('heading', { name: '收藏庫' })).toBeVisible();
});
