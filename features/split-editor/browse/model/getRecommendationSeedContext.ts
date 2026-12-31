import { parseSelectionKey } from '@/lib/dnd/selection';
import type { MusicProviderId } from '@/lib/music-provider/types';
import type { PanelConfig } from '@features/split-editor/model/types';

export interface RecommendationSeedContext {
  selectedTrackIds: string[];
  /** Provider of the panel the seeds came from; recommendations must query this provider. */
  providerId?: MusicProviderId;
  /** Playlist of the panel the seeds came from, used for context-aware dismissals. */
  playlistId?: string;
}

type SeedPanel = Pick<PanelConfig, 'providerId' | 'playlistId' | 'selection'>;

function getSelectionKeys(panel: SeedPanel): string[] {
  const selection: unknown = panel.selection;
  if (selection instanceof Set) return Array.from(selection as Set<string>);
  return Array.isArray(selection) ? (selection as string[]) : [];
}

function getSelectedIds(panel: SeedPanel): string[] {
  return getSelectionKeys(panel).flatMap((key) => {
    const parsed = parseSelectionKey(key);
    return parsed ? [parsed.trackId] : [];
  });
}

/**
 * Derive recommendation seeds from panel selections.
 *
 * The first panel with a selection decides the provider and playlist context.
 * Track IDs are provider-specific, so selections from panels of another provider
 * are ignored instead of being sent to the wrong provider.
 */
export function getRecommendationSeedContext(panels: readonly SeedPanel[]): RecommendationSeedContext {
  const source = panels.find((panel) => getSelectedIds(panel).length > 0);
  if (!source) return { selectedTrackIds: [] };

  const selectedTrackIds = panels
    .filter((panel) => panel.providerId === source.providerId)
    .flatMap(getSelectedIds);

  return {
    selectedTrackIds: [...new Set(selectedTrackIds)],
    providerId: source.providerId,
    ...(source.playlistId ? { playlistId: source.playlistId } : {}),
  };
}

/** Map a seed context to RecommendationsPanel props, omitting absent optional values. */
export function toRecommendationsPanelSeedProps(context: RecommendationSeedContext): RecommendationSeedContext {
  return {
    selectedTrackIds: context.selectedTrackIds,
    ...(context.playlistId ? { playlistId: context.playlistId } : {}),
    ...(context.providerId ? { providerId: context.providerId } : {}),
  };
}
