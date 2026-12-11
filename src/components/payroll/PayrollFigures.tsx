// The payroll figures of a pay run, for the country the organisation pays in.
//
// Every country counts its pay year from its own day. That day is taken from
// the organisation's country and can be changed here; it is kept with the
// organisation's settings. A pay year from 6 April is the United Kingdom's:
// the figures then follow the UK format (National Insurance, the Employee YTD
// file). Any other day shows the pay lines, which every country can use.
import React, { useId, useState } from 'react';
import { toast } from 'sonner';
import { PayLinesPanel } from '@/components/payroll/PayLinesPanel';
import { UkPayrollPanel } from '@/components/payroll/UkPayrollPanel';
import { useOrganization } from '@/context/OrganizationContext';
import { PAY_YEAR_STARTS, yearStartFor } from '@/lib/payLines';
import { publicMessage } from '@/lib/publicError';
import { updateOrganization } from '@/services/supabase/organizations';
import type { PayrollItem, PayrollRun } from '@/services/supabase/payroll';

/** The United Kingdom's tax year starts on 6 April; no other country's does. */
const UK_YEAR_START = '04-06';

interface Props {
  run: PayrollRun;
  items: PayrollItem[];
  /** Whether this person may change payslips of this run. */
  canEdit: boolean;
  money: (amount: number, currency: string) => string;
  onDeductions: (item: PayrollItem, amount: number) => Promise<void>;
}

export const PayrollFigures: React.FC<Props> = ({ run, items, canEdit, money, onDeductions }) => {
  const id = useId();
  const { organization, refreshOrganization } = useOrganization();
  // What was just picked, until the organisation has it.
  const [picked, setPicked] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  /** The company name being typed for payslips; null until the box is touched. */
  const [typedName, setTypedName] = useState<string | null>(null);
  const keptName = organization?.settings?.payrollCompanyName?.trim() ?? '';

  /** Keeps the company name printed on payslips (empty: the organisation's own name is printed). */
  const keepName = async () => {
    const next = (typedName ?? keptName).trim().slice(0, 120);
    if (!organization || next === keptName) return;
    try {
      await updateOrganization(organization.organizationId, { settings: { ...organization.settings, payrollCompanyName: next } });
      await refreshOrganization({ silent: true });
      toast.success(next ? `Saved. Payslips now say ${next}.` : 'Saved. Payslips now say the name of your organisation.');
    } catch (error) {
      setTypedName(null);
      toast.error(publicMessage(error, 'The company name could not be saved. Please try again.'));
    }
  };

  const kept = organization?.settings?.payrollYearStart;
  const known = (value: string | undefined | null): value is string => !!value && PAY_YEAR_STARTS.some((s) => s.value === value);
  const yearStart = known(picked) ? picked : known(kept) ? kept : yearStartFor(organization?.country);

  const choose = async (next: string) => {
    if (!organization || !known(next) || next === yearStart) return;
    setPicked(next);
    setSaving(true);
    try {
      await updateOrganization(organization.organizationId, { settings: { ...organization.settings, payrollYearStart: next } });
      await refreshOrganization({ silent: true });
    } catch (error) {
      setPicked(null);
      toast.error(publicMessage(error, 'The start of the pay year could not be saved. Please try again.'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-3">
      {canEdit && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
          <label htmlFor={`${id}-year-start`} className="font-medium text-foreground">Pay year starts on</label>
          <select
            id={`${id}-year-start`} value={yearStart} disabled={saving} onChange={(e) => void choose(e.target.value)}
            className="h-11 rounded-md border border-input bg-background px-2 text-sm md:h-9"
          >
            {PAY_YEAR_STARTS.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
          </select>
          <span className="text-xs text-muted-foreground">
            The day your country counts its tax year from. 6 April is the United Kingdom&apos;s, and shows the UK figures.
          </span>
        </div>
      )}
      {canEdit && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
          <label htmlFor={`${id}-company`} className="font-medium text-foreground">Company name on payslips</label>
          <input
            id={`${id}-company`} type="text" maxLength={120} autoComplete="organization"
            value={typedName ?? keptName} placeholder={organization?.name ?? ''}
            onChange={(e) => setTypedName(e.target.value)} onBlur={() => void keepName()}
            onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }}
            className="h-11 w-full max-w-xs rounded-md border border-input bg-background px-2 text-sm md:h-9"
          />
          <span className="text-xs text-muted-foreground">Printed at the top of every payslip. Empty: the name of your organisation.</span>
        </div>
      )}
      {yearStart === UK_YEAR_START ? (
        <UkPayrollPanel run={run} items={items} canEdit={canEdit} money={money} onDeductions={onDeductions} />
      ) : (
        <PayLinesPanel run={run} items={items} canEdit={canEdit} money={money} onDeductions={onDeductions} country={organization?.country} yearStart={yearStart} />
      )}
    </div>
  );
};

export default PayrollFigures;
