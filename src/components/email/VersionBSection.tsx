// Version B of an automatic email step: the A/B test of a sequence.
//
// A person can write version B by hand, as before, or press "Let AI write
// version B" ("your words versus AI words"): the AI writes a second version
// from the person's own version A, with the same offer and facts in other
// words. The draft lands in the editor for the person to read and change, and
// it is checked for claims the business's facts do not support (DraftCheck).
// Nothing is sent from here: the person saves the step and activates the
// sequence as always.
//
// The share: how many people in a hundred get version B (migration 280). An
// AI draft starts at 10, so 90 in 100 still get the person's own words; a
// version B written by hand starts at half and half, as it always did. Before
// the database keeps the share it cannot be chosen, and B goes to half.
//
// Motion (the shared kit, AiMotion.tsx): writing takes a few seconds and is
// asked for now and then, so the two real steps are shown while the AI works
// ("Writing version B from your version A", then "Checking the claims") and
// the check's result rises in. Nothing else here moves.
import React, { useState } from 'react';
import { Plus, Sparkles } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { AiWorking } from '@/components/common/AiMotion';
import { useCredits } from '@/hooks/useCredits';
import { AB_SHARES, AI_VERSION_B_SHARE, shareWords } from '@/lib/email/abVerdict';
import { publicMessage } from '@/lib/publicError';
import { textToHtml, writeVersionB } from '@/services/drafts';
import { DraftCheckResult, useDraftCheck } from './DraftCheck';
import { RichTextEditor } from './RichTextEditor';

/** Version B as the step's form holds it. */
export interface VersionBValue {
  hasB: boolean;
  subjectB: string;
  bodyHtmlB: string;
  /** How many people in a hundred get B. Null: half and half. */
  shareB: number | null;
}

interface Props {
  stepIndex: number;
  workspaceId: string | null;
  /** The step was sent to somebody: its words are fixed. */
  frozen: boolean;
  /** Whether the database keeps the share (migration 280). */
  shareKnown: boolean;
  /** The person's own version A, as it is written now. */
  a: { subject: string; bodyHtml: string };
  b: VersionBValue;
  mergeFields: string[];
  onChange: (patch: Partial<VersionBValue>) => void;
}

const STEPS = ['Writing version B from your version A', 'Checking the claims'];
const hasWords = (html: string): boolean => html.replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').trim() !== '';
const credits = (n: number): string => `${n} credit${n === 1 ? '' : 's'}`;

