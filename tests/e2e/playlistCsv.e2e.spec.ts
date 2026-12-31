import { readFile } from 'node:fs/promises';
import { expect, test, type Page } from '@playwright/test';

const toUris = (ids: number[]) => ids.map((id) => `tidal:track:tidal-track-${id}`);

async function call(page: Page, method: string, path: string, body?: unknown) {
  return page.evaluate(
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
}

async function openPanel(page: Page, playlistId: string) {
  await page.goto(`/split-editor?layout=p.${playlistId}~r-t`);
  const panel = page.locator('[data-testid="playlist-panel"]').first();
  await expect(panel).toBeVisible({ timeout: 20_000 });
  const overlay = panel.locator('[data-testid="panel-auth-overlay"]');
  if (await overlay.waitFor({ state: 'visible', timeout: 5_000 }).then(() => true, () => false)) {
    await panel.getByRole('button', { name: 'Sign in with TIDAL' }).click();
    await expect(overlay).toBeHidden({ timeout: 20_000 });
  }
  return panel;
}

test('exports a playlist as CSV and imports it again', async ({ page }) => {
  test.setTimeout(120_000);
  await openPanel(page, 'test-playlist-2');

  // An own playlist, because the mock keeps its state across tests.
  const { id } = await call(page, 'POST', '', { name: 'CSV E2E' });
  await call(page, 'POST', `/${id}/tracks/add`, { trackUris: toUris([1, 2, 3]) });
  const currentUris = async () => (
    (await call(page, 'GET', `/${id}/tracks`)).tracks.map((track: { uri: string }) => track.uri)
  );

  const panel = await openPanel(page, id);
  const openMenuItem = async (name: RegExp) => {
    await panel.getByTitle('More options').first().click();
    await page.getByRole('menuitem', { name }).click();
  };

  const exportDownload = page.waitForEvent('download');
  await openMenuItem(/Export CSV/);
  const download = await exportDownload;
  expect(download.suggestedFilename()).toMatch(/^CSV E2E .*\.csv$/);
  const exported = await readFile(await download.path(), 'utf8');
  expect(exported.match(/tidal:track:[\w-]+/g)).toEqual(toUris([1, 2, 3]));

  const [header, first, , third] = exported.split('\r\n');
  const edited = { name: 'edited.csv', mimeType: 'text/csv', buffer: Buffer.from([header, third, first].join('\r\n')) };

  await openMenuItem(/Import CSV/);
  const dialog = page.getByRole('dialog', { name: 'Import CSV' });
  await dialog.getByLabel('CSV file').setInputFiles(edited);
  await expect(dialog.getByText('0 tracks will be added')).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Import' })).toBeDisabled();

  await dialog.getByRole('radio', { name: /Overwrite/ }).check();
  await expect(dialog.getByText('1 track will be removed')).toBeVisible();
  await dialog.getByRole('checkbox').check();
  const backupDownload = page.waitForEvent('download');
  await dialog.getByRole('button', { name: 'Overwrite' }).click();
  await backupDownload;
  await expect(dialog).toBeHidden({ timeout: 20_000 });
  expect(await currentUris()).toEqual(toUris([3, 1]));

  await openMenuItem(/Import CSV/);
  await dialog.getByLabel('CSV file').setInputFiles({ ...edited, buffer: Buffer.from(exported) });
  await expect(dialog.getByText('1 track will be added')).toBeVisible();
  await dialog.getByRole('button', { name: 'Import' }).click();
  await expect(dialog).toBeHidden({ timeout: 20_000 });
  expect(await currentUris()).toEqual(toUris([3, 1, 2]));
});
