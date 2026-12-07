import React, { useCallback } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Loader2 } from 'lucide-react';
import { AppHeader } from '@/components/layout/AppHeader';
import { PageHeader } from '@/components/common/PageHeader';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useAuth } from '@/context/AuthContext';
import { useOrganization } from '@/context/OrganizationContext';
import { useLeave } from '@/hooks/useLeave';
import { MyHoursTab } from '@/components/myHr/MyHoursTab';
import { MyLeaveTab } from '@/components/myHr/MyLeaveTab';
import { MyPayslipsTab } from '@/components/myHr/MyPayslipsTab';
import { MyDocumentsTab } from '@/components/myHr/MyDocumentsTab';
import { MyExpensesTab } from '@/components/myHr/MyExpensesTab';

const TABS = [
  { value: 'hours', label: 'My hours' },
  { value: 'leave', label: 'My leave' },
  { value: 'payslips', label: 'My payslips' },
  { value: 'documents', label: 'My documents' },
  { value: 'expenses', label: 'My expenses' },
] as const;
type MyHrTab = (typeof TABS)[number]['value'];
const isTab = (v: string | null): v is MyHrTab => TABS.some((t) => t.value === v);

const TAB_PANEL = 'mt-0';

/**
 * My HR: every person's own hours, leave, payslips, documents and expenses.
 * Open to everybody in the organisation; each person sees only their own (the
 * database makes sure of it: see 251_hr_self_service.sql).
 */
export const MyHR: React.FC = () => {
  const { user } = useAuth();
  const { organization } = useOrganization();
  const leave = useLeave();
  const orgId = organization?.organizationId ?? null;
  const userId = user?.userId ?? null;

  // The open tab lives in the address (?tab=leave) so it can be linked to.
  const [searchParams, setSearchParams] = useSearchParams();
  const tabParam = searchParams.get('tab');
  const activeTab: MyHrTab = isTab(tabParam) ? tabParam : 'hours';
  const openTab = useCallback(
    (tab: string) => {
      const next = new URLSearchParams(searchParams);
      if (tab === 'hours') next.delete('tab');
      else next.set('tab', tab);
      setSearchParams(next, { replace: true });
    },
    [searchParams, setSearchParams],
  );

  const settings = organization?.settings as { payrollYearStart?: string | null } | undefined;

  return (
    <main className="flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-background">
      <AppHeader left={<span className="text-sm font-semibold">My HR</span>} />
      <div className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden">
        <div className="flex w-full flex-col gap-6 px-4 py-6 lg:px-6">
          <PageHeader title="My HR" description="Your own hours, leave, pay, papers and expenses. Only you and HR see them." />
          {!orgId || !userId ? (
            <div className="flex items-center justify-center py-12">
              <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" aria-label="Loading" />
            </div>
          ) : (
            <Tabs value={activeTab} onValueChange={openTab} className="flex flex-col gap-6">
              <div className="overflow-x-auto border-b border-border">
                <TabsList className="border-b-0">
                  {TABS.map((t) => (
                    <TabsTrigger key={t.value} value={t.value}>
                      {t.label}
                    </TabsTrigger>
                  ))}
                </TabsList>
              </div>
              <TabsContent value="hours" className={TAB_PANEL}>
                <MyHoursTab organizationId={orgId} userId={userId} />
              </TabsContent>
              <TabsContent value="leave" className={TAB_PANEL}>
                <MyLeaveTab userId={userId} leave={leave} />
              </TabsContent>
              <TabsContent value="payslips" className={TAB_PANEL}>
                <MyPayslipsTab
                  organizationId={orgId}
                  company={organization?.name ?? ''}
                  country={organization?.country ?? null}
                  payrollYearStart={settings?.payrollYearStart ?? null}
                />
              </TabsContent>
              <TabsContent value="documents" className={TAB_PANEL}>
                <MyDocumentsTab organizationId={orgId} userId={userId} />
              </TabsContent>
              <TabsContent value="expenses" className={TAB_PANEL}>
                <MyExpensesTab userId={userId} />
              </TabsContent>
            </Tabs>
          )}
        </div>
      </div>
    </main>
  );
};

export default MyHR;
