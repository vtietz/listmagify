import {
  PlaylistPositionConflictError,
  ProviderApiError,
  type AddTracksPayload,
  type PlaylistEntries,
  type PositionedTrackRemoval,
  type CreatePlaylistPayload,
  type CurrentUserResult,
  type LikedTracksPageResult,
  type MusicProvider,
  type PlaybackDevice,
  type PlaybackState,
  type Playlist,
  type PlaylistPageResult,
  type PlaylistPermissionsResult,
  type PlaylistTracksPageResult,
  type ProviderClientOptions,
  type PublicUserProfileResult,
  type ReorderTracksPayload,
  type Track,
  type TrackSavePayload,
  type TrackSearchResult,
  type ArtistSearchResult,
  type AlbumSearchResult,
  type UpdatePlaylistPayload,
} from '@/lib/music-provider/types';
import {
  applyReorderToTrackUris,
  buildNativeReorderPayload,
  buildIncludedIndex,
  buildJsonApiDataPayload,
  buildSearchPath,
  dedupeTrackIds,
  extractSearchRelationship,
  readJsonApiErrorDetails,
  fromTrackUri,
  toTrackUri,
  type JsonApiDocument,
  type JsonApiIdentifier,
  type JsonApiResource,
} from '@/lib/music-provider/tidal/jsonApi';
import {
  mapPlaylistResource,
  mapTrackListDocument,
  mapArtistListDocument,
  mapAlbumListDocument,
  mapUserResource,
} from '@/lib/music-provider/tidal/mappers';
import { createTidalTransport, type TidalProviderDependencies } from '@/lib/music-provider/tidal/transport';
import { getUserPlaylistsPage } from '@/lib/music-provider/tidal/userPlaylists';
import { getLikedTracksPage } from '@/lib/music-provider/tidal/likedTracks';
import {
  DEFAULT_PROVIDER_ID,
  NATIVE_REORDER_FALLBACK_STATUSES,
  PLAYLIST_RELATIONSHIP_MAX_BATCH_SIZE,
  appendPlaylistTracks,
  restoreMissingTracks,
  deletePlaylistTrackItems,
  fetchAllUserCollectionTrackIds,
  isNativeReorderEnabled,
  logReorderDebug,
  makeSnapshotId,
  mapContainsTracksResult,
  redactId,
  throwProviderError,
  toRelationArray,
  unsupported,
} from '@/lib/music-provider/tidal/providerInternals';
import { createUserCollectionIndex } from '@/lib/music-provider/tidal/collectionIndex';

/** Max IDs per `filter[id]` on GET /tracks. */
const TIDAL_TRACK_FILTER_MAX_IDS = 20;

