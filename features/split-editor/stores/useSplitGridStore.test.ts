import { beforeEach, describe, expect, it } from 'vitest';
import { useSplitGridStore } from './useSplitGridStore';

describe('useSplitGridStore.setPanelEditable', () => {
  beforeEach(() => {
    useSplitGridStore.getState().initializeSinglePanel('pl-1');
  });

  it('keeps scroll position, search and selection', () => {
    const store = useSplitGridStore.getState();
    const panelId = store.panels[0]!.id;
    store.setScroll(panelId, 1200);
    store.setSearch(panelId, 'abc');
    store.setSelection(panelId, ['k1']);

    store.setPanelEditable(panelId, true);

    expect(useSplitGridStore.getState().panels[0]).toMatchObject({
      isEditable: true,
      scrollOffset: 1200,
      searchQuery: 'abc',
      selection: new Set(['k1']),
    });
  });
});
