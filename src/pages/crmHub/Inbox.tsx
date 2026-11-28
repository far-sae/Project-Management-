// The CRM's Inbox: what the people who were emailed wrote back, from every
// mailbox connected to the workspace, in one list. It is the same list as
// Email's own (RepliesTab), so an answer reads the same in both places.
//
// It is not the whole of each mailbox: the app reads only the answers to
// emails it sent itself, never a person's other mail.
import React from 'react';
import { Link } from 'react-router-dom';
import { Mail } from 'lucide-react';
import { PageHeader } from '@/components/common/PageHeader';
import { RepliesTab } from '@/components/email/RepliesTab';
import { Button } from '@/components/ui/button';
import { useOrganization } from '@/context/OrganizationContext';
import { useSelectedWorkspace } from '@/hooks/useSelectedWorkspace';

export const CrmInboxPage: React.FC = () => {
  const { organization } = useOrganization();
  const { selected } = useSelectedWorkspace();
  const orgId = organization?.organizationId ?? '';
  const workspaceId = selected?.workspaceId ?? null;

  return (
    <main className="min-w-0 flex-1 overflow-y-auto bg-background">
      <div className="flex w-full flex-col gap-6 px-4 py-6 lg:px-6">
        <PageHeader
          title="Inbox"
          description="What people wrote back to your emails, from every mailbox connected to this workspace. Open one to read it in full. Other mail in those mailboxes is not read."
          actions={<Button asChild variant="outline"><Link to="/email?tab=replies"><Mail aria-hidden />Open Email</Link></Button>}
        />
        <RepliesTab orgId={orgId} workspaceId={workspaceId} />
      </div>
    </main>
  );
};

export default CrmInboxPage;
