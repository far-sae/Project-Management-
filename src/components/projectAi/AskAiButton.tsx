// "Ask AI" on the project page and on the Project Management home page. It
// opens the AI page with the Projects agent chosen, and on a project page with
// that project as what the chat is about. It is there only for a person who
// may change tasks: not for a viewer, not when the page is closed for them,
// and not when the owner switched the AI off for them (Team page, "Pages":
// project_ai on the project page, action_ai for the whole AI page).
import React from 'react';
import { useNavigate } from 'react-router-dom';
import { Sparkles } from 'lucide-react';
import { AI_PART } from '../../../api/_automation/shared/aiChat';
import { Button } from '@/components/ui/button';
import { useOrganization } from '@/context/OrganizationContext';
import type { PageKey } from '@/lib/pageCatalog';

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
  return org.partOpen ? org.partOpen(PROJECT_AI_PART) && org.partOpen(AI_PART) : true;
}

/** Where the button goes: the AI page, the Projects agent, and the one project when there is one. */
export function askAiPath(projectIds: string[]): string {
  const q = new URLSearchParams({ agent: 'projects' });
  if (projectIds.length === 1) q.set('project', projectIds[0]);
  return `/ai?${q.toString()}`;
}

type Props = {
  /** The project of the page, or the projects the home page shows (none on a new account: the AI can make the first one). */
  projectIds: string[];
  page: PageKey;
  className?: string;
};

export const AskAiButton: React.FC<Props> = ({ projectIds, page, className }) => {
  const allowed = useAskAiAllowed(page);
  const navigate = useNavigate();
  if (!allowed) return null;
  return (
    <Button variant="outline" className={className} onClick={() => navigate(askAiPath(page === 'project_management' ? projectIds : []))}>
      <Sparkles className="h-4 w-4" aria-hidden />
      Ask AI
    </Button>
  );
};
