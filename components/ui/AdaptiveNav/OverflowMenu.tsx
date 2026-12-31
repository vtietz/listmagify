import { Fragment, type ReactNode } from 'react';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { OverflowTriggerButton } from './OverflowTriggerButton';
import { shouldShowSeparator } from './utils';
import type { NavItem } from './types';

type OverflowMenuProps = {
  items: NavItem[];
  dropdownHeader?: ReactNode;
  renderMenuItem: (item: NavItem) => ReactNode;
};

export function OverflowMenu({
  items,
  dropdownHeader,
  renderMenuItem,
}: OverflowMenuProps) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <OverflowTriggerButton title="More options" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-56">
        {dropdownHeader}
        {dropdownHeader && items.length > 0 && <DropdownMenuSeparator />}

        {items.map((item, index) => (
          <Fragment key={item.id}>
            {shouldShowSeparator(items[index - 1] ?? null, item) && <DropdownMenuSeparator />}
            {renderMenuItem(item)}
          </Fragment>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
