// The email and phone checks of a lead or a company on screen.
//
// EmailCheckBadge / CheckMark: what a check found, as a badge or a small mark.
// RecordEmailCheck: the badge next to an email, with a "Check email" button
//   for everybody (our own check is free; for the owner and admins the mailbox
//   itself is asked, 1 credit). With `auto` it checks once by itself when
//   nothing is known about the address yet.
// RecordPhoneCheck: the badge next to a company's phone number, with the
//   owner's and admins' "Check number" button (1 credit).
// CheckChoice: the line in the "add" and "import" forms about the paid checks.
//
// Every result is kept on the lead or the company by the server.
import React, { useEffect, useState } from 'react';
import { format } from 'date-fns';
import { Loader2, MailCheck, PhoneCall } from 'lucide-react';
import { toast } from 'sonner';
import { useOrganization } from '@/context/OrganizationContext';
import { checkRecords, errorSentence, prospectSetup } from '@/services/prospects/client';
import { rememberPaidChecks } from '@/lib/crmChecks';
import { OutOfCreditsHint } from '@/components/credits/OutOfCreditsHint';
import { SetupHint } from '@/components/common/SetupHint';
import { StatusPill } from '@/components/common/StatusPill';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { currentEmailCheck, emailBadge, type StoredEmailCheck } from '../../../api/_prospect/shared/emailCheck';
import { currentPhoneCheck, phoneBadge, type StoredPhoneCheck } from '../../../api/_prospect/shared/phone';
import type { EmailCheck, ProspectSetup, RecordCheck } from '../../../api/_prospect/shared/types';

type Kind = 'lead' | 'company';
const idsOf = (kind: Kind, id: string) => (kind === 'lead' ? { contactIds: [id] } : { companyIds: [id] });
const NOT_KEPT = 'The result was not kept: run supabase/crm_setup.sql in the Supabase SQL editor (file 264).';

const checkedOn = (at: string | null | undefined): string => {
  const when = at ? new Date(at) : null;
  return when && Number.isFinite(when.getTime()) ? ` Checked ${format(when, 'd MMM yyyy')}.` : '';
};

// ── which paid checks can be made from a workspace (asked once, owner and admins only) ──

type Paid = { deepEmail: boolean; phones: boolean };
const NO_PAID: Paid = { deepEmail: false, phones: false };
const setups = new Map<string, Promise<Paid>>();

function paidChecksOf(workspaceId: string): Promise<Paid> {
  let known = setups.get(workspaceId);
  if (!known) {
    known = Promise.resolve()
      .then(() => prospectSetup(workspaceId))
      .then((s: ProspectSetup) => ({ deepEmail: s.ready === true && s.deepVerify === true, phones: s.phoneCheck === true }))
      .catch(() => { setups.delete(workspaceId); return NO_PAID; });
    setups.set(workspaceId, known);
  }
  return known;
}

/** For tests: what was learned about the workspaces is forgotten. */
export const forgetCheckSetups = (): void => { setups.clear(); autoChecked.clear(); };

function usePaidChecks(workspaceId: string | null | undefined): Paid {
  const { isAdmin } = useOrganization();
  const [paid, setPaid] = useState<Paid>(NO_PAID);
  useEffect(() => {
    if (!isAdmin || !workspaceId) { setPaid(NO_PAID); return; }
    let alive = true;
    void paidChecksOf(workspaceId).then((p) => { if (alive) setPaid(p); });
    return () => { alive = false; };
  }, [isAdmin, workspaceId]);
  return paid;
}

// ── badges ────────────────────────────────────────────────────────────────

type EmailBadgeInput = { status: EmailCheck | null; checkedAt?: string | null } | null | undefined;

/** What a check of an email address found. "Not checked" when there is none. */
export const EmailCheckBadge: React.FC<{ check: EmailBadgeInput }> = ({ check }) => {
  const badge = emailBadge(check);
  const hint = `${badge.hint}${check?.status ? checkedOn(check.checkedAt) : ''}`;
  return (
    <span title={hint} className="inline-flex">
      <StatusPill tone={badge.tone} title={hint}>{badge.text}</StatusPill>
      <span className="sr-only">{` ${hint}`}</span>
    </span>
  );
};

const MARK_TONE = { success: 'bg-success', warning: 'bg-warning', danger: 'bg-destructive', neutral: 'bg-muted-foreground/50' } as const;

/**
 * A small dot after an email or a phone number in a list: green, amber, red
 * or grey, with what the check found as its name. Nothing when not checked.
 */
export const CheckMark: React.FC<{ badge: { text: string; tone: keyof typeof MARK_TONE; hint: string } | null; what: 'Email' | 'Phone' }> = ({ badge, what }) => {
  if (!badge) return null;
  const words = `${what}: ${badge.text}. ${badge.hint}`;
  return (
    <span title={words} className="ml-1.5 inline-flex items-center align-middle">
      <span aria-hidden className={cn('size-2 shrink-0 rounded-full', MARK_TONE[badge.tone])} />
      <span className="sr-only">{words}</span>
    </span>
  );
};

