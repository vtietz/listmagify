'use client';

import type { ChangeEvent } from 'react';
import { Search } from 'lucide-react';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/utils';

export function ToolbarSearchInput({
  localSearch,
  handleSearchChange,
  isPhone,
  compact,
  fill = false,
  autoFocus = false,
}: {
  localSearch: string;
  handleSearchChange: (value: string) => void;
  isPhone: boolean;
  compact: boolean;
  /** Take all remaining row width (phone search row). */
  fill?: boolean;
  autoFocus?: boolean;
}) {
  const wrapperClassName = compact
    ? 'relative'
    : cn('relative min-w-0 basis-0', fill ? 'flex-1' : 'flex-[0.8]');

  return (
    <div className={wrapperClassName}>
      <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground pointer-events-none" />
      <Input
        type="text"
        placeholder="Search..."
        aria-label="Search tracks"
        value={localSearch}
        autoFocus={autoFocus}
        onChange={(e: ChangeEvent<HTMLInputElement>) => handleSearchChange(e.target.value)}
        className={compact ? 'pl-9 h-8 text-sm' : cn('pl-9 h-9 text-sm', isPhone && 'h-8')}
      />
    </div>
  );
}
