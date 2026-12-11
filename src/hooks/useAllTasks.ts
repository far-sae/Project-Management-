import { useState, useEffect, useCallback, useMemo, useRef } from "react";
import { useAuth } from "@/context/AuthContext";
import { useOrganization } from "@/context/OrganizationContext";
import {
  fetchOrganizationTasks,
  getTasksAssignedToUser,
} from "@/services/supabase/database";
import { publicMessage } from "@/lib/publicError";
import { Task } from "@/types";
import { TASKS_CHANGED_EVENT } from "@/services/supabase/taskMove";

export const useAllTasks = () => {
  const { user } = useAuth();
  const { organization } = useOrganization();
  const [tasks, setTasks] = useState<Task[]>([]);
  const [loading, setLoading] = useState(true);
  /** Plain words when the tasks could not be read; null otherwise. */
  const [error, setError] = useState<string | null>(null);

  const orgId = useMemo(
    () =>
      organization?.organizationId ||
      user?.organizationId ||
      (user ? `local-${user.userId}` : ""),
    [organization?.organizationId, user?.organizationId, user?.userId],
  );

  /** The person and organisation whose tasks are on screen. */
  const readFor = useRef<string | null>(null);

  const refresh = useCallback(async () => {
    if (!user) {
      setTasks([]);
      setLoading(false);
      return;
    }
    // Loading is shown for the first read only: a later read keeps the tasks on screen until the new list is there.
    const scope = `${user.userId}|${orgId}`;
    if (readFor.current !== scope) setLoading(true);
    try {
      const [orgTasks, assignedTasks] = await Promise.all([
        orgId && !orgId.startsWith("local-")
          ? fetchOrganizationTasks(orgId)
          : Promise.resolve([]),
        getTasksAssignedToUser(user.userId), // ← no orgId needed anymore
      ]);

      const byId = new Map<string, Task>();
      for (const t of [...orgTasks, ...assignedTasks]) {
        if (!byId.has(t.taskId)) byId.set(t.taskId, t);
      }

      setTasks([...byId.values()]);
      setError(null);
      readFor.current = scope;
    } catch (err) {
      console.error("❌ useAllTasks error:", err);
      setError(publicMessage(err, "Tasks could not be loaded. Please try again."));
      if (readFor.current !== scope) setTasks([]);
    } finally {
      setLoading(false);
    }
  }, [orgId, user]);

  useEffect(() => {
    refresh();
  }, [refresh]);

  // A task moved to another project — reload so it shows under the new one.
  useEffect(() => {
    const onTasksChanged = () => void refresh();
    window.addEventListener(TASKS_CHANGED_EVENT, onTasksChanged);
    return () => window.removeEventListener(TASKS_CHANGED_EVENT, onTasksChanged);
  }, [refresh]);

  const tasksAssignedToMe = tasks.filter((t) =>
    t.assignees?.some((a) => a.userId === user?.userId),
  );

  const todayTasks = tasksAssignedToMe.filter((t) => {
    if (!t.dueDate) return false;
    const d = new Date(t.dueDate);
    const today = new Date();
    return d.toDateString() === today.toDateString();
  });

  const upcomingTasks = tasksAssignedToMe
    .filter((t) => {
      if (!t.dueDate) return false;
      const d = new Date(t.dueDate);
      const today = new Date();
      today.setHours(0, 0, 0, 0);
      return d >= today;
    })
    .sort(
      (a, b) => new Date(a.dueDate!).getTime() - new Date(b.dueDate!).getTime(),
    )
    .slice(0, 10);

  const overdueTasks = tasksAssignedToMe.filter((t) => {
    if (!t.dueDate || t.status === "done") return false;
    return new Date(t.dueDate) < new Date();
  });

  return {
    tasks,
    tasksAssignedToMe,
    todayTasks,
    upcomingTasks,
    overdueTasks,
    loading,
    error,
    refresh,
  };
};
