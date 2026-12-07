// @vitest-environment node
import { describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { supabaseAiChatStore } from "../../../../api/_automation/aiChatStore";
import { StoreError } from "../../../../api/_signroom/errors";

/** What the AI page's server reads: the organisation and the person's own rows of the Team page's "Pages". */

function fakeSb(results: Record<string, { data: unknown; error: { code?: string; message: string } | null }>) {
  const calls: Array<{ table: string; ops: unknown[][] }> = [];
  const sb = {
    from(table: string) {
      const call = { table, ops: [] as unknown[][] };
      calls.push(call);
      const b: Record<string, unknown> = {};
      for (const m of ["select", "eq"]) {
        b[m] = (...a: unknown[]) => {
          call.ops.push([m, ...a]);
          return b;
        };
      }
      const answer = () => Promise.resolve(results[table] ?? { data: null, error: null });
      b.maybeSingle = answer;
      b.then = (res: (v: unknown) => unknown, rej?: (e: unknown) => unknown) => answer().then(res, rej);
      return b;
    },
  };
  return { sb: sb as unknown as SupabaseClient, calls };
}

describe("the AI page's store", () => {
  it("reads the organisation and the person's own rows only", async () => {
    const { sb, calls } = fakeSb({
      organizations: { data: { owner_id: "u-sam", members: [] }, error: null },
      org_member_access: { data: [{ area: "crm", level: "use" }, { area: "action_ai", level: "off" }, { area: 3, level: null }], error: null },
    });
    const store = supabaseAiChatStore(sb);
    expect(await store.org("org-1")).toEqual({ owner_id: "u-sam", members: [] });
    expect(await store.access("org-1", "u-dana")).toEqual({ crm: "use", action_ai: "off" });
    expect(calls[1].ops).toEqual([["select", "area, level"], ["eq", "organization_id", "org-1"], ["eq", "user_id", "u-dana"]]);
  });

  it("no table of pages yet: nothing is closed; any other failure is a store error", async () => {
    const none = fakeSb({ org_member_access: { data: null, error: { code: "42P01", message: 'relation "org_member_access" does not exist' } } });
    expect(await supabaseAiChatStore(none.sb).access("org-1", "u")).toEqual({});
    const down = fakeSb({ org_member_access: { data: null, error: { code: "57014", message: "canceling statement" } } });
    await expect(supabaseAiChatStore(down.sb).access("org-1", "u")).rejects.toBeInstanceOf(StoreError);
  });
});
