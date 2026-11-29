// Whether a part of a page (a tab or a window) is open for the person using
// the app: the owner can close one for one person on the Team page. Open where
// there is nothing to say otherwise (no organisation, or a screen in a test).
import { useCallback } from 'react';
import { useOrganization } from '@/context/OrganizationContext';

export function usePartOpen(): (key: string) => boolean {
  let org: ReturnType<typeof useOrganization> | null = null;
  try {
    // Called once on every render, always: the try only catches a screen with no organisation around it.
    // eslint-disable-next-line react-hooks/rules-of-hooks
    org = useOrganization();
  } catch {
    org = null;
  }
  const check = org?.partOpen;
  return useCallback((key: string) => (check ? check(key) : true), [check]);
}
