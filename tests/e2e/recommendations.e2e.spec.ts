import { test, expect, type Page } from '@playwright/test';
import playlist from '../fixtures/playlist-test-playlist-2-tracks.json';

const recommendations = playlist.items.slice(0, 2).map(({ track }, index) => ({
  trackId: track.id,
  score: index === 0 ? 0.8 : 0,
  rank: index + 1,
  basis: index === 0 ? 'graph' : 'same_artist',
  track: {
    id: track.id,
    uri: track.uri,
    name: track.name,
    artists: track.artists.map((artist) => artist.name),
    durationMs: track.duration_ms,
    album: { name: track.album.name, image: null },
  },
}));

async function openRecommendations(page: Page) {
  const login = await page.goto('/api/test/login?provider=spotify');
  expect(login?.ok()).toBe(true);
  await page.goto('/split-editor?layout=p.test-playlist-1');

  const panel = page.getByTestId('playlist-panel');
  await expect(panel.getByText('Test Track 1', { exact: true })).toBeVisible({ timeout: 20_000 });
  await panel.getByText('Test Track 1', { exact: true }).click();
  await page.getByRole('button', { name: 'Browse', exact: true }).click();
  await page.getByText('Recommendations based on 1 selected track', { exact: true }).click();
}

async function expectMixedRecommendations(page: Page) {
  // Assert API order is preserved and each basis label belongs to the correct row.
  const labels = page.getByText(/^(Playlist connection|Same artist)$/);
  await expect(labels).toHaveText(['Playlist connection', 'Same artist']);
  await expect(labels.nth(0).locator('..').getByText('Test Track 6', { exact: true })).toBeVisible();
  await expect(labels.nth(1).locator('..').getByText('Test Track 7', { exact: true })).toBeVisible();
}

test.describe('Recommendations', () => {
  test.setTimeout(60_000);

  test('renders playlist connections before same-artist fallback with per-row labels', async ({ page }) => {
    await page.route(/\/api\/recs\/seed(?:\?|$)/, (route) => route.fulfill({
      json: { enabled: true, recommendations },
    }));

    await openRecommendations(page);
    await expectMixedRecommendations(page);
    await expect(page.getByRole('button', { name: 'Retry recommendations' })).toHaveCount(0);
    await expect(page.getByText('No recommendations found.', { exact: true })).toHaveCount(0);
  });

  test('retries partial results and exposes missing metadata instead of a blank success', async ({ page }) => {
    let requests = 0;
    const warning = 'Artist discovery is temporarily unavailable.';
    await page.route(/\/api\/recs\/seed(?:\?|$)/, (route) => {
      requests += 1;
      const missingMetadata = { trackId: 'missing-details', score: 0.5, rank: 2, basis: 'graph' };
      return route.fulfill({
        json: requests === 1
          ? { enabled: true, recommendations: [recommendations[0], missingMetadata], warnings: [warning] }
          : requests === 2
            ? { enabled: true, recommendations: [missingMetadata] }
            : { enabled: true, recommendations },
      });
    });

    await openRecommendations(page);
    const status = page.getByRole('status').filter({ hasText: 'track details are unavailable' });
    await expect(status).toContainText(warning);
    await expect(page.getByText('Test Track 6', { exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Retry recommendations' }).click();

    await expect(page.getByText('Recommendations are currently unavailable.', { exact: true })).toBeVisible();
    await expect(status).toBeVisible();
    await expect(status).not.toContainText(warning);
    await expect(page.getByText('Test Track 6', { exact: true })).toHaveCount(0);
    await expect(page.getByText('No recommendations found.', { exact: true })).toHaveCount(0);
    expect(requests).toBe(2);
    await page.getByRole('button', { name: 'Retry recommendations' }).click();

    await expectMixedRecommendations(page);
    await expect(status).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Retry recommendations' })).toHaveCount(0);
    await expect(page.getByText('Recommendations are currently unavailable.', { exact: true })).toHaveCount(0);
    expect(requests).toBe(3);
  });
});
