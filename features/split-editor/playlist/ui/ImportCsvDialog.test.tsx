import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { playlistTracksInfiniteByProvider } from '@/lib/api/queryKeys';
import type { Track } from '@/lib/music-provider/types';

const mocks = vi.hoisted(() => ({ add: vi.fn(), overwrite: vi.fn() }));
vi.mock('@/lib/spotify/mutations', () => ({
  useAddTracks: () => ({ mutateAsync: mocks.add, isPending: false }),
  useOverwritePlaylist: () => ({ mutateAsync: mocks.overwrite, isPending: false }),
}));
vi.mock('@/lib/ui/toast', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

import { ImportCsvDialog } from './ImportCsvDialog';

const track: Track = { id: 'a', uri: 'spotify:track:a', name: 'A', artists: ['X'], durationMs: 1 };
const onBackup = vi.fn();
const onClose = vi.fn();

function openWithFile(csv: string, tracks: Track[] = [track]) {
  const queryClient = new QueryClient();
  const dialog = (currentTracks: Track[]) => (
    <QueryClientProvider client={queryClient}>
      <ImportCsvDialog
        providerId="spotify" playlistId="p" playlistName="Mix" tracks={currentTracks}
        isFullyLoaded onBackup={onBackup} onClose={onClose}
      />
    </QueryClientProvider>
  );
  const { rerender } = render(dialog(tracks));
  const file = new File([csv], 'mix.csv');
  file.arrayBuffer = async () => new TextEncoder().encode(csv).buffer as ArrayBuffer;
  fireEvent.change(screen.getByLabelText('CSV file'), { target: { files: [file] } });
  return { queryClient, updateTracks: (updated: Track[]) => rerender(dialog(updated)) };
}

const CSV = 'title,uri\nA,spotify:track:a\nB,spotify:track:b\n';

describe('ImportCsvDialog', () => {
  beforeEach(() => vi.clearAllMocks());

  it('adds only missing tracks by default', async () => {
    openWithFile(CSV);
    expect(await screen.findByText('1 track will be added')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Import' }));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(mocks.add).toHaveBeenCalledWith({ providerId: 'spotify', playlistId: 'p', trackUris: ['spotify:track:b'] });
    expect(onBackup).not.toHaveBeenCalled();
  });

  it('overwrites only after confirmation and a backup', async () => {
    openWithFile(CSV);
    fireEvent.click(await screen.findByRole('radio', { name: /Overwrite/ }));
    const button = screen.getByRole('button', { name: 'Overwrite' }) as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    fireEvent.click(screen.getByRole('checkbox'));
    fireEvent.click(button);
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(onBackup).toHaveBeenCalledOnce();
    expect(mocks.overwrite).toHaveBeenCalledWith(expect.objectContaining({
      expectedUris: ['spotify:track:a'], trackUris: ['spotify:track:a', 'spotify:track:b'],
    }));
  });

  it('asks for confirmation again when the playlist changes', async () => {
    const { updateTracks } = openWithFile(CSV);
    fireEvent.click(await screen.findByRole('radio', { name: /Overwrite/ }));
    fireEvent.click(screen.getByRole('checkbox'));
    const button = screen.getByRole('button', { name: 'Overwrite' }) as HTMLButtonElement;

    updateTracks([{ ...track }]);
    expect(button.disabled).toBe(false);
    updateTracks([track, { ...track, id: 'c', uri: 'spotify:track:c' }]);
    expect(button.disabled).toBe(true);
    expect((screen.getByRole('checkbox') as HTMLInputElement).checked).toBe(false);
    expect(screen.getByRole('alert').textContent).toMatch(/confirm again/);
  });

  it('appends only the remaining tracks after a partial failure', async () => {
    mocks.add.mockRejectedValueOnce(new Error('offline'));
    const { updateTracks } = openWithFile(CSV);
    fireEvent.click(await screen.findByRole('radio', { name: /Append all/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Import' }));
    await waitFor(() => expect(mocks.add).toHaveBeenCalledOnce());

    updateTracks([track, track]);
    expect(await screen.findByText('1 track already added by the previous attempt')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Import' }));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(mocks.add).toHaveBeenLastCalledWith(expect.objectContaining({ trackUris: ['spotify:track:b'] }));
  });

  it('requires a refresh before a retry when the playlist could not be reloaded', async () => {
    const { queryClient } = openWithFile(CSV);
    const queryKey = playlistTracksInfiniteByProvider('p', 'spotify');
    queryClient.setQueryData(queryKey, { pages: [], pageParams: [] });
    mocks.add.mockImplementationOnce(async () => {
      await queryClient.invalidateQueries({ queryKey });
      throw new Error('offline');
    });
    fireEvent.click(await screen.findByRole('button', { name: 'Import' }));

    const refresh = await screen.findByRole('button', { name: 'Refresh playlist' });
    expect(screen.queryByRole('button', { name: 'Import' })).toBeNull();
    fireEvent.click(refresh);
    await waitFor(() => expect((refresh as HTMLButtonElement).disabled).toBe(false));
    expect(screen.getByRole('button', { name: 'Refresh playlist' })).toBeTruthy();

    vi.spyOn(queryClient, 'invalidateQueries').mockImplementation(async () => {
      queryClient.setQueryData(queryKey, { pages: [], pageParams: [] });
    });
    fireEvent.click(refresh);
    expect(await screen.findByRole('button', { name: 'Import' })).toBeTruthy();
  });

  it('blocks overwriting a playlist with unavailable tracks', async () => {
    openWithFile(CSV, [{ ...track, uri: '' }]);
    expect(((await screen.findByRole('radio', { name: /Overwrite/ })) as HTMLInputElement).disabled).toBe(true);
  });

  it('rejects a file of another provider', async () => {
    openWithFile('uri\ntidal:track:1\n');
    expect((await screen.findByRole('alert')).textContent).toMatch(/not supported/);
  });
});
