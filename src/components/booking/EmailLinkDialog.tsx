// "Email this link": the person's booking link, sent from the app's own email
// system instead of their mail program. One window, three steps:
//
//   write    who it goes out from (always said), who it goes to (leads of
//            this workspace, and addresses typed by hand), the subject and the
//            message, and the first person's email as they will read it.
//   review   "Send to N people from <address>?" Nothing is sent before this
//            press. Who is left out (they asked not to be emailed, or an
//            earlier email bounced) is said here, by address.
//   done     how it went: sent, waiting for the sending hours, left out.
//
// A few people (SHARE_AT_ONCE_MAX) get an email of their own at once, through
// the same steps as an email from a lead's page: the CRM mailbox, the lead's
// timeline, the answer in the CRM inbox. More people is a campaign: the window
// hands the words and the people to the Email page, which has its own
// mailboxes, unsubscribe link, limits and approval. Nothing is sent by handing
// over.
//
// What somebody types here is a stranger's data: it is checked as an address
// and only ever shown as plain text.
//
// No motion of its own: it is the app's standard window.
import React, { useEffect, useId, useMemo, useState } from 'react';
import { Check, Copy, Loader2, Search, Send, X } from 'lucide-react';
import { Link, useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { FromMailboxField } from '@/components/crmHub/email/FromMailboxField';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { useOrganization } from '@/context/OrganizationContext';
import { useCredits } from '@/hooks/useCredits';
import { usePartOpen } from '@/hooks/usePartOpen';
import { canSendFrom, fromWords, leadsFrom, peopleWords, searchLeads, shareFrom, sharePeople, type ShareFrom, type ShareLead } from '@/lib/bookingShare';
import type { CrmEmailView } from '@/lib/crmEmail';
import { publicMessage } from '@/lib/publicError';
import { errorSentence } from '@/services/automation/client';
import {
  CAMPAIGN_HAND_OVER, campaignHandOver, checkBookingLink, sendBookingLink, type ShareCheck, type ShareResult, type ShareSender,
} from '@/services/bookingShare';
import { listCompanies } from '@/services/supabase/crmHub/companies';
import { listContacts } from '@/services/supabase/crmHub/contacts';
import {
  SHARE_BODY_MAX, SHARE_SUBJECT_MAX, defaultShareEmail, fillShare, leftOutWords, readAddresses, shareProblem,
} from '../../../api/_booking/shared/share';

export const EMAIL_SETTINGS_PATH = '/crm/settings?section=email';

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  workspaceId: string;
  organizationId: string | null;
  /** The page's title, for the subject the window starts with. */
  title: string;
  /** Who the meeting is with, for the email's last line. */
  hostName: string;
  /** The link as the page shows it, for copying when the email cannot be sent. */
  link: string;
  /** What the server says about the sender and the person's rights; null when it could not be asked. */
  sender: ShareSender | null;
  /** The CRM's mailboxes of the workspace; null until known. */
  mailboxes: CrmEmailView | null;
  /** After a send: the Activity tab has a new line. */
  onSent?: () => void;
}

/** Where an answer goes, in one sentence. */
export function answersWords(from: ShareFrom): string {
  if (from.kind === 'mailbox') return 'Answers come back to that mailbox, and to the CRM inbox when it reads replies.';
  if (from.kind === 'app') return from.replyTo ? `Answers go to ${from.replyTo}.` : 'Answers to this address are not read.';
  return '';
}

