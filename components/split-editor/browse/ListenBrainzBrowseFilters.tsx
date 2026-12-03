/**
 * ListenBrainzBrowseFilters - Username input, source and period selectors for ListenBrainz
 */

import { User } from 'lucide-react';
import { cn } from '@/lib/utils';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { AddSelectedToMarkersButton } from '../playlist/AddSelectedToMarkersButton';
import type { TrackPayload } from '@features/dnd/model/types';
import type { ListenBrainzRange, ListenBrainzSourceKind } from '@/lib/importers/types';

const SOURCE_OPTIONS: { value: ListenBrainzSourceKind; label: string }[] = [
  { value: 'recent', label: 'Recent' },
  { value: 'loved', label: 'Loved' },
  { value: 'top', label: 'Top' },
];

/** ListenBrainz stats use calendar ranges: "Last wk" is the previous calendar week. */
const PERIOD_OPTIONS: { value: ListenBrainzRange; label: string }[] = [
  { value: 'this_week', label: 'This wk' },
  { value: 'week', label: 'Last wk' },
  { value: 'this_month', label: 'This mo' },
  { value: 'month', label: 'Last mo' },
  { value: 'quarter', label: 'Last qtr' },
  { value: 'half_yearly', label: 'Last 6mo' },
  { value: 'this_year', label: 'This yr' },
  { value: 'year', label: 'Last yr' },
  { value: 'all_time', label: 'All' },
];

interface ListenBrainzBrowseFiltersProps {
  localUsername: string;
  onUsernameChange: (value: string) => void;
  source: ListenBrainzSourceKind;
  onSourceChange: (source: ListenBrainzSourceKind) => void;
  period: ListenBrainzRange;
  onPeriodChange: (period: ListenBrainzRange) => void;
  hasAnyMarkers: boolean;
  selectedCount: number;
  getTrackUris: () => Promise<string[]>;
  getTrackPayloads: () => TrackPayload[];
  inputRef: React.RefObject<HTMLInputElement | null>;
}

export function ListenBrainzBrowseFilters({
  localUsername,
  onUsernameChange,
  source,
  onSourceChange,
  period,
  onPeriodChange,
  hasAnyMarkers,
  selectedCount,
  getTrackUris,
  getTrackPayloads,
  inputRef,
}: ListenBrainzBrowseFiltersProps) {
  return (
    <div className="px-3 py-2 border-b border-border">
      <div className="flex items-center gap-1.5">
        <div className="relative flex-1">
          <User className="absolute left-2.5 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
          <Input
            ref={inputRef}
            type="text"
            placeholder="ListenBrainz username..."
            value={localUsername}
            onChange={(e) => onUsernameChange(e.target.value)}
            className="h-9 pl-9 text-sm"
          />
        </div>

        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="outline" className="h-9 text-xs w-[80px] justify-between shrink-0">
              {SOURCE_OPTIONS.find((opt) => opt.value === source)?.label}
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="w-[140px]">
            {SOURCE_OPTIONS.map((opt) => (
              <DropdownMenuItem
                key={opt.value}
                onClick={() => onSourceChange(opt.value)}
                className={cn('text-xs', source === opt.value && 'bg-accent')}
              >
                {opt.label}
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>

        {source === 'top' && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="outline" className="h-9 text-xs w-[76px] justify-between shrink-0">
                {PERIOD_OPTIONS.find((opt) => opt.value === period)?.label}
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" className="w-[110px]">
              {PERIOD_OPTIONS.map((opt) => (
                <DropdownMenuItem
                  key={opt.value}
                  onClick={() => onPeriodChange(opt.value)}
                  className={cn('text-xs', period === opt.value && 'bg-accent')}
                >
                  {opt.label}
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        )}

        {hasAnyMarkers && (
          <AddSelectedToMarkersButton
            selectedCount={selectedCount}
            getTrackUris={getTrackUris}
            getTrackPayloads={getTrackPayloads}
            className="h-9 w-9 shrink-0"
          />
        )}
      </div>
    </div>
  );
}
