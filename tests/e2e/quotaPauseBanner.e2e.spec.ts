import { test, expect, type Page } from '@playwright/test';

const LAYOUT = '/split-editor?layout=h_p.test-playlist-1.p.test-playlist-2!';

async function useUpQuota(page: Page, path: RegExp) {
  await page.route(path, (route) => route.fulfill({
    status: 429,
    contentType: 'application/json',
    headers: { 'Retry-After': '18000' },
    body: JSON.stringify({
      authError: true,
      provider: 'spotify',
      code: 'rate_limited',
      message: 'Spotify quota exceeded.',
      retryAfterMs: 18_000_000,
      quotaExceeded: true,
    }),
  }));
}

test('shows a banner instead of a dialog while the provider quota is used up', async ({ page }) => {
  await useUpQuota(page, /\/api\/playlists\/test-playlist-2\/tracks/);

  await page.goto(LAYOUT);

  const banner = page.getByRole('status').filter({ hasText: 'Spotify paused until' });
  await expect(banner).toBeVisible({ timeout: 20_000 });
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.locator('[data-testid="playlist-panel"]').first().getByText('Test Track 1').first()).toBeVisible();

  await expect(page.getByText("Playlist can't be loaded right now")).toBeVisible();
  await expect(page.getByText('Session expired')).toHaveCount(0);

  await banner.getByRole('button', { name: 'Details' }).click();
  await expect(page.getByRole('dialog')).toContainText('Spotify quota reached');
  await page.keyboard.press('Escape');

  await banner.getByRole('button', { name: 'Dismiss' }).click();
  await expect(banner).toHaveCount(0);
});

test('keeps loaded tracks when reloading them hits the quota', async ({ page }) => {
  await page.goto(LAYOUT);
  const track = page.locator('[data-testid="playlist-panel"]').first().getByText('Test Track 1').first();
  await expect(track).toBeVisible({ timeout: 20_000 });

  await useUpQuota(page, /\/api\/playlists\/test-playlist-1\/tracks/);
  await page.getByTitle(/reload/i).first().click();

  await expect(page.getByRole('status').filter({ hasText: 'Spotify paused until' })).toBeVisible();
  await expect(track).toBeVisible();
});

test('loads the remaining tracks once the quota is available again', async ({ page }) => {
  const resetAt = { time: 0 };
  let refusedRequests = 0;
  await page.route(/\/api\/playlists\/test-playlist-1\/tracks\?/, (route) => {
    const isSecondPage = route.request().url().includes('nextCursor');
    resetAt.time ||= Date.now() + 4000;
    if (isSecondPage && Date.now() < resetAt.time) {
      refusedRequests += 1;
      return route.fulfill({
        status: 429,
        headers: { 'Retry-After': '4' },
        json: {
          authError: true, provider: 'spotify', code: 'rate_limited', message: 'Spotify quota exceeded.',
          retryAfterMs: 4000, quotaExceeded: true,
        },
      });
    }
    const name = isSecondPage ? 'Second Page Song' : 'First Page Song';
    return route.fulfill({
      json: {
        tracks: [{ id: name, uri: `spotify:track:${name}`, name, artists: ['Artist'], durationMs: 180_000, position: 0 }],
        snapshotId: null,
        total: 2,
        nextCursor: isSecondPage ? null : 'page-2',
      },
    });
  });

  await page.goto('/split-editor?layout=p.test-playlist-1');
  const banner = page.getByRole('status').filter({ hasText: 'Spotify paused until' });
  await expect(banner).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText('First Page Song')).toBeVisible();

  await expect(page.getByText('Second Page Song')).toBeVisible({ timeout: 10_000 });
  await expect(banner).toHaveCount(0);
  expect(refusedRequests).toBe(1);
});
