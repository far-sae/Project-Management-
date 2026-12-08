import React, { type ReactNode } from 'react';
import {
  Search,
  Command,
  HelpCircle,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { HeaderClock } from '@/components/time/HeaderClock';
// From the events module, never from CommandPalette: importing the component
// that imports this one is what produced a temporal dead zone error in the
// production bundle. See commandEvents.ts.
import { openCommandPalette, openShortcutsModal } from '@/components/command/commandEvents';

interface AppHeaderProps {
  /** Slot for breadcrumbs / title */
  left?: ReactNode;
  /** Slot for page-specific actions (filter, view switcher, etc.) */
  right?: ReactNode;
  /** Show the global search button (opens command palette in Phase 3). Default: true. */
  showSearch?: boolean;
  /** Optional click handler for search; defaults to dispatching a global event picked up by CommandPalette. */
  onSearchClick?: () => void;
  className?: string;
}

export const AppHeader: React.FC<AppHeaderProps> = ({
  left,
  right,
  showSearch = true,
  onSearchClick,
  className,
}) => {
  const isMac =
    typeof navigator !== 'undefined' && /Mac|iPod|iPhone|iPad/.test(navigator.platform);

  return (
    <header
      className={cn(
        'sticky top-0 z-10 border-b border-border bg-background',
        className,
      )}
    >
      {/* On mobile the right-side actions (date pickers, view switchers,
          range buttons …) are too wide to share a row with the title — we
          let them wrap to a second line so they never collide with or
          truncate the breadcrumb / page title on the left. From sm up the
          original single-row layout is restored. */}
      <div className="flex flex-wrap min-h-14 items-center gap-x-3 gap-y-2 px-4 py-2 sm:flex-nowrap sm:py-0 lg:px-6">
        <div className="flex min-w-0 flex-1 items-center gap-3 basis-full sm:basis-0">
          {left}
        </div>

        <div className="flex items-center gap-2 flex-wrap sm:flex-nowrap min-w-0 max-w-full overflow-x-auto sm:overflow-visible">
          {showSearch && (
            <button
              type="button"
              onClick={() => (onSearchClick ? onSearchClick() : openCommandPalette())}
              className="hidden h-8 w-64 items-center gap-2 rounded-md border border-input bg-background px-2.5 text-sm text-muted-foreground transition-colors hover:bg-secondary md:flex"
            >
              <Search className="w-4 h-4" />
              <span className="min-w-0 flex-1 truncate text-left">Search projects, tasks…</span>
              <kbd className="shrink-0 rounded border border-border bg-secondary px-1.5 font-sans text-xs font-medium leading-[18px]">
                {isMac ? '⌘K' : 'Ctrl K'}
              </kbd>
            </button>
          )}
          {showSearch && (
            <Button
              variant="ghost"
              size="icon"
              className="md:hidden text-muted-foreground"
              onClick={() => (onSearchClick ? onSearchClick() : openCommandPalette())}
              aria-label="Open command palette"
            >
              <Command className="w-4 h-4" />
            </Button>
          )}
          <Button
            variant="ghost"
            size="icon"
            className="text-muted-foreground"
            onClick={() => openShortcutsModal()}
            aria-label="Keyboard shortcuts and help"
            title="Shortcuts & help (?)"
          >
            <HelpCircle className="w-4 h-4" />
          </Button>
          {/* The clock is in the top bar of every page that has one (not in the menu). Built in here, so no page has to ask for it. */}
          <HeaderClock />
          {right}
        </div>
      </div>
    </header>
  );
};

export default AppHeader;
