import { useMemo } from 'react';
import { useOrganization } from '@/context/OrganizationContext';
import { companyTimeZone, hasSavedTimeZone } from '@/lib/companyTime';

/**
 * The company time zone that HR counts days in (see lib/companyTime.ts):
 * the one the owner saved in HR settings, else the browser's own.
 */
export function useCompanyTimeZone(): { timeZone: string; saved: boolean } {
  const { organization } = useOrganization();
  const settings = organization?.settings;
  return useMemo(
    () => ({ timeZone: companyTimeZone(settings), saved: hasSavedTimeZone(settings) }),
    [settings],
  );
}
