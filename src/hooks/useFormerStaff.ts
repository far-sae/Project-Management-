import { useEffect, useMemo, useState } from 'react';
import { useOrganization } from '@/context/OrganizationContext';
import { listHrLeavers, type HrLeaver } from '@/services/supabase/hrLeavers';
import { formerStaffCheck } from '@/lib/formerStaff';

/**
 * Says whether a person left the company: not in the team's member list any
 * more, or the owner said they left ("Has left") and they have not joined
 * again. Used so former staff are never shown as "On the clock".
 */
export function useFormerStaff(): (userId: string) => boolean {
  const { organization } = useOrganization();
  const orgId = organization?.organizationId ?? null;
  const members = organization?.members;
  const [leavers, setLeavers] = useState<HrLeaver[]>([]);

  useEffect(() => {
    if (!orgId) {
      setLeavers([]);
      return;
    }
    let cancelled = false;
    listHrLeavers(orgId)
      .then((list) => {
        if (!cancelled) setLeavers(list);
      })
      .catch(() => {
        // Only the owner and the people with HR may read the list; without it
        // the member list alone still says who left.
        if (!cancelled) setLeavers([]);
      });
    return () => {
      cancelled = true;
    };
  }, [orgId]);

  return useMemo(() => formerStaffCheck(members, leavers), [members, leavers]);
}
