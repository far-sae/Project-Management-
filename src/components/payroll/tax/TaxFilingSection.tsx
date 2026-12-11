// HR → Payroll → "Tax and filing": the tax set-up of the employer, for the
// workspace chosen in the menu. One employer record per workspace; a team
// with staff in several countries adds one per country.
//
// Only the owner and people given "Payroll tax and filing" see it (and the
// database gives the rows to nobody else). Nothing here is a key or a
// technical step: the person types the legal numbers of the business and
// ticks what the law needs.
import React, { useCallback, useEffect, useId, useState } from 'react';
import { Landmark, Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { PageHeader } from '@/components/common/PageHeader';
import { HrSetupNotice } from '@/components/hr/HrSetupNotice';
import { EstimateNotice } from '@/components/payroll/EstimateNotice';
import { TaxEmployerCard } from '@/components/payroll/tax/TaxEmployerCard';
import { useAuth } from '@/context/AuthContext';
import { useOrganization } from '@/context/OrganizationContext';
import { useCompanyTimeZone } from '@/hooks/useCompanyTimeZone';
import { usePayrollTaxAccess } from '@/hooks/usePayrollTaxAccess';
import { useTaxWorkspace } from '@/hooks/useTaxWorkspace';
import { ymdInZone } from '@/lib/companyTime';
import { TAX_COUNTRIES, isTaxCountry, type TaxCountry } from '@/lib/payrollTaxNumbers';
import { publicMessage } from '@/lib/publicError';
import { PAYROLL_TAX_MIGRATION, listTaxEmployers, type TaxEmployer } from '@/services/supabase/payrollTax';

const NOTE = 'Until a licensed payroll partner is connected for your country, the app does not file anything. You keep your numbers here so they are ready, and you file and pay tax yourself.';

export const TaxFilingSection: React.FC = () => {
  const id = useId();
  const allowed = usePayrollTaxAccess();
  const { organization } = useOrganization();
  const { user } = useAuth();
  const { timeZone } = useCompanyTimeZone();
  const { workspace, known, count } = useTaxWorkspace();
  const organizationId = organization?.organizationId ?? null;
  const workspaceId = workspace?.workspaceId ?? null;

  const [employers, setEmployers] = useState<TaxEmployer[]>([]);
  /** Countries that were chosen and are not saved yet. */
  const [drafts, setDrafts] = useState<TaxCountry[]>([]);
  const [ready, setReady] = useState(true);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [picked, setPicked] = useState('');

  const load = useCallback(async () => {
    if (!allowed || !organizationId || !workspaceId) return;
    setLoading(true);
    setFailed(false);
    try {
      const got = await listTaxEmployers(organizationId, workspaceId);
      setEmployers(got.employers);
      setReady(got.ready);
    } catch (error) {
      setFailed(true);
      toast.error(publicMessage(error, 'The tax set-up could not be loaded. Please try again.'));
    } finally {
      setLoading(false);
    }
  }, [allowed, organizationId, workspaceId]);

  // Another workspace: nothing of the one before stays on the screen.
  useEffect(() => {
    setEmployers([]);
    setDrafts([]);
    setPicked('');
    void load();
  }, [load]);

  if (!allowed) return null;

  const today = ymdInZone(new Date(), timeZone);
  const byName = user?.displayName?.trim() || user?.email || null;
  const used = new Set<string>([...employers.map((e) => e.country), ...drafts]);
  const free = TAX_COUNTRIES.filter((c) => !used.has(c.code));
  const first = employers.length === 0 && drafts.length === 0;

  const add = (code: string) => {
    if (!isTaxCountry(code) || used.has(code)) return;
    setDrafts((now) => [...now, code]);
    setPicked('');
  };
  const saved = (employer: TaxEmployer) => {
    setEmployers((now) => (now.some((e) => e.country === employer.country) ? now.map((e) => (e.country === employer.country ? employer : e)) : [...now, employer]));
    setDrafts((now) => now.filter((c) => c !== employer.country));
  };
  const removed = (country: TaxCountry) => {
    setEmployers((now) => now.filter((e) => e.country !== country));
    setDrafts((now) => now.filter((c) => c !== country));
  };

  const header = (
    <PageHeader
      title="Tax and filing"
      description={workspace
        ? `The legal numbers of the employer and what the law needs from you, for ${workspace.name}.`
        : 'The legal numbers of the employer and what the law needs from you.'}
    />
  );

  if (!known) {
    return (
      <div className="flex flex-col gap-6">
        {header}
        <div className="flex items-center justify-center py-12"><Loader2 className="h-5 w-5 animate-spin text-muted-foreground" aria-label="Loading the tax set-up" /></div>
      </div>
    );
  }

  if (!workspace || !organizationId) {
    return (
      <div className="flex flex-col gap-6">
        {header}
        <div className="flex flex-col items-center gap-1 rounded-lg border border-border px-4 py-12 text-center">
          <Landmark className="mb-1 h-5 w-5 text-muted-foreground" aria-hidden />
          <p className="text-sm font-medium">{count === 0 ? 'Make a workspace first.' : 'Choose a workspace in the menu.'}</p>
          <p className="max-w-md text-xs text-muted-foreground">
            The tax set-up is kept for one workspace at a time: one employer for each workspace.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-6">
      {header}
      <EstimateNotice country={organization?.country} note={NOTE} />

      {!ready ? (
        <HrSetupNotice feature="Tax and filing" file={PAYROLL_TAX_MIGRATION} onRetry={() => void load()} />
      ) : loading ? (
        <div className="flex items-center justify-center py-12"><Loader2 className="h-5 w-5 animate-spin text-muted-foreground" aria-label="Loading the tax set-up" /></div>
      ) : failed ? (
        <div className="flex flex-col items-center gap-2 rounded-lg border border-border px-4 py-10 text-center">
          <p className="text-sm font-medium">The tax set-up could not be loaded.</p>
          <button type="button" className="text-sm font-medium text-primary underline-offset-4 hover:underline" onClick={() => void load()}>Try again</button>
        </div>
      ) : (
        <>
          {free.length > 0 && (
            <div className={first ? 'flex flex-col gap-2 rounded-lg border border-dashed border-foreground/20 px-4 py-5' : 'flex flex-col gap-2'}>
              <label htmlFor={`${id}-country`} className="text-sm font-medium text-foreground">
                {first ? 'Country of the employer' : 'Add another country'}
              </label>
              <p className="text-xs text-muted-foreground">
                {first
                  ? 'Choose the country this workspace employs people in. If it has staff in several countries, add one after the other.'
                  : 'For staff this workspace employs in another country.'}
              </p>
              <select
                id={`${id}-country`} value={picked} onChange={(e) => { setPicked(e.target.value); add(e.target.value); }}
                className="h-11 w-full max-w-xs rounded-md border border-input bg-background px-2 text-sm md:h-9"
              >
                <option value="">Choose a country</option>
                {free.map((c) => <option key={c.code} value={c.code}>{c.name}</option>)}
              </select>
            </div>
          )}

          {/* One list, so a country that was just saved stays the same card (and can say "Saved"). */}
          {[...employers.map((e) => ({ country: e.country, employer: e as TaxEmployer | null })), ...drafts.map((country) => ({ country, employer: null }))].map((one) => (
            <TaxEmployerCard
              key={`${workspace.workspaceId}:${one.country}`} organizationId={organizationId} workspaceId={workspace.workspaceId}
              country={one.country} employer={one.employer} byName={byName} today={today} onSaved={saved} onRemoved={removed}
            />
          ))}
        </>
      )}
    </div>
  );
};

export default TaxFilingSection;
