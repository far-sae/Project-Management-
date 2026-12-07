// "Ask AI" on the project page and on the Project Management home page. It
// is there only for a person who may change tasks: not for a viewer, not when
// the page is closed for them, and not when the owner switched the AI
// assistant off for them (Team page, "Pages": project_ai).
import React, { useState } from 'react';
import { Sparkles } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useOrganization } from '@/context/OrganizationContext';
import type { PageKey } from '@/lib/pageCatalog';
import { AskAiPanel } from './AskAiPanel';

export const PROJECT_AI_PART = 'project_ai';

/** Whether this person may use the AI assistant on this page. */
export function useAskAiAllowed(page: PageKey): boolean {
  let org: ReturnType<typeof useOrganization> | null = null;
  try {
    // Called once on every render, always: the try only catches a screen with no organisation around it.
    // eslint-disable-next-line react-hooks/rules-of-hooks
    org = useOrganization();
  } catch {
    org = null;
  }
  if (!org) return false;
  if (org.isViewer) return false;
  if (org.canAccessPage && !org.canAccessPage(page)) return false;
  return org.partOpen ? org.partOpen(PROJECT_AI_PART) : true;
}

type Props = {
  /** The project of the page, or the projects the home page shows. */
  projectIds: string[];
  page: PageKey;
  className?: string;
};

export const AskAiButton: React.FC<Props> = ({ projectIds, page, className }) => {
  const allowed = useAskAiAllowed(page);
  const [open, setOpen] = useState(false);
  if (!allowed || projectIds.length === 0) return null;
  return (
    <>
      <Button variant="outline" className={className} onClick={() => setOpen(true)}>
        <Sparkles className="h-4 w-4" aria-hidden />
        Ask AI
      </Button>
      {open && <AskAiPanel open={open} onOpenChange={setOpen} projectIds={projectIds} />}
    </>
  );
};
