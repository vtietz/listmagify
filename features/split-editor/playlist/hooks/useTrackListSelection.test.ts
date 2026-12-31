import { describe, it, expect, vi } from 'vitest';
import { renderHook } from '@testing-library/react';
import type { KeyboardEvent } from 'react';
import type { Track } from '@/lib/music-provider/types';
import { useTrackListSelection } from './useTrackListSelection';

const tracks = [
  { id: 't1', uri: 'u1' },
  { id: 't2', uri: 'u2' },
  { id: 't3', uri: 'u3' },
] as unknown as Track[];

function makeEvent(overrides: Partial<KeyboardEvent<HTMLDivElement>>) {
  return {
    key: 'a',
    ctrlKey: false,
    metaKey: false,
    shiftKey: false,
    altKey: false,
    target: document.createElement('div'),
    preventDefault: vi.fn(),
    ...overrides,
  } as unknown as KeyboardEvent<HTMLDivElement>;
}

function setup() {
  const setSelection = vi.fn();
  const { result } = renderHook(() =>
    useTrackListSelection({
      filteredTracks: tracks,
      selection: new Set<string>(),
      panelId: 'p1',
      setSelection,
      toggleSelection: vi.fn(),
      virtualizer: {} as never,
      selectionKey: (track, index) => `${track.id}:${index}`,
    })
  );
  return { result, setSelection };
}

describe('useTrackListSelection select all', () => {
  it('selects all tracks on Ctrl+A', () => {
    const { result, setSelection } = setup();
    const event = makeEvent({ ctrlKey: true });
    result.current.handleKeyDownNavigation(event);
    expect(event.preventDefault).toHaveBeenCalled();
    expect(setSelection).toHaveBeenCalledWith('p1', ['t1:0', 't2:1', 't3:2']);
  });

  it('selects all tracks on Cmd+A', () => {
    const { result, setSelection } = setup();
    result.current.handleKeyDownNavigation(makeEvent({ metaKey: true, key: 'A' }));
    expect(setSelection).toHaveBeenCalledWith('p1', ['t1:0', 't2:1', 't3:2']);
  });

  it('ignores plain "a" key', () => {
    const { result, setSelection } = setup();
    result.current.handleKeyDownNavigation(makeEvent({}));
    expect(setSelection).not.toHaveBeenCalled();
  });

  it('does not hijack Ctrl+A inside text inputs', () => {
    const { result, setSelection } = setup();
    const event = makeEvent({ ctrlKey: true, target: document.createElement('input') });
    result.current.handleKeyDownNavigation(event);
    expect(event.preventDefault).not.toHaveBeenCalled();
    expect(setSelection).not.toHaveBeenCalled();
  });
});
