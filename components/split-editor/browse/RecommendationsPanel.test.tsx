import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { Track } from '@/lib/music-provider/types';
import type { Recommendation } from '@/lib/recs/score';
import { RecommendationsPanel } from './RecommendationsPanel';

const { query, retry } = vi.hoisted(() => ({ query: vi.fn(), retry: vi.fn() }));

vi.mock('@features/playlists/hooks/useRecommendations', () => ({
  useSeedRecommendations: query,
  useDismissRecommendation: () => ({ mutate: vi.fn() }),
}));
vi.mock('@features/playlists/hooks/useSavedTracksIndex', () => ({
  useSavedTracksIndex: () => ({ isLiked: () => false, toggleLiked: vi.fn() }),
}));
vi.mock('@features/player/hooks/useTrackPlayback', () => ({
  useTrackPlayback: () => ({
    isTrackPlaying: () => false, isTrackLoading: () => false,
    playTrack: vi.fn(), pausePlayback: vi.fn(),
  }),
}));
vi.mock('@features/split-editor/stores/useCompactModeStore', () => ({
  useHydratedCompactMode: () => false,
}));
vi.mock('@shared/hooks/useDeviceType', () => ({ useDeviceType: () => ({ isPhone: false }) }));
vi.mock('@features/split-editor/stores/useCompareModeStore', () => ({
  useCompareModeStore: (select: (state: object) => unknown) => select({ isEnabled: false, distribution: new Map() }),
  getTrackCompareColor: () => undefined,
}));
vi.mock('@features/split-editor/stores/useContextMenuStore', () => ({
  useContextMenuStore: (select?: (state: object) => unknown) => {
    const state = { isOpen: false, closeMenu: vi.fn() };
    return select ? select(state) : state;
  },
}));
vi.mock('../TrackContextMenu', () => ({ TrackContextMenu: () => null }));
vi.mock('../TrackRow', () => ({
  TrackRow: ({ track, index, onClick, selectedTracks }: {
    track: Track;
    index: number;
    onClick: (key: string, index: number) => void;
    selectedTracks?: Track[];
  }) => (
    <button
      onClick={() => onClick(track.id ?? '', index)}
      data-selected={selectedTracks?.map((selected) => selected.id).join(',')}
    >
      {track.name}
    </button>
  ),
}));

function recommendation(id: string, basis: 'graph' | 'same_artist' = 'graph'): Recommendation {
  return {
    trackId: id, score: basis === 'graph' ? 0.8 : 0, rank: 1, basis,
    track: { id, uri: `spotify:track:${id}`, name: id, artists: ['Artist'], durationMs: 180000 },
  };
}

function renderPanel() {
  return render(<RecommendationsPanel selectedTrackIds={['seed']} isExpanded onToggleExpand={vi.fn()} />);
}

beforeEach(() => {
  vi.stubGlobal('ResizeObserver', class {
    observe() {}
    disconnect() {}
  });
  retry.mockReset();
  query.mockReturnValue({
    data: { enabled: true, recommendations: [], warnings: [] },
    isLoading: false, isError: false, refetch: retry,
  });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('RecommendationsPanel', () => {
  it('labels graph matches and weaker same-artist suggestions separately', () => {
    query.mockReturnValue({
      data: { enabled: true, recommendations: [recommendation('graph-song'), recommendation('artist-song', 'same_artist')] },
      isLoading: false, isError: false, refetch: retry,
    });
    renderPanel();
    expect(screen.getByText('Playlist connection')).toBeInTheDocument();
    expect(screen.getByText('Same artist')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'artist-song' })).toBeInTheDocument();
  });

  it('surfaces missing metadata and keeps rendered row selection aligned', () => {
    query.mockReturnValue({
      data: {
        enabled: true,
        recommendations: [{ trackId: 'missing', score: 1, rank: 1 }, recommendation('visible')],
        warnings: ['Artist discovery is temporarily unavailable.'],
      },
      isLoading: false, isError: false, refetch: retry,
    });
    renderPanel();
    expect(screen.getByRole('status')).toHaveTextContent('track details are unavailable');
    expect(screen.getByRole('status')).toHaveTextContent('Artist discovery is temporarily unavailable.');
    fireEvent.click(screen.getByRole('button', { name: 'visible' }));
    expect(screen.getByRole('button', { name: 'visible' })).toHaveAttribute('data-selected', 'visible');
    fireEvent.click(screen.getByRole('button', { name: 'Retry recommendations' }));
    expect(retry).toHaveBeenCalledOnce();
  });

  it('shows an actionable error rather than an empty success state', () => {
    query.mockReturnValue({ data: undefined, isLoading: false, isError: true, refetch: retry });
    renderPanel();
    expect(screen.getByRole('alert')).toHaveTextContent('Failed to load recommendations');
    expect(screen.queryByText('No recommendations found.')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Retry recommendations' }));
    expect(retry).toHaveBeenCalledOnce();
  });

  it('does not silently render a blank list when every track lacks metadata', () => {
    query.mockReturnValue({
      data: { enabled: true, recommendations: [{ trackId: 'missing', score: 1, rank: 1 }] },
      isLoading: false, isError: false, refetch: retry,
    });
    renderPanel();
    expect(screen.getByRole('status')).toHaveTextContent('track details are unavailable');
    expect(screen.getByText('Recommendations are currently unavailable.')).toBeInTheDocument();
    expect(screen.queryByText('No recommendations found.')).not.toBeInTheDocument();
  });

  it('explains a genuine empty result after both recommendation sources are exhausted', () => {
    renderPanel();
    expect(screen.getByText('No recommendations found.')).toBeInTheDocument();
    expect(screen.getByText(/No playlist connections or same-artist suggestions are available/)).toBeInTheDocument();
  });
});
