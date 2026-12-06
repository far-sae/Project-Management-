// Write an email to a lead without leaving the lead's page. It is sent from
// the workspace's own mailbox to the lead's address, and shows on the lead's
// timeline with the words that were sent. Its answer shows in the CRM inbox
// and on the timeline when the server could ask for it in a mailbox the app
// reads (`tracked`); otherwise it goes to the person's own mailbox.
import React, { useEffect, useId, useState } from 'react';
import { Loader2, Send } from 'lucide-react';
import { toast } from 'sonner';
import { automationClient, errorSentence } from '@/services/automation/client';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { fillTemplate, leftBlanks } from '@/lib/crmEmailTemplates';
import { signroomClient } from '@/services/signroom/client';
import type { Workspace } from '../../../api/_signroom/shared/types';
import { EmailComposer, startEmail, type ComposedEmail } from './EmailComposer';

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  workspaceId: string;
  lead: { id: string; name: string; email: string; companyName?: string | null };
  /** Called after the email went out, so the timeline can be read again. */
  onSent?: () => void;
}

export const SUBJECT_MAX = 200;
export const BODY_MAX = 20000;

/** What the server answers: who it went to, and whether the answer will show in the CRM inbox. */
export type LeadEmailSent = { sentTo: string; tracked?: boolean };

/** Emails one lead. The server reads the lead's address itself; only the subject and the words go along. */
export const sendLeadEmail = (workspaceId: string, leadId: string, input: { subject: string; body: string }): Promise<LeadEmailSent> =>
  automationClient(workspaceId).call<LeadEmailSent>(`leads/${encodeURIComponent(leadId)}/email`, input);

export const LeadEmailDialog: React.FC<Props> = ({ open, onOpenChange, workspaceId, lead, onSent }) => {
  const id = useId();
  // Our company name, for the sign-off and the templates' {{company}}.
  const [ours, setOurs] = useState('');
  useEffect(() => {
    if (!open || ours) return;
    let alive = true;
    signroomClient(workspaceId).call<{ workspace: Workspace }>('session')
      .then((s) => { if (alive) setOurs(s?.workspace?.branding?.companyName || s?.workspace?.name || ''); })
      // Without it the sign-off shows {{company}} to fill in by hand.
      .catch(() => undefined);
    return () => { alive = false; };
  }, [open, ours, workspaceId]);
  const values: Record<string, string> = {
    first_name: lead.name.split(' ')[0] ?? '',
    name: lead.name,
    lead_company: lead.companyName ?? '',
    company: ours,
  };
  const [email, setEmail] = useState<ComposedEmail>(() => ({ subject: '', body: '' }));
  const subject = email.subject;
  const body = email.body;
  const [busy, setBusy] = useState(false);
  /** The check before sending: who it goes to and the subject, with "Yes, send it". Nothing goes out without it. */
  const [checking, setChecking] = useState(false);

  // A fresh email each time it opens for another lead. Closing by mistake does not lose what was typed.
  useEffect(() => { setEmail({ subject: '', body: '' }); setChecking(false); }, [lead.id]);
  // An empty email starts with a greeting and the sign-off, once our company name is known.
  useEffect(() => {
    if (open && !email.subject && !email.body.trim()) setEmail({ ...startEmail('lead', values), subject: '' });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, lead.id]);
  // Our company name arrives a moment later: it fills the {{company}} still waiting for it.
  useEffect(() => {
    if (!ours) return;
    setEmail((e) => ({ subject: fillTemplate(e.subject, { company: ours }), body: fillTemplate(e.body, { company: ours }) }));
  }, [ours]);

  const blanks = leftBlanks(`${subject}
${body}`);
  const ready = Boolean(subject.trim() && body.trim()) && body.length <= BODY_MAX && blanks.length === 0;

  const send = async () => {
    if (!ready) return;
    setChecking(false);
    setBusy(true);
    try {
      const sent = await sendLeadEmail(workspaceId, lead.id, { subject: subject.trim(), body: body.trim() });
      if (sent.tracked === false) toast.success(`Email sent to ${sent.sentTo}.`, { description: 'Their answer will go to your own mailbox, not the CRM inbox.' });
      else toast.success(`Email sent to ${sent.sentTo}.`);
      setEmail({ subject: '', body: '' });
      onOpenChange(false);
      onSent?.();
    } catch (error) {
      toast.error(errorSentence(error));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!next && !busy) onOpenChange(false); }}>
      <DialogContent className="max-h-[90vh] max-w-xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Email {lead.name}</DialogTitle>
          <DialogDescription>
            To {lead.email}. It is sent from your connected mailbox, as you write it, and shows on this lead&apos;s timeline.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <EmailComposer kind="lead" workspaceId={workspaceId} values={values} value={email} onChange={setEmail} disabled={busy || checking} />
          {body.length > BODY_MAX && <p role="alert" className="text-xs text-destructive">This is too long for one email. Shorten it a little.</p>}
          <p className="text-xs text-muted-foreground">
            If your team&rsquo;s mailbox is connected on the Email page, their answer shows in the CRM inbox and on this lead&rsquo;s timeline.
          </p>
        </div>
        {checking ? (
          <div role="alertdialog" aria-labelledby={`${id}-check`} className="space-y-3 rounded-lg border border-primary/40 bg-primary/5 p-3">
            <div className="space-y-1">
              <h3 id={`${id}-check`} className="text-sm font-semibold text-foreground">Send this email?</h3>
              <p className="text-sm text-muted-foreground">
                To <span className="font-medium text-foreground">{lead.name}</span> ({lead.email}), with the subject
                {' '}<span className="font-medium text-foreground">“{subject.trim()}”</span>. It cannot be taken back once it is sent.
              </p>
            </div>
            <div className="flex flex-wrap justify-end gap-2">
              <Button variant="outline" onClick={() => setChecking(false)}>Back to the email</Button>
              <Button autoFocus onClick={() => void send()}><Send aria-hidden />Yes, send it</Button>
            </div>
          </div>
        ) : (
          <DialogFooter>
            <Button variant="outline" onClick={() => onOpenChange(false)} disabled={busy}>Cancel</Button>
            <Button disabled={busy || !ready} onClick={() => setChecking(true)}>
              {busy ? <Loader2 className="animate-spin" aria-hidden /> : <Send aria-hidden />}Send email
            </Button>
          </DialogFooter>
        )}
      </DialogContent>
    </Dialog>
  );
};

export default LeadEmailDialog;
