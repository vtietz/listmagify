import { afterEach, describe, expect, it, vi } from 'vitest';
import { createTidalProvider } from '@/lib/music-provider/tidal/provider';

type Item = { id: string; type: 'tracks' | 'videos'; itemId: string };
type Request = { method: string; data: Array<{ id: string; meta?: { itemId: string } }>; meta?: { positionBefore?: unknown } };

function jsonResponse(status: number, body: unknown = {}): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/vnd.api+json' } });
}

/**
 * In-memory TIDAL playlist that enforces the documented limits. IDs starting with "v"
 * are videos. TIDAL does not document how a moved batch is ordered, hence `batchOrder`.
 * After `supportedMoves` moves, further ones are answered with 405.
 */
function createFakeTidal(ids: string[], batchOrder: 'request' | 'playlist' = 'request', supportedMoves = Infinity) {
  let nextItem = 0;
  const toItem = (id: string): Item => ({ id, type: id.startsWith('v') ? 'videos' : 'tracks', itemId: `item-${nextItem++}` });
  let items = ids.map(toItem);
  const writes: Request[] = [];

  const insert = (entries: Item[], request: Request) => {
    const before = request.meta?.positionBefore;
    const index = before === undefined ? items.length : items.findIndex((item) => item.itemId === before);
    if (index < 0 || (request.meta && typeof before !== 'string')) return jsonResponse(400);
    items.splice(index, 0, ...entries);
    return jsonResponse(200);
  };

  const fetchImpl = vi.fn<typeof fetch>(async (_input, init) => {
    if (!init?.body) {
      return jsonResponse(200, {
        data: items.map(({ id, type, itemId }) => ({ id, type, meta: { itemId } })),
        links: { next: null },
      });
    }

    const request: Request = { method: init.method!, ...JSON.parse(String(init.body)) };
    writes.push(request);
    if (request.data.length < 1 || request.data.length > 20) return jsonResponse(400);
    if (request.method === 'PATCH' && writes.filter(({ method }) => method === 'PATCH').length > supportedMoves) {
      return jsonResponse(405);
    }
    if (request.method === 'POST') return insert(request.data.map(({ id }) => toItem(id)), request);

    const selected = request.data.map((entry) => items.find((item) => item.itemId === entry.meta?.itemId)!);
    if (batchOrder === 'playlist') selected.sort((a, b) => items.indexOf(a) - items.indexOf(b));
    items = items.filter((item) => !selected.includes(item));
    return request.method === 'PATCH' ? insert(selected, request) : jsonResponse(200);
  });

  const provider = createTidalProvider({ fetchImpl, getSession: vi.fn().mockResolvedValue({ accessToken: 'token' }) });
  /** Applies an order given as indices into the current tracks. */
  const applyOrder = (order: number[]) => provider.applyPlaylistOrder!('p', {
    expectedUris: toUris(items.filter((item) => item.type === 'tracks').map((item) => item.id)),
    order,
  });
  return {
    provider,
    applyOrder,
    writes,
    ids: () => items.map((item) => item.id),
    trackIds: () => items.filter((item) => item.type === 'tracks').map((item) => item.id),
    itemIds: () => items.map((item) => item.itemId),
  };
}

const toUris = (ids: string[]) => ids.map((id) => `tidal:track:${id}`);
const range = (length: number) => Array.from({ length }, (_, i) => String(i));

function shuffledIndices(length: number, seed: number): number[] {
  let state = seed;
  return Array.from({ length }, (_, index) => {
    state = (state * 1103515245 + 12345) % 2147483648;
    return { index, key: state };
  })
    .sort((a, b) => a.key - b.key)
    .map(({ index }) => index);
}

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('tidal reorderTracks', () => {
  it('moves long ranges in batches the API accepts', async () => {
    const fake = createFakeTidal(range(60));

    await fake.provider.reorderTracks({ playlistId: 'p', fromIndex: 0, toIndex: 55, rangeLength: 45 });

    const all = range(60);
    expect(fake.ids()).toEqual([...all.slice(45, 55), ...all.slice(0, 45), ...all.slice(55)]);
    expect(fake.writes.map(({ method, data }) => [method, data.length])).toEqual([['PATCH', 20], ['PATCH', 20], ['PATCH', 5]]);
  });
});

