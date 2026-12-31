import { describe, expect, it } from 'vitest';
import { applyRemoveToInfinitePages } from '@/lib/dnd/sortUtils';
import type { Track } from '@/lib/music-provider/types';
import { getRowShift } from './rowShift';

const rows = (value: string) => value.split('').map((uri) => ({ uri }) as Track);

describe('getRowShift', () => {
  it.each([
    ['insert above', 'abcdef', 'aXbcdef', 3, 1],
    ['insert at several places above and below', 'abcdef', 'XabXcdefX', 3, 2],
    ['insert exactly at the first visible row', 'abcdef', 'abcXdef', 3, 0],
    ['insert a duplicate of a later track', 'abcdef', 'aebcdef', 3, 1],
    ['append', 'abc', 'abcdef', 2, 0],
    ['remove above', 'abcdef', 'bdef', 3, -2],
    ['remove a visible row', 'abcdef', 'abcef', 3, 0],
    ['reorder', 'abcdef', 'bcdefa', 3, 0],
    ['replace', 'abcdef', 'xyz', 3, 0],
    ['insert while at the top', 'abc', 'Xabc', 0, 0],
  ])('%s', (_name, previous, next, boundary, expected) => {
    expect(getRowShift(rows(previous), rows(next), boundary)).toBe(expected);
  });

  it.each([
    ['the duplicate above', 1, -1],
    ['the visible duplicate', 2, 0],
  ])('tells duplicates apart when optimistically removing %s', (_name, position, expected) => {
    const tracks = rows('ABBC').map((track, index) => ({ ...track, position: index }));
    const data = { pages: [{ tracks, snapshotId: 's', total: 4, nextCursor: null }], pageParams: [null] };
    const updated = applyRemoveToInfinitePages(data as never, ['B'], [{ uri: 'B', positions: [position] }]);

    expect(getRowShift(tracks, updated.pages[0]!.tracks as unknown as Track[], 2)).toBe(expected);
  });

  it.each([
    ['above', ['a', 'new', 'b1', 'b2', 'c'], 1],
    ['below', ['a', 'b1', 'b2', 'new', 'c'], 0],
  ])('tells duplicates apart when one is inserted %s and refetched', (_name, addedAt, expected) => {
    const fetched = (uris: string, dates: string[]) => rows(uris)
      .map((track, index) => ({ ...track, position: index, addedAt: dates[index]! }));

    expect(getRowShift(fetched('ABBC', ['a', 'b1', 'b2', 'c']), fetched('ABBBC', addedAt), 2)).toBe(expected);
  });
});
