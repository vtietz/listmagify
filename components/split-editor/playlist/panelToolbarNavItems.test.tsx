import { describe, expect, it, vi } from 'vitest';
import { buildPanelToolbarNavItems, type PanelToolbarNavItemsParams } from './panelToolbarNavItems';

function buildParams(overrides: Partial<PanelToolbarNavItemsParams> = {}): PanelToolbarNavItemsParams {
  return {
    playlistId: 'pl-1',
    canEditPlaylistInfo: true,
    setEditDialogOpen: vi.fn(),
    isReloading: false,
    onReload: vi.fn(),
    hasTracks: true,
    onPlayFirst: vi.fn(),
    isEditable: true,
    locked: false,
    panelCount: 2,
    dndMode: 'move',
    onDndModeToggle: vi.fn(),
    hasDuplicates: true,
    onDeleteDuplicates: vi.fn(),
    isDeletingDuplicates: false,
    isSorted: true,
    onSaveCurrentOrder: vi.fn(),
    isSavingOrder: false,
    insertionMarkerCount: 2,
    onClearInsertionMarkers: vi.fn(),
    showAutoScrollToggle: true,
    autoScrollEnabled: false,
    toggleAutoScroll: vi.fn(),
    onLockToggle: vi.fn(),
    showSplitCommands: true,
    canSplitHorizontal: true,
    onSplitHorizontal: vi.fn(),
    onSplitVertical: vi.fn(),
    isPhone: false,
    isLastPanel: false,
    canCloseLastPanel: false,
    onClose: vi.fn(),
    disableClose: false,
    ...overrides,
  };
}

describe('buildPanelToolbarNavItems', () => {
  it('keeps all items inline-capable on non-phone devices', () => {
    const items = buildPanelToolbarNavItems(buildParams());

    expect(items.some((item) => item.menuOnly)).toBe(false);
  });

  it('moves every item except clear-markers into the overflow menu on phones', () => {
    const items = buildPanelToolbarNavItems(buildParams({ isPhone: true, showSplitCommands: false }));

    const inlineIds = items.filter((item) => !item.menuOnly).map((item) => item.id);
    expect(inlineIds).toEqual(['clear-markers']);
    expect(items.find((item) => item.id === 'close')?.menuOnly).toBe(true);
    expect(items.find((item) => item.id === 'reload')?.menuOnly).toBe(true);
    expect(items.find((item) => item.id === 'lock')?.menuOnly).toBe(true);
  });
});
