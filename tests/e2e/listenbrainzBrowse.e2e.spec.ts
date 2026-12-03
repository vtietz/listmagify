import { test, expect, type Locator, type Page } from '@playwright/test';

/**
 * ListenBrainz browse tab against the ListenBrainz mock (docker/mock/listenbrainz-server.js).
 *
 * Fixture users:
 * - e2e-listener: 60 listens (2 pages of 50), 3 loved tracks, top tracks
 *   (range `week` answers 204 = stats not calculated yet)
 * - e2e-other:    3 listens
 * - anything else: 404 "Cannot find user"
 */

const SINGLE_PANEL_LAYOUT = '/split-editor?layout=p.test-playlist-1';

async function openListenBrainzTab(page: Page): Promise<Locator> {
  await page.goto(SINGLE_PANEL_LAYOUT);
  await expect(page.locator('[data-testid="playlist-panel"]')).toHaveCount(1, { timeout: 20_000 });
  await expect(page.getByText('Test Track 1').first()).toBeVisible({ timeout: 20_000 });

  await page.getByRole('button', { name: 'Browse' }).click();

  const tab = page.getByRole('tab', { name: 'ListenBrainz' });
  await expect(tab).toBeVisible({ timeout: 20_000 });
  await tab.click();
  await expect(tab).toHaveAttribute('aria-selected', 'true');

  const browse = page.getByTestId('listenbrainz-browse');
  await expect(browse).toBeVisible();
  return browse;
}

async function enterUsername(browse: Locator, username: string): Promise<void> {
  const input = browse.getByPlaceholder('ListenBrainz username...');
  await input.fill(username);
}

async function chooseMenuItem(page: Page, trigger: Locator, item: string): Promise<void> {
  await trigger.click();
  await page.getByRole('menuitem', { name: item, exact: true }).click();
}

/** Track row (the draggable/selectable wrapper) in the ListenBrainz list containing the given text. */
function trackRow(browse: Locator, text: string): Locator {
  return browse.locator('[aria-selected]').filter({ hasText: text }).first();
}

