// Write an email to a lead without leaving the lead's page. It is sent from
// the CRM's own mailbox (the one chosen in From, else the default) to the
// lead's address, and shows on the lead's timeline with the words that were
// sent. Outside the company's sending hours, or over the day's limit, it
// waits, and the confirm step says when it goes. Its answer shows in the CRM
// inbox and on the timeline when that mailbox's replies are read (`tracked`).
//
// The same window writes to a company (`to="company"`): to the company's own
// address, shown on the company's timeline. That one goes at once or not at
// all (the line of waiting emails holds emails to leads only), and its answer
// goes to the mailbox it was sent from.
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
import { FromMailboxField } from './email/FromMailboxField';
import type { LanguageCode } from '../../../api/_automation/shared/drafts';

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  workspaceId: string;
  /** Who it is written to: the lead, or the company (then `id`, `name` and `email` are the company's). */
  lead: {
    id: string; name: string; email: string; companyName?: string | null;
    /** The language set on the lead (migration 280): Write with AI then writes in it. Nothing: the same as ours. */
    language?: LanguageCode | null;
  };
  /** A lead (the default) or a company. */
  to?: 'lead' | 'company';
  /** Called after the email went out, so the timeline can be read again. */
  onSent?: () => void;
}

export const SUBJECT_MAX = 200;
export const BODY_MAX = 20000;

/** What the server answers: who it went to, whether the answer will show in the CRM inbox, and when it goes if it waits. */
export type LeadEmailSent = { sentTo: string; tracked?: boolean; queued?: boolean; at?: string; when?: string };

/** Emails one lead. The server reads the lead's address itself; only the subject, the words and the From choice go along. */
export const sendLeadEmail = (workspaceId: string, leadId: string, input: { subject: string; body: string; fromMailbox?: string }): Promise<LeadEmailSent> =>
  automationClient(workspaceId).call<LeadEmailSent>(`leads/${encodeURIComponent(leadId)}/email`, input);

/** Emails one company. The server reads the company's address itself. */
export const sendCompanyEmail = (workspaceId: string, companyId: string, input: { subject: string; body: string; fromMailbox?: string }): Promise<LeadEmailSent> =>
  automationClient(workspaceId).call<LeadEmailSent>(`companies/${encodeURIComponent(companyId)}/email`, input);

export const COMPANY_CANNOT_WAIT = 'It cannot be sent now: it is outside your sending hours or over today’s limit, and an email to a company does not wait.';

/** When an email to a lead would go now: the sentence the confirm step shows. */
export const leadEmailPlan = (workspaceId: string): Promise<{ now: boolean; at?: string; sentence: string }> =>
  automationClient(workspaceId).call('crm-email/plan');

export const LeadEmailDialog: React.FC<Props> = ({ open, onOpenChange, workspaceId, lead, to = 'lead', onSent }) => {
  const id = useId();
  const company = to === 'company';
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
    // A company has no first name: it is greeted by its own name.
    first_name: company ? lead.name : (lead.name.split(' ')[0] ?? ''),
    name: lead.name,
    lead_company: company ? lead.name : (lead.companyName ?? ''),
    company: ours,
  };
  const [email, setEmail] = useState<ComposedEmail>(() => ({ subject: '', body: '' }));
  const subject = email.subject;
  const body = email.body;
  const [busy, setBusy] = useState(false);
  /** The check before sending: who it goes to and the subject, with "Yes, send it". Nothing goes out without it. */
  const [checking, setChecking] = useState(false);
  /** The CRM mailbox chosen in From ('' : the default one). */
  const [fromMailbox, setFromMailbox] = useState('');
  /** When it would go, said in the check: null while it is being asked. */
  const [when, setWhen] = useState<string | null>(null);
  /** An email to a company that cannot go now: it does not wait, so "Yes, send it" is off. */
  const [cannotGo, setCannotGo] = useState(false);

  const check = () => {
    setChecking(true);
    setWhen(null);
    setCannotGo(false);
    leadEmailPlan(workspaceId)
      .then((plan) => {
        if (company && !plan.now) { setCannotGo(true); setWhen(COMPANY_CANNOT_WAIT); return; }
        setWhen(plan.now ? '' : plan.sentence);
      })
      // Not known: the server still holds it to the hours when it is sent.
      .catch(() => setWhen(''));
  };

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
      const post = company ? sendCompanyEmail : sendLeadEmail;
      const sent = await post(workspaceId, lead.id, { subject: subject.trim(), body: body.trim(), ...(fromMailbox ? { fromMailbox } : {}) });
      if (sent.queued) toast.success(`The email to ${sent.sentTo} waits. ${sent.when ?? ''}`.trim());
      else if (company) toast.success(`Email sent to ${sent.sentTo}.`);
      else if (sent.tracked === false) toast.success(`Email sent to ${sent.sentTo}.`, { description: 'Their answer will go to your own mailbox, not the CRM inbox.' });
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
            To {lead.email}. It is sent from your connected mailbox, as you write it, and shows on this {company ? 'company' : 'lead'}&rsquo;s timeline.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <FromMailboxField workspaceId={workspaceId} open={open} value={fromMailbox} onChange={setFromMailbox} disabled={busy || checking} />
          <EmailComposer
            kind="lead" workspaceId={workspaceId} values={values} value={email} onChange={setEmail} disabled={busy || checking}
            // A lead's own language; a company has none.
            language={company ? null : lead.language}
          />
          {body.length > BODY_MAX && <p role="alert" className="text-xs text-destructive">This is too long for one email. Shorten it a little.</p>}
          <p className="text-xs text-muted-foreground">
            {company
              ? 'Their answer goes to the mailbox it is sent from.'
              : <>Their answer shows in the CRM inbox and on this lead&rsquo;s timeline when your CRM mailbox reads replies (CRM Settings → Email).</>}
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
              {when && <p role="status" className="text-sm font-medium text-foreground">{when}</p>}
            </div>
            <div className="flex flex-wrap justify-end gap-2">
              <Button variant="outline" onClick={() => setChecking(false)}>Back to the email</Button>
              <Button autoFocus disabled={cannotGo} onClick={() => void send()}><Send aria-hidden />Yes, send it</Button>
            </div>
          </div>
        ) : (
          <DialogFooter>
            <Button variant="outline" onClick={() => onOpenChange(false)} disabled={busy}>Cancel</Button>
            <Button disabled={busy || !ready} onClick={check}>
              {busy ? <Loader2 className="animate-spin" aria-hidden /> : <Send aria-hidden />}Send email
            </Button>
          </DialogFooter>
        )}
      </DialogContent>
    </Dialog>
  );
};

export default LeadEmailDialog;