/** The line that says which address the emails go out from: in the Share box, always; and at the top of the window. */
export const FromLine: React.FC<{ from: ShareFrom; className?: string }> = ({ from, className }) => {
  if (from.kind === 'unknown') return <p className={className}>Checking which address your emails go out from…</p>;
  if (from.kind === 'none') {
    return (
      <p className={className}>
        Emails cannot be sent from here yet: no mailbox is connected. Connect one in{' '}
        <Link to={EMAIL_SETTINGS_PATH} className="font-medium text-foreground underline underline-offset-2">CRM, Settings, Email</Link>.
      </p>
    );
  }
  if (from.kind === 'mailbox') {
    return (
      <p className={className}>
        Emails go out from <span className="break-all font-medium text-foreground">{fromWords(from)}</span> · your workspace&rsquo;s CRM mailbox.
      </p>
    );
  }
  return (
    <p className={className}>
      No CRM mailbox is connected, so emails go out from TaskCalendar&rsquo;s own address:{' '}
      <span className="break-all font-medium text-foreground">{fromWords(from)}</span>. {answersWords(from)} To send from your own address, connect a mailbox in{' '}
      <Link to={EMAIL_SETTINGS_PATH} className="font-medium text-foreground underline underline-offset-2">CRM, Settings, Email</Link>.
    </p>
  );
};

const HINT = 'text-xs text-muted-foreground';