test.describe('ListenBrainz browse tab', () => {
  test('shows the ListenBrainz tab next to Browse', async ({ page }) => {
    const browse = await openListenBrainzTab(page);

    await expect(page.getByRole('tablist', { name: 'Browse sources' })).toBeVisible();
    await expect(page.getByRole('tab', { name: 'Browse' })).toBeVisible();
    await expect(browse.getByText('Enter a ListenBrainz username')).toBeVisible();
  });

  test('lists recent listens and loads the second page on scroll', async ({ page }) => {
    const pageRequests: string[] = [];
    page.on('request', (request) => {
      const url = new URL(request.url());
      if (url.pathname === '/api/listenbrainz/recent') {
        pageRequests.push(url.search);
      }
    });

    const browse = await openListenBrainzTab(page);
    await enterUsername(browse, 'e2e-listener');

    await expect(browse.getByText('Test Track 6').first()).toBeVisible({ timeout: 20_000 });
    await expect(browse.getByText('Recent Listen 03').first()).toBeVisible();

    const scroll = page.getByTestId('listenbrainz-track-list-scroll');
    const secondPage = page.waitForResponse((response) => {
      const url = new URL(response.url());
      return url.pathname === '/api/listenbrainz/recent' && url.searchParams.get('page') === '2';
    });

    // Scroll to the bottom repeatedly until the second page is requested
    await expect(async () => {
      await scroll.evaluate((el) => { el.scrollTop = el.scrollHeight; });
      expect(pageRequests.some((search) => search.includes('page=2'))).toBe(true);
    }).toPass({ timeout: 15_000 });

    const response = await secondPage;
    expect(response.status()).toBe(200);
    const cursor = new URL(response.url()).searchParams.get('cursor');
    // Cursor is the listened_at of the 50th listen (max_ts paging)
    expect(cursor).toBe(String(1_735_689_600 - 49 * 600));

    const body = await response.json() as { tracks: Array<{ trackName: string }> };
    expect(body.tracks).toHaveLength(10);

    await scroll.evaluate((el) => { el.scrollTop = el.scrollHeight; });
    await expect(browse.getByText('Recent Listen 60').first()).toBeVisible({ timeout: 10_000 });

    // Last page: no third request
    await page.waitForTimeout(500);
    await scroll.evaluate((el) => { el.scrollTop = el.scrollHeight; });
    await page.waitForTimeout(500);
    expect(pageRequests.some((search) => search.includes('page=3'))).toBe(false);
  });

  test('switches to Loved and Top (all time)', async ({ page }) => {
    const browse = await openListenBrainzTab(page);
    await enterUsername(browse, 'e2e-listener');
    await expect(browse.getByText('Test Track 6').first()).toBeVisible({ timeout: 20_000 });

    await chooseMenuItem(page, browse.getByRole('button', { name: 'Recent', exact: true }), 'Loved');
    await expect(browse.getByText('Loved Song One').first()).toBeVisible({ timeout: 20_000 });
    await expect(browse.getByText('Loved Song Two').first()).toBeVisible();
    await expect(browse.getByText('Test Track 8').first()).toBeVisible();
    await expect(browse.getByText('Recent Listen 03')).toHaveCount(0);

    const topResponse = page.waitForResponse((response) =>
      new URL(response.url()).pathname === '/api/listenbrainz/top');
    await chooseMenuItem(page, browse.getByRole('button', { name: 'Loved', exact: true }), 'Top');
    const topUrl = new URL((await topResponse).url());
    expect(topUrl.searchParams.get('period')).toBe('all_time');

    // Default period is all time
    await expect(browse.getByRole('button', { name: 'All', exact: true })).toBeVisible();
    await expect(browse.getByText('Top Song Alpha').first()).toBeVisible({ timeout: 20_000 });
    await expect(browse.getByText('Top Song Beta').first()).toBeVisible();
    await expect(browse.getByText('Test Track 3').first()).toBeVisible();
  });

  test('shows the stats-pending notice when a range has no statistics (204)', async ({ page }) => {
    const browse = await openListenBrainzTab(page);
    await enterUsername(browse, 'e2e-listener');
    await expect(browse.getByText('Test Track 6').first()).toBeVisible({ timeout: 20_000 });

    await chooseMenuItem(page, browse.getByRole('button', { name: 'Recent', exact: true }), 'Top');
    await expect(browse.getByText('Top Song Alpha').first()).toBeVisible({ timeout: 20_000 });

    await chooseMenuItem(page, browse.getByRole('button', { name: 'All', exact: true }), 'Last wk');
    await expect(browse.getByText("ListenBrainz hasn't calculated statistics for this period yet.")).toBeVisible({ timeout: 20_000 });
    await expect(browse.getByText('Try another period or check back later.')).toBeVisible();
    await expect(browse.getByText('Top Song Alpha')).toHaveCount(0);
  });

  test('shows a not-found message for an unknown user', async ({ page }) => {
    const browse = await openListenBrainzTab(page);
    await enterUsername(browse, 'no-such-e2e-user');

    await expect(browse.getByText('Failed to load tracks')).toBeVisible({ timeout: 20_000 });
    await expect(browse.getByText('ListenBrainz user not found. Check the username spelling.')).toBeVisible();
    // Error is inline only, no global error dialog
    await expect(page.getByRole('alertdialog')).toHaveCount(0);
  });

  test('matches a dragged ListenBrainz track and adds it to the playlist', async ({ page }) => {
    const browse = await openListenBrainzTab(page);
    await enterUsername(browse, 'e2e-listener');

    const panel = page.locator('[data-testid="playlist-panel"]').first();
    const panelScroll = panel.locator('[data-testid="track-list-scroll"]');
    await expect(panel.getByText('Test Track 6')).toHaveCount(0);

    const sourceRow = trackRow(browse, 'Test Track 6');
    await expect(sourceRow).toBeVisible({ timeout: 20_000 });

    const searchRequest = page.waitForRequest((request) => {
      const url = new URL(request.url());
      return url.pathname === '/api/search/tracks' && url.searchParams.get('provider') === 'spotify';
    }, { timeout: 15_000 });
    const addRequest = page.waitForRequest((request) => request.method() === 'POST'
      && new URL(request.url()).pathname === '/api/playlists/test-playlist-1/tracks/add', { timeout: 20_000 });

    const sourceBox = await sourceRow.boundingBox();
    const targetBox = await panelScroll.boundingBox();
    if (!sourceBox || !targetBox) {
      throw new Error('Failed to locate source row or target panel bounds');
    }

    const sourceX = sourceBox.x + sourceBox.width / 3;
    const sourceY = sourceBox.y + sourceBox.height / 2;
    const targetX = targetBox.x + targetBox.width / 2;
    const targetY = targetBox.y + targetBox.height / 2;

    await page.mouse.move(sourceX, sourceY);
    await page.mouse.down();
    await page.mouse.move(sourceX - 30, sourceY + 8, { steps: 4 });
    await page.mouse.move(targetX, targetY, { steps: 12 });
    await page.mouse.up();

    const search = await searchRequest;
    expect(new URL(search.url()).searchParams.get('q')).toContain('Test Track 6');

    const add = await addRequest;
    const payload = add.postDataJSON() as { trackUris?: string[] };
    expect(payload.trackUris).toEqual(['spotify:track:track6']);

    await expect(panel.getByText('Test Track 6').first()).toBeVisible({ timeout: 10_000 });
    await expect(page.getByRole('alertdialog')).toHaveCount(0);
  });

  test.describe('on a phone', () => {
    test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

    test('opens the ListenBrainz overlay from the bottom nav', async ({ page }) => {
      await page.goto(SINGLE_PANEL_LAYOUT);
      await expect(page.getByText('Test Track 1').first()).toBeVisible({ timeout: 20_000 });

      const navButton = page.getByRole('button', { name: 'ListenBrainz' });
      await expect(navButton).toBeVisible({ timeout: 20_000 });
      await navButton.click();
      await expect(navButton).toHaveAttribute('aria-pressed', 'true');

      const browse = page.getByTestId('listenbrainz-browse');
      await expect(browse).toBeVisible();
      // The overlay has no tab row
      await expect(page.getByRole('tablist', { name: 'Browse sources' })).toHaveCount(0);

      await enterUsername(browse, 'e2e-listener');
      await expect(browse.getByText('Test Track 6').first()).toBeVisible({ timeout: 20_000 });
    });
  });

  test('changing the username clears the selection', async ({ page }) => {
    const browse = await openListenBrainzTab(page);
    await enterUsername(browse, 'e2e-listener');

    const firstRow = trackRow(browse, 'Test Track 6');
    await expect(firstRow).toBeVisible({ timeout: 20_000 });
    // Click the title cell (the row centre can land on the row's action button)
    await firstRow.getByText('Test Track 6', { exact: true }).click();
    await expect(firstRow).toHaveAttribute('aria-selected', 'true');

    await enterUsername(browse, 'e2e-other');
    const otherFirstRow = trackRow(browse, 'Other Listen A');
    await expect(otherFirstRow).toBeVisible({ timeout: 20_000 });

    // Index 0 was selected before; a stale selection would mark the new first row
    await expect(browse.locator('[aria-selected="true"]')).toHaveCount(0);
    await expect(otherFirstRow).toHaveAttribute('aria-selected', 'false');

    // Switching back does not restore the old selection either
    await enterUsername(browse, 'e2e-listener');
    await expect(trackRow(browse, 'Test Track 6')).toBeVisible({ timeout: 20_000 });
    await expect(browse.locator('[aria-selected="true"]')).toHaveCount(0);
  });
});
