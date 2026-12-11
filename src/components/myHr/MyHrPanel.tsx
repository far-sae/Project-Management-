import { payslipCompany } from '@/lib/payRun';
import React, { useCallback } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Loader2 } from 'lucide-react';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useAuth } from '@/context/AuthContext';
import { useOrganization } from '@/context/OrganizationContext';
import type { UseLeave } from '@/hooks/useLeave';
import { MyHoursTab } from './MyHoursTab';
import { MyLeaveTab } from './MyLeaveTab';
import { MyPayslipsTab } from './MyPayslipsTab';
import { MyDocumentsTab } from './MyDocumentsTab';
import { MyExpensesTab } from './MyExpensesTab';

export const MY_HR_TABS = [
  { value: 'hours', label: 'My hours' },
  { value: 'leave', label: 'My leave' },
  { value: 'payslips', label: 'My payslips' },
  { value: 'documents', label: 'My documents' },
  { value: 'expenses', label: 'My expenses' },
] as const;
export type MyHrTab = (typeof MY_HR_TABS)[number]['value'];
export const isMyHrTab = (v: string | null): v is MyHrTab => MY_HR_TABS.some((t) => t.value === v);

/** The address word of the open tab: /hr?me=leave. */
const PARAM = 'me';

interface MyHrPanelProps {
  /** The leave of the organisation, as useLeave gives it: the panel shows the person's own only. */
  leave: UseLeave;
  /**
   * Also read the tab from ?tab= when ?me= says nothing. For the page of somebody who
   * has only their own HR, where old links say /hr?tab=leave.
   */
  readTabParam?: boolean;
}

/**
 * A person's own hours, leave, payslips, documents and expenses, one tab each.
 * Everybody in the team has it; each person sees only their own (the database
 * makes sure of it: see 251_hr_self_service.sql).
 */
export const MyHrPanel: React.FC<MyHrPanelProps> = ({ leave, readTabParam = false }) => {
  const { user } = useAuth();
  const { organization } = useOrganization();
  const orgId = organization?.organizationId ?? null;
  const userId = user?.userId ?? null;

  const [searchParams, setSearchParams] = useSearchParams();
  const asked = searchParams.get(PARAM) ?? (readTabParam ? searchParams.get('tab') : null);
  const activeTab: MyHrTab = isMyHrTab(asked) ? asked : 'hours';
  const openTab = useCallback(
    (tab: string) => {
      const next = new URLSearchParams(searchParams);
      if (readTabParam) next.delete('tab');
      if (tab === 'hours') next.delete(PARAM);
      else next.set(PARAM, tab);
      setSearchParams(next, { replace: true });
    },
    [searchParams, setSearchParams, readTabParam],
  );

  const settings = organization?.settings as { payrollYearStart?: string | null } | undefined;

  if (!orgId || !userId) {
    return (
      <div className="flex items-center justify-center py-12">
        <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" aria-label="Loading" />
      </div>
    );
  }

  return (
    <Tabs value={activeTab} onValueChange={openTab} className="flex flex-col gap-6">
      <div className="overflow-x-auto border-b border-border">
        <TabsList className="border-b-0">
          {MY_HR_TABS.map((t) => (
            <TabsTrigger key={t.value} value={t.value}>
              {t.label}
            </TabsTrigger>
          ))}
        </TabsList>
      </div>
      <TabsContent value="hours" className="mt-0">
        <MyHoursTab organizationId={orgId} userId={userId} />
      </TabsContent>
      <TabsContent value="leave" className="mt-0">
        <MyLeaveTab userId={userId} leave={leave} />
      </TabsContent>
      <TabsContent value="payslips" className="mt-0">
        <MyPayslipsTab
          organizationId={orgId}
          company={payslipCompany(organization)}
          country={organization?.country ?? null}
          payrollYearStart={settings?.payrollYearStart ?? null}
        />
      </TabsContent>
      <TabsContent value="documents" className="mt-0">
        <MyDocumentsTab organizationId={orgId} userId={userId} />
      </TabsContent>
      <TabsContent value="expenses" className="mt-0">
        <MyExpensesTab userId={userId} />
      </TabsContent>
    </Tabs>
  );
};

export default MyHrPanel;
