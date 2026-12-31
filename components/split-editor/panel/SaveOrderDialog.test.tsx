import { describe, it, expect, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { SaveOrderDialog } from './SaveOrderDialog';

function renderDialog() {
  const props = {
    open: true,
    onOpenChange: vi.fn(),
    moveCount: 68,
    unreplaceableCount: 0,
    onReplace: vi.fn(),
    onPreserveDates: vi.fn(),
  };
  render(<SaveOrderDialog {...props} />);
  return props;
}

describe('SaveOrderDialog', () => {
  it('closes without saving on Cancel', () => {
    const props = renderDialog();

    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));

    expect(props.onOpenChange).toHaveBeenCalledWith(false);
    expect(props.onReplace).not.toHaveBeenCalled();
    expect(props.onPreserveDates).not.toHaveBeenCalled();
  });

  it('focuses Cancel when opened', () => {
    renderDialog();

    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Cancel' }));
  });

  it('warns that replacing resets the added-at dates', () => {
    renderDialog();

    expect(screen.getByText(/resets the .added at. dates/)).toBeTruthy();
  });
});
