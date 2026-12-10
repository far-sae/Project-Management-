import React, { useCallback, useEffect, useState } from 'react';
import { format } from 'date-fns';
import { Check, Loader2, MessageSquareWarning } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { publicMessage } from '@/lib/publicError';
import { listOpenTimeFixRequests, markTimeFixDone, type TeamTimeFixRequest } from '@/services/supabase/myHr';

interface TimeFixRequestsBoxProps {
  organizationId: string;
  nameOf: (userId: string) => string;
  /** An ask was marked done: the list of fixed times below reads itself again. */
  onDone?: () => void;
}

/**
 * The asks to fix a time that people sent from My HR ("Ask to fix"). Fix the
 * time in Time tracking, then press Mark done. Shows nothing while there is
 * nothing to fix.
 */
export const TimeFixRequestsBox: React.FC<TimeFixRequestsBoxProps> = ({ organizationId, nameOf, onDone }) => {
  const [asks, setAsks] = useState<TeamTimeFixRequest[]>([]);
  const [busyId, setBusyId] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setAsks(await listOpenTimeFixRequests(organizationId));
    } catch {
      // Not there yet, or not this person's to read: the box stays away.
      setAsks([]);
    }
  }, [organizationId]);

  useEffect(() => {
    void load();
  }, [load]);

  if (asks.length === 0) return null;

  const done = async (id: string) => {
    setBusyId(id);
    try {
      await markTimeFixDone(id);
      setAsks((prev) => prev.filter((a) => a.id !== id));
      onDone?.();
      toast.success('Marked as done. It is kept under Fixed times.');
    } catch (e) {
      toast.error(publicMessage(e, 'Could not save. Please try again.'));
    } finally {
      setBusyId(null);
    }
  };

  return (
    <section aria-label="Requests to fix a time" className="rounded-lg border border-warning/40 bg-warning-soft/40">
      <div className="flex items-center gap-2 border-b border-border/60 px-4 py-2.5">
        <MessageSquareWarning className="h-4 w-4 text-warning-soft-foreground" aria-hidden />
        <h2 className="text-sm font-semibold text-foreground">Requests to fix a time</h2>
        <span className="text-xs tabular-nums text-muted-foreground">{asks.length}</span>
      </div>
      <ul className="divide-y divide-border/60">
        {asks.map((a) => (
          <li key={a.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 text-sm">
            <div className="min-w-0">
              <p className="font-medium">
                {nameOf(a.userId)} · <span className="tabular-nums">{format(new Date(`${a.workDate}T12:00:00`), 'EEE d MMM yyyy')}</span>
              </p>
              <p className="truncate text-muted-foreground" title={a.note}>{a.note}</p>
            </div>
            <Button size="sm" variant="outline" disabled={busyId === a.id} onClick={() => void done(a.id)}>
              {busyId === a.id ? <Loader2 className="animate-spin" aria-hidden /> : <Check aria-hidden />}
              Mark done
            </Button>
          </li>
        ))}
      </ul>
    </section>
  );
};

export default TimeFixRequestsBox;
