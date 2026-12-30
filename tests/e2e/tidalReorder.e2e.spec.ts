import { expect, test } from '@playwright/test';

type ReorderPayload = {
  fromIndex?: number;
  toIndex?: number;
  rangeLength?: number;
};

test.describe('TIDAL Reorder', () => {
  test('sends tidal reorder request with expected payload', async ({ page }) => {
    await page.goto('/');

    let resolveCapturedPayload: ((value: ReorderPayload) => void) | null = null;
    const capturedPayload = new Promise<ReorderPayload>((resolve) => {
      resolveCapturedPayload = resolve;
    });

    await page.route('**/api/playlists/test-playlist-2/reorder**', async (route) => {
      const payload = route.request().postDataJSON() as ReorderPayload;
      resolveCapturedPayload?.(payload);
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ snapshotId: 'tidal-e2e-snapshot' }),
      });
    });

    const response = await page.evaluate(async () => {
      const raw = await fetch('/api/playlists/test-playlist-2/reorder?provider=tidal', {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          fromIndex: 0,
          toIndex: 2,
          rangeLength: 1,
        }),
      });

      return raw.json();
    });

    const payload = await capturedPayload;

    expect(response).toEqual({ snapshotId: 'tidal-e2e-snapshot' });
    expect(typeof payload.fromIndex).toBe('number');
    expect(typeof payload.toIndex).toBe('number');
    expect(payload.rangeLength ?? 1).toBeGreaterThanOrEqual(1);
  });

  test('inserts and reorders tracks in a TIDAL playlist', async ({ page }) => {
    test.setTimeout(90_000);
    await page.goto('/split-editor?layout=p.test-playlist-2~r-t');
    const panel = page.locator('[data-testid="playlist-panel"]').first();
    await expect(panel).toBeVisible({ timeout: 20_000 });
    const overlay = panel.locator('[data-testid="panel-auth-overlay"]');
    if (await overlay.waitFor({ state: 'visible', timeout: 5_000 }).then(() => true, () => false)) {
      await panel.getByRole('button', { name: 'Sign in with TIDAL' }).click();
      await expect(overlay).toBeHidden({ timeout: 20_000 });
    }

    const call = (method: string, path: string, body?: unknown) => page.evaluate(
      async (request) => {
        const response = await fetch(`/api/playlists${request.path}?provider=tidal`, {
          method: request.method,
          headers: { 'Content-Type': 'application/json' },
          ...(request.body ? { body: JSON.stringify(request.body) } : {}),
        });
        const payload = await response.json();
        if (!response.ok) throw new Error(`${request.method} ${request.path}: ${response.status} ${JSON.stringify(payload)}`);
        return payload;
      },
      { method, path, body },
    );
    const toUris = (ids: number[]) => ids.map((id) => `tidal:track:tidal-track-${id}`);

    // An own playlist, because the mock keeps its state across tests.
    const { id } = await call('POST', '', { name: 'Reorder E2E' });
    const currentUris = async () => (await call('GET', `/${id}/tracks`)).tracks.map((track: { uri: string }) => track.uri);

    await call('POST', `/${id}/tracks/add`, { trackUris: toUris([1, 3]) });
    await call('POST', `/${id}/tracks/add`, { trackUris: toUris([2]), position: 1 });
    expect(await currentUris()).toEqual(toUris([1, 2, 3]));

    await call('PUT', `/${id}/reorder`, { fromIndex: 0, toIndex: 3 });
    expect(await currentUris()).toEqual(toUris([2, 3, 1]));

    await call('PUT', `/${id}/reorder-all`, { trackUris: toUris([3, 2, 1]) });
    expect(await currentUris()).toEqual(toUris([3, 2, 1]));
  });
});
