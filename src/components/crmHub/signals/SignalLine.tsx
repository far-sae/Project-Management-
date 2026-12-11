import React, { useEffect, useState } from 'react';
import { formatDistanceToNow } from 'date-fns';
import { BriefcaseBusiness, Megaphone } from 'lucide-react';
import { listSignals, type Signal } from '@/services/signals/client';

/**
 * The newest buying signal about one lead or one company, as one small line
 * on its page ("Changed job: Elena Rossi moved to Northwind Studio as Head of
 * Sales"). Shown until somebody dismisses the signal on the CRM overview.
 * Nothing when there is none, or when signals cannot be read.
 */
export const SignalLine: React.FC<{ workspaceId: string | null | undefined; contactId?: string; companyId?: string }> = ({ workspaceId, contactId, companyId }) => {
  const [signal, setSignal] = useState<Signal | null>(null);

  useEffect(() => {
    let alive = true;
    setSignal(null);
    if (!workspaceId || (!contactId && !companyId)) return;
    listSignals(workspaceId, { contactId, companyId, limit: 5 })
      .then((rows) => { if (alive) setSignal(rows.find((row) => row.status !== 'dismissed') ?? null); })
      .catch(() => undefined);
    return () => { alive = false; };
  }, [workspaceId, contactId, companyId]);

  if (!signal) return null;
  const Icon = signal.kind === 'hiring' ? Megaphone : BriefcaseBusiness;
  return (
    <p className="ai-rise-sm flex items-start gap-2 rounded-lg border border-border bg-card px-3 py-2 text-sm text-foreground">
      <Icon className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
      <span className="min-w-0">
        <span className="font-medium">{signal.kind === 'hiring' ? 'Hiring' : 'Changed job'}:</span> {signal.summary}
        <span className="text-muted-foreground">
          {' · '}found {formatDistanceToNow(new Date(signal.foundAt), { addSuffix: true })}
          {signal.status === 'task' ? ' · a follow-up was made' : ''}
        </span>
      </span>
    </p>
  );
};
