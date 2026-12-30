/**
 * AddToPlaylistDialog - Spotify-style dialog for adding tracks to playlists.
 * 
 * Features:
 * - Search bar to filter playlists
 * - Shows all user's playlists (excluding Liked Songs)
 * - Sorts playlists containing the track to the top
 * - Green checkmark for playlists already containing the track
 * - Plus icon for playlists that don't contain the track
 * - Click checkmark to remove track, plus to add track
 * - Lazy-loads playlist tracks for visible playlists to check membership
 */

'use client';

import { useState, useMemo, useEffect, useRef, useCallback, type KeyboardEvent } from 'react';
import { useInfiniteQuery, useQueryClient } from '@tanstack/react-query';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { apiFetch } from '@/lib/api/client';
import { userPlaylistsByProvider, playlistTracksInfiniteByProvider } from '@/lib/api/queryKeys';
import { usePlaylistTrackCheck } from '@features/playlists/hooks/usePlaylistTrackCheck';
import { useAddTracks, useRemoveTracks } from '@/lib/spotify/playlistMutations';
import { useSessionUser } from '@features/auth/hooks/useSessionUser';
import { useMusicProviderId } from '@features/auth/hooks/useMusicProviderId';
import { usePlayerStore } from '@features/player/hooks/usePlayerStore';
import { useSplitGridStore, flattenPanels } from '@features/split-editor/stores/useSplitGridStore';
import { matchesAllWords } from '@/lib/utils';
import { isPlaylistIdCompatibleWithProvider } from '@/lib/providers/playlistIdCompat';
import { AddToPlaylistDialogPlaylistList } from './AddToPlaylistDialogPlaylistList';
import type { Playlist, Track } from '@/lib/music-provider/types';

interface AddToPlaylistDialogProps {
  isOpen: boolean;
  onClose: () => void;
  trackUri: string;
  trackName: string;
  trackArtists?: string[];
  /** Optional: ID of the current playlist context (will be shown at top) */
  currentPlaylistId?: string | null;
}

interface PlaylistsResponse {
  items: Playlist[];
  nextCursor: string | null;
  total: number | null;
}

interface PlaylistTracksPage {
  tracks: Track[];
  snapshotId: string;
  total: number;
  nextCursor: string | null;
}

// Module-level cache to track added/removed tracks until cache refresh
// Key: trackUri, Value: Map of playlistId -> boolean (true = added, false = removed)
const pendingTrackChanges = new Map<string, Map<string, boolean>>();

// Track which playlists have been checked (fetched at least first page)
// This persists across dialog close/reopen to avoid re-fetching
const checkedPlaylists = new Set<string>();

