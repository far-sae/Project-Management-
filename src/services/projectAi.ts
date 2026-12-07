// The "Ask AI" window's call to the server: a plan of task changes from what
// the person wrote. The server changes nothing; see src/lib/projectAi/applyPlan.ts
// for how the page makes the changes after "Yes, do it".
import { automationClient } from '@/services/automation/client';
import type { ProjectAiPlan, ProjectAiRequest } from '../../api/_automation/shared/projectAi';
import { PROJECT_AI_MAX_PROJECTS } from '../../api/_automation/shared/projectAi';

/** The person's own time zone, so "next Friday" is their Friday. */
export function browserTimeZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  } catch {
    return 'UTC';
  }
}

export async function planProjectChanges(request: string, projectIds: string[]): Promise<ProjectAiPlan> {
  const body: ProjectAiRequest = { request, projectIds: projectIds.slice(0, PROJECT_AI_MAX_PROJECTS), timeZone: browserTimeZone() };
  return automationClient(null).call<ProjectAiPlan>('project-ai/plan', body);
}
