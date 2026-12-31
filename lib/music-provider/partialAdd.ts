/**
 * Providers add long track lists in several requests. When a later one fails, the error
 * keeps its type and also says how many tracks were already added.
 */
type ErrorWithAddedCount = Error & { addedTrackCount?: number };

export function withAddedTrackCount(error: unknown, addedTrackCount: number): unknown {
  if (error instanceof Error && addedTrackCount > 0) {
    (error as ErrorWithAddedCount).addedTrackCount = addedTrackCount;
  }
  return error;
}

export function getAddedTrackCount(error: unknown): number {
  return error instanceof Error ? (error as ErrorWithAddedCount).addedTrackCount ?? 0 : 0;
}
