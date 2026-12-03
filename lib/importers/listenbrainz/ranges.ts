/**
 * ListenBrainz stats ranges for top tracks. Pure constants, safe for client code.
 */

import type { ListenBrainzRange, ListenBrainzSourceKind } from '../types';

export const LISTENBRAINZ_RANGES = [
  'this_week',
  'week',
  'this_month',
  'month',
  'quarter',
  'half_yearly',
  'this_year',
  'year',
  'all_time',
] as const satisfies readonly ListenBrainzRange[];

export const DEFAULT_LISTENBRAINZ_RANGE: ListenBrainzRange = 'all_time';

export const LISTENBRAINZ_SOURCE_KINDS = ['recent', 'loved', 'top'] as const satisfies readonly ListenBrainzSourceKind[];

export function isListenBrainzSourceKind(value: string): value is ListenBrainzSourceKind {
  return (LISTENBRAINZ_SOURCE_KINDS as readonly string[]).includes(value);
}
