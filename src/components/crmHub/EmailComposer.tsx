// Writing an email the CRM sends (an invoice, a receipt, an agreement, an email to a lead):
// start from a template, write it yourself, or let AI write it, and keep it as a template.
import React, { useEffect, useId, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Loader2, Sparkles } from 'lucide-react';
import { toast } from 'sonner';
import { signroomClient } from '@/services/signroom/client';
import {
  BOOKING_LINK, DEFAULT_EMAIL, fillTemplate, leaveOut, leftBlanks, unfillTemplate, usesBookingLink, type EmailTemplateKind,
} from '@/lib/crmEmailTemplates';
import { useMyBookingLinkState } from '@/hooks/useMyBookingLink';
import { errorSentence } from '@/lib/signroom/billing';
import {
  createEmailTemplate, listEmailTemplates, type CrmEmailTemplate,
} from '@/services/supabase/crmHub/emailTemplates';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from '@/components/ui/select';
import { AiWorking } from '@/components/common/AiMotion';
import { DraftCheckResult, useDraftCheck } from '@/components/email/DraftCheck';
import { TranslatedText } from '@/components/email/TranslatedText';
import { languageName, writingLanguage, type LanguageCode } from '../../../api/_automation/shared/drafts';

/** What the documents server answers when the AI wrote an email. */
interface AiEmail {
  subject: string;
  message: string;
  /** The lead's language, when the email was written in it. */
  language?: LanguageCode;
  /** The same email in English, to read only. */
  reading?: { subject: string; message: string };
  /** Lets this draft be checked for unsupported claims. */
  ticket?: string;
}

export interface ComposedEmail {
  subject: string;
  body: string;
}

/** The words a new email of this kind starts with, filled in. */
export const startEmail = (kind: EmailTemplateKind, values: Record<string, string>): ComposedEmail => ({
  subject: fillTemplate(DEFAULT_EMAIL[kind].subject, values),
  body: fillTemplate(DEFAULT_EMAIL[kind].body, values),
});

const NO_TEMPLATE = '__none__';

interface Props {
  kind: EmailTemplateKind;
  /** The workspace whose templates are offered. */
  workspaceId: string | null;
  /** What the fill-in words become ({{name}}, {{total}}…); also what AI is told. */
  values: Record<string, string>;
  value: ComposedEmail;
  onChange: (next: ComposedEmail) => void;
  disabled?: boolean;
  /** The longest subject and message the receiving server takes. */
  subjectMax?: number;
  bodyMax?: number;
  /** Words shown in an empty subject and message. */
  placeholders?: { subject?: string; body?: string };
  /** What AI is told the email is for, when it is not what `kind` says (a document only to read). */
  aiKind?: string;
  /** The words "No template" starts with, when they are not the kind's own. Fill-in words are filled. */
  start?: { subject: string; body: string };
  /** The language set on the lead this email goes to (migration 280). AI then writes in it. Nothing: the same as ours. */
  language?: LanguageCode | null;
}

