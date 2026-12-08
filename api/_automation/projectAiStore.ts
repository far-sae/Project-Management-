import type { SupabaseClient } from "@supabase/supabase-js";
import { StoreError } from "../_signroom/errors.js";
import { BOARD_COLUMNS } from "./defaults.js";
import type { ProjectAiPerson, ProjectAiPriority } from "./shared/projectAi.js";

/**
 * What the project AI assistant reads (with the service role): the projects
 * asked about, their organisation, and their tasks. It writes nothing: the
 * changes are made from the browser with the person's own sign-in.
 */

export type AiProject = {
  id: string;
  name: string;
  organizationId: string;
  workspaceId: string | null;
  ownerId: string | null;
  columns: Array<{ id: string; title: string }>;
  /** The people on the project (the members list and the project's owner), with their names. */
  members: ProjectAiPerson[];
};

export type AiTask = {
  id: string;
  projectId: string;
  title: string;
  status: string;
  /** The stored due date (a timestamp), or null. */
  dueAt: string | null;
  priority: ProjectAiPriority;
  assignees: Array<{ userId: string; displayName: string }>;
};

/** The organisation's row as the access check reads it (owner_id and the members list). */
export type AiOrg = { owner_id?: unknown; members?: unknown };

export interface ProjectAiStore {
  projects(ids: string[]): Promise<AiProject[]>;
  org(organizationId: string): Promise<AiOrg | null>;
  /** The person's rows of org_member_access (Team page, "Pages"): a page or part key, and 'off', 'use' or 'manage'. */
  access(organizationId: string, userId: string): Promise<Record<string, string>>;
  /** The tasks of these projects a person may be shown by the AI: no locked task. Most recently changed first, at most `limit`. */
  tasks(projectIds: string[], limit: number): Promise<AiTask[]>;
}

type Row = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

const str = (v: unknown): string => (typeof v === "string" ? v : "");
const priorityOf = (v: unknown): ProjectAiPriority => (v === "low" || v === "high" ? v : "medium");

function must<T>(r: { data: T | null; error: { message: string } | null }): T {
  if (r.error) throw new StoreError(r.error.message);
  return r.data as T;
}

/** The project's columns in board order; the app's own five when it has none. */
export function columnsOf(raw: unknown): Array<{ id: string; title: string }> {
  const list = Array.isArray(raw) ? (raw as Row[]).filter((c) => c && typeof c.id === "string" && c.id) : [];
  if (list.length === 0) return BOARD_COLUMNS.map((c) => ({ id: c.id, title: c.title }));
  return [...list].sort((a, b) => Number(a.order ?? 0) - Number(b.order ?? 0)).map((c) => ({ id: c.id as string, title: str(c.title) || (c.id as string) }));
}

export function supabaseProjectAiStore(sb: SupabaseClient): ProjectAiStore {
  return {
    async projects(ids) {
      if (ids.length === 0) return [];
      const rows = must(await sb.from("projects").select("project_id, name, organization_id, workspace_id, owner_id, columns, members").in("project_id", ids)) as Row[] | null;
      const list = rows ?? [];
      const people = new Set<string>();
      for (const p of list) {
        if (typeof p.owner_id === "string") people.add(p.owner_id);
        for (const m of Array.isArray(p.members) ? (p.members as Row[]) : []) {
          const id = str(m?.userId) || str(m?.user_id);
          if (id) people.add(id);
        }
      }
      // Names as the people themselves keep them; the members list is the fallback.
      const profiles = new Map<string, Row>();
      if (people.size > 0) {
        const got = await sb.from("user_profiles").select("id, email, display_name, photo_url").in("id", [...people]);
        if (!got.error) for (const p of (got.data ?? []) as Row[]) profiles.set(p.id, p);
      }
      return list.map((p): AiProject => {
        const listed = new Map<string, Row>();
        for (const m of Array.isArray(p.members) ? (p.members as Row[]) : []) {
          const id = str(m?.userId) || str(m?.user_id);
          if (id && !listed.has(id)) listed.set(id, m);
        }
        const ids = [...new Set([...(typeof p.owner_id === "string" ? [p.owner_id as string] : []), ...listed.keys()])];
        const members = ids.map((userId): ProjectAiPerson => {
          const prof = profiles.get(userId);
          const m = listed.get(userId);
          const email = str(prof?.email) || str(m?.email);
          return { userId, name: str(prof?.display_name) || str(m?.displayName) || str(m?.display_name) || email, email, photoURL: str(prof?.photo_url) || str(m?.photoURL) };
        });
        return {
          id: p.project_id as string,
          name: str(p.name),
          organizationId: str(p.organization_id),
          workspaceId: typeof p.workspace_id === "string" ? p.workspace_id : null,
          ownerId: typeof p.owner_id === "string" ? p.owner_id : null,
          columns: columnsOf(p.columns),
          members,
        };
      });
    },

    async org(organizationId) {
      return must(await sb.from("organizations").select("owner_id, members").eq("organization_id", organizationId).maybeSingle()) as AiOrg | null;
    },

    async access(organizationId, userId) {
      const r = await sb.from("org_member_access").select("area, level").eq("organization_id", organizationId).eq("user_id", userId);
      if (r.error) {
        // The table of people's pages is not there yet (213 not run): nothing was chosen for anybody.
        if (r.error.code === "42P01" || r.error.code === "PGRST205" || /does not exist|schema cache/i.test(r.error.message ?? "")) return {};
        throw new StoreError(r.error.message);
      }
      const out: Record<string, string> = {};
      for (const row of (r.data ?? []) as Row[]) {
        if (typeof row.area === "string" && typeof row.level === "string") out[row.area] = row.level;
      }
      return out;
    },

    async tasks(projectIds, limit) {
      if (projectIds.length === 0) return [];
      const rows = must(
        await sb
          .from("tasks")
          .select("task_id, project_id, title, status, due_date, priority, assignees, is_locked")
          .in("project_id", projectIds)
          .or("is_locked.is.null,is_locked.eq.false")
          .order("updated_at", { ascending: false })
          .limit(limit),
      ) as Row[] | null;
      return (rows ?? []).map((t): AiTask => ({
        id: t.task_id as string,
        projectId: t.project_id as string,
        title: str(t.title),
        status: str(t.status),
        dueAt: typeof t.due_date === "string" ? t.due_date : null,
        priority: priorityOf(t.priority),
        assignees: (Array.isArray(t.assignees) ? (t.assignees as Row[]) : [])
          .map((a) => ({ userId: str(a?.userId) || str(a?.user_id), displayName: str(a?.displayName) || str(a?.display_name) || str(a?.email) }))
          .filter((a) => a.userId),
      }));
    },
  };
}
