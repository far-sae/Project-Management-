// Sending a booking link: copy it, put it in an email of the person's own
// mail program, or use the fill-in word in the CRM's emails. Nothing is sent
// from here by itself: "Email this link" only opens a new email with the link
// in its text, for the person to address and send.
import React, { useState } from 'react';
import { Check, Copy, Mail } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { BOOKING_LINK_FIELD } from '@/lib/email/bookingLink';

interface Props {
  /** The full address of the page. */
  link: string;
  /** False while the page is switched off: the link then shows that it is not available. */
  enabled: boolean;
  /** The page's title, for the email's subject. */
  title: string;
  /** Who the meeting is with, for the email's last line. */
  hostName: string;
}

/** A new email in the person's own mail program, with the link in its text. Nobody is addressed: they choose. */
export function emailLinkHref(link: string, title: string, hostName: string): string {
  const subject = `Book a time: ${title.trim() || 'Meeting'}`;
  const body = ['Hi,', '', 'Please pick a time that suits you here:', link, '', 'You will see the times that are free.', ...(hostName.trim() ? ['', hostName.trim()] : [])].join('\n');
  return `mailto:?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
}

export const ShareBox: React.FC<Props> = ({ link, enabled, title, hostName }) => {
  const [copied, setCopied] = useState(false);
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

  return (
    <div className="flex flex-col gap-3 p-4">
      <p className="break-all rounded-md border border-border bg-muted/40 px-3 py-2 text-sm">{link}</p>
      {!enabled && <p className="text-xs text-muted-foreground">The page is off. Switch it on and save before you send the link.</p>}
      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="outline" onClick={() => void copy()}>
          {copied ? <Check aria-hidden /> : <Copy aria-hidden />}{copied ? 'Copied' : 'Copy link'}
        </Button>
        <Button asChild variant="outline">
          <a href={emailLinkHref(link, title, hostName)}><Mail aria-hidden />Email this link</a>
        </Button>
      </div>
      <p className="text-pretty text-xs text-muted-foreground">
        &ldquo;Email this link&rdquo; opens a new email with the link in it. You choose who gets it and you send it: nothing is sent by itself. In an email to a lead,
        a campaign or a sequence, write <code className="rounded bg-muted px-1 py-px text-foreground">{`{{${BOOKING_LINK_FIELD}}}`}</code> and your link is put in for you.
      </p>
    </div>
  );
};

export default ShareBox;
