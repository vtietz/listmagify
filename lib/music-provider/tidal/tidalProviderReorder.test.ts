import { afterEach, describe, expect, it, vi } from 'vitest';
import { createTidalProvider } from '@/lib/music-provider/tidal/provider';
import { ProviderApiError } from '@/lib/music-provider/types';

type ItemRef = {
  id: string;
  type: 'tracks' | 'videos';
  itemId: string;
};

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/vnd.api+json' },
  });
}

function createPlaylistItemsPage(references: ItemRef[]) {
  return {
    data: references.map((reference) => ({
      id: reference.id,
      type: reference.type,
      meta: { itemId: reference.itemId },
    })),
    links: { next: null },
  };
}

describe('tidal provider reorder', () => {
  const previousNativeFlag = process.env.TIDAL_NATIVE_REORDER;

  afterEach(() => {
    vi.restoreAllMocks();
    if (previousNativeFlag === undefined) delete process.env.TIDAL_NATIVE_REORDER;
    else process.env.TIDAL_NATIVE_REORDER = previousNativeFlag;
  });

  it('uses native PATCH reorder payload by default', async () => {
    delete process.env.TIDAL_NATIVE_REORDER;

    const references: ItemRef[] = [
      { id: 'track-1', type: 'tracks', itemId: 'item-1' },
      { id: 'track-2', type: 'tracks', itemId: 'item-2' },
      { id: 'track-3', type: 'tracks', itemId: 'item-3' },
      { id: 'track-4', type: 'tracks', itemId: 'item-4' },
      { id: 'track-5', type: 'tracks', itemId: 'item-5' },
    ];

    const fetchImpl = vi.fn<typeof fetch>().mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.includes('/relationships/items?include=items')) {
        return jsonResponse(200, createPlaylistItemsPage(references));
      }

      if (url.endsWith('/relationships/items') && init?.method === 'PATCH') {
        return jsonResponse(200, { data: [] });
      }

      throw new Error(`Unexpected request in test: ${init?.method} ${url}`);
    });

    const provider = createTidalProvider({
      fetchImpl,
      getSession: vi.fn().mockResolvedValue({ accessToken: 'token' }),
    });

    await provider.reorderTracks({
      playlistId: 'playlist-1',
      fromIndex: 1,
      toIndex: 4,
      rangeLength: 2,
    });

    const patchCall = fetchImpl.mock.calls.find(([, init]) => init?.method === 'PATCH');
    expect(patchCall).toBeDefined();

    const patchInit = patchCall?.[1] as RequestInit;
    const payload = JSON.parse(String(patchInit.body));

    expect(payload).toEqual({
      data: [
        { id: 'track-2', type: 'tracks', meta: { itemId: 'item-2' } },
        { id: 'track-3', type: 'tracks', meta: { itemId: 'item-3' } },
      ],
      meta: { positionBefore: 'item-5' },
    });

    const headers = patchInit.headers as Headers;
    expect(headers.get('Idempotency-Key')).toMatch(/^[0-9a-f-]{36}$/i);
  });

  it.each([
    ['down', { fromIndex: 0, toIndex: 2 }, 'item-1', 'item-3'],
    ['up', { fromIndex: 2, toIndex: 1 }, 'item-3', 'item-2'],
    ['to the end', { fromIndex: 0, toIndex: 3 }, 'item-1', undefined],
  ])('counts positions over tracks only when moving %s past videos', async (_label, move, movedItem, positionBefore) => {
    delete process.env.TIDAL_NATIVE_REORDER;
    const fetchImpl = vi.fn<typeof fetch>(async (_input, init) => (
      init?.method === 'PATCH'
        ? jsonResponse(200, { data: [] })
        : jsonResponse(200, createPlaylistItemsPage([
          { id: 'video-1', type: 'videos', itemId: 'video-item-1' },
          { id: 'track-1', type: 'tracks', itemId: 'item-1' },
          { id: 'video-2', type: 'videos', itemId: 'video-item-2' },
          { id: 'track-2', type: 'tracks', itemId: 'item-2' },
          { id: 'track-3', type: 'tracks', itemId: 'item-3' },
        ]))
    ));
    const provider = createTidalProvider({
      fetchImpl,
      getSession: vi.fn().mockResolvedValue({ accessToken: 'token' }),
    });

    await provider.reorderTracks({ playlistId: 'playlist-1', ...move });

    const patch = fetchImpl.mock.calls.find(([, init]) => init?.method === 'PATCH');
    const payload = JSON.parse(String(patch?.[1]?.body));
    expect(payload.data.map((entry: { meta: { itemId: string } }) => entry.meta.itemId)).toEqual([movedItem]);
    expect(payload.meta?.positionBefore).toBe(positionBefore);
  });

  it('leaves meta out when moving to the end', async () => {
    delete process.env.TIDAL_NATIVE_REORDER;

    const references: ItemRef[] = [
      { id: 'track-1', type: 'tracks', itemId: 'item-1' },
      { id: 'track-2', type: 'tracks', itemId: 'item-2' },
      { id: 'track-3', type: 'tracks', itemId: 'item-3' },
    ];

    const fetchImpl = vi.fn<typeof fetch>().mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.includes('/relationships/items?include=items')) {
        return jsonResponse(200, createPlaylistItemsPage(references));
      }

      if (url.endsWith('/relationships/items') && init?.method === 'PATCH') {
        return jsonResponse(200, { data: [] });
      }

      throw new Error(`Unexpected request in test: ${init?.method} ${url}`);
    });

    const provider = createTidalProvider({
      fetchImpl,
      getSession: vi.fn().mockResolvedValue({ accessToken: 'token' }),
    });

    await provider.reorderTracks({
      playlistId: 'playlist-1',
      fromIndex: 0,
      toIndex: 3,
      rangeLength: 1,
    });

    const patchCall = fetchImpl.mock.calls.find(([, init]) => init?.method === 'PATCH');
    const patchInit = patchCall?.[1] as RequestInit;
    const payload = JSON.parse(String(patchInit.body));

    expect(payload).not.toHaveProperty('meta');
  });

  it('falls back to replace strategy when native flag is disabled', async () => {
    process.env.TIDAL_NATIVE_REORDER = '0';

    const references: ItemRef[] = [
      { id: 'track-1', type: 'tracks', itemId: 'item-1' },
      { id: 'track-2', type: 'tracks', itemId: 'item-2' },
      { id: 'track-3', type: 'tracks', itemId: 'item-3' },
    ];

    const fetchImpl = vi.fn<typeof fetch>().mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.includes('/relationships/items?include=items')) {
        return jsonResponse(200, createPlaylistItemsPage(references));
      }

      if (url.endsWith('/relationships/items') && init?.method === 'DELETE') {
        return jsonResponse(200, { data: [] });
      }

      if (url.endsWith('/relationships/items') && init?.method === 'POST') {
        return jsonResponse(200, { data: [] });
      }

      throw new Error(`Unexpected request in test: ${init?.method} ${url}`);
    });

    const provider = createTidalProvider({
      fetchImpl,
      getSession: vi.fn().mockResolvedValue({ accessToken: 'token' }),
    });

    await provider.reorderTracks({
      playlistId: 'playlist-1',
      fromIndex: 0,
      toIndex: 3,
      rangeLength: 1,
    });

    expect(fetchImpl.mock.calls.some(([, init]) => init?.method === 'PATCH')).toBe(false);
    expect(fetchImpl.mock.calls.some(([, init]) => init?.method === 'DELETE')).toBe(true);
    expect(fetchImpl.mock.calls.some(([, init]) => init?.method === 'POST')).toBe(true);
  });

  it('falls back to replace strategy on native unsupported response', async () => {
    delete process.env.TIDAL_NATIVE_REORDER;

    const references: ItemRef[] = [
      { id: 'track-1', type: 'tracks', itemId: 'item-1' },
      { id: 'track-2', type: 'tracks', itemId: 'item-2' },
      { id: 'track-3', type: 'tracks', itemId: 'item-3' },
    ];

    const fetchImpl = vi.fn<typeof fetch>().mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.includes('/relationships/items?include=items')) {
        return jsonResponse(200, createPlaylistItemsPage(references));
      }

      if (url.endsWith('/relationships/items') && init?.method === 'PATCH') {
        return jsonResponse(501, { errors: [{ detail: 'Not implemented' }] });
      }

      if (url.endsWith('/relationships/items') && init?.method === 'DELETE') {
        return jsonResponse(200, { data: [] });
      }

      if (url.endsWith('/relationships/items') && init?.method === 'POST') {
        return jsonResponse(200, { data: [] });
      }

      throw new Error(`Unexpected request in test: ${init?.method} ${url}`);
    });

    const provider = createTidalProvider({
      fetchImpl,
      getSession: vi.fn().mockResolvedValue({ accessToken: 'token' }),
    });

    await provider.reorderTracks({
      playlistId: 'playlist-1',
      fromIndex: 0,
      toIndex: 3,
      rangeLength: 1,
    });

    expect(fetchImpl.mock.calls.some(([, init]) => init?.method === 'PATCH')).toBe(true);
    expect(fetchImpl.mock.calls.some(([, init]) => init?.method === 'DELETE')).toBe(true);
  });

  it('surfaces JSON:API detail on native bad request responses', async () => {
    delete process.env.TIDAL_NATIVE_REORDER;

    const references: ItemRef[] = [
      { id: 'track-1', type: 'tracks', itemId: 'item-1' },
      { id: 'track-2', type: 'tracks', itemId: 'item-2' },
    ];

    const fetchImpl = vi.fn<typeof fetch>().mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.includes('/relationships/items?include=items')) {
        return jsonResponse(200, createPlaylistItemsPage(references));
      }

      if (url.endsWith('/relationships/items') && init?.method === 'PATCH') {
        return jsonResponse(400, { errors: [{ detail: 'Invalid positionBefore anchor' }] });
      }

      throw new Error(`Unexpected request in test: ${init?.method} ${url}`);
    });

    const provider = createTidalProvider({
      fetchImpl,
      getSession: vi.fn().mockResolvedValue({ accessToken: 'token' }),
    });

    await expect(
      provider.reorderTracks({ playlistId: 'playlist-1', fromIndex: 0, toIndex: 2, rangeLength: 1 }),
    ).rejects.toMatchObject({
      status: 400,
      provider: 'tidal',
      details: 'Invalid positionBefore anchor',
    } satisfies Partial<ProviderApiError>);
  });

  it('returns collection total from meta and requests owner/artwork includes for playlists', async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockImplementation(async (input) => {
      const url = String(input);
      if (!url.includes('/userCollectionPlaylists/me/relationships/items')) {
        throw new Error(`Unexpected request in test: ${url}`);
      }

      return jsonResponse(200, {
        data: [{ id: 'pl-1', type: 'playlists' }],
        included: [
          {
            id: 'pl-1',
            type: 'playlists',
            attributes: {
              name: 'Playlist One',
              description: 'desc',
              numberOfItems: 5,
              accessType: 'PUBLIC',
            },
            relationships: {
              owners: {
                data: [{ id: 'owner-1', type: 'users' }],
              },
              coverArt: {
                data: [{ id: 'img-1', type: 'images' }],
              },
            },
          },
          {
            id: 'owner-1',
            type: 'users',
            attributes: {
              username: 'owner-user',
            },
          },
          {
            id: 'img-1',
            type: 'images',
            attributes: {
              url: 'https://cdn.example/pl.jpg',
              width: 640,
              height: 640,
            },
          },
        ],
        links: { next: null },
        meta: { total: 42 },
      });
    });

    const provider = createTidalProvider({
      fetchImpl,
      getSession: vi.fn().mockResolvedValue({ accessToken: 'token' }),
    });

    const result = await provider.getUserPlaylists(50);

    const firstUrl = String(fetchImpl.mock.calls[0]?.[0] ?? '');
    expect(firstUrl).toContain('/userCollectionPlaylists/me/relationships/items');
    expect(firstUrl).toContain('include=items,items.owners,items.coverArt,items.collaborators');
    expect(firstUrl).toContain('page[size]=50');

    expect(result.total).toBe(42);
    expect(result.items[0]?.owner?.id).toBe('owner-1');
    expect(result.items[0]?.image?.url).toBe('https://cdn.example/pl.jpg');
  });

  it('continues loading playlists with offset fallback when next cursor is absent', async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockImplementation(async (input) => {
      const url = String(input);
      if (!url.includes('/userCollectionPlaylists/me/relationships/items')) {
        throw new Error(`Unexpected request in test: ${url}`);
      }

      if (url.includes('page[offset]=0')) {
        return jsonResponse(200, {
          data: [
            { id: 'pl-1', type: 'playlists' },
            { id: 'pl-2', type: 'playlists' },
          ],
          included: [
            {
              id: 'pl-1',
              type: 'playlists',
              attributes: { name: 'Playlist 1', numberOfItems: 1 },
              relationships: {},
            },
            {
              id: 'pl-2',
              type: 'playlists',
              attributes: { name: 'Playlist 2', numberOfItems: 2 },
              relationships: {},
            },
          ],
          links: { next: null },
          meta: { total: 3 },
        });
      }

      if (url.includes('page[offset]=2')) {
        return jsonResponse(200, {
          data: [{ id: 'pl-3', type: 'playlists' }],
          included: [
            {
              id: 'pl-3',
              type: 'playlists',
              attributes: { name: 'Playlist 3', numberOfItems: 3 },
              relationships: {},
            },
          ],
          links: { next: null },
          meta: { total: 3 },
        });
      }

      if (url.includes('page[offset]=3')) {
        return jsonResponse(200, {
          data: [],
          included: [],
          links: { next: null },
          meta: { total: 3 },
        });
      }

      throw new Error(`Unexpected request URL in test: ${url}`);
    });

    const provider = createTidalProvider({
      fetchImpl,
      getSession: vi.fn().mockResolvedValue({ accessToken: 'token' }),
    });

    const result = await provider.getUserPlaylists(2);

    expect(fetchImpl).toHaveBeenCalledTimes(3);
    expect(result.total).toBe(3);
    expect(result.items.map((playlist) => playlist.id)).toEqual(['pl-1', 'pl-2', 'pl-3']);
  });

  it('returns a single page of liked tracks with nextCursor from links.next', async () => {
    const nextPageUrl = '/userCollectionTracks/me/relationships/items?include=items&page[cursor]=abc123';
    const fetchImpl = vi.fn<typeof fetch>().mockImplementation(async (input) => {
      const url = String(input);
      if (!url.includes('/userCollectionTracks/me/relationships/items')) {
        throw new Error(`Unexpected request in test: ${url}`);
      }

      return jsonResponse(200, {
        data: [
          { id: 'track-1', type: 'tracks' },
          { id: 'track-2', type: 'tracks' },
        ],
        included: [
          {
            id: 'track-1',
            type: 'tracks',
            attributes: { title: 'Track 1', duration: 200 },
            relationships: { artists: { data: [] }, albums: { data: [] } },
          },
          {
            id: 'track-2',
            type: 'tracks',
            attributes: { title: 'Track 2', duration: 210 },
            relationships: { artists: { data: [] }, albums: { data: [] } },
          },
        ],
        links: { next: nextPageUrl },
        meta: { totalNumberOfItems: 3 },
      });
    });

    const provider = createTidalProvider({
      fetchImpl,
      getSession: vi.fn().mockResolvedValue({ accessToken: 'token' }),
    });

    const result = await provider.getLikedTracks(2);

    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(result.total).toBe(3);
    expect(result.nextCursor).toBe(nextPageUrl);
    expect(result.tracks.map((track) => track.id)).toEqual(['track-1', 'track-2']);
  });

  it('returns partial playlists when a later paginated page fails', async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockImplementation(async (input) => {
      const url = String(input);
      if (!url.includes('/userCollectionPlaylists/me/relationships/items')) {
        throw new Error(`Unexpected request in test: ${url}`);
      }

      if (url.includes('page[offset]=0')) {
        return jsonResponse(200, {
          data: [{ id: 'pl-1', type: 'playlists' }],
          included: [
            {
              id: 'pl-1',
              type: 'playlists',
              attributes: { name: 'Playlist 1', numberOfItems: 1 },
              relationships: {},
            },
          ],
          links: { next: null },
          meta: { total: 2 },
        });
      }

      if (url.includes('page[offset]=1')) {
        return jsonResponse(429, {
          errors: [{ detail: 'Rate limited' }],
        });
      }

      throw new Error(`Unexpected request URL in test: ${url}`);
    });

    const provider = createTidalProvider({
      fetchImpl,
      getSession: vi.fn().mockResolvedValue({ accessToken: 'token', user: { id: 'user-1' } }),
    });

    const result = await provider.getUserPlaylists(1);

    expect(result.items.map((playlist) => playlist.id)).toEqual(['pl-1']);
    expect(result.total).toBe(2);
  });

  it('throws RateLimitError when liked tracks page fetch fails with 429', async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockImplementation(async (input) => {
      const url = String(input);
      if (!url.includes('/userCollectionTracks/me/relationships/items')) {
        throw new Error(`Unexpected request in test: ${url}`);
      }

      return jsonResponse(429, {
        errors: [{ detail: 'Rate limited' }],
      });
    });

    const provider = createTidalProvider({
      fetchImpl,
      getSession: vi.fn().mockResolvedValue({ accessToken: 'token', user: { id: 'user-1' } }),
    });

    await expect(provider.getLikedTracks(1)).rejects.toMatchObject({
      statusCode: 429,
      name: 'RateLimitError',
    });
  });
});