export const EmailComposer: React.FC<Props> = ({
  kind, workspaceId, values: given, value, onChange, disabled, subjectMax = 200, bodyMax = 20000, placeholders, aiKind, start, language,
}) => {
  const id = useId();
  // The documents server of this workspace: it writes the email with AI.
  const client = useMemo(() => signroomClient(workspaceId), [workspaceId]);

  // Our company name, for {{company}}, when the page did not give it: the workspace's document settings.
  const [ours, setOurs] = useState('');
  useEffect(() => {
    if (given.company || !workspaceId) return;
    let alive = true;
    client.call<{ workspace?: { name?: string; branding?: { companyName?: string } } }>('session')
      .then((s) => { if (alive) setOurs(s?.workspace?.branding?.companyName || s?.workspace?.name || ''); })
      .catch(() => undefined);
    return () => { alive = false; };
  }, [client, given.company, workspaceId]);
  // The sender's own booking link, for {{booking_link}} in an email to a lead or a meeting invite.
  const booking = useMyBookingLinkState(workspaceId, usesBookingLink(kind));
  const values = useMemo(() => {
    const known = given.company || !ours ? given : { ...given, company: ours };
    return booking.link ? { ...known, [BOOKING_LINK]: booking.link } : known;
  }, [given, ours, booking.link]);
  /** A template's words, filled in. For somebody with no booking page the line that offers the link is left out. */
  const fill = (text: string, where: 'subject' | 'body'): string =>
    fillTemplate(booking.known && !booking.link ? leaveOut(text, BOOKING_LINK, { wholeLine: where === 'body' }) : text, values);
  // The link is known a moment after the window opens: a {{booking_link}} already in the email is settled then.
  useEffect(() => {
    if (!booking.known) return;
    const waiting = /\{\{\s*booking_link\s*\}\}/;
    if (waiting.test(value.subject) || waiting.test(value.body)) onChange({ subject: fill(value.subject, 'subject'), body: fill(value.body, 'body') });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [booking.known, booking.link]);

  const [templates, setTemplates] = useState<CrmEmailTemplate[] | null>(null);
  const [templateId, setTemplateId] = useState('');
  const [asking, setAsking] = useState(false);
  const [instructions, setInstructions] = useState('');
  const [writing, setWriting] = useState(false);
  const [byAi, setByAi] = useState(false);
  const [saving, setSaving] = useState(false);
  const [templateName, setTemplateName] = useState('');
  const [busySaving, setBusySaving] = useState(false);
  // The lead's language, by name, when AI writes in it ("Italian"); null for our own.
  const inLanguage = writingLanguage(language);
  /** The AI's email in English, to read only, and the language it was written in. */
  const [reading, setReading] = useState<{ language: string; subject: string; message: string } | null>(null);
  const [writtenIn, setWrittenIn] = useState('');
  const [showReading, setShowReading] = useState(false);
  /** The check of the AI's draft against what the business offers: it follows the draft, and never changes it. */
  const check = useDraftCheck(workspaceId);
  const forgetAi = () => { setByAi(false); setReading(null); setWrittenIn(''); setShowReading(false); check.clear(); };

  useEffect(() => {
    if (!workspaceId) { setTemplates([]); return; }
    let alive = true;
    listEmailTemplates(workspaceId, kind)
      .then((list) => { if (alive) setTemplates(list); })
      // No templates to offer (the list could not be read): writing still works.
      .catch(() => { if (alive) setTemplates([]); });
    return () => { alive = false; };
  }, [workspaceId, kind]);

  const chooseTemplate = (next: string) => {
    setTemplateId(next === NO_TEMPLATE ? '' : next);
    forgetAi();
    if (next === NO_TEMPLATE) {
      onChange(start ? { subject: fill(start.subject, 'subject'), body: fill(start.body, 'body') } : startEmail(kind, values));
      return;
    }
    const t = templates?.find((x) => x.id === next);
    if (t) onChange({ subject: fill(t.subject, 'subject').slice(0, subjectMax), body: fill(t.body, 'body').slice(0, bodyMax) });
  };

  const writeWithAi = async () => {
    setWriting(true);
    try {
      check.clear();
      const out = await client.call<AiEmail>('ai/email', {
        kind: aiKind ?? kind,
        facts: values,
        instructions: instructions.trim(),
        subject: value.subject,
        message: value.body,
        ...(inLanguage && language ? { language } : {}),
      });
      onChange({ subject: (out.subject || value.subject).slice(0, subjectMax), body: out.message.slice(0, bodyMax) });
      setByAi(true);
      setAsking(false);
      setWrittenIn(out.language ? languageName(out.language) : '');
      setReading(out.language && out.reading ? { language: languageName(out.language), ...out.reading } : null);
      setShowReading(false);
      // The draft is on the screen already; its check comes in under it. Not awaited: writing is done.
      void check.run({ subject: out.subject, body: out.message, ticket: out.ticket });
    } catch (error) {
      toast.error(errorSentence(error, 'The email could not be written just now. Please try again.'));
    } finally {
      setWriting(false);
    }
  };

  const saveTemplate = async () => {
    if (!workspaceId || !templateName.trim()) return;
    setBusySaving(true);
    try {
      const made = await createEmailTemplate(
        { workspaceId, kind },
        { name: templateName.trim(), subject: unfillTemplate(value.subject, values), body: unfillTemplate(value.body, values) },
      );
      setTemplates((old) => [...(old ?? []), made].sort((a, b) => a.name.localeCompare(b.name)));
      setTemplateId(made.id);
      setSaving(false);
      setTemplateName('');
      toast.success(`Template “${made.name}” saved`);
    } catch (error) {
      toast.error(errorSentence(error, 'The template could not be saved. Please try again.'));
    } finally {
      setBusySaving(false);
    }
  };

  const blanks = leftBlanks(`${value.subject}\n${value.body}`);
  const off = disabled || writing;

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-end gap-2">
        <div className="flex min-w-48 flex-1 flex-col gap-1.5">
          <Label htmlFor={`${id}-template`}>Template</Label>
          <Select value={templateId || NO_TEMPLATE} onValueChange={chooseTemplate} disabled={off || templates === null}>
            <SelectTrigger id={`${id}-template`}><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value={NO_TEMPLATE}>No template</SelectItem>
              {(templates ?? []).map((t) => <SelectItem key={t.id} value={t.id}>{t.name}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>
        <Button type="button" variant="outline" disabled={off} onClick={() => setAsking((v) => !v)}>
          <Sparkles aria-hidden /> Write with AI
        </Button>
      </div>

      {asking && (
        <div className="flex flex-col gap-2 rounded-md border border-border p-3" role="group" aria-label="Write with AI">
          <Label htmlFor={`${id}-ai`}>What should it say? (optional)</Label>
          <Input
            id={`${id}-ai`} maxLength={2000} disabled={off} value={instructions}
            placeholder="For example: thank them for the project, ask them to pay by Friday"
            onChange={(e) => setInstructions(e.target.value)}
          />
          <div className="flex flex-wrap items-center gap-2">
            <Button type="button" size="sm" disabled={off} onClick={() => void writeWithAi()}>
              {writing && <Loader2 className="animate-spin" aria-hidden />} Write it
            </Button>
            <span className="text-xs text-muted-foreground">
              It uses the details of this {aiKind ?? kind} and what is written now.
              {inLanguage && <> It is written in {inLanguage}, the language set on this lead.</>}
            </span>
          </div>
          {writing && <AiWorking label={inLanguage ? `Writing the email in ${inLanguage}` : 'Writing the email'} />}
        </div>
      )}

      <div className="flex flex-col gap-1.5">
        <Label htmlFor={`${id}-subject`}>Subject</Label>
        <Input
          id={`${id}-subject`} maxLength={subjectMax} disabled={off} value={value.subject} placeholder={placeholders?.subject}
          onChange={(e) => onChange({ ...value, subject: e.target.value })}
        />
      </div>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor={`${id}-message`}>Message</Label>
        <Textarea
          id={`${id}-message`} rows={9} maxLength={bodyMax} disabled={off} value={value.body} placeholder={placeholders?.body}
          onChange={(e) => onChange({ ...value, body: e.target.value })}
        />
      </div>
      {byAi && <p className="text-xs text-muted-foreground">Written by AI. Read it before you send it.</p>}
      {byAi && writtenIn && (
        <p className="flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
          Written in {writtenIn}, the language set on this lead.
          {reading && (
            <Button type="button" variant="link" size="sm" className="h-auto p-0 text-xs" aria-expanded={showReading} onClick={() => setShowReading((v) => !v)}>
              {showReading ? 'Hide the English' : 'Show in English'}
            </Button>
          )}
        </p>
      )}
      {byAi && reading && showReading && (
        <section aria-label="The email in English, to read only" className="rounded-md border border-border bg-secondary/40 p-3 text-sm">
          <p className="text-xs text-muted-foreground">
            In English, to read only. The email is sent in {reading.language}. This is the AI’s draft: what you change above is not in it.
          </p>
          {reading.subject && <p className="mt-2 font-medium text-foreground">{reading.subject}</p>}
          <TranslatedText text={reading.message} fresh className="mt-1 text-foreground" />
        </section>
      )}
      {byAi && <DraftCheckResult state={check.state} />}
      {blanks.length > 0 && (
        <p role="status" className="text-xs text-destructive">Still to fill in: {blanks.join(', ')}</p>
      )}

      {saving ? (
        <div className="flex flex-wrap items-end gap-2 rounded-md border border-border p-3" role="group" aria-label="Save as template">
          <div className="flex min-w-48 flex-1 flex-col gap-1.5">
            <Label htmlFor={`${id}-template-name`}>Template name</Label>
            <Input id={`${id}-template-name`} maxLength={120} disabled={busySaving} value={templateName} onChange={(e) => setTemplateName(e.target.value)} />
          </div>
          <Button type="button" size="sm" disabled={busySaving || !templateName.trim()} onClick={() => void saveTemplate()}>
            {busySaving && <Loader2 className="animate-spin" aria-hidden />} Save template
          </Button>
          <Button type="button" size="sm" variant="ghost" disabled={busySaving} onClick={() => setSaving(false)}>Cancel</Button>
          <p className="basis-full text-xs text-muted-foreground">Names, numbers and amounts become fill-in words, so the template fits the next one too.</p>
        </div>
      ) : (
        <div className="flex flex-wrap items-center gap-3 text-xs">
          <Button type="button" size="sm" variant="ghost" className="-ml-2" disabled={off || !workspaceId} onClick={() => setSaving(true)}>
            Save as template
          </Button>
          <Link to="/crm/settings?section=templates" className="text-muted-foreground underline underline-offset-4 hover:text-foreground">
            Manage templates
          </Link>
        </div>
      )}
    </div>
  );
};

export default EmailComposer;
