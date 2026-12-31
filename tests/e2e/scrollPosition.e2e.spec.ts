import { expect, test, type Locator, type Page } from '@playwright/test';

const ROW_HEIGHT_RANGE = 45;

/** Serve a long, stateful playlist; the fixture playlists are too short to scroll. */
async function mockLongPlaylist(page: Page, playlistId: string) {
  let ids = Array.from({ length: 300 }, (_, index) => index + 1);
  let version = 1;

  await page.route(`**/api/playlists/${playlistId}/tracks?**`, (route) => route.fulfill({
    json: {
      tracks: ids.map((id, position) => ({
        id: `long-${id}`,
        uri: `spotify:track:long-${id}`,
        name: `Long Track ${id}`,
        artists: ['Artist'],
        durationMs: 180_000,
        position,
      })),
      snapshotId: `v${version}`,
      total: ids.length,
      nextCursor: null,
    },
  }));
  await page.route(`**/api/playlists/${playlistId}/tracks/remove**`, (route) => {
    const { tracks } = route.request().postDataJSON() as { tracks: Array<{ positions: number[] }> };
    const removed = new Set(tracks.flatMap((track) => track.positions));
    ids = ids.filter((_, index) => !removed.has(index));
    version++;
    return route.fulfill({ json: { snapshotId: `v${version}` } });
  });
  await page.route(`**/api/playlists/${playlistId}/tracks/add**`, (route) => {
    const { trackUris, position } = route.request().postDataJSON() as { trackUris: string[]; position: number };
    ids.splice(position, 0, ...trackUris.map((uri) => Number(uri.split('-').pop())));
    version++;
    return route.fulfill({ json: { snapshotId: `v${version}` } });
  });
}

const scrollTop = (list: Locator) => list.evaluate((element) => element.scrollTop);

/** Scroll in a quick burst that ends well within the store's save delay. */
const scrollFast = (list: Locator, target: number) => list.evaluate(async (element, end) => {
  element.dispatchEvent(new WheelEvent('wheel'));
  for (let step = 1; step <= 6; step++) {
    element.scrollTop = (end / 6) * step;
    await new Promise(requestAnimationFrame);
  }
}, target);

test('keeps the scroll position while editing a playlist that is not playing', async ({ page }) => {
  await mockLongPlaylist(page, 'test-playlist-1');
  await mockLongPlaylist(page, 'test-playlist-2');
  await page.goto('/split-editor?layout=h_p.test-playlist-1.p.test-playlist-2!');

  const panels = page.locator('[data-testid="playlist-panel"]');
  await expect(panels).toHaveCount(2, { timeout: 20_000 });
  const list = panels.nth(0).getByTestId('track-list-scroll');
  const otherList = panels.nth(1).getByTestId('track-list-scroll');
  await expect(list.getByText('Long Track 1', { exact: true })).toBeVisible({ timeout: 20_000 });
  await expect(otherList.getByText('Long Track 1', { exact: true })).toBeVisible({ timeout: 20_000 });
  await expect(panels.nth(0)).toHaveAttribute('data-editable', 'true');

  await scrollFast(otherList, 2000);
  await scrollFast(list, 4000);
  // Record every position from here on, so a temporary jump is caught as well.
  await list.evaluate((element) => {
    const positions: number[] = [];
    (window as unknown as { positions: number[] }).positions = positions;
    element.addEventListener('scroll', () => positions.push(element.scrollTop));
  });

  const refetched = page.waitForResponse((response) => (
    response.request().method() === 'GET' && response.url().includes('/test-playlist-1/tracks?')
  ));
  const box = (await list.boundingBox())!;
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await page.keyboard.press('Delete');
  await refetched;
  await page.waitForTimeout(500);

  const positions = await page.evaluate(() => (window as unknown as { positions: number[] }).positions);
  for (const position of [...positions, await scrollTop(list)]) {
    expect(Math.abs(position - 4000)).toBeLessThan(ROW_HEIGHT_RANGE);
  }
  expect(await scrollTop(otherList)).toBe(2000);

  // Splitting remounts panels.
  await panels.nth(1).getByTitle(/split/i).first().click();
  await expect(panels).toHaveCount(3);
  await expect.poll(() => scrollTop(list)).toBeCloseTo(4000, -2);
  await expect.poll(() => scrollTop(otherList)).toBe(2000);
});

