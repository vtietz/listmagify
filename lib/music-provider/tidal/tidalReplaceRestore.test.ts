import { afterEach, describe, expect, it, vi } from 'vitest';
import { createTidalProvider } from '@/lib/music-provider/tidal/provider';

function jsonResponse(status: number, body: unknown = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/vnd.api+json' },
  });
}

/** In-memory TIDAL playlist whose POST number n fails when listed in `failingPosts`. */
function createFakeTidal(ids: string[], failingPosts: number[]) {
  let nextItem = 0;
  const toItem = (id: string) => ({ id, itemId: `item-${nextItem++}` });
  let items = ids.map(toItem);
  let posts = 0;

  const fetchImpl = vi.fn<typeof fetch>(async (_input, init) => {
    const data = init?.body ? JSON.parse(String(init.body)).data : [];
    if (init?.method === 'DELETE') {
      const removed = new Set(data.map((entry: any) => entry.meta.itemId));
      items = items.filter((item) => !removed.has(item.itemId));
      return jsonResponse(200);
    }
    if (init?.method === 'POST') {
      posts += 1;
      if (failingPosts.includes(posts)) return jsonResponse(400);
      items.push(...data.map((entry: any) => toItem(entry.id)));
      return jsonResponse(201);
    }
    return jsonResponse(200, {
      data: items.map(({ id, itemId }) => ({ id, type: 'tracks', meta: { itemId } })),
      links: { next: null },
    });
  });

  const provider = createTidalProvider({
    fetchImpl,
    getSession: vi.fn().mockResolvedValue({ accessToken: 'token' }),
  });
  return { provider, ids: () => items.map((item) => item.id) };
}

const toUris = (ids: string[]) => ids.map((id) => `tidal:track:${id}`);

describe('tidal replacePlaylistTracks', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('puts all tracks back, duplicates included, when writing the new order fails', async () => {
    const fake = createFakeTidal(['1', '2', '1'], [1]);

    await expect(fake.provider.replacePlaylistTracks('p', toUris(['2', '1', '1']))).rejects.toThrow('appendPlaylistTracks');

    expect(fake.ids()).toEqual(['1', '2', '1']);
  });

  it('restores only what is missing when a later batch fails', async () => {
    const original = Array.from({ length: 60 }, (_, i) => String(i + 1));
    const fake = createFakeTidal(original, [2]);

    await expect(fake.provider.replacePlaylistTracks('p', toUris([...original].reverse()))).rejects.toThrow();

    expect(fake.ids()).toHaveLength(60);
    expect(new Set(fake.ids())).toEqual(new Set(original));
  });

  it('says how many tracks are lost when restoring fails too', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const fake = createFakeTidal(['1', '2'], [1, 2]);

    await expect(fake.provider.replacePlaylistTracks('p', toUris(['2', '1']))).rejects.toThrow('2 tracks could not be restored');
  });
});