export const EmailLinkDialog: React.FC<Props> = ({ open, onOpenChange, workspaceId, organizationId, title, hostName, link, sender, mailboxes, onSent }) => {
  const id = useId();
  const navigate = useNavigate();
  const { canAccessPage } = useOrganization();
  const partOpen = usePartOpen();
  const { credits } = useCredits();
  // The bulk system is the Email page: a campaign is offered only to somebody who has it.
  const canCampaign = (typeof canAccessPage !== 'function' || canAccessPage('email')) && partOpen('email_campaigns');
  // Emailing leads needs what the Email button of a lead needs. The server says the same.
  const mayEmail = Boolean(sender?.canEmail) && partOpen('crm_lead_email');
  const mayPick = Boolean(sender?.canPickLeads) && (typeof canAccessPage !== 'function' || canAccessPage('crm'));
  const atOnce = sender?.atOnce ?? 20;
  const ownLink = sender?.link ?? null;

  const [fromMailbox, setFromMailbox] = useState('');
  const from = shareFrom(sender, mailboxes, fromMailbox);

  const [email, setEmail] = useState(() => defaultShareEmail(title, hostName));
  // A new email each time the window opens untouched; what was typed is kept when it is closed by mistake.
  const [touched, setTouched] = useState(false);
  useEffect(() => {
    if (open && !touched) setEmail(defaultShareEmail(title, hostName));
  }, [open, touched, title, hostName]);

  // The leads of this workspace, read once when the window opens (the database shows a person only the leads they may see).
  const [leads, setLeads] = useState<ShareLead[] | null>(null);
  const [leadsProblem, setLeadsProblem] = useState<string | null>(null);
  useEffect(() => {
    if (!open || !mayEmail || !mayPick || !organizationId) return;
    let live = true;
    setLeadsProblem(null);
    void Promise.all([
      listContacts(organizationId, { workspaceId, kind: 'leads' }),
      // The company's name is only for finding somebody: without it the list still works.
      listCompanies(organizationId, { workspaceId }).catch(() => []),
    ])
      .then(([contacts, companies]) => { if (live) setLeads(leadsFrom(contacts, companies)); })
      .catch((error) => { if (live) setLeadsProblem(publicMessage(error, 'Your leads could not be loaded. You can still type addresses.')); });
    return () => { live = false; };
  }, [open, mayEmail, mayPick, organizationId, workspaceId]);

  const [search, setSearch] = useState('');
  const [picked, setPicked] = useState<ShareLead[]>([]);
  const [typed, setTyped] = useState('');
  const found = useMemo(() => (search.trim() ? searchLeads(leads ?? [], search) : []), [leads, search]);
  const read = useMemo(() => readAddresses(typed), [typed]);
  const people = useMemo(() => sharePeople(picked, read.emails, leads ?? []), [picked, read.emails, leads]);
  const toggle = (lead: ShareLead) => {
    setPicked((old) => (old.some((l) => l.id === lead.id) ? old.filter((l) => l.id !== lead.id) : [...old, lead]));
  };

  const [step, setStep] = useState<'write' | 'review' | 'done'>('write');
  // Another workspace: other leads, another sender. Nothing chosen for the one before is kept.
  useEffect(() => {
    setPicked([]); setTyped(''); setSearch(''); setLeads(null); setFromMailbox(''); setStep('write'); setTouched(false);
  }, [workspaceId]);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [check, setCheck] = useState<ShareCheck | null>(null);
  const [result, setResult] = useState<ShareResult | null>(null);

  const wrong = shareProblem(email.subject, email.body);
  const first = people[0] ?? null;
  const filled = (text: string, who: typeof first) => fillShare(text, { firstName: who?.lead?.firstName ?? '', link: ownLink ?? link });

  // After the check: who really gets it.
  const out = new Set((check?.leftOut ?? []).map((l) => l.email));
  const going = people.filter((p) => !out.has(p.email));
  const tooMany = going.length > atOnce;
  const strangers = going.filter((p) => !p.lead).length;

  // A campaign has its own sender on the Email page: only the few that go at once need the CRM's sender to be known.
  const canReview = !wrong && people.length > 0 && (canSendFrom(from) || people.length > atOnce);

  const review = async () => {
    if (!canReview) return;
    setBusy(true);
    setProblem(null);
    try {
      setCheck(await checkBookingLink(workspaceId, people.map((p) => p.email)));
      setStep('review');
    } catch (error) {
      setProblem(errorSentence(error));
    } finally {
      setBusy(false);
    }
  };

  const send = async () => {
    if (busy || tooMany || going.length === 0 || !canSendFrom(from)) return;
    setBusy(true);
    setProblem(null);
    try {
      const sent = await sendBookingLink(workspaceId, {
        subject: email.subject.trim(),
        body: email.body.trim(),
        leadIds: going.flatMap((p) => (p.lead ? [p.lead.id] : [])),
        emails: going.flatMap((p) => (p.lead ? [] : [p.email])),
        // The mailbox the window showed: the server uses that one, or refuses.
        ...(from.kind === 'mailbox' ? { fromMailbox: from.id } : {}),
      });
      setResult(sent);
      setStep('done');
      if (sent.sent + sent.queued > 0) onSent?.();
    } catch (error) {
      setProblem(errorSentence(error));
    } finally {
      setBusy(false);
    }
  };

  /** More people than go at once: the same words and people, handed to the Email page for its usual review. Nothing is sent here. */
  const asCampaign = () => {
    const handOver = campaignHandOver(email, going.map((p) => ({ email: p.email, firstName: p.lead?.firstName, lastName: p.lead?.lastName, contactId: p.lead?.id })));
    onOpenChange(false);
    navigate('/email?tab=campaigns', { state: { [CAMPAIGN_HAND_OVER]: handOver } });
  };

  const close = () => {
    if (busy) return;
    onOpenChange(false);
    if (step === 'done') {
      // It went: the next time is a new email to other people.
      setStep('write'); setResult(null); setCheck(null); setPicked([]); setTyped(''); setSearch(''); setTouched(false);
    }
  };

  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(link);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      toast.message('Your booking link', { description: link, duration: 60_000 });
    }
  };

  // Why the email cannot be sent from here at all: said plainly, with the link to copy instead.
  const closedWhy = !sender
    ? 'The link cannot be emailed from here right now. Copy it and send it yourself.'
    : !mayEmail
      ? 'Emailing leads is switched off for you. Copy the link and send it yourself, or ask the owner of your team.'
      : !ownLink
        ? 'Your booking page is off. Switch it on and save it before you send the link.'
        : null;

  const campaignCost = credits && !credits.unlimited ? (credits.costs.email_sent ?? 0.1) : null;

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!next) close(); }}>
      <DialogContent className="max-h-[90vh] max-w-2xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Email your booking link</DialogTitle>
          <DialogDescription>Each person gets an email of their own. Nobody sees who else got it, and nothing is sent until you say yes.</DialogDescription>
        </DialogHeader>

        {closedWhy ? (
          <>
            <p role="status" className="rounded-lg border border-border bg-muted/40 p-3 text-sm text-foreground">{closedWhy}</p>
            <DialogFooter>
              <Button variant="outline" onClick={close}>Close</Button>
              <Button onClick={() => void copy()}>{copied ? <Check aria-hidden /> : <Copy aria-hidden />}{copied ? 'Copied' : 'Copy link'}</Button>
            </DialogFooter>
          </>
        ) : step === 'done' && result ? (
          <>
            <div role="status" className="flex flex-col gap-2 rounded-lg border border-border bg-muted/40 p-3 text-sm">
              {result.sent > 0 && (
                <p className="font-medium text-foreground">
                  Sent to {peopleWords(result.sent)}{canSendFrom(from) ? <> from <span className="break-all">{from.address}</span></> : null}.
                </p>
              )}
              {result.queued > 0 && <p className="text-foreground">{peopleWords(result.queued)} will get it later. {result.when}</p>}
              {result.sent + result.queued === 0 && <p className="font-medium text-foreground">Nothing was sent.</p>}
              {result.notSent > 0 && <p role="alert" className="text-destructive">Not sent to {peopleWords(result.notSent)}. {result.problem}</p>}
              {result.leftOut.length > 0 && (
                <p className="break-words text-muted-foreground">
                  {leftOutWords(result.leftOut.map((l) => l.why))}{result.leftOut.some((l) => l.email) ? `: ${result.leftOut.map((l) => l.email).filter(Boolean).join(', ')}` : ''}
                </p>
              )}
              {result.sent + result.queued > 0 && <p className={HINT}>It is written in the Activity tab. Somebody who books is matched to their lead by the address.</p>}
            </div>
            <DialogFooter><Button onClick={close}>Close</Button></DialogFooter>
          </>
        ) : (
          <>
            <div className="flex flex-col gap-4">
              {/* From: always said, before anything is written. */}
              <section aria-label="From" className="flex flex-col gap-2 rounded-lg border border-border bg-muted/40 p-3">
                <FromLine from={from} className="text-pretty text-sm text-muted-foreground" />
                {from.kind === 'mailbox' && <p className={HINT}>{answersWords(from)}</p>}
                <FromMailboxField workspaceId={workspaceId} open={open} value={fromMailbox} onChange={setFromMailbox} disabled={busy || step === 'review'} />
              </section>

              {step === 'write' ? (
                <>
                  <section aria-label="To" className="flex flex-col gap-3">
                    <p className="text-sm font-medium text-foreground">To</p>
                    {mayPick && (
                      <div className="flex flex-col gap-2">
                        <Label htmlFor={`${id}-search`} className="text-xs font-normal text-muted-foreground">Leads of this workspace</Label>
                        <div className="relative">
                          <Search aria-hidden className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                          <Input id={`${id}-search`} className="pl-8" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search by name, company or email" autoComplete="off" />
                        </div>
                        {leadsProblem && <p role="alert" className="text-xs text-destructive">{leadsProblem}</p>}
                        {search.trim() && (
                          leads === null && !leadsProblem ? (
                            <p className={HINT}><Loader2 className="mr-1 inline h-3 w-3 animate-spin motion-reduce:animate-none" aria-hidden />Loading your leads…</p>
                          ) : found.length === 0 ? (
                            <p className={HINT}>No lead with an email address matches.</p>
                          ) : (
                            <ul aria-label="Leads found" className="max-h-44 divide-y divide-border overflow-y-auto rounded-md border border-border">
                              {found.map((lead) => {
                                const on = picked.some((l) => l.id === lead.id);
                                return (
                                  <li key={lead.id}>
                                    <label className="flex min-h-11 cursor-pointer items-center gap-3 px-3 py-1.5 text-sm hover:bg-accent/50">
                                      <input type="checkbox" className="h-4 w-4 shrink-0 accent-primary" checked={on} onChange={() => toggle(lead)} />
                                      <span className="min-w-0 flex-1">
                                        <span className="block truncate text-foreground">{lead.name}{lead.company ? ` · ${lead.company}` : ''}</span>
                                        <span className="block truncate text-xs text-muted-foreground">{lead.email}</span>
                                      </span>
                                    </label>
                                  </li>
                                );
                              })}
                            </ul>
                          )
                        )}
                        {picked.length > 0 && (
                          <ul aria-label="Leads chosen" className="flex flex-wrap gap-1.5">
                            {picked.map((lead) => (
                              <li key={lead.id} className="flex max-w-full items-center gap-1 rounded-full border border-border bg-background py-0.5 pl-2.5 pr-1 text-xs">
                                <span className="truncate">{lead.name}</span>
                                <button type="button" aria-label={`Remove ${lead.name}`} className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-muted-foreground hover:bg-accent hover:text-foreground" onClick={() => toggle(lead)}>
                                  <X className="h-3 w-3" aria-hidden />
                                </button>
                              </li>
                            ))}
                          </ul>
                        )}
                      </div>
                    )}
                    <div className="flex flex-col gap-1.5">
                      <Label htmlFor={`${id}-typed`} className="text-xs font-normal text-muted-foreground">{mayPick ? 'Or type or paste email addresses' : 'Type or paste email addresses'}</Label>
                      <Textarea
                        id={`${id}-typed`} rows={2} value={typed} onChange={(e) => setTyped(e.target.value)} spellCheck={false} autoCapitalize="none" autoCorrect="off"
                        placeholder={'elena@harbourdental.example, tom@okafor.example'} className="font-mono text-xs"
                      />
                      {(read.invalid.length > 0 || read.doubles > 0) && (
                        <p className="break-words text-xs text-muted-foreground">
                          {read.doubles > 0 && <>{read.doubles === 1 ? '1 double was' : `${read.doubles} doubles were`} taken out. </>}
                          {read.invalid.length > 0 && <span className="text-destructive">Not an email address, so left out: {read.invalid.join(', ')}</span>}
                        </p>
                      )}
                    </div>
                    <p role="status" className="text-sm font-medium text-foreground">
                      {people.length === 0 ? 'Nobody is chosen yet.' : `${peopleWords(people.length)} chosen`}
                      {people.length > atOnce && <span className="font-normal text-muted-foreground"> · more than {atOnce}: this goes as a campaign</span>}
                    </p>
                  </section>

                  <section aria-label="The email" className="flex flex-col gap-3">
                    <div className="flex flex-col gap-1.5">
                      <Label htmlFor={`${id}-subject`}>Subject</Label>
                      <Input id={`${id}-subject`} maxLength={SHARE_SUBJECT_MAX} value={email.subject} onChange={(e) => { setTouched(true); setEmail((old) => ({ ...old, subject: e.target.value })); }} />
                    </div>
                    <div className="flex flex-col gap-1.5">
                      <Label htmlFor={`${id}-body`}>Message</Label>
                      <Textarea id={`${id}-body`} rows={8} maxLength={SHARE_BODY_MAX + 500} value={email.body} onChange={(e) => { setTouched(true); setEmail((old) => ({ ...old, body: e.target.value })); }} />
                      <p className={HINT}>
                        <code className="rounded bg-muted px-1 py-px text-foreground">{'{{booking_link}}'}</code> becomes your booking link.{' '}
                        <code className="rounded bg-muted px-1 py-px text-foreground">{'{{first_name}}'}</code> becomes the lead&rsquo;s first name; for somebody whose name is not known it is left out.
                      </p>
                      {wrong && (email.subject.trim() || email.body.trim()) && <p role="alert" className="text-xs text-destructive">{wrong}</p>}
                    </div>
                  </section>

                  {!wrong && (
                    <section aria-label="Preview" className="flex flex-col gap-1.5">
                      <p className="text-sm font-medium text-foreground">Preview{first ? <span className="font-normal text-muted-foreground"> · as {first.lead?.name ?? first.email} reads it</span> : null}</p>
                      {/* Plain text: a name or an address is never read as a page. */}
                      <div className="rounded-md border border-border bg-background p-3 text-sm">
                        <p className="break-words font-medium text-foreground">{filled(email.subject, first)}</p>
                        <p className="mt-2 whitespace-pre-wrap break-words text-muted-foreground">{filled(email.body, first)}</p>
                      </div>
                    </section>
                  )}
                </>
              ) : (
                <section role="alertdialog" aria-labelledby={`${id}-yes`} className="flex flex-col gap-2 rounded-lg border border-primary/40 bg-primary/5 p-3">
                  {going.length === 0 ? (
                    <h3 id={`${id}-yes`} className="text-sm font-semibold text-foreground">Nobody is left to email.</h3>
                  ) : tooMany ? (
                    <>
                      <h3 id={`${id}-yes`} className="text-sm font-semibold text-foreground">{peopleWords(going.length)} is more than {atOnce} at once: send it as a campaign</h3>
                      {canCampaign ? (
                        <>
                          <p className="text-pretty text-sm text-muted-foreground">
                            The Email page sends it a few at a time, with an unsubscribe link and its daily limits. It goes out from the mailboxes of the Email page,
                            not from the CRM mailbox: you see and choose the sender there. Nothing is sent now: you review the campaign on the Email page and send it there.
                          </p>
                          {campaignCost !== null && (
                            <p className="text-sm text-foreground">
                              A campaign uses credits: {campaignCost} for each email sent, about {Math.round(going.length * campaignCost * 10) / 10} for {peopleWords(going.length)}.
                            </p>
                          )}
                        </>
                      ) : (
                        <p className="text-pretty text-sm text-muted-foreground">
                          A campaign is sent from the Email page, which is not open for you. Go back and choose {atOnce} people or fewer, or ask the owner of your team.
                        </p>
                      )}
                    </>
                  ) : (
                    <>
                      <h3 id={`${id}-yes`} className="text-sm font-semibold text-foreground">
                        Send to {peopleWords(going.length)} from <span className="break-all">{canSendFrom(from) ? from.address : ''}</span>?
                      </h3>
                      <p className="text-pretty text-sm text-muted-foreground">
                        With the subject <span className="font-medium text-foreground">“{filled(email.subject, going[0])}”</span>. Each person gets an email of their own. It cannot be taken back once it is sent.
                      </p>
                      {(going.length > 1 || strangers > 0) && <p className={HINT}>A line that says how to stop these emails is added at the end.</p>}
                      {check && !check.now && (
                        <p role="status" className="text-sm font-medium text-foreground">
                          {check.when}{strangers > 0 ? ` ${strangers === 1 ? '1 person is' : `${strangers} people are`} not a lead yet: an email to them cannot wait and is not sent now.` : ''}
                        </p>
                      )}
                      {credits?.enforced && !credits.unlimited && <p className={HINT}>These emails use no credits.</p>}
                    </>
                  )}
                  {(check?.leftOut.length ?? 0) > 0 && (
                    <p className="break-words text-sm text-muted-foreground">
                      {leftOutWords((check?.leftOut ?? []).map((l) => l.why))}: {(check?.leftOut ?? []).map((l) => l.email).join(', ')}
                    </p>
                  )}
                </section>
              )}
              {problem && <p role="alert" className="text-sm text-destructive">{problem}</p>}
            </div>

            {step === 'write' ? (
              <DialogFooter>
                <Button variant="outline" onClick={close} disabled={busy}>Cancel</Button>
                <Button disabled={busy || !canReview} onClick={() => void review()}>
                  {busy ? <Loader2 className="animate-spin motion-reduce:animate-none" aria-hidden /> : <Send aria-hidden />}Review and send
                </Button>
              </DialogFooter>
            ) : (
              <DialogFooter>
                <Button variant="outline" onClick={() => { setStep('write'); setProblem(null); }} disabled={busy}>Back to the email</Button>
                {going.length > 0 && tooMany && canCampaign && <Button onClick={asCampaign}>Send as a campaign</Button>}
                {going.length > 0 && !tooMany && (
                  <Button autoFocus disabled={busy || !canSendFrom(from)} onClick={() => void send()}>
                    {busy ? <Loader2 className="animate-spin motion-reduce:animate-none" aria-hidden /> : <Send aria-hidden />}Yes, send to {peopleWords(going.length)}
                  </Button>
                )}
              </DialogFooter>
            )}
          </>
        )}
      </DialogContent>
    </Dialog>
  );
};

export default EmailLinkDialog;
