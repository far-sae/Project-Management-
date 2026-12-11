// Small parts shared by the places a booked meeting is shown to the person it
// is with (the set-up page's list, the lead's page, the Calendar page): the
// way into its video call, what the booker answered, and where it happens.
import React from 'react';
import { Video } from 'lucide-react';
import { toast } from 'sonner';
import { Button, type ButtonProps } from '@/components/ui/button';
import { useCall } from '@/hooks/useCall';
import type { Booking } from '@/services/supabase/crmHub/booking';
import { isMeetingLink, type Answer } from '../../../api/_booking/shared/types';

/** True for a booking whose video call the person can join from the app. */
export const canJoin = (booking: Pick<Booking, 'locationKind' | 'roomName' | 'status'>): boolean =>
  booking.locationKind === 'video' && booking.status === 'booked' && /^crm:[A-Za-z0-9-]{1,64}:[A-Za-z0-9-]{1,64}$/.test(booking.roomName ?? '');

/**
 * "Join" for a video call in TaskCalendar. It opens the app's own check of
 * camera and microphone and then the room of this booking: the same room the
 * booker's link leads to, where they wait to be let in. Rendered only for a
 * booking that has a room (so a page with no call around it never needs one).
 */
export const JoinBookingButton: React.FC<{ booking: Booking } & Pick<ButtonProps, 'size' | 'variant' | 'className'>> = ({ booking, size = 'sm', variant = 'default', className }) => {
  const { state, actions } = useCall();
  if (!canJoin(booking)) return null;
  const join = () => {
    if (state.status !== 'idle') {
      toast.message('You are already in a call. End it first to join this meeting.');
      return;
    }
    void actions.startMeeting(
      { type: 'meeting', targetId: booking.meetingId ?? booking.id, label: `${booking.title}: ${booking.name}`, roomName: booking.roomName ?? '' },
      'video',
    );
  };
  return (
    <Button type="button" size={size} variant={variant} className={className} onClick={join}>
      <Video aria-hidden />Join
    </Button>
  );
};

/** What the booker answered, as plain words: each question, and their answer under it. A stranger wrote them. */
export const BookingAnswers: React.FC<{ answers: Answer[]; className?: string }> = ({ answers, className }) =>
  answers.length === 0 ? null : (
    <dl className={className}>
      {answers.map((a, i) => (
        <div key={i} className="mt-1.5 first:mt-0">
          <dt className="text-xs font-medium text-muted-foreground">{a.question}</dt>
          <dd className="whitespace-pre-line break-words text-sm">{a.answer}</dd>
        </div>
      ))}
    </dl>
  );

/** Where a booked meeting happens, in a few words, for the person it is with. */
export const BookingWhere: React.FC<{ booking: Pick<Booking, 'locationKind' | 'locationDetail' | 'phone'> }> = ({ booking }) => {
  if (booking.locationKind === 'phone') return <>{`Phone call${booking.phone ? `: ${booking.phone}` : ''}`}</>;
  if (booking.locationKind === 'video') return <>Video call in TaskCalendar</>;
  // The person's own meeting link: a link only when it is a plain https address.
  return isMeetingLink(booking.locationDetail)
    ? <a href={booking.locationDetail} target="_blank" rel="noopener noreferrer" className="break-all text-primary hover:underline">{booking.locationDetail}</a>
    : <>Video call</>;
};
