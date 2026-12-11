// Who has "Payroll tax and filing": the tax numbers of the business and the
// files for the government. The owner always; anybody else (an admin too)
// only when the owner gave them the part on the Team page, and only if they
// are in payroll at all. Closed where nothing is known (no organisation):
// these numbers are never shown by default.
//
// The database says the same (has_payroll_tax_access in
// supabase/migrations/278_payroll_tax.sql).
import { useOrganization } from '@/context/OrganizationContext';
import { hrRights } from '@/lib/memberAccess';

/** The key of the part, as in ACCESS_PARTS. */
export const PAYROLL_TAX_PART = 'hr_payroll_tax';

export function payrollTaxOpen(org: {
  isOwner?: boolean; isAdmin?: boolean; hrAccess?: 'none' | 'use' | 'manage' | null; partOpen?: (key: string) => boolean;
} | null | undefined): boolean {
  if (!org) return false;
  if (org.isOwner) return true;
  if (!org.partOpen) return false;
  if (!hrRights({ isOwner: false, isAdmin: org.isAdmin, hrAccess: org.hrAccess }).payroll) return false;
  return org.partOpen('hr_payroll') && org.partOpen(PAYROLL_TAX_PART);
}

export function usePayrollTaxAccess(): boolean {
  let org: ReturnType<typeof useOrganization> | null = null;
  try {
    // Called once on every render, always: the try only catches a screen with no organisation around it.
    // eslint-disable-next-line react-hooks/rules-of-hooks
    org = useOrganization();
  } catch {
    org = null;
  }
  return payrollTaxOpen(org);
}
