import React from 'react';
import { Flame, Handshake } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { ReplyTranslator } from '@/components/email/ReplyTranslation';
import { hotDay, type HotLeadReason } from '@/lib/crmHotLead';
import type { LanguageCode } from '@/services/drafts';
import type { ReplySource } from '@/services/replyLabels';

/**
 * "Why this lead is hot", on the lead's page: the words of their own reply
 * that show the interest, and the day it came. Nothing when the lead has no
 * such reply.
 *
 * The words were written by somebody outside: they are shown as plain text.
 * The card states a fact that was there before the page opened, so it does
 * not move; the quote comes in word by word only in the inbox, at the moment
 * the label is made.
 *
 * When the page says which reply the words are from, the reply can be
 * translated here too (migration 280): the translation shows under the quote,
 * which stays as it is.
 */
interface Props {
  reason: HotLeadReason | null;
  onOpenDeal: () => void;
  /** The reply the words are from, and the workspace the person is working in. Without it there is no Translate. */
  reply?: { workspaceId: string | null; source: ReplySource; replyId: string };
  /** Called after a person set the lead's language from the translation's offer. */
  onLanguageSet?: (language: LanguageCode) => void;
}

export const HotLeadCard: React.FC<Props> = ({ reason, onOpenDeal, reply, onLanguageSet }) => {
  if (!reason) return null;
  return (
    <section className="rounded-lg border border-success/30 bg-success-soft">
      <div className="flex flex-col gap-2 px-4 py-3">
        <h2 className="flex items-center gap-2 text-sm font-semibold text-foreground">
          <Flame className="h-4 w-4 shrink-0 text-success" aria-hidden />
          Why this lead is hot
        </h2>
        <blockquote className="text-pretty break-words text-sm text-foreground">“{reason.quote}”</blockquote>
        <p className="text-xs text-muted-foreground">
          From their reply of <time dateTime={reason.at.toISOString()}>{hotDay(reason.at)}</time>.
        </p>
        {reply && (
          <ReplyTranslator
            // A new reply is a new translation: nothing of the last one is kept on screen.
            key={`${reply.source}:${reply.replyId}`}
            workspaceId={reply.workspaceId} source={reply.source} replyId={reply.replyId} who="this lead" onLanguageSet={onLanguageSet}
          />
        )}
        <div>
          <Button size="sm" onClick={onOpenDeal}>
            <Handshake aria-hidden />Open a deal
          </Button>
        </div>
      </div>
    </section>
  );
};

export default HotLeadCard;