/** The mark for a lead's or company's email: its own check, or what Find leads wrote down. */
export const emailMarkOf = (email: string | null, check: StoredEmailCheck | null | undefined, legacy?: EmailCheck | null) => {
  const current = currentEmailCheck(email, check) ?? (email && legacy ? { status: legacy } : null);
  return current ? emailBadge(current) : null;
};

/** The mark for a phone number: nothing when it was not checked. */
export const phoneMarkOf = (phone: string | null, check: StoredPhoneCheck | null | undefined) => {
  const current = currentPhoneCheck(phone, check);
  return current ? phoneBadge(current) : null;
};

// ── the email check ───────────────────────────────────────────────────────

/** Leads and companies checked by themselves in this visit, so a page drawn again does not ask again. */
const autoChecked = new Set<string>();

interface RecordEmailCheckProps {
  kind: Kind;
  id: string;
  workspaceId: string | null;
  email: string | null;
  /** The check kept on the lead or company, whatever address it was for. */
  check?: StoredEmailCheck | null;
  /** What Find leads wrote in the lead's "Email check" field, shown while there is no newer check. */
  legacy?: EmailCheck | null;
  /** Check once by itself (the free check) when nothing is known about the address. */
  auto?: boolean;
  /** The new check, to be shown on the page (the server has kept it). */
  onChecked?: (result: RecordCheck) => void;
}

