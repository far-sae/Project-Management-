// Writing the email that carries a meeting's link: the subject and the words
// are the person's own (from a template, written by hand, or by AI), and the
// meeting, its time and the Join link are added under them by the server.
// Nothing is sent before the question "…?" is answered with yes.
import React, { useEffect, useState } from 'react';
import { Loader2, Send } from 'lucide-react';
import { ConfirmSend } from '@/components/common/ConfirmSend';
import { Button } from '@/components/ui/button';
import { fillTemplate, leftBlanks } from '@/lib/crmEmailTemplates';
import { whenLabel } from '@/lib/crmMeetings';
import { signroomClient } from '@/services/signroom/client';
import { EmailComposer, startEmail, type ComposedEmail } from './EmailComposer';
import { FromMailboxField } from './email/FromMailboxField';

export const INVITE_SUBJECT_MAX = 200;
export const INVITE_BODY_MAX = 20000;

/** What goes to the server: the words, and the mailbox chosen in From when there is a choice. */
export interface InviteEmail { subject: string; body: string; fromMailbox?: string }

interface Props {
  workspaceId: string;
  lead: { name: string; email: string };
  meeting: { title: string; startsAt: Date; durationMinutes: number };
  /** Shown now. Each time it is shown again the email starts fresh, from this meeting. */
  active: boolean;
  busy: boolean;
  backLabel: string;
  onBack: () => void;
  sendLabel: string;
  /** The last question before it goes, and its yes. */
  confirmTitle: string;
  confirmYes: string;
  onSend: (email: InviteEmail) => void;
}

export const MeetingInviteWriter: React.FC<Props> = ({
  workspaceId, lead, meeting, active, busy, backLabel, onBack, sendLabel, confirmTitle, confirmYes, onSend,
}) => {
  // Our company name, for the sign-off and the templates' {{company}}.
  const [ours, setOurs] = useState('');
  useEffect(() => {
    if (!active || ours) return;
    let alive = true;
    signroomClient(workspaceId).call<{ workspace?: { name?: string; branding?: { companyName?: string } } }>('session')
      .then((s) => { if (alive) setOurs(s?.workspace?.branding?.companyName || s?.workspace?.name || ''); })
      // Without it the sign-off shows {{company}} to fill in by hand.
      .catch(() => undefined);
    return () => { alive = false; };
  }, [active, ours, workspaceId]);

  const when = whenLabel(meeting.startsAt);
  const values: Record<string, string> = {
    first_name: lead.name.split(' ')[0] ?? '',
    name: lead.name,
    title: meeting.title,
    when,
    company: ours,
  };

  const [email, setEmail] = useState<ComposedEmail>({ subject: '', body: '' });
  const [fromMailbox, setFromMailbox] = useState('');
  const [asking, setAsking] = useState(false);

  // A fresh email each time the writer is shown: the meeting may have changed since.
  useEffect(() => {
    if (!active) return;
    setEmail(startEmail('meeting', values));
    setAsking(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, meeting.title, when]);
  // Our company name arrives a moment later: it fills the {{company}} still waiting for it.
  useEffect(() => {
    if (!ours) return;
    setEmail((e) => ({ subject: fillTemplate(e.subject, { company: ours }), body: fillTemplate(e.body, { company: ours }) }));
  }, [ours]);

  const subject = email.subject.trim();
  const body = email.body.trim();
  const blanks = leftBlanks(`${email.subject}\n${email.body}`);
  const tooLong = email.body.length > INVITE_BODY_MAX;
  const ready = Boolean(subject && body) && !tooLong && blanks.length === 0;

  return (
    <div className="space-y-3">
      <p className="text-sm text-muted-foreground">
        To <span className="font-medium text-foreground">{lead.name}</span> ({lead.email}). It is sent from your CRM mailbox, as you write it.
      </p>
      <FromMailboxField workspaceId={workspaceId} open={active} value={fromMailbox} onChange={setFromMailbox} disabled={busy} />
      <EmailComposer
        kind="meeting" workspaceId={workspaceId} values={values} value={email} onChange={setEmail} disabled={busy}
        subjectMax={INVITE_SUBJECT_MAX} bodyMax={INVITE_BODY_MAX}
      />
      {tooLong && <p role="alert" className="text-xs text-destructive">This is too long for one email. Shorten it a little.</p>}

      <div className="rounded-lg border border-border bg-surface-2 p-3" role="group" aria-label="Added under your words">
        <p className="text-xs font-medium text-muted-foreground">Added under your words by itself</p>
        <p className="mt-2 text-sm font-semibold text-foreground">{meeting.title}</p>
        <p className="text-xs tabular-nums text-muted-foreground">{when} · {meeting.durationMinutes} minutes</p>
        <span className="mt-2 inline-flex h-8 items-center rounded-md bg-primary px-3 text-xs font-medium text-primary-foreground">Join meeting</span>
        <p className="mt-2 text-xs text-muted-foreground">
          The link of this meeting. {lead.name} opens it in a browser; no app or account is needed.
        </p>
      </div>

      <div className="flex flex-wrap justify-end gap-2 pt-1">
        <Button variant="outline" onClick={onBack} disabled={busy}>{backLabel}</Button>
        <Button disabled={busy || !ready} onClick={() => setAsking(true)}>
          {busy ? <Loader2 className="animate-spin" aria-hidden /> : <Send aria-hidden />}{sendLabel}
        </Button>
      </div>

      <ConfirmSend
        open={asking}
        onOpenChange={setAsking}
        title={confirmTitle}
        to={lead.email}
        what={subject}
        yesLabel={confirmYes}
        onYes={() => { setAsking(false); onSend({ subject, body, ...(fromMailbox ? { fromMailbox } : {}) }); }}
      />
    </div>
  );
};

export default MeetingInviteWriter;
