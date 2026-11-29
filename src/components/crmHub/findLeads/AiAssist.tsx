// The AI help of Find leads: say who you are looking for in plain words, and
// the filters are filled in. It searches nothing and spends no Apollo credit:
// the person looks at what was filled in and presses Search themselves.
import React, { useState } from 'react';
import { Loader2, Sparkles } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { publicText } from '@/lib/publicError';
import { assistProspects, errorSentence } from '@/services/prospects/client';
import type { ProspectFilters } from '../../../../api/_prospect/shared/types';

/** The longest description the server reads. */
const TEXT_MAX = 600;

interface Props {
  workspaceId: string;
  /** The filters the AI filled in. They replace what was typed. */
  onFilled: (filters: ProspectFilters) => void;
  /** Inside another card: no border of its own. */
  bare?: boolean;
}

export const AiAssist: React.FC<Props> = ({ workspaceId, onFilled, bare = false }) => {
  const [text, setText] = useState('');
  const [asking, setAsking] = useState(false);
  /** What the AI said it understood, shown until the next question. */
  const [note, setNote] = useState<string | null>(null);

  const ask = async () => {
    const words = text.trim();
    if (!words || asking) return;
    setAsking(true);
    setNote(null);
    try {
      const answer = await assistProspects(workspaceId, words);
      onFilled(answer.filters);
      setNote(answer.note || 'The filters are filled in.');
    } catch (err) {
      // Never the name of a missing setting or a raw error: only people who run the site read those.
      toast.error(publicText(errorSentence(err)));
    } finally {
      setAsking(false);
    }
  };

  return (
    <section aria-label="AI help" className={bare ? 'flex flex-col gap-2' : 'flex flex-col gap-2 rounded-lg border border-border bg-card p-4'}>
      <div className="flex items-center gap-2">
        <Sparkles className="h-4 w-4 text-primary" aria-hidden />
        <h2 className="text-sm font-semibold text-foreground">Describe who you are looking for</h2>
      </div>
      <div className="flex flex-col gap-2 sm:flex-row sm:items-start">
        <textarea
          aria-label="Describe who you are looking for" rows={2} maxLength={TEXT_MAX} value={text} onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            // Enter asks; Shift and Enter makes a new line.
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault();
              void ask();
            }
          }}
          placeholder="For example: marketing managers at software companies in Germany with 50 to 200 people"
          className="min-h-[2.75rem] flex-1 resize-y rounded-md border border-input bg-background px-3 py-2 text-sm placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        />
        <Button type="button" onClick={() => void ask()} disabled={asking || text.trim().length < 4} className="shrink-0">
          {asking ? <Loader2 className="animate-spin" aria-hidden /> : <Sparkles aria-hidden />}
          Fill in the filters
        </Button>
      </div>
      {note ? (
        <p role="status" className="text-sm text-foreground">
          <span className="font-medium">Filled in:</span> {note} <span className="text-muted-foreground">Check the filters, then press Search.</span>
        </p>
      ) : (
        <p className="text-xs text-muted-foreground">The AI fills in the filters for you. Nothing is searched, and no credit is used, until you press Search.</p>
      )}
    </section>
  );
};

export default AiAssist;
