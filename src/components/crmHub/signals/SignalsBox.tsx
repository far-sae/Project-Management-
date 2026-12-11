import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { formatDistanceToNow } from 'date-fns';
import { BriefcaseBusiness, ExternalLink, Megaphone } from 'lucide-react';
import { toast } from 'sonner';
import { useAuth } from '@/context/AuthContext';
import { useOrganization } from '@/context/OrganizationContext';
import { useSelectedWorkspace } from '@/hooks/useSelectedWorkspace';
import { Button } from '@/components/ui/button';
import { AiReveal } from '@/components/common/AiMotion';
import { StatusPill } from '@/components/common/StatusPill';
import { SectionBox } from '@/components/hr/overview/SectionBox';
import { publicMessage } from '@/lib/publicError';
import { cn } from '@/lib/utils';
import { dismissSignal, listSignals, makeTaskFromSignal, type Signal } from '@/services/signals/client';
import { SIGNAL_LABEL, type SignalKind } from '../../../../api/_prospect/shared/signals';

/**
 * Buying signals on the CRM overview: leads who changed job and companies
 * that are hiring, found by the daily look (off until the workspace switches
 * it on in CRM settings). A person reads a line and decides: make a follow-up,
 * or dismiss it. Nothing is ever sent from here.
 *
 * Motion: signals are found once a day and read now and then, so the rows
 * come in one after another with the shared AI kit (a short rise and fade;
 * only a fade for somebody who asked for less motion). A row the person acted
 * on simply goes: it was their own press, and a toast says what happened.
 *
 * The box is not shown while there is nothing new, so a team that does not
 * use signals sees nothing of them.
 */

type Filter = 'all' | SignalKind;
const KINDS: SignalKind[] = ['job_change', 'hiring'];
const ICON: Record<SignalKind, React.ElementType> = { job_change: BriefcaseBusiness, hiring: Megaphone };
const FOCUS = 'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring';

/** Where the lead or the company of a signal is. */
export const signalLink = (s: Pick<Signal, 'contactId' | 'companyId'>): string | null =>
  s.contactId ? `/crm/contacts/${s.contactId}` : s.companyId ? `/crm/companies/${s.companyId}` : null;

export const SignalsBox: React.FC = () => {
  const { selected } = useSelectedWorkspace();
  const { user } = useAuth();
  const { isViewer } = useOrganization();
  const workspaceId = selected?.workspaceId ?? '';
  const userId = user?.userId ?? '';
  const [signals, setSignals] = useState<Signal[]>([]);
  const [filter, setFilter] = useState<Filter>('all');
  const [busy, setBusy] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    setSignals([]);
    setFilter('all');
    if (!workspaceId) return;
    // A page of another workspace never shows here: the list is read again for each one.
    listSignals(workspaceId, { status: 'new', limit: 30 })
      .then((rows) => { if (alive) setSignals(rows); })
      // The overview stays as it is when signals cannot be read: they are an extra.
      .catch(() => undefined);
    return () => { alive = false; };
  }, [workspaceId]);

  const act = useCallback(async (signal: Signal, what: 'task' | 'dismiss') => {
    if (!userId) return;
    setBusy(signal.id);
    try {
      if (what === 'task') {
        await makeTaskFromSignal(signal, userId);
        toast.success('Follow-up made. You find it under CRM, Follow-ups.');
      } else {
        await dismissSignal(signal.id, userId);
      }
      setSignals((rows) => rows.filter((row) => row.id !== signal.id));
    } catch (err) {
      toast.error(publicMessage(err, what === 'task' ? 'The follow-up could not be made. Please try again.' : 'The signal could not be dismissed. Please try again.'));
    } finally {
      setBusy(null);
    }
  }, [userId]);

  const counts = useMemo(() => ({
    job_change: signals.filter((s) => s.kind === 'job_change').length,
    hiring: signals.filter((s) => s.kind === 'hiring').length,
  }), [signals]);
  const shown = filter === 'all' ? signals : signals.filter((s) => s.kind === filter);

  if (signals.length === 0) return null;

  return (
    <SectionBox
      title="Buying signals"
      meta={
        <div role="group" aria-label="Show" className="flex items-center gap-1">
          {(['all', ...KINDS.filter((k) => counts[k] > 0)] as Filter[]).map((value) => (
            <button
              key={value}
              type="button"
              aria-pressed={filter === value}
              onClick={() => setFilter(value)}
              className={cn(
                FOCUS,
                'rounded px-2 py-1 text-xs font-medium transition-colors',
                filter === value ? 'bg-secondary text-foreground' : 'text-muted-foreground hover:text-foreground',
              )}
            >
              {value === 'all' ? `All ${signals.length}` : `${SIGNAL_LABEL[value]} ${counts[value]}`}
            </button>
          ))}
        </div>
      }
    >
      <ul>
        <AiReveal>
          {shown.map((signal) => {
            const Icon = ICON[signal.kind];
            const to = signalLink(signal);
            return (
              <li key={signal.id} className="flex min-h-12 flex-wrap items-center gap-x-3 gap-y-2 border-b border-border/60 px-4 py-2 last:border-0">
                <Icon className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
                <div className="min-w-0 flex-1 basis-60">
                  {to ? (
                    <Link to={to} className={cn(FOCUS, 'rounded text-sm font-medium text-foreground underline-offset-4 hover:underline')}>{signal.summary}</Link>
                  ) : (
                    <span className="text-sm font-medium text-foreground">{signal.summary}</span>
                  )}
                  <p className="flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
                    <span>Found {formatDistanceToNow(new Date(signal.foundAt), { addSuffix: true })}</span>
                    {signal.url && (
                      <a href={signal.url} target="_blank" rel="noopener noreferrer" className={cn(FOCUS, 'inline-flex items-center gap-1 rounded underline-offset-4 hover:text-foreground hover:underline')}>
                        See the job posting<ExternalLink className="h-3 w-3" aria-hidden />
                      </a>
                    )}
                  </p>
                </div>
                <StatusPill tone={signal.kind === 'hiring' ? 'info' : 'success'}>{SIGNAL_LABEL[signal.kind]}</StatusPill>
                {!isViewer && (
                  <div className="flex items-center gap-1.5">
                    <Button size="sm" variant="outline" disabled={busy !== null} onClick={() => void act(signal, 'task')}>Make a task</Button>
                    <Button size="sm" variant="ghost" disabled={busy !== null} onClick={() => void act(signal, 'dismiss')} aria-label={`Dismiss: ${signal.summary}`}>Dismiss</Button>
                  </div>
                )}
              </li>
            );
          })}
        </AiReveal>
      </ul>
    </SectionBox>
  );
};
