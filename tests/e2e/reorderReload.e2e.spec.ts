import { expect, test, type Page } from '@playwright/test';

const PLAYLIST = '/api/playlists/test-playlist-1';

/** A playlist that the test can change like another client would. */
async function mockPlaylist(page: Page) {
  const state = { names: ['One', 'Two', 'Three', 'Four', 'Five'], trackRequests: 0 };

  await page.route(new RegExp(`${PLAYLIST}\\?`), (route) => {
    return route.fulfill({
      json: {
        id: 'test-playlist-1',
        name: 'Test Playlist 1',
        description: '',
        owner: { id: 'testuser', displayName: 'Test User' },
        collaborative: false,
        tracksTotal: state.names.length,
        isPublic: true,
      },
    });
  });
  await page.route(new RegExp(`${PLAYLIST}/tracks\\?`), (route) => {
    state.trackRequests += 1;
    return route.fulfill({
      json: {
        tracks: state.names.map((name, position) => ({
          id: name, uri: `spotify:track:${name}`, name: `Song ${name}`, artists: ['Artist'], durationMs: 180_000, position,
        })),
        snapshotId: null,
        total: state.names.length,
        nextCursor: null,
      },
    });
  });
  await page.route(new RegExp(`${PLAYLIST}/reorder\\?`), (route) => {
    const { fromIndex, toIndex } = route.request().postDataJSON() as { fromIndex: number; toIndex: number };
    const moved = state.names.splice(fromIndex, 1);
    state.names.splice(toIndex > fromIndex ? toIndex - 1 : toIndex, 0, ...moved);
    return route.fulfill({ json: { snapshotId: 'saved' } });
  });
  return state;
}

async function openPlaylist(page: Page) {
  await page.goto('/split-editor?layout=p.test-playlist-1');
  await expect(page.getByText('Song Five', { exact: true })).toBeVisible({ timeout: 20_000 });
  await expect(page.locator('[data-testid="playlist-panel"]')).toHaveAttribute('data-editable', 'true');
}

async function dragBefore(page: Page, name: string, targetName: string) {
  const source = (await page.getByText(`Song ${name}`, { exact: true }).boundingBox())!;
  const target = (await page.getByText(`Song ${targetName}`, { exact: true }).boundingBox())!;
  await page.mouse.move(source.x + 5, source.y + source.height / 2);
  await page.mouse.down();
  await page.mouse.move(source.x + 20, source.y + source.height, { steps: 4 });
  await page.mouse.move(target.x + 5, target.y + target.height, { steps: 10 });
  const saved = page.waitForResponse((response) => response.url().includes(`${PLAYLIST}/reorder`));
  await page.mouse.up();
  await saved;
}

const shownNames = (page: Page) => page.getByText(/^Song \w+$/).allInnerTexts();

test('loads the tracks once after a series of moves, including changes made elsewhere', async ({ page }) => {
  const playlist = await mockPlaylist(page);
  await openPlaylist(page);
  expect(playlist.trackRequests).toBe(1);

  await dragBefore(page, 'One', 'Three');
  await expect.poll(() => shownNames(page)).toEqual(['Two', 'One', 'Three', 'Four', 'Five'].map((name) => `Song ${name}`));
  await dragBefore(page, 'Two', 'Three');
  playlist.names.reverse();
  expect(playlist.trackRequests).toBe(1);

  await expect.poll(() => shownNames(page), { timeout: 10_000 }).toEqual(playlist.names.map((name) => `Song ${name}`));
  await page.waitForTimeout(4000);
  expect(playlist.trackRequests).toBe(2);
});

test('does not load the tracks while one is being dragged', async ({ page }) => {
  const playlist = await mockPlaylist(page);
  await openPlaylist(page);
  await dragBefore(page, 'One', 'Three');

  const row = (await page.getByText('Song Four', { exact: true }).boundingBox())!;
  await page.mouse.move(row.x + 5, row.y + row.height / 2);
  await expect(async () => {
    await page.mouse.down();
    await page.mouse.move(row.x + 25, row.y + row.height, { steps: 5 });
  }).toPass();
  await page.waitForTimeout(5000);
  expect(playlist.trackRequests).toBe(1);

  await page.keyboard.press('Escape');
  await page.mouse.up();
  await expect.poll(() => playlist.trackRequests, { timeout: 10_000 }).toBe(2);
});

