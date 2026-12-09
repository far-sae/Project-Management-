import { useEffect, useState } from "react";
import type { HeldStatus } from "@/lib/clockOutRequest";
import { heldShifts } from "@/services/supabase/clockOutRequests";

const NONE: Map<string, HeldStatus> = new Map();

/**
 * The shifts whose hours wait: the person gave the end themselves ("forgot to
 * clock out") and the owner or HR has not approved it yet, or declined it.
 * Shift id to state, for the small mark on a shift. The person gets their
 * own; the owner and HR get the team's (the database decides).
 *
 * Read again when `refreshKey` changes (the list of shifts, say) and when the
 * person comes back to the tab. Empty when it cannot be read: a mark that is
 * missing must not take the page down.
 */
export function useHeldShifts(organizationId: string | null | undefined, refreshKey?: unknown): Map<string, HeldStatus> {
  const [held, setHeld] = useState<Map<string, HeldStatus>>(NONE);

  useEffect(() => {
    if (!organizationId) {
      setHeld(NONE);
      return;
    }
    let alive = true;
    const load = () => {
      heldShifts(organizationId)
        .then((next) => {
          if (alive) setHeld(next.size ? next : NONE);
        })
        .catch(() => {
          if (alive) setHeld(NONE);
        });
    };
    load();
    window.addEventListener("focus", load);
    return () => {
      alive = false;
      window.removeEventListener("focus", load);
    };
  }, [organizationId, refreshKey]);

  return held;
}
