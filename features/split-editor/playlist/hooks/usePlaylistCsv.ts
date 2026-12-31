/**
 * Hook for exporting a panel's playlist as CSV and opening the CSV import.
 */

'use client';

import { useCallback, useState } from 'react';
import { buildPlaylistCsv, toCsvFileName } from '@/lib/playlist-csv/playlistCsv';
import type { MusicProviderId, Track } from '@/lib/music-provider/types';

function downloadTextFile(content: string, fileName: string): void {
  const url = URL.createObjectURL(new Blob([content], { type: 'text/csv;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  document.body.append(link);
  link.click();
  link.remove();
  // Some browsers start the download only after the click handler returns.
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

export function usePlaylistCsv({
  playlistName,
  providerId,
  tracks,
  isFullyLoaded,
}: {
  playlistName: string;
  providerId: MusicProviderId;
  /** Every playlist track in playlist order, regardless of sorting and search */
  tracks: Track[];
  isFullyLoaded: boolean;
}) {
  const [isImportOpen, setIsImportOpen] = useState(false);

  const downloadCsv = useCallback(() => {
    downloadTextFile(buildPlaylistCsv(tracks, providerId), toCsvFileName(playlistName));
  }, [tracks, providerId, playlistName]);
  const openImport = useCallback(() => setIsImportOpen(true), []);
  const closeImport = useCallback(() => setIsImportOpen(false), []);

  return {
    downloadCsv,
    exportCsv: isFullyLoaded && tracks.length > 0 ? downloadCsv : undefined,
    openImport: isFullyLoaded ? openImport : undefined,
    closeImport,
    isImportOpen,
  };
}
