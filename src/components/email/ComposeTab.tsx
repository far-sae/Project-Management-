import { publicMessage } from '@/lib/publicError';
import React, { useEffect, useMemo, useState } from 'react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from '@/components/ui/select';
import { Loader2, Send, SendHorizonal, Info } from 'lucide-react';
import { toast } from 'sonner';
import { useAuth } from '@/context/AuthContext';
import {
  listAccounts, listMailboxStatus, listSuppressions, createCampaign, getEmailSettings, mailboxesTakeTurns,
  queueRecipients, setCampaignStatus,
} from '@/services/supabase/email';
import type {
  EmailAccount, EmailSettings, EmailSuppression, EmailTemplate, MailboxHealth, SendWindow,
} from '@/lib/email/types';

/**
 * The window used for the estimate before the organisation's own settings
 * arrive, and when it has none.
 *
 * Mirrors migration 156's column defaults, which is what the worker falls back
 * to for an organisation with no settings row — so the estimate agrees with
 * the sender in that case too.
 */
const DEFAULT_WINDOW_FOR_ESTIMATE: SendWindow = {
  enabled: true,
  startHour: 8,
  endHour: 18,
  days: [1, 2, 3, 4, 5],
  timezone: 'UTC',
};
import { campaignSender, isUsable, likelyPooledMailbox, pooledSendingSentence } from '@/lib/email/mailboxPool';
import { verifyAccount } from './verifyAccount';
import { testDraftFor } from '@/lib/email/testDraft';
import { AudiencePicker, type AudienceSelection } from './AudiencePicker';
import { useMyBookingLink } from '@/hooks/useMyBookingLink';
import type { Recipient } from '@/services/supabase/email';
import type { CampaignHandOver } from '@/services/bookingShare';
import { withBookingField, withBookingLink } from '@/lib/email/bookingLink';
import { RichTextEditor } from './RichTextEditor';
import { LaunchReview } from './LaunchReview';
import { launchEstimate } from '@/lib/email/launchEstimate';
import { isWithinSendWindow } from '@/lib/email/sendWindow';

interface ComposeTabProps {
  orgId: string;
  workspaceId: string | null;
  isAdmin: boolean;
  onSent: () => void;
  /** Back to the campaign list without sending. */
  onCancel: () => void;
  /**
   * A template whose wording should be loaded into the form, or null.
   *
   * Cleared by `onTemplateLoaded` the moment it is applied, so that picking
   * the same template a second time is a change this component can see — and
   * so that coming back to this tab later never silently overwrites what the
   * person has since typed.
   */
  pendingTemplate: EmailTemplate | null;
  onTemplateLoaded: () => void;
  /**
   * An email another page handed over (the Booking page's "Send as a
   * campaign"): its words and its people. The form opens with them, and they
   * are sent only by the usual review below. Read once, when the form opens.
   */
  handOver?: CampaignHandOver | null;
}

/**
 * The sending-account select's value for "use the whole pool", i.e. a
 * campaign whose `account_id` is null. A sentinel rather than the empty
 * string because Radix's Select reserves `''` for "nothing chosen" and
 * refuses it as an item value.
 *
 * This is the default: migration 156 made `email_campaigns.account_id`
 * nullable precisely so a campaign could rotate across the pool, and nothing
 * else in the product ever produces a null, so without this option the pool,
 * the rotation and the per-mailbox warmup ramp would never apply to a real
 * campaign at all.
 */
const WHOLE_POOL = '__whole_pool__';

/**
 * `templateId` is where the wording was copied FROM, and nothing more: the
 * subject and body beside it are what actually gets sent, so a template edited
 * after this campaign is created cannot rewrite it.
 */
const EMPTY_FORM = {
  name: '', accountId: WHOLE_POOL, subject: '', bodyHtml: '',
  templateId: null as string | null,
  // For a campaign that goes out through all mailboxes: one name and one reply address for all of them.
  senderName: '', replyTo: '',
};

/** No audience until somebody picks one — see AudiencePicker on why. */
const EMPTY_AUDIENCE: AudienceSelection = {
  mode: 'contacts', recipients: [], sendableCount: 0, csvColumns: [],
};