test('keeps the order during a drag when the quota resets', async ({ page }) => {
  const playlist = await mockPlaylist(page);
  await openPlaylist(page);
  let refusedRequests = 0;
  await page.route(new RegExp(`${PLAYLIST}/tracks\\?`), (route) => {
    if (refusedRequests > 0) return route.fallback();
    refusedRequests += 1;
    return route.fulfill({
      status: 429,
      headers: { 'Retry-After': '3' },
      json: {
        authError: true, provider: 'spotify', code: 'rate_limited', message: 'Spotify quota exceeded.',
        retryAfterMs: 3000, quotaExceeded: true,
      },
    });
  });
  await dragBefore(page, 'One', 'Three');
  await expect.poll(() => refusedRequests, { timeout: 10_000 }).toBe(1);
  playlist.names.reverse();
  const before = await shownNames(page);

  const row = (await page.getByText('Song Four', { exact: true }).boundingBox())!;
  await page.mouse.move(row.x + 5, row.y + row.height / 2);
  await page.mouse.down();
  await page.mouse.move(row.x + 25, row.y + row.height, { steps: 5 });
  await page.waitForTimeout(5000);
  expect(playlist.trackRequests).toBe(1);
  // The dragged track may also be shown at the pointer
  expect((await shownNames(page)).slice(0, 5)).toEqual(before);

  await page.keyboard.press('Escape');
  await page.mouse.up();
  await expect.poll(() => shownNames(page), { timeout: 10_000 }).toEqual(playlist.names.map((name) => `Song ${name}`));
});

test('does not add a retried page that arrives during a drag', async ({ page }) => {
  await mockPlaylist(page);
  let pageTwoRequests = 0;
  let answerRetry = () => {};
  await page.route(new RegExp(`${PLAYLIST}/tracks\\?`), async (route) => {
    const isSecondPage = route.request().url().includes('nextCursor');
    if (isSecondPage) pageTwoRequests += 1;
    if (isSecondPage && pageTwoRequests === 1) {
      return route.fulfill({
        status: 429,
        headers: { 'Retry-After': '1' },
        json: {
          authError: true, provider: 'spotify', code: 'rate_limited', message: 'Spotify quota exceeded.',
          retryAfterMs: 1000, quotaExceeded: true,
        },
      });
    }
    if (isSecondPage && pageTwoRequests === 2) await new Promise<void>((resolve) => { answerRetry = resolve; });
    const names = isSecondPage ? ['Six'] : ['One', 'Two', 'Three', 'Four', 'Five'];
    return route.fulfill({
      json: {
        tracks: names.map((name, position) => ({
          id: name, uri: `spotify:track:${name}`, name: `Song ${name}`, artists: ['Artist'], durationMs: 180_000, position,
        })),
        snapshotId: null,
        total: 6,
        nextCursor: isSecondPage ? null : 'page-2',
      },
    }).catch(() => {}); // the cancelled request can no longer be answered
  });
  await openPlaylist(page);
  await expect.poll(() => pageTwoRequests, { timeout: 10_000 }).toBe(2);

  const row = (await page.getByText('Song Four', { exact: true }).boundingBox())!;
  await page.mouse.move(row.x + 5, row.y + row.height / 2);
  await page.mouse.down();
  await page.mouse.move(row.x + 25, row.y + row.height, { steps: 5 });
  await page.waitForTimeout(300);
  answerRetry();
  await page.waitForTimeout(1500);
  await expect(page.getByText('Song Six', { exact: true })).toHaveCount(0);
  expect(pageTwoRequests).toBe(2);

  await page.keyboard.press('Escape');
  await page.mouse.up();
  await expect(page.getByText('Song Six', { exact: true })).toBeVisible({ timeout: 10_000 });
  expect(pageTwoRequests).toBe(3);
});
