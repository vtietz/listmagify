import type { PendingTrack } from './state';

type PositionedPending = Pick<PendingTrack, 'tempId' | 'position'>;

/**
 * Split matched tracks into runs of directly adjacent positions.
 * Each run can be added with one request; separate runs (e.g. different markers) cannot.
 */
export function groupAdjacentPending<T extends PositionedPending>(tracks: T[]): T[][] {
  const sorted = [...tracks].sort((a, b) => a.position - b.position);
  const groups: T[][] = [];

  for (const track of sorted) {
    const group = groups.at(-1);
    const previous = group?.at(-1);
    if (group && previous && track.position === previous.position + 1) {
      group.push(track);
    } else {
      groups.push([track]);
    }
  }

  return groups;
}

/**
 * Convert a pending position to a position in the provider's playlist.
 * Pending positions count the pending tracks above them, which the provider doesn't have yet.
 */
export function toProviderPosition(position: number, pendingTracks: PositionedPending[]): number {
  const pendingAbove = pendingTracks.filter((track) => track.position < position).length;
  return Math.max(0, position - pendingAbove);
}