export const ComposeTab: React.FC<ComposeTabProps> = ({
  orgId, workspaceId, isAdmin, onSent, onCancel, pendingTemplate, onTemplateLoaded, handOver,
}) => {
  const { user } = useAuth();
  // The people another page handed over, until this campaign is sent or another audience is chosen.
  const [given, setGiven] = useState<Recipient[]>(() => handOver?.recipients ?? []);
  const [accounts, setAccounts] = useState<EmailAccount[]>([]);
  // Pool health, which is a different question from "did the credentials ever
  // verify": a mailbox struck out of rotation still has status 'active'.
  const [mailboxes, setMailboxes] = useState<MailboxHealth[]>([]);
  const [suppressions, setSuppressions] = useState<EmailSuppression[]>([]);
  const [form, setForm] = useState(() => (handOver ? { ...EMPTY_FORM, name: handOver.name, subject: handOver.subject, bodyHtml: handOver.bodyHtml } : EMPTY_FORM));

  const [chosenAudience, setAudience] = useState<AudienceSelection>(EMPTY_AUDIENCE);
  // {{booking_link}}: the sender's own booking link, carried by every recipient like a first name is.
  // Somebody with no booking page has none: the word is then not offered.
  const bookingLink = useMyBookingLink(workspaceId);
  const audience = useMemo(
    () => (bookingLink ? { ...chosenAudience, recipients: withBookingLink(chosenAudience.recipients, bookingLink) } : chosenAudience),
    [chosenAudience, bookingLink],
  );
  /**
   * Bumped after a successful send so the picker remounts and forgets what
   * was chosen. Clearing the audience is the one part of `resetForm` this
   * component cannot do by setting its own state, and leaving a sent
   * campaign's recipients selected under a blank subject line is an invitation
   * to send to them twice.
   */
  const [audienceKey, setAudienceKey] = useState(0);

  const [reviewing, setReviewing] = useState(false);
  /** The pool's health, for the "when will this finish" estimate. */
  const [poolHealth, setPoolHealth] = useState<MailboxHealth[]>([]);
  const [settings, setSettings] = useState<EmailSettings | null>(null);
  const [scheduleMode, setScheduleMode] = useState<'now' | 'schedule'>('now');
  const [scheduledAt, setScheduledAt] = useState('');
  const [sending, setSending] = useState(false);
  const [testSending, setTestSending] = useState(false);
  // Whether a campaign for "all mailboxes" is really shared out over them on this database (216), or given one (168).
  const [takesTurns, setTakesTurns] = useState(false);

  useEffect(() => {
    if (!orgId) return;
    listAccounts(orgId, workspaceId)
      .then(setAccounts)
      .catch((err) => toast.error(publicMessage(err, 'Failed to load sending accounts')));
    listMailboxStatus(orgId, workspaceId)
      .then(setMailboxes)
      .catch((err) => toast.error(publicMessage(err, 'Failed to load mailbox health')));
    // Whole rows, not just addresses: the picker has to say WHY each excluded
    // person is excluded, and the reason only exists on the row.
    listSuppressions(orgId)
      .then(setSuppressions)
      .catch((err) => toast.error(publicMessage(err, 'Failed to load suppression list')));
    // Both only annotate the review, so a failure is swallowed rather than
    // shown: an estimate nobody can read is not worth an error somebody
    // cannot act on.
    listMailboxStatus(orgId, workspaceId).then(setPoolHealth).catch(() => setPoolHealth([]));
    getEmailSettings(orgId).then(setSettings).catch(() => setSettings(null));
    mailboxesTakeTurns().then(setTakesTurns).catch(() => setTakesTurns(false));
  }, [orgId, workspaceId]);

  // Copies the template's wording in and records which template it came from.
  // A copy, not a link: from here on the campaign carries this text, so the
  // person is free to rewrite any of it and editing the template later changes
  // nothing that has already been composed or sent. The campaign name is only
  // filled in when it is still blank, because it is the one field somebody may
  // already have typed before reaching for a template.
  useEffect(() => {
    if (!pendingTemplate) return;
    setForm((f) => ({
      ...f,
      name: f.name.trim() ? f.name : pendingTemplate.name,
      subject: pendingTemplate.subject,
      bodyHtml: pendingTemplate.bodyHtml,
      templateId: pendingTemplate.id,
    }));
    onTemplateLoaded();
    toast.success(`Loaded "${pendingTemplate.name}" — edit it freely, the template is untouched`);
  }, [pendingTemplate, onTemplateLoaded]);

  const mergeFields = useMemo(() => {
    // What contactsForCampaign actually puts in each recipient's merge data.
    // `pain_point` and the group's `angle` are why phase 5 exists: a cold
    // email that names the problem and leads with the angle for that segment
    // is the difference between outreach and a mailshot. They are offered only
    // for contact-sourced recipients, because a pasted list or a CSV has
    // neither — and offering a placeholder that resolves to nothing is how a
    // message goes out with a gap where a sentence should be.
    const contactFields = [
      'first_name', 'last_name', 'full_name', 'email',
      'job_title', 'pain_point', 'angle', 'group_name',
    ];
    if (audience.mode === 'csv') {
      const base = ['first_name', 'last_name', 'full_name', 'email'];
      return withBookingField([...base, ...audience.csvColumns.filter((c) => !base.includes(c))], bookingLink);
    }
    if (audience.mode === 'paste') return withBookingField(['email'], bookingLink);
    // What the Booking page hands over with each person.
    if (audience.mode === 'given') return withBookingField(['first_name', 'full_name', 'email'], bookingLink);
    return withBookingField(contactFields, bookingLink);
  }, [audience.mode, audience.csvColumns, bookingLink]);

  const activeAccounts = accounts.filter((a) => a.status === 'active');
  const usesPool = form.accountId === WHOLE_POOL;
  // Null whenever the pool is chosen: there is no one mailbox to name, and
  // everything that needs a specific one (the test send) must see that.
  const selectedAccount = usesPool
    ? null
    : (accounts.find((a) => a.id === form.accountId) ?? null);

  // Credential status alone is not usability. A mailbox struck out of rotation
  // by three consecutive failures keeps status 'active' while `is_active` goes
  // false and `paused_reason` fills in — so a pool with every mailbox paused
  // still counted as having active accounts, and the campaign was created to
  // sit queued behind nothing that could ever claim it. `isUsable` asks the
  // question that matters: is anything in rotation? Today's allowance is
  // deliberately not part of it — a pool that has sent its quota resumes at
  // midnight, and queueing for that is exactly right.
  const usableIds = useMemo(
    () => new Set(mailboxes.filter(isUsable).map((m) => m.id)),
    [mailboxes],
  );

  // Before 216 "all mailboxes" does not rotate: the database gives the campaign one mailbox when it starts.
  const likelyMailbox = useMemo(() => likelyPooledMailbox(mailboxes.filter(isUsable)), [mailboxes]);
  const sharedOut = usesPool && takesTurns;
  // One name and one reply address for every mailbox that sends it; only for a campaign that is shared out.
  const sender = useMemo(
    () => (sharedOut ? campaignSender({ senderName: form.senderName, replyTo: form.replyTo }) : { senderName: null, replyTo: null, problem: null }),
    [sharedOut, form.senderName, form.replyTo],
  );

  const canSendFrom = usesPool
    ? usableIds.size > 0
    : !!selectedAccount && usableIds.has(selectedAccount.id);

  const noneUsable = activeAccounts.length === 0
    ? 'No verified mailbox to send from — add one on the Accounts tab first.'
    : 'Every mailbox is paused or needs re-verifying, so nothing would go out. '
      + 'Fix one on the Accounts tab first.';

  const sendsFrom = usesPool
    ? (usableIds.size > 0 ? pooledSendingSentence(mailboxes.filter(isUsable), takesTurns) : noneUsable)
    : (!selectedAccount
      ? 'That mailbox is no longer available — choose another.'
      : usableIds.has(selectedAccount.id)
        ? `Sends from ${selectedAccount.label} (${selectedAccount.fromEmail}) only.`
        : `${selectedAccount.label} is paused or needs re-verifying, so nothing would go out from it.`);

  // Null means "the whole pool": a campaign that is shared out is paced by all of them together.
  const sendingMailboxId = usesPool ? (takesTurns ? null : (likelyMailbox?.id ?? null)) : (selectedAccount?.id ?? null);

  /**
   * What this campaign will actually cost in time.
   *
   * `windowOpenNow` comes from isWithinSendWindow, which is what the worker
   * itself obeys — a second implementation here is how a screen ends up
   * disagreeing with the sender about when mail goes out.
   */
  const estimate = useMemo(() => {
    const window = settings?.window ?? DEFAULT_WINDOW_FOR_ESTIMATE;
    return launchEstimate({
      // The count after suppression and de-duplication — the number that
      // will actually be mailed, which is the only one an estimate of "how
      // long will this take" can honestly be built on.
      recipients: audience.sendableCount,
      // One mailbox sends the whole campaign (the chosen one, or before 216 the one it will be given), or all of them in turn.
      mailboxes: sendingMailboxId ? poolHealth.filter((m) => m.id === sendingMailboxId) : poolHealth,
      window,
      windowOpenNow: isWithinSendWindow(window, new Date()),
    });
  }, [audience.sendableCount, poolHealth, settings, sendingMailboxId]);

  const scheduledDate = scheduleMode === 'schedule' && scheduledAt ? new Date(scheduledAt) : null;
  const scheduleInPast = scheduleMode === 'schedule' && !!scheduledDate && scheduledDate.getTime() <= Date.now();

  // `sendableCount`, not the recipient count: a campaign whose every chosen
  // address is suppressed would queue nothing at all, and the button must not
  // offer to send it.
  const canSubmit = canSendFrom
    && form.subject.trim().length > 0 && form.bodyHtml.trim().length > 0
    && audience.sendableCount > 0 && !sending && sender.problem === null
    && (scheduleMode === 'now' || (scheduledAt.length > 0 && !scheduleInPast));

  const resetForm = () => {
    setForm(EMPTY_FORM);
    // A list that was handed over went out with this campaign: the next one starts with nobody.
    setGiven([]);
    setAudienceKey((k) => k + 1);
    setScheduleMode('now');
    setScheduledAt('');
  };

  const handleTestSend = async () => {
    if (!isAdmin || !selectedAccount) return;
    setTestSending(true);
    // The email as it stands, read the way the first person on the list will read it.
    const draft = testDraftFor(
      form,
      selectedAccount.signatureHtml ?? '',
      audience.recipients[0]?.mergeData ?? null,
      { name: user?.displayName ?? '', email: user?.email ?? '' },
    );
    const result = await verifyAccount(selectedAccount.id, draft);
    if (result.ok) {
      toast.success(draft
        ? `Your email was sent to ${user?.email ?? 'your inbox'} as a test`
        : `Test email sent to ${user?.email ?? 'your inbox'}. Write a subject or a body to test your own email.`);
    }
    else toast.error(result.error ?? 'Test send failed');
    setTestSending(false);
  };

  const handleSubmit = async () => {
    if (!canSubmit || !orgId) return;
    if (scheduleMode === 'schedule' && scheduleInPast) {
      toast.error('Pick a schedule time in the future.');
      return;
    }
    setSending(true);
    try {
      const campaign = await createCampaign({
        organizationId: orgId,
        workspaceId,
        createdBy: user?.userId ?? null,
        // Null is the whole pool: claim_email_batch() then hands this
        // campaign's rows to whichever mailbox is next in rotation, instead of
        // pinning every message to one address.
        accountId: usesPool ? null : (selectedAccount?.id ?? null),
        kind: audience.sendableCount === 1 ? 'single' : 'bulk',
        name: form.name.trim() || form.subject.trim(),
        subject: form.subject.trim(),
        bodyHtml: form.bodyHtml,
        scheduledAt: scheduledDate,
        senderName: sender.senderName,
        replyTo: sender.replyTo,
        // Provenance, so the Templates tab can total this campaign's sends
        // against the wording it started from. The subject and body above are
        // the campaign's own and stay that way.
        templateId: form.templateId,
      });

      // Recipients are queued first, then the campaign is flipped out of
      // draft — the worker must never see a claimable campaign with no rows
      // yet. `scheduledDate` becomes every row's `send_after`, so a
      // scheduled campaign's messages aren't claimable until that time
      // (claim_email_batch only gates on send_after <= now() and status).
      //
      // `audience.recipients` is de-duplicated but still carries the
      // suppressed addresses: queueRecipients filters them itself and records
      // the total as the campaign's `suppressed_count`. Holding them back here
      // as well would leave that column at zero and destroy the only record
      // that anybody was excluded from this send.
      const { queued, suppressed: suppressedCount } = await queueRecipients(
        campaign.id, orgId, audience.recipients, scheduledDate,
      );

      // createCampaign inserts with the table's default status ('draft').
      // claim_email_batch only claims messages whose campaign status is
      // 'sending' or 'scheduled', so the campaign has to be flipped out of
      // draft now that its outbox rows exist.
      await setCampaignStatus(campaign.id, scheduleMode === 'schedule' ? 'scheduled' : 'sending');

      toast.success(
        `Queued ${queued} message${queued === 1 ? '' : 's'}${suppressedCount ? `, ${suppressedCount} suppressed` : ''}`,
      );
      resetForm();
      onSent();
    } catch (err) {
      toast.error(publicMessage(err, 'Failed to create campaign'));
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader><CardTitle>Message</CardTitle></CardHeader>
        <CardContent className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="space-y-2">
              <Label htmlFor="cmp-name">Campaign name</Label>
              <Input id="cmp-name" value={form.name} placeholder="September newsletter"
                onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))} />
            </div>
            <div className="space-y-2">
              <Label>Sending account</Label>
              <Select value={form.accountId} onValueChange={(v) => setForm((f) => ({ ...f, accountId: v }))}>
                <SelectTrigger><SelectValue placeholder="Choose an active account" /></SelectTrigger>
                <SelectContent>
                  <SelectItem value={WHOLE_POOL}>{takesTurns ? 'All mailboxes, in turn' : 'Any mailbox (the one used least recently)'}</SelectItem>
                  {activeAccounts.length === 0
                    ? <div className="px-3 py-2 text-sm text-muted-foreground">No active accounts — verify one first</div>
                    : activeAccounts.map((a) => (
                      <SelectItem key={a.id} value={a.id}>{a.label} ({a.fromEmail})</SelectItem>
                    ))}
                </SelectContent>
              </Select>
              <p className="text-xs text-muted-foreground">{sendsFrom}</p>
            </div>
          </div>
          {sharedOut && usableIds.size > 1 && (
            <fieldset className="grid grid-cols-1 gap-4 rounded-md border border-border p-3 sm:grid-cols-2">
              <legend className="px-1 text-sm font-medium text-foreground">Look like one sender</legend>
              <div className="space-y-2">
                <Label htmlFor="cmp-sender-name">Sender name</Label>
                <Input id="cmp-sender-name" value={form.senderName} maxLength={120} placeholder="Each mailbox's own name"
                  onChange={(e) => setForm((f) => ({ ...f, senderName: e.target.value }))} />
              </div>
              <div className="space-y-2">
                <Label htmlFor="cmp-reply-to">Replies go to</Label>
                <Input id="cmp-reply-to" type="email" value={form.replyTo} placeholder="Each mailbox's own address" aria-invalid={sender.problem !== null}
                  onChange={(e) => setForm((f) => ({ ...f, replyTo: e.target.value }))} />
                {sender.problem && <p role="alert" className="text-xs text-destructive">{sender.problem}</p>}
              </div>
              <p className="text-xs text-muted-foreground sm:col-span-2">
                Every email shows this name, and every reply comes to this one address, whichever mailbox sent it. The address an
                email comes from is always the sending mailbox&rsquo;s own: a mail server does not send for another address.
              </p>
            </fieldset>
          )}
          <div className="space-y-2">
            <Label htmlFor="cmp-subject">Subject</Label>
            <Input id="cmp-subject" value={form.subject}
              onChange={(e) => setForm((f) => ({ ...f, subject: e.target.value }))} />
          </div>
          <div className="space-y-2">
            <Label>Body</Label>
            {/* The merge fields offered here are the ones this campaign's
                recipients actually carry — a CSV's own columns included — so
                the menu never offers a field that would substitute to nothing. */}
            <RichTextEditor
              value={form.bodyHtml} mergeFields={mergeFields}
              placeholder="Write the message. Source shows the raw HTML."
              onChange={(html) => setForm((f) => ({ ...f, bodyHtml: html }))}
            />
            <p className="flex items-start gap-1.5 text-xs text-muted-foreground">
              <Info className="w-3.5 h-3.5 mt-0.5 shrink-0" />
              Personalize with {mergeFields.map((f) => `{{${f}}}`).join(', ')} in the subject or body.
            </p>
          </div>
        </CardContent>
      </Card>

      {/* One picker over the groups, the prospects and a list of your own,
          rather than three sources that could not see each other. It owns the
          audience — including the count and the exclusions, which belong next
          to the choice that produced them rather than under it. */}
      <AudiencePicker
        key={audienceKey}
        orgId={orgId}
        workspaceId={workspaceId}
        suppressions={suppressions}
        given={given}
        onChange={setAudience}
      />

      <Card>
        <CardHeader><CardTitle>Send</CardTitle></CardHeader>
        <CardContent className="space-y-4">
          <div className="flex flex-wrap items-end gap-4">
            <div className="space-y-2">
              <Label>When</Label>
              <div className="flex gap-2">
                <Button type="button" size="sm" variant={scheduleMode === 'now' ? 'default' : 'outline'}
                  onClick={() => setScheduleMode('now')}>Send now</Button>
                <Button type="button" size="sm" variant={scheduleMode === 'schedule' ? 'default' : 'outline'}
                  onClick={() => setScheduleMode('schedule')}>Schedule</Button>
              </div>
            </div>
            {scheduleMode === 'schedule' && (
              <div className="space-y-2">
                <Label htmlFor="cmp-schedule">Date &amp; time</Label>
                <Input id="cmp-schedule" type="datetime-local" value={scheduledAt}
                  onChange={(e) => setScheduledAt(e.target.value)} />
                {scheduleInPast && (
                  <p className="text-xs text-red-600 dark:text-red-400">Pick a time in the future.</p>
                )}
              </div>
            )}
          </div>
          <p className="text-xs text-muted-foreground">
            How fast this goes out is set for the whole organization on the Settings tab: the
            send window, the random pause between messages, and each mailbox&rsquo;s daily limit.
          </p>

          <div className="flex items-center justify-between border-t border-border pt-4">
            {isAdmin ? (
              <div className="space-y-1">
                <Button type="button" variant="outline" disabled={!selectedAccount || testSending} onClick={handleTestSend}>
                  {testSending ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : <SendHorizonal className="w-4 h-4 mr-2" />}
                  Send test to me
                </Button>
                {usesPool && (
                  <p className="text-xs text-muted-foreground">
                    A test goes from one named mailbox. Choose one above to send a test.
                  </p>
                )}
              </div>
            ) : <span />}
            <Button type="button" variant="ghost" onClick={onCancel}>
              Cancel
            </Button>
            {/* Opens the review; it is the review that sends. There was no
                step between writing and sending, so the first time anybody saw
                the message as a recipient would see it was in the recipient's
                inbox — and a send is not undoable. */}
            <Button type="button" disabled={!canSubmit} onClick={() => setReviewing(true)}>
              <Send className="w-4 h-4 mr-2" />
              Review and {scheduleMode === 'schedule' ? 'schedule' : 'send'}
            </Button>
          </div>
        </CardContent>
      </Card>

      <LaunchReview
        open={reviewing}
        onOpenChange={setReviewing}
        subject={form.subject}
        bodyHtml={form.bodyHtml}
        account={selectedAccount}
        poolAccounts={activeAccounts}
        takesTurns={takesTurns}
        senderName={sender.senderName}
        replyTo={sender.replyTo}
        recipients={audience.recipients}
        excludedCount={Math.max(audience.recipients.length - audience.sendableCount, 0)}
        estimate={estimate}
        scheduledAt={scheduledDate}
        sending={sending}
        onConfirm={() => { setReviewing(false); void handleSubmit(); }}
      />
    </div>
  );
};

export default ComposeTab;
