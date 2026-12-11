// The workspace whose tax set-up shows. The set-up is kept for one workspace
// (one employer) at a time, and the page follows the workspace chosen in the
// menu: with "All workspaces" chosen nothing of any workspace shows, unless
// there is only one workspace, which is then the one.
import { useSelectedWorkspace } from '@/hooks/useSelectedWorkspace';

export interface TaxWorkspace {
  /** The workspace in use, or null when one must be chosen first. */
  workspace: { workspaceId: string; name: string } | null;
  /** False while the list of workspaces is still being read. */
  known: boolean;
  /** How many workspaces there are to choose from. */
  count: number;
}

export function useTaxWorkspace(): TaxWorkspace {
  const { selected, workspaces, workspacesKnown } = useSelectedWorkspace();
  const one = selected ?? (workspaces.length === 1 ? workspaces[0]! : null);
  return {
    workspace: workspacesKnown && one ? { workspaceId: one.workspaceId, name: one.name } : null,
    known: workspacesKnown,
    count: workspaces.length,
  };
}