export const VersionBSection: React.FC<Props> = ({ stepIndex, workspaceId, frozen, shareKnown, a, b, mergeFields, onChange }) => {
  const [writing, setWriting] = useState(false);
  /** The version B on screen was written by the AI (until the person takes it off). */
  const [byAi, setByAi] = useState(false);
  const check = useDraftCheck(workspaceId);
  const { credits: wallet } = useCredits();
  const cost = wallet?.costs.ai_short;

  if (frozen && !b.hasB) return null;

  const aReady = hasWords(a.bodyHtml);
  const checking = check.state.phase === 'checking';
  const busy = writing || checking;

  const letAiWrite = async () => {
    if (busy || !aReady) return;
    // The person's own version B is theirs: it is replaced only when they say so.
    const own = b.hasB && hasWords(b.bodyHtmlB) && b.bodyHtmlB !== a.bodyHtml;
    if (own && !window.confirm('Replace what is written in version B with a new AI draft?')) return;
    setWriting(true);
    check.clear();
    try {
      const draft = await writeVersionB(workspaceId, { subject: a.subject, bodyHtml: a.bodyHtml });
      onChange({
        hasB: true,
        subjectB: draft.subject,
        bodyHtmlB: textToHtml(draft.body),
        // A share the person chose stays; a new test starts with most people on their own words.
        shareB: b.hasB ? b.shareB : (shareKnown ? AI_VERSION_B_SHARE : null),
      });
      setByAi(true);
      setWriting(false);
      // The draft is in the editor already; its check follows.
      await check.run({ subject: draft.subject, body: draft.body, ticket: draft.ticket });
    } catch (err) {
      toast.error(publicMessage(err, 'Version B could not be written just now. Please try again.'));
    } finally {
      setWriting(false);
    }
  };

  const takeOff = () => { onChange({ hasB: false }); setByAi(false); check.clear(); };

  const aiButton = !frozen && (
    <span title={aReady ? undefined : 'Write version A first: the AI writes version B from it.'}>
      <Button
        type="button" variant="outline" size="sm" disabled={busy || !aReady}
        title={
          `The AI writes a second version from your version A: the same offer and the same facts, in other words. `
          + `${cost !== undefined ? `Uses ${credits(cost)}. ` : ''}You read it and can change it. Nothing is sent until you save the step.`
        }
        onClick={() => void letAiWrite()}
      >
        <Sparkles className="mr-2 h-4 w-4" aria-hidden />Let AI write version B
      </Button>
    </span>
  );

  const working = busy && <AiWorking label="Writing version B" steps={STEPS} at={writing ? 0 : 1} />;

  if (!b.hasB) {
    return (
      <div className="space-y-2">
        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button" variant="outline" size="sm" disabled={busy}
            onClick={() => onChange({ hasB: true, subjectB: b.subjectB || a.subject, bodyHtmlB: b.bodyHtmlB || a.bodyHtml, shareB: null })}
          >
            <Plus className="mr-2 h-4 w-4" aria-hidden />Add version B (A/B test)
          </Button>
          {aiButton}
        </div>
        {!aReady && <p className="text-xs text-muted-foreground">Write version A first: the AI writes version B from it.</p>}
        {working}
      </div>
    );
  }

  return (
    <div className="space-y-3 rounded-lg border border-dashed border-border p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm font-medium">Version B</p>
        {!frozen && (
          <div className="flex flex-wrap items-center gap-1">
            {aiButton}
            <Button type="button" variant="ghost" size="sm" disabled={busy} onClick={takeOff}>Take version B off</Button>
          </div>
        )}
      </div>
      <p className="text-xs text-muted-foreground">
        {shareWords(shareKnown ? b.shareB : null)} Each is counted on its own, and you pick the winner.
      </p>
      {shareKnown && (
        <div className="flex flex-wrap items-center gap-2">
          <Label htmlFor={`step-${stepIndex}-share-b`} className="text-xs">Version B goes to</Label>
          <select
            id={`step-${stepIndex}-share-b`}
            className="h-8 rounded-md border border-input bg-background px-2 text-xs text-foreground disabled:opacity-60"
            value={String(b.shareB ?? 50)}
            disabled={frozen || busy}
            onChange={(e) => { const n = Number(e.target.value); onChange({ shareB: n === 50 ? null : n }); }}
          >
            {/* A share saved before, outside the list, stays choosable. */}
            {[...new Set([...AB_SHARES, b.shareB ?? 50])].sort((x, y) => x - y).map((n) => (
              <option key={n} value={n}>{n === 50 ? 'half the people' : `${n} in 100 people`}</option>
            ))}
          </select>
        </div>
      )}
      {working}
      <div className="space-y-2">
        <Label htmlFor={`step-${stepIndex}-subject-b`}>Subject B</Label>
        <Input
          id={`step-${stepIndex}-subject-b`}
          value={b.subjectB}
          disabled={frozen || writing}
          placeholder={stepIndex === 0 ? '' : 'Leave blank to reply in the same thread'}
          onChange={(e) => onChange({ subjectB: e.target.value })}
        />
      </div>
      <div className="space-y-2">
        <Label>Message B</Label>
        <RichTextEditor value={b.bodyHtmlB} mergeFields={mergeFields} disabled={frozen || writing} onChange={(html) => onChange({ bodyHtmlB: html })} />
      </div>
      {byAi && !frozen && (
        <p className="text-xs text-muted-foreground">
          Written by AI from your version A. Read it and change what you like. Nothing is sent until you save this step and the sequence is active.
        </p>
      )}
      {byAi && <DraftCheckResult state={check.state} working={false} />}
    </div>
  );
};

export default VersionBSection;