export function createTidalProvider(dependencies: TidalProviderDependencies = {}): MusicProvider {
  const transport = createTidalTransport(dependencies);
  const collectionIndex = createUserCollectionIndex({
    getSession: transport.getSession,
    fetchAllTrackIds: () => fetchAllUserCollectionTrackIds(transport),
  });

  return {
    async saveTracks(payload: TrackSavePayload): Promise<void> {
      const trackIds = dedupeTrackIds(payload.ids);
      if (trackIds.length === 0) {
        return;
      }

      for (let i = 0; i < trackIds.length; i += PLAYLIST_RELATIONSHIP_MAX_BATCH_SIZE) {
        const batch = trackIds.slice(i, i + PLAYLIST_RELATIONSHIP_MAX_BATCH_SIZE);
        const response = await transport.executeWithSession(
          '/userCollectionTracks/me/relationships/items',
          { method: 'POST', body: buildJsonApiDataPayload(batch.map((id) => ({ id, type: 'tracks' }))) },
          undefined,
        );

        if (!response.ok) {
          await collectionIndex.invalidate();
          throwProviderError(response, await readJsonApiErrorDetails(response), 'saveTracks');
        }
      }

      await collectionIndex.markSaved(trackIds);
    },

    async removeTracks(payload: TrackSavePayload): Promise<void> {
      const trackIds = dedupeTrackIds(payload.ids);
      if (trackIds.length === 0) {
        return;
      }

      for (let i = 0; i < trackIds.length; i += PLAYLIST_RELATIONSHIP_MAX_BATCH_SIZE) {
        const batch = trackIds.slice(i, i + PLAYLIST_RELATIONSHIP_MAX_BATCH_SIZE);
        const response = await transport.executeWithSession(
          '/userCollectionTracks/me/relationships/items',
          { method: 'DELETE', body: buildJsonApiDataPayload(batch.map((id) => ({ id, type: 'tracks' }))) },
          undefined,
        );

        if (!response.ok) {
          await collectionIndex.invalidate();
          throwProviderError(response, await readJsonApiErrorDetails(response), 'removeTracks');
        }
      }

      await collectionIndex.markRemoved(trackIds);
    },

    async containsTracks(payload: TrackSavePayload): Promise<boolean[]> {
      const targetIds = dedupeTrackIds(payload.ids);
      if (targetIds.length === 0) {
        return [];
      }

      const collectionTrackIds = await collectionIndex.getTrackIds();
      return mapContainsTracksResult(payload.ids, collectionTrackIds);
    },

    async getLikedTracks(limit = 50, nextCursor?: string | null): Promise<LikedTracksPageResult<Track>> {
      const boundedLimit = Math.min(Math.max(limit, 1), 100);
      return getLikedTracksPage(transport.executeWithSession, boundedLimit, nextCursor);
    },

    async searchTracks(query: string, _limit = 50, offset = 0): Promise<TrackSearchResult<Track>> {
      if (offset > 0) {
        return { tracks: [], total: 0, nextOffset: null };
      }

      const path = buildSearchPath(query, 'tracks,tracks.artists,tracks.albums');
      const response = await transport.executeWithSession(path, { method: 'GET' }, undefined);
      if (!response.ok) {
        throwProviderError(response, await readJsonApiErrorDetails(response), 'searchTracks');
      }

      const raw = (await response.json()) as JsonApiDocument<JsonApiResource[]>;
      const page = mapTrackListDocument(extractSearchRelationship(raw, 'tracks'));
      return { tracks: page.tracks, total: page.tracks.length, nextOffset: null };
    },

    async getTracksByIds(trackIds: string[]): Promise<Track[]> {
      const ids = Array.from(new Set(trackIds)).filter((id) => /^\d+$/.test(id));
      const tracks: Track[] = [];

      for (let i = 0; i < ids.length; i += TIDAL_TRACK_FILTER_MAX_IDS) {
        const params = new URLSearchParams();
        params.set('filter[id]', ids.slice(i, i + TIDAL_TRACK_FILTER_MAX_IDS).join(','));
        params.set('include', 'artists,albums');
        const response = await transport.executeWithSession(`/tracks?${params.toString()}`, { method: 'GET' }, undefined);
        if (!response.ok) {
          throwProviderError(response, await readJsonApiErrorDetails(response), 'getTracksByIds');
        }

        const raw = (await response.json()) as JsonApiDocument<JsonApiResource[]>;
        // Primary resources live in `data`, not `included`; index both so the mapper resolves them.
        const primary = Array.isArray(raw.data) ? raw.data : [];
        tracks.push(...mapTrackListDocument({ ...raw, included: [...primary, ...(raw.included ?? [])] }).tracks);
      }

      return tracks;
    },

    async getTrackByIsrc(isrc: string): Promise<Track | null> {
      const params = new URLSearchParams();
      params.set('filter[isrc]', isrc);
      params.set('include', 'artists,albums');
      const path = `/tracks?${params.toString()}`;
      const response = await transport.executeWithSession(path, { method: 'GET' }, undefined);

      if (!response.ok) {
        if (response.status === 404) {
          return null;
        }
        throwProviderError(response, await readJsonApiErrorDetails(response), 'getTrackByIsrc');
      }

      const raw = (await response.json()) as JsonApiDocument<JsonApiIdentifier[]>;
      const page = mapTrackListDocument(raw);
      return page.tracks[0] ?? null;
    },

    async searchArtists(query: string, _limit = 20, offset = 0): Promise<ArtistSearchResult> {
      if (offset > 0) {
        return { artists: [], total: 0, nextOffset: null };
      }

      const path = buildSearchPath(query, 'artists');
      const response = await transport.executeWithSession(path, { method: 'GET' }, undefined);
      if (!response.ok) {
        throwProviderError(response, await readJsonApiErrorDetails(response), 'searchArtists');
      }

      const raw = (await response.json()) as JsonApiDocument<JsonApiResource[]>;
      const result = mapArtistListDocument(extractSearchRelationship(raw, 'artists'));
      return { ...result, nextOffset: null };
    },

    async searchAlbums(query: string, _limit = 20, offset = 0): Promise<AlbumSearchResult> {
      if (offset > 0) {
        return { albums: [], total: 0, nextOffset: null };
      }

      const path = buildSearchPath(query, 'albums,albums.artists,albums.coverArt');
      const response = await transport.executeWithSession(path, { method: 'GET' }, undefined);
      if (!response.ok) {
        throwProviderError(response, await readJsonApiErrorDetails(response), 'searchAlbums');
      }

      const raw = (await response.json()) as JsonApiDocument<JsonApiResource[]>;
      const result = mapAlbumListDocument(extractSearchRelationship(raw, 'albums'));
      return { ...result, nextOffset: null };
    },

    async getArtistTopTracks(artistId: string): Promise<Track[]> {
      const path = `/artists/${encodeURIComponent(artistId)}/relationships/tracks?include=tracks,tracks.artists,tracks.albums&collapseBy=FINGERPRINT`;
      const response = await transport.executeWithSession(path, { method: 'GET' }, undefined);
      if (!response.ok) {
        throwProviderError(response, await readJsonApiErrorDetails(response), 'getArtistTopTracks');
      }

      const raw = (await response.json()) as JsonApiDocument<JsonApiIdentifier[]>;
      return mapTrackListDocument(raw).tracks;
    },

    async getAlbumTracks(albumId: string): Promise<Track[]> {
      const path = `/albums/${encodeURIComponent(albumId)}/relationships/items?include=items,items.artists,items.albums`;
      const response = await transport.executeWithSession(path, { method: 'GET' }, undefined);
      if (!response.ok) {
        throwProviderError(response, await readJsonApiErrorDetails(response), 'getAlbumTracks');
      }

      const raw = (await response.json()) as JsonApiDocument<JsonApiIdentifier[]>;
      return mapTrackListDocument(raw).tracks;
    },

    async getCurrentUser(): Promise<CurrentUserResult> {
      const response = await transport.executeWithSession('/users/me', { method: 'GET' }, undefined);
      if (!response.ok) {
        throwProviderError(response, await readJsonApiErrorDetails(response), 'getCurrentUser');
      }

      const raw = (await response.json()) as JsonApiDocument<JsonApiResource>;
      return mapUserResource(raw.data);
    },

    async getUserProfile(userId: string): Promise<PublicUserProfileResult> {
      const response = await transport.executeWithSession(
        `/users/${encodeURIComponent(userId)}`,
        { method: 'GET' },
        undefined,
      );
      if (!response.ok) {
        throwProviderError(response, await readJsonApiErrorDetails(response), 'getUserProfile');
      }

      const raw = (await response.json()) as JsonApiDocument<JsonApiResource>;
      const mapped = mapUserResource(raw.data);
      return { id: mapped.id, displayName: mapped.displayName, imageUrl: null, ...(mapped.email ? { email: mapped.email } : {}) };
    },

    async getPlaylistPermissions(playlistId: string): Promise<PlaylistPermissionsResult> {
      const response = await transport.executeWithSession(
        `/playlists/${encodeURIComponent(playlistId)}?include=owners,collaborators`,
        { method: 'GET' },
        undefined,
      );
      if (!response.ok) {
        throwProviderError(response, await readJsonApiErrorDetails(response), 'getPlaylistPermissions');
      }

      const raw = (await response.json()) as JsonApiDocument<JsonApiResource>;
      const owners = toRelationArray(raw.data.relationships?.owners?.data);
      const collaborators = toRelationArray(raw.data.relationships?.collaborators?.data);
      return { ownerId: owners[0]?.id ?? null, collaborative: collaborators.length > 0 };
    },

    async getPlaylistDetails(playlistId: string, _fields?: string): Promise<Playlist> {
      const response = await transport.executeWithSession(
        `/playlists/${encodeURIComponent(playlistId)}?include=owners,coverArt,collaborators`,
        { method: 'GET' },
        undefined,
      );
      if (!response.ok) {
        throwProviderError(response, await readJsonApiErrorDetails(response), 'getPlaylistDetails');
      }

      const raw = (await response.json()) as JsonApiDocument<JsonApiResource>;
      return mapPlaylistResource(raw.data, buildIncludedIndex(raw.included));
    },

    async createPlaylist(payload: CreatePlaylistPayload): Promise<Playlist> {
      const requestPayload = {
        data: {
          type: 'playlists',
          attributes: { name: payload.name, description: payload.description, accessType: payload.isPublic ? 'PUBLIC' : 'UNLISTED' },
        },
      };

      const response = await transport.executeWithSession('/playlists', { method: 'POST', body: JSON.stringify(requestPayload) }, undefined);
      if (!response.ok) {
        throwProviderError(response, await readJsonApiErrorDetails(response), 'createPlaylist');
      }

      const raw = (await response.json()) as JsonApiDocument<JsonApiResource>;
      return mapPlaylistResource(raw.data, buildIncludedIndex(raw.included));
    },

    async updatePlaylistDetails(playlistId: string, payload: UpdatePlaylistPayload): Promise<void> {
      const attributes: Record<string, unknown> = {};
      if (typeof payload.name === 'string') {
        attributes.name = payload.name;
      }
      if (typeof payload.description === 'string') {
        attributes.description = payload.description;
      }
      if (typeof payload.public === 'boolean') {
        attributes.accessType = payload.public ? 'PUBLIC' : 'UNLISTED';
      }

      const requestPayload = { data: { id: playlistId, type: 'playlists', attributes } };
      const response = await transport.executeWithSession(
        `/playlists/${encodeURIComponent(playlistId)}`,
        { method: 'PATCH', body: JSON.stringify(requestPayload) },
        undefined,
      );

      if (!response.ok) {
        throwProviderError(response, await readJsonApiErrorDetails(response), 'updatePlaylistDetails');
      }
    },

    async deletePlaylist(playlistId: string): Promise<void> {
      // First try to permanently delete the playlist resource.
      // This works for playlists owned by the current user.
      const deleteResponse = await transport.executeWithSession(
        `/playlists/${encodeURIComponent(playlistId)}`,
        { method: 'DELETE' },
        undefined,
      );

      if (deleteResponse.ok) {
        return;
      }

      // If resource deletion fails (e.g. 403 for non-owned playlists),
      // fall back to removing it from the user's collection (unfollow).
      if (deleteResponse.status === 403 || deleteResponse.status === 405) {
        const collectionResponse = await transport.executeWithSession(
          '/userCollectionPlaylists/me/relationships/items',
          { method: 'DELETE', body: buildJsonApiDataPayload([{ id: playlistId, type: 'playlists' }]) },
          undefined,
        );

        if (!collectionResponse.ok) {
          throwProviderError(collectionResponse, await readJsonApiErrorDetails(collectionResponse), 'deletePlaylist');
        }
        return;
      }

      throwProviderError(deleteResponse, await readJsonApiErrorDetails(deleteResponse), 'deletePlaylist');
    },

    async getPlaylistTrackUris(playlistId: string): Promise<string[]> {
      const references = await transport.fetchAllPlaylistItemReferences(playlistId);
      return references.filter((reference) => reference.type === 'tracks').map((reference) => toTrackUri(reference.id));
    },

    // Videos are left out because replacePlaylistTracks does not touch them.
    async getPlaylistEntries(playlistId: string): Promise<PlaylistEntries> {
      return { uris: await this.getPlaylistTrackUris(playlistId), snapshotId: null };
    },

    async replacePlaylistTracks(playlistId: string, trackUris: string[]): Promise<{ snapshotId: string }> {
      const trackIds = trackUris.map(fromTrackUri);
      const existingReferences = await transport.fetchAllPlaylistItemReferences(playlistId);
      const removable = existingReferences
        .filter(
          (reference): reference is { id: string; type: string; itemId: string } =>
            reference.type === 'tracks' && typeof reference.itemId === 'string',
        )
        .map((reference) => ({ id: reference.id, type: 'tracks' as const, meta: { itemId: reference.itemId } }));

      // TIDAL has no atomic replace, so a failure in between would leave tracks missing.
      try {
        await deletePlaylistTrackItems(transport, playlistId, removable, 'replacePlaylistTracks');
        await appendPlaylistTracks(transport, playlistId, trackIds);
      } catch (error) {
        await restoreMissingTracks(transport, playlistId, removable.map((item) => item.id), error);
        throw error;
      }

      return { snapshotId: makeSnapshotId() };
    },

    async removePlaylistTracks(playlistId: string, trackUris: string[]): Promise<{ snapshotId: string }> {
      const trackIds = new Set(trackUris.map(fromTrackUri));
      if (trackIds.size === 0) {
        return { snapshotId: makeSnapshotId() };
      }

      const allReferences = await transport.fetchAllPlaylistItemReferences(playlistId);
      const toRemove = allReferences
        .filter(
          (reference): reference is { id: string; type: string; itemId: string } =>
            reference.type === 'tracks' && trackIds.has(reference.id) && typeof reference.itemId === 'string',
        )
        .map((reference) => ({ id: reference.id, type: 'tracks' as const, meta: { itemId: reference.itemId } }));

      if (toRemove.length === 0) {
        return { snapshotId: makeSnapshotId() };
      }

      await deletePlaylistTrackItems(transport, playlistId, toRemove, 'removePlaylistTracks');

      return { snapshotId: makeSnapshotId() };
    },

    async removePlaylistTracksAtPositions(
      playlistId: string,
      expected: PositionedTrackRemoval[],
    ): Promise<{ snapshotId: string }> {
      // Client positions count track entries only (see mapTrackListDocument).
      const trackReferences = (await transport.fetchAllPlaylistItemReferences(playlistId))
        .filter((reference) => reference.type === 'tracks');
      const toRemove = new Map<string, { id: string; type: 'tracks'; meta: { itemId: string } }>();

      for (const { uri, positions } of expected) {
        for (const position of positions) {
          const reference = trackReferences[position];
          if (!reference || toTrackUri(reference.id) !== uri || typeof reference.itemId !== 'string') {
            throw new PlaylistPositionConflictError('tidal');
          }
          toRemove.set(reference.itemId, { id: reference.id, type: 'tracks', meta: { itemId: reference.itemId } });
        }
      }

      if (toRemove.size > 0) {
        await deletePlaylistTrackItems(transport, playlistId, Array.from(toRemove.values()), 'removePlaylistTracksAtPositions');
      }

      return { snapshotId: makeSnapshotId() };
    },

    async getPlaybackState(): Promise<PlaybackState | null> {
      unsupported('getPlaybackState');
    },

    async getPlaybackDevices(): Promise<PlaybackDevice[]> {
      unsupported('getPlaybackDevices');
    },

    async addTracks(payload: AddTracksPayload): Promise<{ snapshotId: string }> {
      const trackIds = payload.trackUris.map(fromTrackUri);
      if (trackIds.length === 0) {
        return { snapshotId: makeSnapshotId() };
      }

      if (typeof payload.position === 'number') {
        const existingTrackUris = await this.getPlaylistTrackUris(payload.playlistId);
        const boundedPosition = Math.max(0, Math.min(payload.position, existingTrackUris.length));

        console.debug('[tidal/provider.addTracks][trace]', {
          playlistId: payload.playlistId,
          requestPosition: payload.position,
          boundedPosition,
          existingCount: existingTrackUris.length,
          addCount: payload.trackUris.length,
        });

        const nextTrackUris = [...existingTrackUris];
        nextTrackUris.splice(boundedPosition, 0, ...payload.trackUris);

        console.debug('[tidal/provider.addTracks][trace]', {
          playlistId: payload.playlistId,
          resultingCount: nextTrackUris.length,
          resultingWindow: nextTrackUris
            .slice(Math.max(0, boundedPosition - 2), Math.min(nextTrackUris.length, boundedPosition + payload.trackUris.length + 2))
            .map((uri) => {
              const tail = uri.split(':').pop() ?? uri;
              return tail.length > 12 ? `${tail.slice(0, 4)}…${tail.slice(-4)}` : tail;
            }),
        });

        return this.replacePlaylistTracks(payload.playlistId, nextTrackUris);
      }

      await appendPlaylistTracks(transport, payload.playlistId, trackIds);
      return { snapshotId: makeSnapshotId() };
    },

    async reorderTracks(payload: ReorderTracksPayload): Promise<{ snapshotId: string }> {
      const rangeLength = typeof payload.rangeLength === 'number' ? Math.max(1, payload.rangeLength) : 1;
      const { fromIndex, toIndex } = payload;

      const allReferences = await transport.fetchAllPlaylistItemReferences(payload.playlistId);
      // Client positions count track entries only (see mapTrackListDocument).
      const trackReferences = allReferences.filter((reference) => reference.type === 'tracks');

      if (fromIndex < 0 || fromIndex >= trackReferences.length || toIndex < 0 || toIndex > trackReferences.length) {
        throw new ProviderApiError('reorderTracks failed: invalid indexes', 400, DEFAULT_PROVIDER_ID);
      }

      const movedLength = Math.min(rangeLength, trackReferences.length - fromIndex);
      if (movedLength <= 0) {
        return { snapshotId: makeSnapshotId() };
      }

      // Rejects playlists with videos: rewriting the tracks would move all videos to the front.
      const fallbackReplace = async (): Promise<{ snapshotId: string }> => {
        const reorderedTrackUris = applyReorderToTrackUris(allReferences, fromIndex, toIndex, movedLength, DEFAULT_PROVIDER_ID);
        return this.replacePlaylistTracks(payload.playlistId, reorderedTrackUris);
      };

      if (!isNativeReorderEnabled()) {
        return fallbackReplace();
      }

      const nativePlan = buildNativeReorderPayload(trackReferences, fromIndex, toIndex, movedLength, DEFAULT_PROVIDER_ID);
      if (nativePlan.payload.data.length === 0) {
        return { snapshotId: makeSnapshotId() };
      }

      logReorderDebug('native patch payload', {
        playlistId: redactId(payload.playlistId),
        movedItemIds: nativePlan.movedItemIds.map(redactId),
        positionBefore: nativePlan.anchorItemId ? redactId(nativePlan.anchorItemId) : null,
      });

      const path = `/playlists/${encodeURIComponent(payload.playlistId)}/relationships/items`;
      const response = await transport.executeWithSession(
        path,
        { method: 'PATCH', body: JSON.stringify(nativePlan.payload) },
        undefined,
      );

      if (!response.ok) {
        if (NATIVE_REORDER_FALLBACK_STATUSES.has(response.status)) {
          return fallbackReplace();
        }

        throwProviderError(response, await readJsonApiErrorDetails(response), 'reorderTracks');
      }

      return { snapshotId: makeSnapshotId() };
    },

    async getUserPlaylists(limit = 50, nextCursor?: string | null): Promise<PlaylistPageResult<Playlist>> {
      return getUserPlaylistsPage(transport.executeWithSession, limit, nextCursor);
    },

    async getPlaylistTracks(
      playlistId: string,
      _limit = 100,
      nextCursor?: string | null,
    ): Promise<PlaylistTracksPageResult<Track>> {
      const raw = await transport.fetchPlaylistItemsPage(playlistId, nextCursor);
      return mapTrackListDocument(raw);
    },

    async fetch(path: string, init?: RequestInit, opts?: ProviderClientOptions): Promise<Response> {
      return transport.executeWithSession(path, init, opts);
    },

    async fetchWithToken(
      accessToken: string,
      path: string,
      init?: RequestInit,
      opts?: ProviderClientOptions,
    ): Promise<Response> {
      return transport.executeWithAccessToken(accessToken, path, init, opts);
    },

    async getJSON<T>(path: string, opts?: ProviderClientOptions): Promise<T> {
      const response = await transport.executeWithSession(path, { method: 'GET' }, opts);
      if (!response.ok) {
        const text = await response.text().catch(() => '');
        throw new Error(`[tidal] GET ${path} failed: ${response.status} ${response.statusText} ${text}`);
      }

      return response.json() as Promise<T>;
    },
  };
}
