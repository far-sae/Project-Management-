// Sending a booking link: copy it, email it from the app (the CRM's mailbox,
// to leads and to addresses typed by hand: EmailLinkDialog), or use the
// fill-in word in the CRM's emails. Which address the emails go out from is
// said here all the time, so people know before they press. Nothing is sent
// by pressing "Email this link": it opens the window, and the window asks.
import React, { useEffect, useState } from 'react';
import { Check, Copy, Mail } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { shareFrom } from '@/lib/bookingShare';
import type { CrmEmailView } from '@/lib/crmEmail';
import { BOOKING_LINK_FIELD } from '@/lib/email/bookingLink';
import { bookingShareSender, type ShareSender } from '@/services/bookingShare';
import { EmailLinkDialog, FromLine } from './EmailLinkDialog';

interface Props {
  /** The full address of the page. */
  link: string;
  /** False while the page is switched off: the link then shows that it is not available. */
  enabled: boolean;
  /** The page's title, for the email's subject. */
  title: string;
  /** Who the meeting is with, for the email's last line. */
  hostName: string;
  /** The workspace the page belongs to: its leads, and its CRM mailbox. */
  workspaceId: string;
  organizationId: string | null;
  /** The CRM's mailboxes of the workspace; null until known. */
  mailboxes: CrmEmailView | null;
  /** After the link was emailed: the Activity tab has a new line. */
  onSent?: () => void;
}

export const ShareBox: React.FC<Props> = ({ link, enabled, title, hostName, workspaceId, organizationId, mailboxes, onSent }) => {
  const [copied, setCopied] = useState(false);
  const [emailing, setEmailing] = useState(false);
  const [opened, setOpened] = useState(false);
  // Who sends, and what this person may do: asked once for a workspace, and again when the page is switched on or off (the link is part of the answer).
  const [sender, setSender] = useState<ShareSender | null>(null);
  const [asked, setAsked] = useState(false);
  useEffect(() => {
    let live = true;
    setAsked(false);
    void bookingShareSender(workspaceId).then((got) => { if (live) { setSender(got); setAsked(true); } });
    return () => { live = false; };
  }, [workspaceId, enabled, link]);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(link);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      // The clipboard is blocked here: hand the link over so it can be copied by hand.
      toast.message('Your booking link', { description: link, duration: 60_000 });
    }
  };

  const from = shareFrom(sender, mailboxes);

  return (
    <div className="flex flex-col gap-3 p-4">
      <p className="break-all rounded-md border border-border bg-muted/40 px-3 py-2 text-sm">{link}</p>
      {!enabled && <p className="text-xs text-muted-foreground">The page is off. Switch it on and save before you send the link.</p>}
      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="outline" onClick={() => void copy()}>
          {copied ? <Check aria-hidden /> : <Copy aria-hidden />}{copied ? 'Copied' : 'Copy link'}
        </Button>
        <Button type="button" variant="outline" onClick={() => { setOpened(true); setEmailing(true); }}>
          <Mail aria-hidden />Email this link
        </Button>
      </div>
      {/* Always here: which address an email from this box goes out from. Left out only for somebody who cannot email from here. */}
      {asked && sender?.canEmail && <FromLine from={from} className="text-pretty text-xs text-muted-foreground" />}
      <p className="text-pretty text-xs text-muted-foreground">
        &ldquo;Email this link&rdquo; opens a window where you choose who gets it: your leads, or addresses you type. Each person gets an email of their own, and
        nothing is sent until you say yes. In an email to a lead, a campaign or a sequence, write{' '}
        <code className="rounded bg-muted px-1 py-px text-foreground">{`{{${BOOKING_LINK_FIELD}}}`}</code> and your link is put in for you.
      </p>
      {/* There from the first press on, and kept: closing it by mistake does not lose what was typed. */}
      {opened && (
        <EmailLinkDialog
          open={emailing} onOpenChange={setEmailing} workspaceId={workspaceId} organizationId={organizationId} title={title} hostName={hostName} link={link}
          sender={sender} mailboxes={mailboxes} onSent={onSent}
        />
      )}
    </div>
  );
};

export default ShareBox;