describe('tidal applyPlaylistOrder', () => {
  it('moves only the track that is out of place', async () => {
    const fake = createFakeTidal(['v1', ...range(30), 'v2']);
    const itemIds = fake.itemIds();
    const order = range(30).map(Number);
    order.splice(20, 0, ...order.splice(3, 1));

    await fake.applyOrder(order);

    expect(fake.trackIds()).toEqual(order.map(String));
    expect(fake.ids()[0]).toBe('v1');
    expect(fake.ids().at(-1)).toBe('v2');
    expect(fake.itemIds().sort()).toEqual(itemIds.sort());
    expect(fake.writes).toHaveLength(1);
  });

  it('writes nothing when the order is already right', async () => {
    const fake = createFakeTidal(['1', '2', '1']);

    await fake.applyOrder([0, 1, 2]);

    expect(fake.writes).toEqual([]);
  });

  it.each(['request', 'playlist'] as const)('reaches any order by moves alone when batches keep %s order', async (batchOrder) => {
    for (let seed = 1; seed <= 60; seed += 1) {
      const fake = createFakeTidal(range(51), batchOrder);
      const itemIds = fake.itemIds();
      const order = shuffledIndices(51, seed);

      await fake.applyOrder(order);

      expect(fake.itemIds()).toEqual(order.map((index) => itemIds[index]));
      expect(fake.writes.every(({ method }) => method === 'PATCH')).toBe(true);
    }
  });

  it('checks the result even when both plans need the same number of batches', async () => {
    // 20 + 1 tracks as sent, 9 + 12 when split into runs that are in playlist order
    const moved = [...range(12).map((i) => Number(i) + 39), ...range(9).map((i) => Number(i) + 30)];
    const order = [...moved, ...range(30).map(Number)];
    const fake = createFakeTidal(range(51), 'playlist');

    await fake.applyOrder(order);

    expect(fake.ids()).toEqual(order.map(String));
  });

  it('keeps duplicates apart', async () => {
    const fake = createFakeTidal(['a', 'b', 'a']);
    const [first, middle, last] = fake.itemIds();

    await fake.applyOrder([1, 2, 0]);

    expect(fake.itemIds()).toEqual([middle, last, first]);
  });

  it('changes nothing when a track was added since the order was planned', async () => {
    const fake = createFakeTidal(['a', 'b', 'new']);

    await expect(
      fake.provider.applyPlaylistOrder!('p', { expectedUris: toUris(['a', 'b']), order: [1, 0] }),
    ).rejects.toMatchObject({ status: 409 });
    expect(fake.writes).toEqual([]);
  });

  it('rewrites the tracks when TIDAL does not support moves', async () => {
    const fake = createFakeTidal(['a', 'b', 'c'], 'request', 0);

    await fake.applyOrder([2, 0, 1]);

    expect(fake.ids()).toEqual(['c', 'a', 'b']);
  });

  it('does not rewrite the tracks when a correction fails after moves succeeded', async () => {
    const fake = createFakeTidal(['a', 'b', 'c', 'd'], 'playlist', 1);
    const itemIds = fake.itemIds();

    await expect(fake.applyOrder([3, 2, 1, 0])).rejects.toMatchObject({ status: 502 });

    expect(fake.itemIds().sort()).toEqual(itemIds.sort());
    expect(fake.writes.every(({ method }) => method === 'PATCH')).toBe(true);
  });
});

describe('tidal addTracks', () => {
  it.each([
    ['in the middle', 1, ['v1', '1', 'new', 'v2', '2'].join()],
    ['at the end', 2, ['v1', '1', 'v2', '2', 'new'].join()],
  ])('inserts %s without touching other items', async (_label, position, expected) => {
    const fake = createFakeTidal(['v1', '1', 'v2', '2']);

    await fake.provider.addTracks({ playlistId: 'p', trackUris: toUris(['new']), position });

    expect(fake.trackIds()).toEqual(expected.split(',').filter((id) => !id.startsWith('v')));
    expect(fake.writes.map(({ method }) => method)).toEqual(['POST']);
  });

  it('keeps the order of several batches', async () => {
    const fake = createFakeTidal(['a', 'b']);

    await fake.provider.addTracks({ playlistId: 'p', trackUris: toUris(range(45)), position: 1 });

    expect(fake.ids()).toEqual(['a', ...range(45), 'b']);
  });
});
