// The meetings a lead booked on a booking page, on the lead's own page: when,
// where, what they answered, and a way to cancel. Shown only when there is
// one. The database shows a booking to the person it is with and to the owner
// and admins, so a colleague sees none here (they still see it on the
// timeline and in the follow-ups).
import React, { useCallback, useEffect, useState } from 'react';
import { CalendarCheck, Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { publicMessage } from '@/lib/publicError';
import { cancelBookingFromCrm, listLeadBookings, type Booking } from '@/services/supabase/crmHub/booking';
import { rangeWords } from '../../../api/_booking/shared/slots';
import { isMeetingLink } from '../../../api/_booking/shared/types';

interface Props {
  workspaceId: string;
  leadId: string;
  /** Called after a booking is cancelled, so the timeline and the follow-ups can be read again. */
  onChanged?: () => void;
}

const browserTimeZone = (): string => {
  try { return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'; } catch { return 'UTC'; }
};

const when = (b: Booking): string => rangeWords(b.startsAt.getTime(), Math.round((b.endsAt.getTime() - b.startsAt.getTime()) / 60_000), browserTimeZone());

export const LeadBookings: React.FC<Props> = ({ workspaceId, leadId, onChanged }) => {
  const [bookings, setBookings] = useState<Booking[]>([]);
  const [cancelling, setCancelling] = useState<Booking | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      setBookings(await listLeadBookings(workspaceId, leadId));
    } catch {
      // The rest of the lead's page does not depend on this list.
      setBookings([]);
    }
  }, [workspaceId, leadId]);

  useEffect(() => { void load(); }, [load]);

  const cancel = async () => {
    if (!cancelling) return;
    setBusy(true);
    try {
      const out = await cancelBookingFromCrm(cancelling.id);
      toast.success(out.emailed ? `Cancelled. ${cancelling.name} was told by email.` : `Cancelled. No email went to ${cancelling.name}: please tell them yourself.`);
      setCancelling(null);
      await load();
      onChanged?.();
    } catch (error) {
      toast.error(publicMessage(error, 'The booking could not be cancelled. Please try again.'));
    } finally {
      setBusy(false);
    }
  };

  if (bookings.length === 0) return null;

  return (
    <section aria-label="Booked meetings" className="overflow-hidden rounded-lg border border-border bg-background">
      <div className="flex min-h-11 items-center gap-2 border-b border-border px-4 py-2.5">
        <CalendarCheck className="h-4 w-4 text-muted-foreground" aria-hidden />
        <h2 className="text-sm font-semibold">Booked meetings</h2>
        <span className="text-xs text-muted-foreground">{bookings.length}</span>
      </div>
      <ul className="divide-y divide-border">
        {bookings.map((b) => (
          <li key={b.id} className="flex flex-wrap items-start justify-between gap-3 px-4 py-3">
            <div className="min-w-0 text-sm">
              <p className="font-medium">{b.title}</p>
              <p className="text-muted-foreground">{when(b)}</p>
              <p className="text-muted-foreground">
                {b.locationKind === 'phone'
                  ? `Phone call${b.phone ? `: ${b.phone}` : ''}`
                  : isMeetingLink(b.locationDetail)
                    ? <a href={b.locationDetail} target="_blank" rel="noopener noreferrer" className="break-all text-primary hover:underline">{b.locationDetail}</a>
                    : 'Video call'}
              </p>
              {b.answers.map((a, i) => (
                <p key={i} className="mt-1.5 whitespace-pre-line">
                  <span className="block text-xs font-medium text-muted-foreground">{a.question}</span>
                  {a.answer}
                </p>
              ))}
            </div>
            <Button variant="ghost" size="sm" className="shrink-0 text-destructive hover:text-destructive" onClick={() => setCancelling(b)}>Cancel</Button>
          </li>
        ))}
      </ul>

      <AlertDialog open={!!cancelling} onOpenChange={(open) => { if (!open && !busy) setCancelling(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Cancel this meeting?</AlertDialogTitle>
            <AlertDialogDescription>
              {cancelling && `${cancelling.name}, ${when(cancelling)}. `}
              The time becomes free again. They are told by email only when the booking page sends confirmation emails.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={busy}>Keep it</AlertDialogCancel>
            <AlertDialogAction disabled={busy} onClick={(e) => { e.preventDefault(); void cancel(); }}>
              {busy && <Loader2 className="animate-spin" aria-hidden />}Cancel meeting
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  );
};

export default LeadBookings;
