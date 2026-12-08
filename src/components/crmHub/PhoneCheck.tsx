// Checking a lead's phone number, like emails are checked: is it a real
// number, and is it a mobile, a landline or an internet (VoIP) number.
//
// PhoneCheckBadge: what a check found, as a small badge with a plain hint.
// LeadPhoneCheck: the badge on a lead's page, and a "Check number" button for
// the owner and admins (1 credit; free when the same number was checked in
// the last 30 days). The result is kept on the lead by the server.
import React, { useEffect, useState } from 'react';
import { format } from 'date-fns';
import { Loader2, PhoneCall } from 'lucide-react';
import { toast } from 'sonner';
import { useOrganization } from '@/context/OrganizationContext';
import { checkLeadPhone, errorSentence, prospectSetup } from '@/services/prospects/client';
import { OutOfCreditsHint } from '@/components/credits/OutOfCreditsHint';
import { SetupHint } from '@/components/common/SetupHint';
import { StatusPill } from '@/components/common/StatusPill';
import { Button } from '@/components/ui/button';
import type { CrmContact } from '@/types/crmHub';
import { currentPhoneCheck, phoneBadge, type StoredPhoneCheck } from '../../../api/_prospect/shared/phone';

type BadgeInput = Parameters<typeof phoneBadge>[0];

const checkedOn = (at: string | null | undefined): string => {
  const when = at ? new Date(at) : null;
  return when && Number.isFinite(when.getTime()) ? ` Checked ${format(when, 'd MMM yyyy')}.` : '';
};

/** What a check of a phone number found. "Not checked" when there is none. */
export const PhoneCheckBadge: React.FC<{ check: BadgeInput }> = ({ check }) => {
  const badge = phoneBadge(check);
  const hint = `${badge.hint}${check?.status ? checkedOn(check.checkedAt) : ''}`;
  return (
    <span title={hint} className="inline-flex">
      <StatusPill tone={badge.tone} title={hint}>{badge.text}</StatusPill>
      <span className="sr-only">{` ${hint}`}</span>
    </span>
  );
};

interface LeadPhoneCheckProps {
  contact: CrmContact;
  /** The new check, to be shown on the page (the server has kept it on the lead). */
  onChecked: (check: StoredPhoneCheck) => void;
}

/** The badge next to a lead's phone number, and the owner's and admins' "Check number" button. */
export const LeadPhoneCheck: React.FC<LeadPhoneCheckProps> = ({ contact, onChecked }) => {
  const { isAdmin } = useOrganization();
  const workspaceId = contact.workspaceId;
  /** Whether numbers can be checked from this workspace: asked once, for the owner and admins only. */
  const [available, setAvailable] = useState(false);
  const [setupProblem, setSetupProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [notKept, setNotKept] = useState(false);

  useEffect(() => {
    if (!isAdmin || !workspaceId) return;
    let alive = true;
    prospectSetup(workspaceId)
      .then((s) => { if (alive) { setAvailable(s.phoneCheck === true); setSetupProblem(s.phoneCheck ? null : s.phoneProblem ?? null); } })
      .catch(() => { if (alive) setAvailable(false); });
    return () => { alive = false; };
  }, [isAdmin, workspaceId]);

  if (!contact.phone) return null;
  const current = currentPhoneCheck(contact.phone, contact.phoneCheck);

  const check = async () => {
    if (!workspaceId) return;
    setBusy(true);
    setProblem(null);
    try {
      const answer = await checkLeadPhone(workspaceId, contact.id);
      const r = answer.results[0];
      if (!r) return;
      setNotKept(answer.saved === false);
      if (r.checkedAt) {
        onChecked({ status: r.status, lineType: r.lineType, carrier: r.carrier, checkedAt: r.checkedAt, e164: r.e164 });
        toast.success(`Number checked: ${phoneBadge(r).text}.`);
      } else {
        setProblem(phoneBadge(r).hint);
      }
    } catch (err) {
      setProblem(errorSentence(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <span className="mt-1 flex flex-col items-start gap-1">
      <span className="flex flex-wrap items-center gap-1.5">
        <PhoneCheckBadge check={current} />
        {current?.carrier && <span className="text-xs text-muted-foreground">{current.carrier}</span>}
        {isAdmin && available && (
          <Button
            variant="ghost" size="sm" className="h-7 px-2 text-xs" disabled={busy} onClick={() => void check()}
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
      {isAdmin && !available && setupProblem && (
        <span className="text-xs text-muted-foreground"><SetupHint other={null}>{setupProblem}</SetupHint></span>
      )}
      {notKept && (
        <span className="text-xs text-muted-foreground">
          <SetupHint other={null}>The result was not kept on the lead: run supabase/crm_setup.sql in the Supabase SQL editor (file 256).</SetupHint>
        </span>
      )}
    </span>
  );
};
