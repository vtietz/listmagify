import { describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { AdaptiveNav, type NavItem } from '@/components/ui/adaptive-nav';

const measurement = vi.hoisted(() => ({ visibleCount: Infinity }));
vi.mock('@/components/ui/AdaptiveNav/useOverflowMeasurement', () => ({
  useOverflowMeasurement: () => ({
    visibleCount: measurement.visibleCount,
    effectiveMode: 'with-labels' as const,
    remeasure: () => undefined,
  }),
}));

const icon = <span aria-hidden="true">•</span>;

function buildItem(id: string, group?: string, overrides: Partial<NavItem> = {}): NavItem {
  return {
    id,
    icon,
    label: id,
    ...(group ? { group } : {}),
    ...overrides,
  };
}

describe('AdaptiveNav grouping', () => {
  it('renders inline separators when group changes', () => {
    const { container } = render(
      <AdaptiveNav
        displayMode="with-labels"
        items={[
          buildItem('one', 'a'),
          buildItem('two', 'a'),
          buildItem('three', 'b'),
        ]}
      />
    );

    const separators = container.querySelectorAll('.bg-border');
    expect(separators.length).toBeGreaterThanOrEqual(1);
  });

  it('renders menu-only groups with separators in overflow menu', async () => {
    const user = userEvent.setup();

    render(
      <AdaptiveNav
        displayMode="with-labels"
        items={[
          buildItem('inline', 'a'),
          buildItem('menu-a', 'a', { menuOnly: true }),
          buildItem('menu-b', 'b', { menuOnly: true }),
        ]}
      />
    );

    const trigger = screen.getByTitle('More options');
    await user.click(trigger);

    const menu = await screen.findByRole('menu');
    expect(within(menu).getByText('menu-a')).toBeInTheDocument();
    expect(within(menu).getByText('menu-b')).toBeInTheDocument();

    const menuSeparators = menu.querySelectorAll('[role="separator"]');
    expect(menuSeparators.length).toBeGreaterThanOrEqual(1);
  }, 15000);

  it('keeps the given order in the menu with one separator between groups', async () => {
    const user = userEvent.setup();
    measurement.visibleCount = 1;
    try {
      render(
        <AdaptiveNav
          items={[
            buildItem('inline', 'a'),
            buildItem('overflowing', 'b'),
            buildItem('menu-only', 'c', { menuOnly: true }),
            buildItem('last', 'd'),
          ]}
        />
      );
      await user.click(screen.getByTitle('More options'));

      const menu = await screen.findByRole('menu');
      expect(within(menu).getAllByRole('menuitem').map((item) => item.textContent)).toEqual([
        expect.stringContaining('overflowing'),
        expect.stringContaining('menu-only'),
        expect.stringContaining('last'),
      ]);
      expect(menu.querySelectorAll('[role="separator"]')).toHaveLength(2);
    } finally {
      measurement.visibleCount = Infinity;
    }
  }, 15000);

  it('shows all visible items in burger mode', async () => {
    const user = userEvent.setup();

    render(
      <AdaptiveNav
        layoutMode="burger"
        items={[buildItem('one', 'a'), buildItem('two', 'b')]}
      />
    );

    await user.click(screen.getByRole('button', { name: 'Menu' }));

    expect(screen.getByText('one')).toBeInTheDocument();
    expect(screen.getByText('two')).toBeInTheDocument();
  });
});