/** The badge next to an email address, and the "Check email" button. */
export const RecordEmailCheck: React.FC<RecordEmailCheckProps> = ({ kind, id, workspaceId, email, check, legacy, auto, onChecked }) => {
  const { isAdmin } = useOrganization();
  const paid = usePaidChecks(workspaceId);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [notKept, setNotKept] = useState(false);

  const address = (email ?? '').trim().toLowerCase();
  const stored = currentEmailCheck(email, check);
  const current: EmailBadgeInput = stored ?? (address && legacy ? { status: legacy } : null);
  const known = current !== null;

  const run = async (quiet: boolean) => {
    if (!workspaceId || !address) return;
    setBusy(true);
    setProblem(null);
    try {
      const answer = await checkRecords(workspaceId, { ...idsOf(kind, id), paid: !quiet && isAdmin && paid.deepEmail, only: 'email' });
      const r = answer.results[0];
      if (!r) return;
      setNotKept(answer.saved === false);
      onChecked?.(r);
      if (quiet) return;
      if (answer.problem) setProblem(answer.problem);
      if (r.email?.status) toast.success(`Email checked: ${emailBadge(r.email).text}.`);
    } catch (err) {
      if (!quiet) setProblem(errorSentence(err));
    } finally {
      setBusy(false);
    }
  };

  // A lead or company that came in another way (a form, the AI, an edit) is checked when its page is opened.
  useEffect(() => {
    if (!auto || known || !workspaceId || !address) return;
    const key = `${kind}:${id}:${address}`;
    if (autoChecked.has(key)) return;
    autoChecked.add(key);
    void run(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [auto, known, workspaceId, address, kind, id]);

  if (!address) return null;
  const deep = isAdmin && paid.deepEmail;

  return (
    <span className="mt-1 flex flex-col items-start gap-1">
      <span className="flex flex-wrap items-center gap-1.5">
        <EmailCheckBadge check={current} />
        {workspaceId && (
          <Button
            variant="ghost" size="sm" className="h-7 px-2 text-xs" disabled={busy} onClick={() => void run(false)}
            title={deep
              ? 'Asks if this mailbox exists. 1 credit, free if it was checked in the last 30 days.'
              : 'Checks that the address is written the right way and that its domain takes mail. Free.'}
          >
            {busy ? <Loader2 className="animate-spin" aria-hidden /> : <MailCheck aria-hidden />}
            Check email
          </Button>
        )}
      </span>
      {problem && (
        <span className="flex flex-col gap-0.5">
          <span role="alert" className="text-xs text-destructive">{problem}</span>
          <OutOfCreditsHint message={problem} className="text-xs" />
        </span>
      )}
      {notKept && (
        <span className="text-xs text-muted-foreground"><SetupHint other={null}>{NOT_KEPT}</SetupHint></span>
      )}
    </span>
  );
};

// ── the phone check (a company's number; a lead's is LeadPhoneCheck) ───────

interface RecordPhoneCheckProps {
  kind: Kind;
  id: string;
  workspaceId: string | null;
  phone: string | null;
  check?: StoredPhoneCheck | null;
  onChecked?: (result: RecordCheck) => void;
}

/** The badge next to a phone number, and the owner's and admins' "Check number" button. */
export const RecordPhoneCheck: React.FC<RecordPhoneCheckProps> = ({ kind, id, workspaceId, phone, check, onChecked }) => {
  const { isAdmin } = useOrganization();
  const paid = usePaidChecks(workspaceId);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [notKept, setNotKept] = useState(false);

  if (!phone?.trim()) return null;
  const current = currentPhoneCheck(phone, check);

  const run = async () => {
    if (!workspaceId) return;
    setBusy(true);
    setProblem(null);
    try {
      const answer = await checkRecords(workspaceId, { ...idsOf(kind, id), paid: true, only: 'phone' });
      const r = answer.results[0];
      if (!r) return;
      setNotKept(answer.saved === false);
      if (answer.problem) setProblem(answer.problem);
      if (r.phone?.status) {
        onChecked?.(r);
        toast.success(`Number checked: ${phoneBadge(r.phone).text}.`);
      } else if (!answer.problem) {
        setProblem(phoneBadge({ status: 'unknown', e164: null }).hint);
      }
    } catch (err) {
      setProblem(errorSentence(err));
    } finally {
      setBusy(false);
    }
  };

  const hint = current ? `${phoneBadge(current).hint}${checkedOn(current.checkedAt)}` : phoneBadge(null).hint;
  return (
    <span className="mt-1 flex flex-col items-start gap-1">
      <span className="flex flex-wrap items-center gap-1.5">
        <span title={hint} className="inline-flex">
          <StatusPill tone={phoneBadge(current).tone} title={hint}>{phoneBadge(current).text}</StatusPill>
          <span className="sr-only">{` ${hint}`}</span>
        </span>
        {current?.carrier && <span className="text-xs text-muted-foreground">{current.carrier}</span>}
        {isAdmin && paid.phones && workspaceId && (
          <Button
            variant="ghost" size="sm" className="h-7 px-2 text-xs" disabled={busy} onClick={() => void run()}
            title="Checks if the number is real, and if it is a mobile, a landline or an internet number. 1 credit, free if checked in the last 30 days."
          >
            {busy ? <Loader2 className="animate-spin" aria-hidden /> : <PhoneCall aria-hidden />}
            Check number
          </Button>
        )}
      </span>
      {problem && (
        <span className="flex flex-col gap-0.5">
          <span role="alert" className="text-xs text-destructive">{problem}</span>
          <OutOfCreditsHint message={problem} className="text-xs" />
        </span>
      )}
      {notKept && (
        <span className="text-xs text-muted-foreground"><SetupHint other={null}>{NOT_KEPT}</SetupHint></span>
      )}
    </span>
  );
};

// ── the choice in the "add" and "import" forms ────────────────────────────

interface CheckChoiceProps {
  workspaceId: string | null | undefined;
  /** Whether the paid checks are wanted. */
  value: boolean;
  onChange: (wanted: boolean) => void;
  /** How many email addresses and phone numbers are about to be added (1 each for one lead). */
  emails?: number;
  phones?: number;
  disabled?: boolean;
  className?: string;
}

const FREE_LINE = 'Email addresses are checked for you when they are added: you see at once which ones are good.';

/**
 * Under the email and phone boxes of a form that adds leads or companies.
 * Everybody reads that emails are checked for them. The owner and admins also
 * get a box, ticked until they untick it, for the checks that use credits:
 * whether each mailbox exists, and what kind of line each phone number is.
 */
export const CheckChoice: React.FC<CheckChoiceProps> = ({ workspaceId, value, onChange, emails = 1, phones = 1, disabled, className }) => {
  const paid = usePaidChecks(workspaceId);
  const cost = (paid.deepEmail ? emails : 0) + (paid.phones ? phones : 0);
  if (!paid.deepEmail && !paid.phones) return <p className={cn('text-xs text-muted-foreground', className)}>{FREE_LINE}</p>;
  const what = paid.deepEmail && paid.phones
    ? 'Also ask if each mailbox exists and what kind of line each phone number is'
    : paid.deepEmail ? 'Also ask if each mailbox exists' : 'Also ask what kind of line each phone number is';
  return (
    <label className={cn('flex items-start gap-2 rounded-lg border border-border px-3 py-2.5 text-sm', className)}>
      <input
        type="checkbox" className="mt-0.5 size-4 accent-primary" checked={value} disabled={disabled}
        onChange={(e) => { rememberPaidChecks(e.target.checked); onChange(e.target.checked); }}
      />
      <span>
        {what}
        <span className="block text-xs text-muted-foreground">
          {cost > 0
            ? `Up to ${cost.toLocaleString('en-GB')} ${cost === 1 ? 'credit' : 'credits'}: 1 for each address and each number that is checked. `
            : ''}
          The free email check runs either way.
        </span>
      </span>
    </label>
  );
};
