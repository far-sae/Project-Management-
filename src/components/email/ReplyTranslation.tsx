// Translate a reply (migration 280): the reply in the reader's language, shown
// under the original. Used on each reply of the Email inbox and the CRM inbox,
// and on "Why this lead is hot" on the lead's page.
//
// The original is always kept and shown. The reply was written by a stranger:
// it and its translation are shown as plain text, never as markup. The
// translation is short AI work, paid once for a reply: the button says so
// before it is pressed, and a second press reads what was kept.
//
// When the reply is in another language than the one set on the lead, the
// block offers to set the lead's language. A person decides.
//
// Motion (the shared kit, AiMotion.tsx): a translation is asked for now and
// then and takes a few seconds, so it says "Translating the reply" while the
// AI works and the words then come in once. Nothing moves when a list loads.
import React, { useState } from 'react';
import { Languages } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { AiWorking } from '@/components/common/AiMotion';
import { useCredits } from '@/hooks/useCredits';
import { publicMessage } from '@/lib/publicError';
import { cn } from '@/lib/utils';
import { setLeadLanguage, translateReply, type LanguageCode, type ReplyTranslationView } from '@/services/drafts';
import type { ReplySource } from '@/services/replyLabels';
import { languageName, READER_LANGUAGE } from '../../../api/_automation/shared/drafts';
import { TranslatedText } from './TranslatedText';

const READER = languageName(READER_LANGUAGE);

const credits = (n: number): string => `${n} credit${n === 1 ? '' : 's'}`;

/** What the button says before it is pressed: what it does and what it costs. */
export const translateTitle = (cost: number | undefined): string =>
  cost !== undefined
    ? `Shows this reply in ${READER}, under the original. Uses ${credits(cost)}, once for a reply.`
    : `Shows this reply in ${READER}, under the original.`;

interface Props {
  workspaceId: string | null;
  source: ReplySource;
  replyId: string;
  /** Whose reply it is, for the button's name ("Elena Rossi", "this lead"). */
  who: string;
  /** Called after a person set the lead's language from the offer. */
  onLanguageSet?: (language: LanguageCode) => void;
  className?: string;
}

export const ReplyTranslator: React.FC<Props> = ({ workspaceId, source, replyId, who, onLanguageSet, className }) => {
  const [view, setView] = useState<ReplyTranslationView | null>(null);
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(false);
  /** The offer to set the lead's language: waiting for the person, being saved, or done. */
  const [offer, setOffer] = useState<'ask' | 'saving' | 'set'>('ask');
  const { credits: wallet } = useCredits();

  const translate = async () => {
    if (busy) return;
    if (view) { setOpen((v) => !v); return; }
    setBusy(true);
    try {
      setView(await translateReply(workspaceId, source, replyId));
      setOpen(true);
    } catch (err) {
      toast.error(publicMessage(err, 'The reply could not be translated. Please try again.'));
    } finally {
      setBusy(false);
    }
  };

  // Only a language of the list, another one than ours, and only when the lead's own is known to differ.
  const offered = view && !view.same && view.languageCode && view.languageCode !== READER_LANGUAGE && view.contactId
    && view.contactLanguage !== undefined && view.contactLanguage !== view.languageCode
    ? { contactId: view.contactId, code: view.languageCode, name: languageName(view.languageCode) }
    : null;

  const setLanguage = async () => {
    if (!offered || offer !== 'ask') return;
    setOffer('saving');
    try {
      await setLeadLanguage(offered.contactId, offered.code);
      setOffer('set');
      onLanguageSet?.(offered.code);
    } catch (err) {
      setOffer('ask');
      toast.error(publicMessage(err, 'The language could not be saved. Please try again.'));
    }
  };

  return (
    <div className={cn('flex flex-col items-start gap-2', className)}>
      <Button
        type="button" size="sm" variant="ghost" className="-ml-2 h-7 px-2 text-xs" disabled={busy}
        aria-label={view ? (open ? 'Hide the translation' : 'Show the translation') : `Translate the reply from ${who}`}
        aria-expanded={view ? open : undefined}
        title={view ? undefined : translateTitle(wallet?.costs.ai_short)}
        onClick={() => void translate()}
      >
        <Languages aria-hidden />{view ? (open ? 'Hide translation' : 'Show translation') : 'Translate'}
      </Button>
      {busy && <AiWorking label="Translating the reply" />}
      {view && open && (
        <section aria-label={`The reply from ${who}, translated`} className="ai-rise-sm w-full rounded-md border border-border bg-secondary/40 p-3 text-xs">
          <p className="font-medium text-muted-foreground">Their words</p>
          {/* The original, as it was written: plain text, never HTML. */}
          <p className="mt-0.5 whitespace-pre-wrap break-words text-foreground">{view.original}</p>
          {view.same || !view.translation ? (
            <p className="mt-2 text-muted-foreground">This reply is already in {READER}. Nothing was charged.</p>
          ) : (
            <>
              <p className="mt-2 font-medium text-muted-foreground">In {READER}{view.language ? `, from ${view.language}` : ''}</p>
              <TranslatedText text={view.translation} fresh className="mt-0.5 text-foreground" />
            </>
          )}
          {offered && (
            <div className="mt-2 flex flex-wrap items-center gap-2 border-t border-border pt-2">
              {offer === 'set' ? (
                <p role="status" className="text-foreground">This lead’s language is now {offered.name}. AI writes to them in {offered.name}.</p>
              ) : (
                <>
                  <p className="text-foreground">Set this lead’s language to {offered.name}?</p>
                  <Button type="button" size="sm" variant="outline" className="h-7 text-xs" disabled={offer === 'saving'} onClick={() => void setLanguage()}>
                    Yes, set it
                  </Button>
                </>
              )}
            </div>
          )}
        </section>
      )}
    </div>
  );
};

export default ReplyTranslator;
