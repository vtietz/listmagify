import { describe, expect, it } from 'vitest';
import { resolveListViewState } from './LastfmBrowseList';

const base = { isLoading: false, debouncedUsername: 'alice', isError: false, allTracksLength: 0 };

describe('resolveListViewState', () => {
  it('shows the error state when the first page fails', () => {
    expect(resolveListViewState({ ...base, isError: true })).toBe('error');
  });

  it('keeps loaded rows when a later page fails', () => {
    expect(resolveListViewState({ ...base, isError: true, allTracksLength: 50 })).toBe('ready');
  });

  it('shows the stats-pending notice for an empty list', () => {
    expect(resolveListViewState({ ...base, notice: 'stats-pending' })).toBe('stats-pending');
    expect(resolveListViewState(base)).toBe('empty-results');
  });
});
