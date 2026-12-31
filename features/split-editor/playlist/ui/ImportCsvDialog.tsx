/**
 * Dialog for importing a CSV into the panel's playlist, with a preview of the changes.
 */

'use client';

import { useMemo, useState, type ChangeEvent } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { playlistTracksInfiniteByProvider } from '@/lib/api/queryKeys';
import { isReAddableUri } from '@/lib/music-provider/playlistEntries';
import type { MusicProviderId, Track } from '@/lib/music-provider/types';
import { planImport, selectImportableRows, type ImportMode, type ImportPlan } from '@/lib/playlist-csv/importPlan';
import { decodeCsv, parsePlaylistCsv, type PlaylistCsvRow } from '@/lib/playlist-csv/playlistCsv';
import { useAddTracks, useOverwritePlaylist } from '@/lib/spotify/mutations';
import { toast } from '@/lib/ui/toast';

interface ImportCsvDialogProps {
  providerId: MusicProviderId;
  playlistId: string;
  playlistName: string;
  tracks: Track[];
  isFullyLoaded: boolean;
  /** Downloads the current playlist */
  onBackup: () => void;
  onClose: () => void;
}

type ImportFile = { rows: PlaylistCsvRow[]; unusable: PlaylistCsvRow[] };

const MODES: Array<{ value: ImportMode; label: string; description: string }> = [
  { value: 'add-missing', label: 'Add missing', description: 'Append only tracks that are not in the playlist yet.' },
  { value: 'append-all', label: 'Append all', description: 'Append every track, including duplicates.' },
  { value: 'overwrite', label: 'Overwrite', description: 'Make the playlist match the file, including its order.' },
];

function isSameList(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((uri, index) => uri === b[index]);
}

function countTracks(count: number): string {
  return `${count} track${count === 1 ? '' : 's'}`;
}

function ImportPreview({ plan, mode, unusable }: { plan: ImportPlan; mode: ImportMode; unusable: PlaylistCsvRow[] }) {
  const names = unusable.slice(0, 5).map((row) => row.title || row.uri || 'Unnamed row').join(', ');
  return (
    <ul className="rounded-lg bg-muted/50 p-3 text-sm space-y-1" data-testid="import-csv-preview">
      <li>{countTracks(plan.added)} will be added</li>
      {mode !== 'append-all' && <li>{countTracks(plan.alreadyPresent)} already in the playlist</li>}
      {mode === 'append-all' && plan.alreadyPresent > 0 && (
        <li>{countTracks(plan.alreadyPresent)} already added by the previous attempt</li>
      )}
      {mode === 'overwrite' && <li>{countTracks(plan.removed)} will be removed</li>}
      {plan.similar > 0 && (
        <li>{plan.similar} of the added tracks may be another version of a song you already have</li>
      )}
      {unusable.length > 0 && (
        <li>
          {unusable.length} row{unusable.length === 1 ? '' : 's'} cannot be imported (local, unavailable or
          without a valid URI): {names}{unusable.length > 5 ? ', …' : ''}
        </li>
      )}
    </ul>
  );
}

function ModePicker({
  mode,
  canOverwrite,
  disabled,
  onChange,
}: {
  mode: ImportMode;
  canOverwrite: boolean;
  disabled: boolean;
  onChange: (mode: ImportMode) => void;
}) {
  return (
    <fieldset className="space-y-2" disabled={disabled}>
      <legend className="sr-only">Import mode</legend>
      {MODES.map(({ value, label, description }) => {
        const isBlocked = value === 'overwrite' && !canOverwrite;
        return (
          <label key={value} className="flex items-start gap-2 text-sm">
            <input
              type="radio"
              name="import-csv-mode"
              className="mt-1"
              checked={mode === value}
              disabled={isBlocked}
              onChange={() => onChange(value)}
            />
            <span>
              <span className="font-medium">{label}</span>
              <span className="block text-muted-foreground">
                {isBlocked
                  ? 'Unavailable: the playlist contains local or unavailable tracks that would be lost.'
                  : description}
              </span>
            </span>
          </label>
        );
      })}
    </fieldset>
  );
}

