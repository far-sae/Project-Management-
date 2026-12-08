// @vitest-environment node
import { describe, expect, it } from "vitest";
import { PROJECT_AI_GONE_MESSAGE } from "../../../../api/_automation/router";
import { errorOf, MEMBER, OWNER, WS, world } from "./helpers";

/**
 * "Ask AI inside projects" is gone. Its old address answers with a plain
 * sentence, for everybody, and never asks the AI or charges anything.
 */
describe("POST project-ai/plan", () => {
  it("is gone: a plain sentence, the AI is not asked", async () => {
    const w = world({ key: true });
    for (const user of [OWNER, MEMBER]) {
      const out = await w.call(user, "POST", "project-ai/plan", { request: "create 5 tasks", projectIds: [WS], timeZone: "Europe/London" });
      expect(out.status).toBe(410);
      expect(errorOf(out)).toBe(PROJECT_AI_GONE_MESSAGE);
      expect(errorOf(out)).toBe("Ask AI inside projects has been removed. Use the AI page in the menu.");
    }
    expect(w.ai.calls).toHaveLength(0);
  });
});
