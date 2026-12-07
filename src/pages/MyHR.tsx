import React from 'react';
import { AppHeader } from '@/components/layout/AppHeader';
import { PageHeader } from '@/components/common/PageHeader';
import { useLeave } from '@/hooks/useLeave';
import { MyHrPanel } from '@/components/myHr/MyHrPanel';

/**
 * HR for somebody who has only their own: their hours, leave, payslips,
 * documents and expenses. It opens from the one "HR" of the menu (see
 * HrEntry.tsx). The owner and the people given HR have the same under the
 * "Me" tab of the full HR page.
 */
export const MyHR: React.FC = () => {
  const leave = useLeave();
  return (
    <main className="flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-background">
      <AppHeader left={<span className="text-sm font-semibold">HR</span>} />
      <div className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden">
        <div className="flex w-full flex-col gap-6 px-4 py-6 lg:px-6">
          <PageHeader title="My HR" description="Your own hours, leave, pay, papers and expenses. Only you and HR see them." />
          <MyHrPanel leave={leave} readTabParam />
        </div>
      </div>
    </main>
  );
};

export default MyHR;
