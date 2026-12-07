// @vitest-environment node
import { describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { columnsOf, supabaseProjectAiStore } from "../../../../api/_automation/projectAiStore";

/**
 * What the project AI assistant reads from Supabase: the people of a project
 * (its owner and its members list, in either id form, with the names they keep
 * themselves), and only tasks that are not locked.
 */

type Call = { table: string; ops: unknown[][] };

function fakeSb(results: Record<string, unknown>) {
  const calls: Call[] = [];
  const sb = {
    from(table: string) {
      const call: Call = { table, ops: [] };
      calls.push(call);
      const b: Record<string, unknown> = {};
      for (const m of ["select", "in", "eq", "or", "order", "limit"]) {
        b[m] = (...a: unknown[]) => {
          call.ops.push([m, ...a]);
          return b;
        };
      }
      const answer = () => Promise.resolve({ data: results[table] ?? null, error: null });
      b.maybeSingle = answer;
      b.then = (res: (v: unknown) => unknown, rej?: (e: unknown) => unknown) => answer().then(res, rej);
      return b;
    },
  };
  return { sb: sb as unknown as SupabaseClient, calls };
}

describe("the project AI store", () => {
  it("reads a project's people: the owner and the members list, named as they name themselves", async () => {
    const { sb } = fakeSb({
      projects: [{
        project_id: "p1", name: "Website launch", organization_id: "org", workspace_id: "ws", owner_id: "u-sam",
        columns: [{ id: "done", title: "Done", order: 2 }, { id: "todo", title: "To-do", order: 0 }],
        members: [{ userId: "u-dana", displayName: "D", email: "dana@studio.example" }, { user_id: "u-tom", display_name: "Tom Okafor" }],
      }],
      user_profiles: [{ id: "u-dana", display_name: "Dana", email: "dana@studio.example", photo_url: "" }, { id: "u-sam", display_name: "Sam", email: "sam@studio.example" }],
    });
    const [p] = await supabaseProjectAiStore(sb).projects(["p1"]);
    expect(p.columns).toEqual([{ id: "todo", title: "To-do" }, { id: "done", title: "Done" }]);
    expect(p.members.map((m) => [m.userId, m.name])).toEqual([["u-sam", "Sam"], ["u-dana", "Dana"], ["u-tom", "Tom Okafor"]]);
    expect(p.ownerId).toBe("u-sam");
    expect(p.workspaceId).toBe("ws");
  });

  it("leaves locked tasks out and reads the most recently changed first, up to the limit", async () => {
    const { sb, calls } = fakeSb({ tasks: [{ task_id: "t1", project_id: "p1", title: "Logo", status: "todo", due_date: null, priority: "urgent", assignees: [{ userId: "u-tom", displayName: "Tom Okafor" }] }] });
    const tasks = await supabaseProjectAiStore(sb).tasks(["p1"], 300);
    expect(tasks).toEqual([{ id: "t1", projectId: "p1", title: "Logo", status: "todo", dueAt: null, priority: "medium", assignees: [{ userId: "u-tom", displayName: "Tom Okafor" }] }]);
    const ops = calls[0].ops;
    expect(ops).toContainEqual(["or", "is_locked.is.null,is_locked.eq.false"]);
    expect(ops).toContainEqual(["order", "updated_at", { ascending: false }]);
    expect(ops).toContainEqual(["limit", 300]);
  });

  it("a project without columns has the app's own five", () => {
    expect(columnsOf(null).map((c) => c.id)).toEqual(["undefined", "todo", "inprogress", "done", "needreview"]);
  });
});
