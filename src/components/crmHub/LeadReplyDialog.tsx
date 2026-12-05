// One answer to an email written on a lead's page, in full: what they wrote,
// and the email of ours that they answered. Both are shown as plain words: the
// answer was written by somebody outside, and the lead email was plain text.
import React, { useEffect, useState } from 'react';
import { format } from 'date-fns';
import { Loader2 } from 'lucide-react';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { publicMessage } from '@/lib/publicError';
import type { ReplyRow } from '@/lib/email/replies';
import { loadLeadEmailReply, type LeadEmailReply } from '@/services/supabase/crmHub/leadEmailReplies';

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The answer, as the CRM inbox lists it. */
  reply: ReplyRow | null;
}

const when = (date: Date): string => format(date, 'd MMM yyyy, HH:mm');

const Line: React.FC<{ label: string; children: React.ReactNode }> = ({ label, children }) => (
  <div className="flex gap-2 text-xs">
    <dt className="w-14 shrink-0 text-muted-foreground">{label}</dt>
    <dd className="min-w-0 break-words text-foreground">{children}</dd>
  </div>
);

export const LeadReplyDialog: React.FC<Props> = ({ open, onOpenChange, reply }) => {
  const [full, setFull] = useState<LeadEmailReply | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  useEffect(() => {
    if (!open || !reply) return;
    let live = true;
    setFull(null);
    setProblem(null);
    loadLeadEmailReply(reply.id, reply.messageId)
      .then((found) => { if (live) setFull(found); })
      .catch((err) => { if (live) setProblem(publicMessage(err, 'This answer could not be loaded. Please try again.')); });
    return () => { live = false; };
  }, [open, reply]);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] max-w-2xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{reply ? `Reply from ${reply.who}` : 'Reply'}</DialogTitle>
          <DialogDescription>What they wrote, and the email of yours that they answered.</DialogDescription>
        </DialogHeader>

        {problem ? (
          <p role="alert" className="text-sm text-destructive">{problem}</p>
        ) : !full || !reply ? (
          <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" aria-hidden />Loading the reply…</p>
        ) : (
          <>
            <section aria-label="Their reply" className="rounded-lg border border-border">
              <div className="border-b border-border px-4 py-3">
                <h3 className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Their reply</h3>
                <dl className="mt-2 space-y-1">
                  <Line label="From">{reply.who !== reply.address ? `${reply.who} <${reply.address}>` : reply.address}</Line>
                  <Line label="Seen"><time dateTime={reply.at.toISOString()}>{when(reply.at)}</time></Line>
                  {full.reply.subject && <Line label="Subject"><span className="font-medium">{full.reply.subject}</span></Line>}
                </dl>
              </div>
              <div className="px-4 py-3">
                {full.reply.body.trim() ? (
                  <p className="whitespace-pre-wrap break-words text-sm text-foreground">{full.reply.body}</p>
                ) : (
                  <p className="text-sm text-muted-foreground">
                    The words of this reply could not be read. {reply.mailbox ? `You can read it in ${reply.mailbox}.` : 'The mailbox it arrived in has been removed.'}
                  </p>
                )}
              </div>
            </section>

            {full.sent && (
              <section aria-label="The email you sent" className="rounded-lg border border-border">
                <div className="border-b border-border px-4 py-3">
                  <h3 className="text-xs font-medium uppercase tracking-wide text-muted-foreground">The email you sent</h3>
                  <dl className="mt-2 space-y-1">
                    <Line label="To">{full.sent.to}</Line>
                    <Line label="Sent"><time dateTime={full.sent.sentAt.toISOString()}>{when(full.sent.sentAt)}</time></Line>
                    <Line label="Subject"><span className="font-medium">{full.sent.subject}</span></Line>
                  </dl>
                </div>
                <p className="whitespace-pre-wrap break-words px-4 py-3 text-sm text-foreground">{full.sent.body}</p>
              </section>
            )}
          </>
        )}
      </DialogContent>
    </Dialog>
  );
};

export default LeadReplyDialog;
