import type { Track } from '@/lib/music-provider/types';

/**
 * Row identities from most to least specific. A URI alone cannot tell duplicates apart.
 * - originalPosition identifies an entry across optimistic edits
 * - addedAt identifies most entries after a refetch, which resets the positions
 */
const ROW_IDENTITIES: Array<(track: Track, index: number) => string> = [
  (track, index) => `${track.uri}|${track.originalPosition ?? track.position ?? index}`,
  (track) => `${track.uri}|${track.addedAt ?? ''}`,
  (track) => track.uri,
];

/**
 * How many rows the content at `boundary` moved when `previous` became `next`.
 *
 * `boundary` is the number of rows above the visible area. Only pure insertions and
 * removals count: after a reorder or replacement there is no single shift to follow,
 * so the result is 0.
 */
export function getRowShift(previous: Track[], next: Track[], boundary: number): number {
  if (previous.length === next.length) return 0;

  for (const identify of ROW_IDENTITIES) {
    const shift = matchRows(previous.map(identify), next.map(identify), boundary);
    if (shift !== null) return shift;
  }
  return 0;
}

/** The shift at `boundary`, or null when the lists differ by more than extra rows in one of them. */
function matchRows(previous: string[], next: string[], boundary: number): number | null {
  const isInsertion = next.length > previous.length;
  const [shorter, longer] = isInsertion ? [previous, next] : [next, previous];

  let matched = 0;
  let shift = 0;
  for (let index = 0; index < longer.length; index++) {
    if (matched < shorter.length && shorter[matched] === longer[index]) {
      matched++;
      continue;
    }
    // An extra row: `matched` rows of the shorter list precede it.
    if (isInsertion ? matched < boundary : index < boundary) {
      shift += isInsertion ? 1 : -1;
    }
  }

  return matched === shorter.length ? shift : null;
}
