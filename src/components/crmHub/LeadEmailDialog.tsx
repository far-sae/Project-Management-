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
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  workspaceId: string;
  lead: { id: string; name: string; email: string };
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
  const [subject, setSubject] = useState('');
  const [body, setBody] = useState('');
  const [busy, setBusy] = useState(false);
  /** The check before sending: who it goes to and the subject, with "Yes, send it". Nothing goes out without it. */
  const [checking, setChecking] = useState(false);

  // A fresh email each time it opens for another lead. Closing by mistake does not lose what was typed.
  useEffect(() => { setSubject(''); setBody(''); setChecking(false); }, [lead.id]);

  const ready = Boolean(subject.trim() && body.trim()) && body.length <= BODY_MAX;

  const send = async () => {
    if (!ready) return;
    setChecking(false);
    setBusy(true);
    try {
      const sent = await sendLeadEmail(workspaceId, lead.id, { subject: subject.trim(), body: body.trim() });
      if (sent.tracked === false) toast.success(`Email sent to ${sent.sentTo}.`, { description: 'Their answer will go to your own mailbox, not the CRM inbox.' });
      else toast.success(`Email sent to ${sent.sentTo}.`);
      setSubject('');
      setBody('');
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
          <div className="space-y-1.5">
            <Label htmlFor={`${id}-subject`}>Subject</Label>
            <Input id={`${id}-subject`} maxLength={SUBJECT_MAX} value={subject} disabled={busy || checking} onChange={(e) => setSubject(e.target.value)} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor={`${id}-body`}>Message</Label>
            <Textarea
              id={`${id}-body`} rows={10} value={body} disabled={busy || checking} onChange={(e) => setBody(e.target.value)}
              className="min-h-[14rem] resize-y" placeholder={`Hello ${lead.name.split(' ')[0] || ''},`}
            />
            {body.length > BODY_MAX && <p role="alert" className="text-xs text-destructive">This is too long for one email. Shorten it a little.</p>}
          </div>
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
