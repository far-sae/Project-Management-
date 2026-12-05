// The CRM's Inbox: what leads wrote back to the emails written on their lead
// page (migration 236). Each answer is on the lead's timeline too. Answers to
// campaigns and sequences are the Email area's own list and never show here:
// the two inboxes are kept apart (RepliesTab, source "crm").
//
// It is not the whole of a mailbox: the app reads only the answers to emails
// it sent itself, never a person's other mail.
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
          description="What leads wrote back to the emails you write on a lead's page. Each answer is on the lead's timeline too. Answers to campaigns and sequences are in Email."
          actions={<Button asChild variant="outline"><Link to="/email?tab=replies"><Mail aria-hidden />Open Email</Link></Button>}
        />
        <RepliesTab orgId={orgId} workspaceId={workspaceId} source="crm" />
      </div>
    </main>
  );
};

export default CrmInboxPage;