export function ImportCsvDialog({
  providerId,
  playlistId,
  playlistName,
  tracks,
  isFullyLoaded,
  onBackup,
  onClose,
}: ImportCsvDialogProps) {
  const [file, setFile] = useState<ImportFile | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const [mode, setMode] = useState<ImportMode>('add-missing');
  /** The playlist the user agreed to overwrite; any other contents need a new confirmation */
  const [confirmedUris, setConfirmedUris] = useState<string[] | null>(null);
  const [urisBeforeAppend, setUrisBeforeAppend] = useState<string[] | null>(null);
  const [needsRefresh, setNeedsRefresh] = useState(false);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const queryClient = useQueryClient();
  const addTracks = useAddTracks();
  const overwritePlaylist = useOverwritePlaylist();
  const isImporting = addTracks.isPending || overwritePlaylist.isPending || isRefreshing;

  const currentUris = useMemo(() => tracks.map((track) => track.uri), [tracks]);
  const isConfirmed = confirmedUris !== null && isSameList(confirmedUris, currentUris);
  const plan = useMemo(
    () => (file ? planImport(mode, file.rows, tracks, urisBeforeAppend ?? undefined) : null),
    [file, mode, tracks, urisBeforeAppend]
  );
  const canOverwrite = useMemo(
    () => tracks.every((track) => isReAddableUri(track.uri, providerId)),
    [tracks, providerId]
  );
  const needsConfirmation = mode === 'overwrite' && tracks.length > 0;
  const hasWork = mode === 'overwrite' || (plan?.added ?? 0) > 0;
  const canImport = plan !== null && hasWork && isFullyLoaded && !isImporting && (!needsConfirmation || isConfirmed);

  const handleFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const selected = event.target.files?.[0];
    setFile(null);
    setFileError(null);
    setConfirmedUris(null);
    setUrisBeforeAppend(null);
    if (!selected) return;

    try {
      setFile(selectImportableRows(parsePlaylistCsv(decodeCsv(await selected.arrayBuffer())), providerId));
    } catch (error) {
      setFileError(error instanceof Error ? error.message : 'The file could not be read.');
    }
  };

  const tracksQueryKey = playlistTracksInfiniteByProvider(playlistId, providerId);
  // Stays invalidated until the playlist was loaded again successfully.
  const isPlaylistStale = () => queryClient.getQueryState(tracksQueryKey)?.isInvalidated ?? false;

  const handleRefresh = async () => {
    setIsRefreshing(true);
    await queryClient.invalidateQueries({ queryKey: tracksQueryKey });
    setNeedsRefresh(isPlaylistStale());
    setIsRefreshing(false);
  };

  const handleImport = async () => {
    if (!plan) return;
    try {
      if (mode === 'overwrite') {
        setUrisBeforeAppend(null);
        if (tracks.length > 0) onBackup();
        await overwritePlaylist.mutateAsync({
          providerId,
          playlistId,
          expectedUris: currentUris,
          trackUris: plan.trackUris,
        });
        toast.success(`Playlist now has ${countTracks(plan.trackUris.length)}`);
      } else {
        setUrisBeforeAppend((earlier) => earlier ?? currentUris);
        await addTracks.mutateAsync({ providerId, playlistId, trackUris: plan.trackUris });
        toast.success(`Added ${countTracks(plan.added)}`);
      }
      onClose();
    } catch {
      // The mutations report their own errors; keep the dialog open for another try,
      // but only once the preview shows what the failed attempt changed.
      setConfirmedUris(null);
      setNeedsRefresh(isPlaylistStale());
    }
  };

  return (
    <Dialog open onOpenChange={(open) => { if (!open && !isImporting) onClose(); }}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Import CSV</DialogTitle>
          <DialogDescription>
            Import tracks into &ldquo;{playlistName}&rdquo; from a CSV exported from Listmagify. Tracks are
            imported in the order of the rows.
          </DialogDescription>
        </DialogHeader>

        <input
          type="file"
          accept=".csv,text/csv"
          aria-label="CSV file"
          className="text-sm"
          disabled={isImporting}
          onChange={handleFile}
        />
        {fileError && <p role="alert" className="text-sm text-destructive">{fileError}</p>}

        {file && plan && (
          <>
            <ModePicker
              mode={mode}
              canOverwrite={canOverwrite}
              disabled={isImporting}
              onChange={(value) => {
                setMode(value);
                setConfirmedUris(null);
              }}
            />
            <ImportPreview plan={plan} mode={mode} unusable={file.unusable} />
            {needsConfirmation && (
              <label className="flex items-start gap-2 text-sm">
                <input
                  type="checkbox"
                  className="mt-1"
                  checked={isConfirmed}
                  disabled={isImporting}
                  onChange={(event) => setConfirmedUris(event.target.checked ? currentUris : null)}
                />
                <span>
                  Overwrite the current {countTracks(tracks.length)}. A CSV backup is downloaded first.
                  Large changes may reset &ldquo;added at&rdquo; dates.
                </span>
              </label>
            )}
            {confirmedUris && !isConfirmed && (
              <p role="alert" className="text-sm text-destructive">
                The playlist has changed. Check the preview and confirm again.
              </p>
            )}
            {needsRefresh && (
              <p role="alert" className="text-sm text-destructive">
                Some tracks may have been imported, but the playlist could not be reloaded. Refresh it before
                trying again.
              </p>
            )}
          </>
        )}

        <DialogFooter>
          <Button variant="ghost" onClick={onClose} disabled={isImporting}>Cancel</Button>
          {needsRefresh ? (
            <Button onClick={handleRefresh} disabled={isImporting}>
              {isImporting && <Loader2 className="h-4 w-4 animate-spin" />}
              Refresh playlist
            </Button>
          ) : (
            <Button
              variant={mode === 'overwrite' ? 'destructive' : 'default'}
              onClick={handleImport}
              disabled={!canImport}
            >
              {isImporting && <Loader2 className="h-4 w-4 animate-spin" />}
              {mode === 'overwrite' ? 'Overwrite' : 'Import'}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