export function AddToPlaylistDialog({ isOpen, onClose, trackUri, trackName, trackArtists = [], currentPlaylistId = null }: AddToPlaylistDialogProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const { user } = useSessionUser();
  const providerId = useMusicProviderId();
  const playbackContext = usePlayerStore((s) => s.playbackContext);
  const { getPlaylistTrackUris, getTrackPositions } = usePlaylistTrackCheck();
  const addTracksMutation = useAddTracks();
  const removeTracksMutation = useRemoveTracks();
  const queryClient = useQueryClient();
  const [processingPlaylists, setProcessingPlaylists] = useState<Set<string>>(new Set());
  // Track playlists currently being checked (loading tracks)
  const [checkingPlaylists, setCheckingPlaylists] = useState<Set<string>>(new Set());
  // Version counter to force re-render when pending changes are mutated
  const [pendingVersion, setPendingVersion] = useState(0);
  // Track initial cache state to detect when cache has been refreshed
  const initialCacheStateRef = useRef<Set<string> | null>(null);
  // Snapshot of which playlists had the track when dialog opened (for stable sorting)
  const initialSortStateRef = useRef<Set<string> | null>(null);
  // Ref for the scroll container
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  // IntersectionObserver ref
  const observerRef = useRef<IntersectionObserver | null>(null);
  // Map of playlist ID to element ref for observation
  const playlistElementsRef = useRef<Map<string, HTMLElement>>(new Map());
  // Queue of playlists to check - only check one at a time
  const checkQueueRef = useRef<Set<string>>(new Set());
  // Whether we're currently processing the queue
  const isProcessingQueueRef = useRef(false);
  
  // Get currently open panel playlist IDs
  const root = useSplitGridStore((state) => state.root);
  const openPanelPlaylistIds = useMemo(() => {
    return new Set(
      flattenPanels(root)
        .filter((panel) => panel.playlistId)
        .map((panel) => panel.playlistId as string)
    );
  }, [root]);

  // Fetch all user's playlists
  const {
    data,
    isLoading,
    fetchNextPage,
    hasNextPage,
    isFetchingNextPage,
  } = useInfiniteQuery({
    queryKey: userPlaylistsByProvider(providerId),
    queryFn: async ({ pageParam }: { pageParam: string | null }): Promise<PlaylistsResponse> => {
      const url = pageParam
        ? `/api/me/playlists?nextCursor=${encodeURIComponent(pageParam)}`
        : '/api/me/playlists';
      return apiFetch<PlaylistsResponse>(url);
    },
    getNextPageParam: (lastPage: PlaylistsResponse) => lastPage.nextCursor,
    initialPageParam: null as string | null,
    staleTime: 60_000,
    enabled: isOpen, // Only fetch when dialog is open
  });

  // Auto-load all playlists when dialog opens
  useEffect(() => {
    if (isOpen && hasNextPage && !isFetchingNextPage) {
      fetchNextPage();
    }
  }, [isOpen, hasNextPage, isFetchingNextPage, fetchNextPage]);

  // Flatten all pages into single array and filter to only editable playlists
  const allPlaylists = useMemo(() => {
    if (!data?.pages) return [];
    const all = data.pages.flatMap((p: PlaylistsResponse) => p.items);
    // Deduplicate by playlist ID and filter to editable playlists only
    const seen = new Set<string>();
    return all.filter((p: Playlist) => {
      if (seen.has(p.id)) return false;
      seen.add(p.id);
      
      // Only include playlists that can be edited by the user:
      // 1. Playlists owned by the user, OR
      // 2. Collaborative playlists (followers can edit)
      const isOwned = user?.id && p.owner?.id === user.id;
      const isCollaborative = p.collaborative === true;
      if (!(isOwned || isCollaborative)) return false;

      // Guard against cross-provider cache bleed (e.g. Spotify IDs while provider is TIDAL).
      return isPlaylistIdCompatibleWithProvider(p.id, providerId);
    });
  }, [data, user?.id, providerId]);

  // Check which playlists contain the track (from cache)
  const playlistsWithTrackFromCache = useMemo(() => {
    const result = new Set<string>();
    allPlaylists.forEach(playlist => {
      const trackUris = getPlaylistTrackUris(playlist.id, providerId);
      if (trackUris.has(trackUri)) {
        result.add(playlist.id);
      }
    });
    return result;
  }, [allPlaylists, trackUri, getPlaylistTrackUris, providerId]);

  // Combine cache state with pending changes (pendingVersion triggers recalc on mutations)
  const playlistsWithTrack = useMemo(() => {
    const result = new Set(playlistsWithTrackFromCache);
    const pendingChangesForTrack = pendingTrackChanges.get(trackUri);
    if (pendingChangesForTrack) {
      pendingChangesForTrack.forEach((hasTrack, playlistId) => {
        if (hasTrack) {
          result.add(playlistId);
        } else {
          result.delete(playlistId);
        }
      });
    }
    return result;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playlistsWithTrackFromCache, trackUri, pendingVersion]);

  // Clear pending changes for playlists where cache now reflects the change
  useEffect(() => {
    const pendingChangesForTrack = pendingTrackChanges.get(trackUri);
    if (!pendingChangesForTrack || pendingChangesForTrack.size === 0) return;
    
    // Store initial state on first render
    if (initialCacheStateRef.current === null) {
      initialCacheStateRef.current = new Set(playlistsWithTrackFromCache);
      return;
    }
    
    // Check if cache has updated for any pending changes
    const playlistsToRemove: string[] = [];
    pendingChangesForTrack.forEach((expectedHasTrack, playlistId) => {
      const cacheHasTrack = playlistsWithTrackFromCache.has(playlistId);
      const initialHadTrack = initialCacheStateRef.current?.has(playlistId) ?? false;
      
      // If cache now matches expected state and differs from initial, remove pending change
      if (cacheHasTrack === expectedHasTrack && cacheHasTrack !== initialHadTrack) {
        playlistsToRemove.push(playlistId);
      }
    });
    
    if (playlistsToRemove.length > 0) {
      playlistsToRemove.forEach(id => pendingChangesForTrack.delete(id));
      if (pendingChangesForTrack.size === 0) {
        pendingTrackChanges.delete(trackUri);
      }
      setPendingVersion(v => v + 1);
    }
  }, [playlistsWithTrackFromCache, trackUri, pendingVersion]);

  // Reset initial cache state ref when dialog opens
  useEffect(() => {
    if (isOpen) {
      initialCacheStateRef.current = null;
    }
  }, [isOpen]);

  // Process the check queue - only one playlist at a time
  const processCheckQueue = useCallback(async () => {
    if (isProcessingQueueRef.current || checkQueueRef.current.size === 0) {
      return;
    }

    isProcessingQueueRef.current = true;

    // Get next playlist from queue
    const playlistId = checkQueueRef.current.values().next().value;
    if (!playlistId) {
      isProcessingQueueRef.current = false;
      return;
    }
    checkQueueRef.current.delete(playlistId);

    // Skip if already checked
    if (checkedPlaylists.has(playlistId)) {
      isProcessingQueueRef.current = false;
      // Process next item
      setTimeout(() => processCheckQueue(), 0);
      return;
    }

    // Check if we already have cached data
    const cachedData = queryClient.getQueryData(playlistTracksInfiniteByProvider(playlistId, providerId));
    if (cachedData) {
      checkedPlaylists.add(playlistId);
      setPendingVersion(v => v + 1);
      isProcessingQueueRef.current = false;
      setTimeout(() => processCheckQueue(), 0);
      return;
    }

    // Start checking
    setCheckingPlaylists(prev => new Set(prev).add(playlistId));

    try {
      // Fetch first page of tracks
      const firstPage = await apiFetch<PlaylistTracksPage>(
        `/api/playlists/${playlistId}/tracks`
      );
      
      // Store in query cache
      queryClient.setQueryData(playlistTracksInfiniteByProvider(playlistId, providerId), {
        pages: [firstPage],
        pageParams: [null],
      });

      checkedPlaylists.add(playlistId);
      setPendingVersion(v => v + 1);
    } catch (error) {
      console.error(`[AddToPlaylistDialog] Failed to check playlist ${playlistId}:`, error);
      checkedPlaylists.add(playlistId);
    } finally {
      setCheckingPlaylists(prev => {
        const next = new Set(prev);
        next.delete(playlistId);
        return next;
      });
      isProcessingQueueRef.current = false;
      // Process next item after a small delay
      setTimeout(() => processCheckQueue(), 50);
    }
  }, [queryClient, providerId]);

  // Add a playlist to the check queue
  const queuePlaylistCheck = useCallback((playlistId: string) => {
    if (checkedPlaylists.has(playlistId) || checkQueueRef.current.has(playlistId)) {
      return;
    }
    checkQueueRef.current.add(playlistId);
    processCheckQueue();
  }, [processCheckQueue]);

  // Set up IntersectionObserver to lazy-load playlist tracks when visible
  useEffect(() => {
    if (!isOpen) return;

    // Clear queue when dialog opens
    checkQueueRef.current.clear();
    isProcessingQueueRef.current = false;

    // Create observer
    observerRef.current = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (entry.isIntersecting) {
            const playlistId = entry.target.getAttribute('data-playlist-id');
            if (playlistId && !checkedPlaylists.has(playlistId)) {
              // Add to queue - will be processed one at a time
              queuePlaylistCheck(playlistId);
            }
          }
        });
      },
      {
        root: scrollContainerRef.current,
        rootMargin: '0px', // Only check when actually visible
        threshold: 0.1, // Must be at least 10% visible
      }
    );

    return () => {
      observerRef.current?.disconnect();
      observerRef.current = null;
      // Clear queue on cleanup
      // eslint-disable-next-line react-hooks/exhaustive-deps
      checkQueueRef.current.clear();
      isProcessingQueueRef.current = false;
    };
  }, [isOpen, queuePlaylistCheck]);

  // Register/unregister playlist elements with observer
  const registerPlaylistElement = useCallback((playlistId: string, element: HTMLElement | null) => {
    const observer = observerRef.current;
    const prevElement = playlistElementsRef.current.get(playlistId);
    
    // Unobserve previous element
    if (prevElement && observer) {
      observer.unobserve(prevElement);
    }
    
    if (element) {
      playlistElementsRef.current.set(playlistId, element);
      if (observer) {
        observer.observe(element);
      }
    } else {
      playlistElementsRef.current.delete(playlistId);
    }
  }, []);

  // Check if a playlist's status is known (has been checked)
  const isPlaylistStatusKnown = useCallback((playlistId: string): boolean => {
    // If we have pending changes for this track+playlist, we know the status
    const pendingChangesForTrack = pendingTrackChanges.get(trackUri);
    if (pendingChangesForTrack?.has(playlistId)) {
      return true;
    }
    // Otherwise, check if playlist tracks have been loaded
    return checkedPlaylists.has(playlistId);
  }, [trackUri]);

  // Pre-populate checkedPlaylists and initial sort state when dialog opens
  // This ensures playlists with cached data show status instantly
  useEffect(() => {
    if (isOpen && allPlaylists.length > 0) {
      // Only set initial state once per dialog open
      if (initialSortStateRef.current === null) {
        // Snapshot which playlists have the track at dialog open time (from cache only)
        const snapshot = new Set<string>();
        allPlaylists.forEach(playlist => {
          // Check if playlist tracks are already in cache
          const cachedData = queryClient.getQueryData(playlistTracksInfiniteByProvider(playlist.id, providerId));
          if (cachedData) {
            // Mark as checked so status shows instantly
            checkedPlaylists.add(playlist.id);
          }
          
          const trackUris = getPlaylistTrackUris(playlist.id, providerId);
          if (trackUris.has(trackUri)) {
            snapshot.add(playlist.id);
          }
          // Also include pending changes
          const pendingChangesForTrack = pendingTrackChanges.get(trackUri);
          if (pendingChangesForTrack?.get(playlist.id) === true) {
            snapshot.add(playlist.id);
          } else if (pendingChangesForTrack?.get(playlist.id) === false) {
            snapshot.delete(playlist.id);
          }
        });
        initialSortStateRef.current = snapshot;
        // Trigger re-render to show instant status for cached playlists
        setPendingVersion(v => v + 1);
      }
    }
  }, [isOpen, allPlaylists, trackUri, getPlaylistTrackUris, queryClient, providerId]);

  // Reset sort state when dialog closes
  useEffect(() => {
    if (!isOpen) {
      initialSortStateRef.current = null;
    }
  }, [isOpen]);

  // Filter and sort playlists with sections:
  // 1. Current playlist (if provided)
  // 2. Open panels (excluding current playlist)
  // 3. Separator
  // 4. All other playlists
  const filteredPlaylists = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();
    
    let filtered = allPlaylists;
    
    // Apply search filter
    if (query) {
      filtered = filtered.filter(p => 
        matchesAllWords(p.name, query) || 
        (p.ownerName && matchesAllWords(p.ownerName, query))
      );
    }

    // Use initial sort state for stable ordering (prevents list jumping when track status loads)
    const sortState = initialSortStateRef.current ?? playlistsWithTrack;

    // Categorize playlists
    const currentPlaylist = currentPlaylistId 
      ? filtered.find(p => p.id === currentPlaylistId)
      : null;
    
    const openPanelPlaylists = filtered.filter(p => 
      p.id !== currentPlaylistId && openPanelPlaylistIds.has(p.id)
    );
    
    const otherPlaylists = filtered.filter(p => 
      p.id !== currentPlaylistId && !openPanelPlaylistIds.has(p.id)
    );

    // Sort each section: with track first, then alphabetically
    const sortSection = (playlists: Playlist[]) => {
      return [...playlists].sort((a, b) => {
        const aHasTrack = sortState.has(a.id);
        const bHasTrack = sortState.has(b.id);
        
        if (aHasTrack && !bHasTrack) return -1;
        if (!aHasTrack && bHasTrack) return 1;
        
        return a.name.localeCompare(b.name);
      });
    };

    const result: (Playlist | { kind: 'separator' })[] = [];
    
    // Add current playlist first (if exists in filtered results)
    if (currentPlaylist) {
      result.push(currentPlaylist);
    }
    
    // Add open panel playlists
    if (openPanelPlaylists.length > 0) {
      result.push(...sortSection(openPanelPlaylists));
    }
    
    // Add separator if we have sections above AND below
    if ((currentPlaylist || openPanelPlaylists.length > 0) && otherPlaylists.length > 0) {
      result.push({ kind: 'separator' });
    }
    
    // Add all other playlists
    if (otherPlaylists.length > 0) {
      result.push(...sortSection(otherPlaylists));
    }

    return result;
  }, [allPlaylists, searchQuery, playlistsWithTrack, currentPlaylistId, openPanelPlaylistIds]);

  const handleToggleTrack = async (playlist: Playlist, containsTrack: boolean) => {
    setProcessingPlaylists(prev => new Set(prev).add(playlist.id));
    
    // Optimistically update pending changes immediately (persists across dialog close/reopen)
    const trackChanges = pendingTrackChanges.get(trackUri) ?? new Map<string, boolean>();
    trackChanges.set(playlist.id, !containsTrack);
    pendingTrackChanges.set(trackUri, trackChanges);
    setPendingVersion(v => v + 1);
    
    try {
      if (containsTrack) {
        // Get track positions for removal
        const positions = getTrackPositions(playlist.id, providerId, [trackUri]).map(p => p.position);
        
        // Remove track from playlist using correct format
        await removeTracksMutation.mutateAsync({
          providerId,
          playlistId: playlist.id,
          tracks: [positions.length > 0 ? { uri: trackUri, positions } : { uri: trackUri }],
        });
      } else {
        // Add track to end of playlist
        await addTracksMutation.mutateAsync({
          providerId,
          playlistId: playlist.id,
          trackUris: [trackUri],
          position: undefined, // Add to end
        });
      }
    } catch (error) {
      // Revert optimistic update on error
      const changes = pendingTrackChanges.get(trackUri);
      if (changes) {
        changes.delete(playlist.id);
        if (changes.size === 0) {
          pendingTrackChanges.delete(trackUri);
        }
      }
      setPendingVersion(v => v + 1);
      console.error('[AddToPlaylistDialog] Failed to toggle track:', error);
    } finally {
      setProcessingPlaylists(prev => {
        const next = new Set(prev);
        next.delete(playlist.id);
        return next;
      });
    }
  };

  const handleClose = () => {
    setSearchQuery('');
    onClose();
  };

  const handleDialogKeyDownCapture = (event: KeyboardEvent<HTMLDivElement>) => {
    event.stopPropagation();
  };

  return (
    <Dialog open={isOpen} onOpenChange={(open) => !open && handleClose()}>
      <DialogContent className="max-w-md" onKeyDownCapture={handleDialogKeyDownCapture}>
        <DialogHeader>
          <DialogTitle>Add to playlist</DialogTitle>
          <div className="space-y-1 min-w-0 overflow-hidden">
            <div className="font-medium text-foreground truncate">
              {trackName}
              {trackArtists.length > 0 && (
                <span className="text-sm text-muted-foreground font-normal"> - {trackArtists.join(', ')}</span>
              )}
            </div>
            <DialogDescription className="text-xs">
              Select playlists to add or remove this track. Playlists with a checkmark already contain it.
            </DialogDescription>
          </div>
        </DialogHeader>

        {/* Search bar */}
        <Input
          autoFocus
          type="text"
          placeholder="Search playlists..."
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          className="mb-4"
        />

        <AddToPlaylistDialogPlaylistList
          scrollContainerRef={scrollContainerRef}
          isLoading={isLoading}
          allPlaylistsCount={allPlaylists.length}
          filteredPlaylists={filteredPlaylists}
          playlistsWithTrack={playlistsWithTrack}
          processingPlaylists={processingPlaylists}
          checkingPlaylists={checkingPlaylists}
          currentPlaybackPlaylistId={playbackContext?.playlistId ?? null}
          userId={user?.id}
          isPlaylistStatusKnown={isPlaylistStatusKnown}
          registerPlaylistElement={registerPlaylistElement}
          handleToggleTrack={handleToggleTrack}
          isFetchingNextPage={isFetchingNextPage}
        />

        {/* Close button */}
        <div className="flex justify-end pt-4 border-t">
          <Button variant="outline" onClick={handleClose}>
            Close
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