test('keeps the visible tracks in place when inserting at markers', async ({ page }) => {
  await mockLongPlaylist(page, 'test-playlist-1');
  await mockLongPlaylist(page, 'test-playlist-2');
  await page.goto('/split-editor?layout=h_p.test-playlist-1.p.test-playlist-2!');

  const panels = page.locator('[data-testid="playlist-panel"]');
  await expect(panels).toHaveCount(2, { timeout: 20_000 });
  const list = panels.nth(0).getByTestId('track-list-scroll');
  const otherList = panels.nth(1).getByTestId('track-list-scroll');
  await expect(list.getByText('Long Track 1', { exact: true })).toBeVisible({ timeout: 20_000 });
  await expect(otherList.getByText('Long Track 1', { exact: true })).toBeVisible({ timeout: 20_000 });

  const markRow = async (name: string) => {
    const row = list.getByTitle(/^Click and drag/).filter({ has: page.getByText(name, { exact: true }) });
    await row.getByRole('button', { name: 'More options' }).click();
    await page.getByRole('button', { name: 'Add marker after' }).click();
  };
  await markRow('Long Track 2');
  await markRow('Long Track 4');

  await scrollFast(list, 4000);
  const visibleRow = list.getByText('Long Track 105', { exact: true });
  await expect(visibleRow).toBeVisible();
  const before = (await visibleRow.boundingBox())!.y;

  const inserts: unknown[] = [];
  page.on('response', (response) => {
    if (response.url().includes('/test-playlist-1/tracks/add')) inserts.push(response);
  });
  await otherList.getByTitle(/^Click and drag/)
    .filter({ has: page.getByText('Long Track 3', { exact: true }) })
    .getByRole('button', { name: 'More options' }).click();
  await page.getByRole('button', { name: 'Add to markers' }).click();
  await expect.poll(() => inserts.length).toBe(2);
  await page.waitForTimeout(700);

  expect(Math.abs((await visibleRow.boundingBox())!.y - before)).toBeLessThan(2);
});

async function toggleCompactMode(page: Page) {
  await page.getByRole('button', { name: /^Config/ }).first().click();
  const dialog = page.getByRole('dialog', { name: 'Configuration' });
  await dialog.getByRole('switch', { name: 'Toggle compact mode' }).click();
  await dialog.getByRole('button', { name: /Save|Apply|Done|OK/ }).click();
  await expect(dialog).toBeHidden();
}

const topOf = async (row: Locator) => (await row.boundingBox())!.y;

for (const [name, url] of [
  ['the split editor', '/split-editor?layout=h_p.test-playlist-1.p.test-playlist-2!'],
  ['a single playlist', '/playlists/test-playlist-1'],
]) {
  test(`keeps the scroll position when reloading ${name}`, async ({ page }) => {
    await mockLongPlaylist(page, 'test-playlist-1');
    await mockLongPlaylist(page, 'test-playlist-2');
    await page.goto(url!);
    const list = page.getByTestId('track-list-scroll').first();
    await expect(list.getByText('Long Track 1', { exact: true })).toBeVisible({ timeout: 20_000 });

    await scrollFast(list, 4000);
    await page.reload();

    await expect(list.getByText('Long Track 105', { exact: true })).toBeVisible({ timeout: 20_000 });
    expect(await scrollTop(list)).toBe(4000);
  });
}

test('keeps the visible tracks when toggling compact mode', async ({ page }) => {
  await mockLongPlaylist(page, 'test-playlist-1');
  await page.goto('/split-editor?layout=p.test-playlist-1');
  const list = page.getByTestId('track-list-scroll').first();
  await expect(list.getByText('Long Track 1', { exact: true })).toBeVisible({ timeout: 20_000 });
  await scrollFast(list, 4000);
  const topRow = list.getByText('Long Track 101', { exact: true });
  const distance = async () => (await topOf(topRow)) - (await topOf(list));
  expect(await distance()).toBeLessThan(80);

  for (const expected of [2800, 4000]) {
    await toggleCompactMode(page);
    await expect.poll(() => scrollTop(list)).toBe(expected);
    expect(await distance()).toBeLessThan(80);
  }
});

test('returns to the playlists when the only panel is closed', async ({ page }) => {
  await page.goto('/playlists/test-playlist-1');
  await expect(page.getByText('Test Track 1').first()).toBeVisible({ timeout: 20_000 });
  await page.reload();
  await expect(page.getByText('Test Track 1').first()).toBeVisible({ timeout: 20_000 });

  await page.getByTitle(/close/i).first().click();

  await expect(page).toHaveURL(/\/playlists(\?|$)/, { timeout: 10_000 });
});

test('splits at the live position before its scroll event fires', async ({ page }) => {
  await mockLongPlaylist(page, 'test-playlist-1');
  await page.goto('/split-editor?layout=p.test-playlist-1');
  const lists = page.getByTestId('track-list-scroll');
  await expect(lists.first().getByText('Long Track 1', { exact: true })).toBeVisible({ timeout: 20_000 });
  await scrollFast(lists.first(), 1000);
  const splitButton = await page.getByTitle(/split/i).first().elementHandle();

  await lists.first().evaluate((element, button) => {
    element.scrollTop = 4000;
    (button as HTMLElement).click();
  }, splitButton);

  await expect(lists).toHaveCount(2);
  await expect.poll(() => scrollTop(lists.nth(0))).toBe(4000);
  await expect.poll(() => scrollTop(lists.nth(1))).toBe(4000);
});
