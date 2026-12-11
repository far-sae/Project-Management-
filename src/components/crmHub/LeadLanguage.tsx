// The language a lead reads, on the lead's page (migration 280): a short list
// and "Same as mine". When one is set, the AI writes its drafts for this lead
// in that language. It is one of the lead's details, so it reads like them:
// a label and a value in the Details grid.
//
// It reads and saves its own field, so the page only has to place it. Before
// the database keeps the field, it shows nothing.
import React, { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { publicMessage } from '@/lib/publicError';
import { getLeadLanguage, setLeadLanguage, type LanguageCode } from '@/services/drafts';
import { isLanguageCode, LANGUAGES } from '../../../api/_automation/shared/drafts';

interface Props {
  contactId: string;
  /** Told when the language is read and each time it changes (null: "Same as mine"). */
  onChange?: (language: LanguageCode | null) => void;
  /** A language set somewhere else on the page (a reply offered it): the field follows. */
  value?: LanguageCode | null;
}

const SAME = '';

export const LeadLanguage: React.FC<Props> = ({ contactId, onChange, value }) => {
  /** undefined: not known (still reading, or the database does not keep it). */
  const [language, setLanguage] = useState<LanguageCode | null | undefined>(undefined);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let live = true;
    setLanguage(undefined);
    void getLeadLanguage(contactId).then((found) => {
      if (!live) return;
      setLanguage(found);
      if (found !== undefined) onChange?.(found);
    });
    return () => { live = false; };
    // onChange is the page's setter: reading again when it is a new function would ask twice.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [contactId]);

  // Set from a reply ("Set this lead's language to Italian?"): it is saved already.
  useEffect(() => {
    if (value !== undefined) setLanguage((now) => (now === undefined ? now : value));
  }, [value]);

  if (language === undefined) return null;

  const change = async (next: string) => {
    const chosen = isLanguageCode(next) ? next : null;
    if (saving || chosen === language) return;
    const before = language;
    setSaving(true);
    setLanguage(chosen);
    try {
      await setLeadLanguage(contactId, chosen);
      onChange?.(chosen);
    } catch (err) {
      setLanguage(before);
      toast.error(publicMessage(err, 'The language could not be saved. Please try again.'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="col-span-2 min-w-0">
      <dt className="text-xs text-muted-foreground"><label htmlFor={`lead-language-${contactId}`}>Language</label></dt>
      <dd className="mt-0.5 text-sm text-foreground">
        <select
          id={`lead-language-${contactId}`}
          className="h-8 max-w-full rounded-md border border-input bg-background px-2 text-sm text-foreground disabled:opacity-60"
          value={language ?? SAME}
          disabled={saving}
          onChange={(e) => void change(e.target.value)}
        >
          <option value={SAME}>Same as mine</option>
          {LANGUAGES.map((l) => <option key={l.code} value={l.code}>{l.name}</option>)}
        </select>
        <p className="mt-1 text-xs text-muted-foreground">
          {language ? 'AI writes its emails to this lead in this language.' : 'AI writes to this lead in your own language.'}
        </p>
      </dd>
    </div>
  );
};

export default LeadLanguage;
