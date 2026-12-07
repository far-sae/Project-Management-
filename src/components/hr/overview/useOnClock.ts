import { useEffect, useMemo, useState } from 'react';
import { useOrganization } from '@/context/OrganizationContext';
import { subscribeToTimeEntries, type TimeEntry } from '@/services/supabase/timeEntries';
import { buildAttendance, summarizeAttendance } from '@/lib/attendance';
import { companyTimeZone } from '@/lib/companyTime';
import { useFormerStaff } from '@/hooks/useFormerStaff';
import type { HrPerson } from '../types';

/**
 * Today's clock-in summary, from the same time entries and the same rules as
 * the Attendance tab so the two always agree. Null until the entries arrive.
 *
 * `inScope` limits it to the people in the selected workspace. Anyone with
 * time this week is counted even if they are not in `people`, so the entries
 * are limited too, not only the list of people. People who left are never
 * counted as on the clock (formerStaff.ts).
 */
export function useOnClock(people: HrPerson[], inScope?: (userId: string) => boolean) {
  const { organization } = useOrganization();
  const orgId = organization?.organizationId ?? '';
  // Today is the company's today, in its time zone.
  const timeZone = companyTimeZone(organization?.settings);
  const [entries, setEntries] = useState<TimeEntry[] | null>(null);
  const isFormer = useFormerStaff();

  useEffect(() => {
    if (!orgId) return;
    setEntries(null);
    return subscribeToTimeEntries(orgId, setEntries);
  }, [orgId]);

  return useMemo(() => {
    if (!entries) return null;
    const now = new Date();
    const rows = buildAttendance(
      inScope ? entries.filter((e) => inScope(e.userId)) : entries,
      people.map((p) => ({ userId: p.userId, name: p.displayName })),
      now,
      now,
      timeZone,
      { isFormer },
    );
    return summarizeAttendance(rows);
  }, [entries, people, inScope, timeZone, isFormer]);
}
