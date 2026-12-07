import React from 'react';
import { Loader2, type LucideIcon } from 'lucide-react';
import { Button } from '@/components/ui/button';

/** A spinner while a tab loads. */
export const LoadingBox: React.FC<{ label: string }> = ({ label }) => (
  <div className="flex items-center justify-center py-12">
    <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" aria-label={label} />
  </div>
);

/** A plain message when a tab could not load, with Retry. */
export const ErrorBox: React.FC<{ message: string; onRetry?: () => void }> = ({ message, onRetry }) => (
  <div
    role="alert"
    className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 rounded-lg border border-destructive/30 bg-destructive-soft px-4 py-2.5 text-sm text-destructive-soft-foreground"
  >
    <span className="min-w-0">{message}</span>
    {onRetry && (
      <Button variant="outline" size="sm" onClick={onRetry}>
        Retry
      </Button>
    )}
  </div>
);

/** Nothing to show yet. */
export const EmptyBox: React.FC<{ icon: LucideIcon; title: string; note?: string }> = ({ icon: Icon, title, note }) => (
  <div className="flex flex-col items-center gap-1 rounded-lg border border-border px-4 py-12 text-center">
    <Icon className="mb-1 h-5 w-5 text-muted-foreground" aria-hidden />
    <p className="text-sm font-medium">{title}</p>
    {note && <p className="text-xs text-muted-foreground">{note}</p>}
  </div>
);
