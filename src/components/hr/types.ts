import type { EmployeeProfile } from '@/services/supabase/employees';

/** One person in the organization, as the HR tabs see them. */
export interface HrPerson {
  userId: string;
  displayName: string;
  email: string;
  photoURL?: string;
  /** Organization role: owner | admin | member | viewer. */
  role?: string;
  /** HR profile, when one has been filled in. */
  profile: EmployeeProfile | null;
}

export const HR_TABS = [
  { value: 'overview', label: 'Overview' },
  { value: 'people', label: 'People' },
  { value: 'attendance', label: 'Attendance' },
  { value: 'leave', label: 'Leave' },
  { value: 'time-tracking', label: 'Time tracking' },
  { value: 'payroll', label: 'Payroll' },
  { value: 'expenses', label: 'Expenses' },
  { value: 'income', label: 'Income' },
  { value: 'documents', label: 'Documents' },
] as const;

export type HrTab = (typeof HR_TABS)[number]['value'];

/** The tabs that show what people are paid, what was spent and what came in. */
export const HR_PAY_TABS: HrTab[] = ['payroll', 'expenses', 'income'];

/** The tabs one person has. Somebody the owner gave "HR without pay" has no tab that is about pay. */
export const hrTabsFor = (who: { isOwner?: boolean; hrAccess?: string | null }): Array<(typeof HR_TABS)[number]> =>
  HR_TABS.filter((t) => who.isOwner || who.hrAccess !== 'use' || !HR_PAY_TABS.includes(t.value));

export const isHrTab = (value: string | null): value is HrTab =>
  HR_TABS.some((t) => t.value === value);
